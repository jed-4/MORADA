/**
 * Proposals r2: expiry on the document, lifecycle actions, frozen PDFs,
 * contracted-only allowances. Run with:
 *   PDF_FONT_DIR="$PWD/client/public/fonts" npx tsx --tsconfig tsconfig.pdfrender.json server/__tests__/proposals-r2.test.ts
 */
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ProposalDocument } from "../../client/src/components/proposals/pdf/ProposalDocument";
import { proposalActions, patchProposalList } from "../../client/src/components/proposals/proposalActions";
import { frozenPdfHref, proposalDisplayTotalCents } from "../../client/src/components/proposals/proposalFacts";
import { endOfDay, expiryFromInput, expiryToInput, pricingValidUntilText, storedExpiry } from "../../shared/proposalExpiry";
import { resolveContractedEstimateId } from "../../shared/contractedEstimate";

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}`); throw e; }
}

const on = (a: object) => Object.entries(a).filter(([, v]) => v).map(([k]) => k).sort();

async function pages(sections: any[], overrides: any = {}) {
  const proposal = { id: "p1", proposalNumber: "PROP-1", name: "Test", projectId: "j1", estimateId: "e1", status: "draft", layoutSettings: {}, ...overrides };
  const estimatesData = {
    e1: {
      estimate: { id: "e1", taxRate: 10, projectMarkupPercent: 0, status: "draft" },
      groups: [{ id: "g", name: "Kitchen", order: 0 }],
      items: [{ id: "i", groupId: "g", name: "Cabinets", quantity: 1, unitCostExTax: 1000, markupPercent: 0, priceIncTax: 1100, taxAmount: 100 }],
    },
  };
  const buf = await renderToBuffer(createElement(ProposalDocument as any, { proposal, sections, companyName: "Acme", estimatesData }) as any);
  const doc = await getDocument({ data: new Uint8Array(buf), useSystemFonts: true }).promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map((t: any) => t.str).join(" "));
  return out;
}
const section = (sectionType: string, order: number, o: any = {}) => ({ id: sectionType, sectionType, name: sectionType, order, isEnabled: true, content: {}, ...o });
const noCover = [section("cover_page", 0, { isEnabled: false }), section("estimate", 1), section("signature", 2)];
const expiryDate = new Date(2027, 0, 14, 23, 59, 59, 999);

(async () => {
  await check("cover page off: the date prints under the estimate total and on the signature", async () => {
    const out = await pages(noCover, { expiryDate });
    const est = out.find((p) => p.includes("Total (inc GST)"))!;
    const sig = out.find((p) => p.includes("Client Signature"))!;
    assert.ok(est.includes("Pricing valid until 14 Jan 2027"), est);
    assert.ok(est.indexOf("Pricing valid until") > est.indexOf("Total (inc GST)"), "beneath the total");
    assert.ok(sig.includes("Pricing valid until 14 Jan 2027"), sig);
  });
  await check("no date: nothing is printed", async () => {
    for (const v of [null, undefined, new Date(0)]) {
      assert.ok(!(await pages(noCover, { expiryDate: v })).join(" ").includes("Pricing valid until"));
    }
  });

  await check("the picker's day survives a round trip", () => {
    assert.equal(expiryToInput(expiryFromInput("2027-01-14")), "2027-01-14");
    assert.equal(pricingValidUntilText(expiryFromInput("2027-01-14")), "Pricing valid until 14 Jan 2027");
    assert.equal(expiryFromInput(""), null);
    assert.equal(expiryToInput(new Date(0)), "");
  });
  await check("the server keeps an end-of-day it was sent, whatever timezone it runs in", () => {
    const brisbane = "2027-01-14T13:59:59.999Z"; // 23:59:59.999 on the 14th, UTC+10
    const adelaide = "2027-01-14T13:29:59.999Z"; // UTC+10:30
    assert.equal(storedExpiry(brisbane).toISOString(), brisbane);
    assert.equal(storedExpiry(adelaide).toISOString(), adelaide);
    const midnight = new Date("2027-01-14T00:00:00.000Z");
    assert.equal(storedExpiry(midnight).getTime(), endOfDay(midnight).getTime());
  });

  await check("each state offers its own actions", () => {
    const a = (status: string, isArchived = false) => on(proposalActions({ status, isArchived } as any));
    assert.deepEqual(a("draft"), ["archive", "lock", "remove", "send"]);
    assert.deepEqual(a("ready"), ["archive", "markApproved", "markDeclined", "markSent", "send", "unlock"]);
    for (const s of ["sent", "viewed", "expired"]) assert.deepEqual(a(s), ["archive", "createRevision", "markApproved", "markDeclined"]);
    for (const s of ["accepted", "rejected"]) assert.deepEqual(a(s), ["archive", "createRevision", "reopen"]);
    assert.deepEqual(a("superseded"), []);
    for (const s of ["draft", "ready", "sent", "expired", "superseded"]) assert.deepEqual(a(s, true), ["unarchive"]);
    for (const s of ["accepted", "rejected"]) assert.deepEqual(a(s, true), ["createRevision", "reopen", "unarchive"]);
  });
  await check("a list patch touches one row and tolerates an empty cache", () => {
    const out = patchProposalList([{ id: "a" }, { id: "b" }] as any[], "b", { isArchived: true });
    assert.deepEqual(out, [{ id: "a" }, { id: "b", isArchived: true }]);
    assert.equal(patchProposalList(undefined, "b", {}), undefined);
  });

  await check("a stored PDF is used once locked, and addressed by its file", () => {
    const p = { id: "p", sentPdfPath: "/objects/c/uploads/abc", totalAmount: 5000 };
    assert.equal(frozenPdfHref({ ...p, status: "draft" } as any), null);
    assert.equal(frozenPdfHref({ ...p, status: "ready" } as any), "/api/proposals/p/frozen-pdf?v=abc");
    assert.equal(frozenPdfHref({ ...p, status: "sent" } as any), "/api/proposals/p/frozen-pdf?v=abc");
    assert.equal(frozenPdfHref({ ...p, sentPdfPath: null, status: "sent" } as any), null);
    assert.equal(proposalDisplayTotalCents({ ...p, status: "ready" } as any, null), 5000);
  });

  await check("allowances: the contract, or nothing", () => {
    const ests = [{ id: "d", status: "draft" }, { id: "c", status: "contract" }] as any[];
    assert.equal(resolveContractedEstimateId({} as any, ests), "c");
    assert.equal(resolveContractedEstimateId({} as any, [ests[0]]) ?? null, null);
  });
  console.log(`proposals r2: ${passed} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
