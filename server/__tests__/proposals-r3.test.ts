/**
 * Proposals r3: PR26-027 numbers, quantity rules read factor first, "Valid
 * until" is one day in every timezone, one allowance order, and a sent
 * proposal that never downloads the PDF builder.
 *
 * The expiry block runs in Australia/Sydney, then again in three other zones.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";
import { formatProposalNumber, nextProposalNumber, parseProposalNumber, proposalNumberSortKey } from "../../shared/proposalNumber";
import { componentQuantityOf, factorFirst, qtyRuleText } from "../../shared/assemblies";
import {
  expiryBeforeSentError, expiryDay, expiryDayLongText, expiryDayText, expiryFromInput, expiryToInput,
  isLapsed, pricingValidUntilText, storedExpiry,
} from "../../shared/proposalExpiry";
import { buildAllowancesDocument, inDocumentOrder } from "../../shared/proposalEstimateModel";
import { withDerivedOrder, lineContainer } from "../../shared/estimateTree";
import { compactPdfBytes } from "../../client/src/components/proposals/pdf/compactPdf";
import { proposalFileName } from "../../client/src/components/proposals/proposalDisplay";

let passed = 0;
let failed = 0;
const test = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

(async () => {
  // ── §2 numbers ──────────────────────────────────────────────────────────
  await test("the sequence carries on from the old numbers", () => {
    assert.equal(nextProposalNumber(["PROP-2026-0001", "PROP-2026-0026"], 2026), "PR26-027");
    assert.equal(nextProposalNumber(["PROP-2026-0026", "PR26-027"], 2026), "PR26-028");
    assert.equal(nextProposalNumber(["PR26-030", "PROP-2026-0026"], 2026), "PR26-031");
  });
  await test("a new year, and a new company, start at 001", () => {
    assert.equal(nextProposalNumber([], 2026), "PR26-001");
    assert.equal(nextProposalNumber(["PROP-2026-0026", "PR26-027"], 2027), "PR27-001");
  });
  await test("past 999 the number grows and keeps counting", () => {
    assert.equal(nextProposalNumber(["PR26-999"], 2026), "PR26-1000");
    assert.equal(nextProposalNumber(["PR26-999", "PR26-1000"], 2026), "PR26-1001");
    assert.equal(formatProposalNumber(2109, 7), "PR09-007");
  });
  await test("numbers typed by hand never break or move the sequence", () => {
    assert.equal(nextProposalNumber(["PROP-2026-0026-R2", "PR26-x", "Quote 900", null, "PR26-004"], 2026), "PR26-005");
    assert.equal(parseProposalNumber("PROP-2026-0026")!.seq, 26);
    assert.equal(parseProposalNumber("Quote 900"), null);
  });
  await test("both forms sort as one sequence", () => {
    const sorted = ["PR26-027", "PROP-2026-0003", "PR27-001", "PR26-1000", "PROP-2026-0026"]
      .sort((a, b) => (proposalNumberSortKey(a) < proposalNumberSortKey(b) ? -1 : 1));
    assert.deepEqual(sorted, ["PROP-2026-0003", "PROP-2026-0026", "PR26-027", "PR26-1000", "PR27-001"]);
  });
  await test("a download is the project and the number, with the revision after it", () => {
    assert.equal(proposalFileName({ proposalNumber: "PR26-027", version: 1 }), "PR26-027.pdf");
    assert.equal(proposalFileName({ proposalNumber: "PROP-2026-0026", version: 2 }), "PROP-2026-0026-Rev-B.pdf");
    assert.equal(proposalFileName({ projectName: "30 Golfers Parade", proposalName: "Main build", proposalNumber: "6702-PROP-001", version: 1 }), "30-Golfers-6702-PROP-001.pdf");
  });

  // ── §3 quantity rule ────────────────────────────────────────────────────
  await test("every one-factor rule reads factor × input, however it was stored", () => {
    const src = { mainLabel: "Qty", inputs: [] };
    const recipe = (qtyFormula: string) => qtyRuleText({ qtyMode: "formula", qtyFactor: 0, qtyFormula }, src);
    for (const f of ["{input:qty} * 1", "{input:qty} × 1", "1 * {input:qty}", "1 × {input:qty}", "qty * 1", "1 * qty"]) {
      assert.equal(recipe(f), "1 × Qty", f);
    }
    assert.equal(recipe("{input:qty} * 4.5"), "4.5 × Qty");
    assert.equal(qtyRuleText({ qtyMode: "per_unit", qtyFactor: 1 }, src), "1 × Qty");
    assert.equal(qtyRuleText({ qtyMode: "fixed", qtyFactor: 2 }, src), "2 fixed");
  });
  await test("named inputs swap too; longer recipes stay as written", () => {
    const src = { mainLabel: "Area", inputs: [{ key: "t", label: "Thickness" }] };
    const recipe = (qtyFormula: string) => qtyRuleText({ qtyMode: "formula", qtyFactor: 0, qtyFormula }, src);
    assert.equal(recipe("{input:t} * 2"), "2 × Thickness");
    assert.equal(recipe("{input:qty} * {input:t} * 1.05"), "Area × Thickness × 1.05");
    assert.equal(recipe("{input:qty} / 2"), "Area ÷ 2");
    assert.equal(recipe("{input:qty} * 2 + 1"), "Area × 2 + 1");
  });
  await test("the order never changes what it works out to", () => {
    for (const f of ["{input:qty} * 1.1", "{input:qty} / 3", "{input:qty} * 2 + 1"]) {
      const q = (formula: string) => componentQuantityOf({ mode: "formula", factor: 0, formula }, { quantity: 37 });
      assert.equal(q(factorFirst(f)), q(f), f);
    }
  });

  // ── §4 valid until ──────────────────────────────────────────────────────
  const home = process.env.TZ;
  for (const tz of ["Australia/Sydney", "Australia/Perth", "UTC", "America/Los_Angeles"]) {
    process.env.TZ = tz;
    await test(`${tz}: the stored day is the day shown`, () => {
      for (const v of ["2026-10-31T23:59:59.999Z", "2026-10-31T00:00:00.000Z", "2026-10-31", new Date("2026-10-31T23:59:59.999Z")]) {
        assert.equal(expiryDayText(v), "31 Oct 2026", String(v));
        assert.equal(expiryDayLongText(v), "31 October 2026");
        assert.equal(pricingValidUntilText(v), "Pricing valid until 31 Oct 2026");
        assert.equal(expiryToInput(v), "2026-10-31");
        assert.equal(expiryDay(v)!.getDate(), 31);
      }
    });
    await test(`${tz}: an end of day picked in Australia keeps its day`, () => {
      assert.equal(expiryDayText("2027-01-02T12:59:59.999Z"), "2 Jan 2027"); // Sydney, daylight saving
      assert.equal(expiryDayText("2026-07-02T13:59:59.999Z"), "2 Jul 2026"); // Brisbane, or Sydney in winter
      assert.equal(expiryDayText("2026-07-02T15:59:59.999Z"), "2 Jul 2026"); // Perth
      assert.equal(expiryDayText("2026-07-02T14:29:59.999Z"), "2 Jul 2026"); // Adelaide
      assert.equal(expiryDayText("2026-10-30T13:00:00.000Z"), "31 Oct 2026"); // midnight in Sydney
    });
    await test(`${tz}: a new pick survives saving and reading back`, () => {
      for (const day of ["2026-10-31", "2026-04-05", "2026-10-04", "2027-01-01", "2028-02-29"]) {
        const saved = storedExpiry(JSON.parse(JSON.stringify(expiryFromInput(day))));
        assert.equal(expiryToInput(saved), day);
        assert.equal(expiryToInput(storedExpiry(day)), day);
      }
    });
    await test(`${tz}: no date is still no date`, () => {
      for (const v of [null, undefined, "", "nonsense", new Date(0)]) assert.equal(expiryDayText(v), null);
    });
  }
  process.env.TZ = "Australia/Sydney";
  await test("Sydney: a quote picked as 31 Oct is open all day and lapses at midnight there", () => {
    const expiryDate = expiryFromInput("2026-10-31");
    assert.equal(expiryDate!.toISOString(), "2026-10-31T12:59:59.999Z");
    assert.equal(isLapsed({ status: "sent", expiryDate }, new Date("2026-10-31T23:30:00+11:00")), false);
    assert.equal(isLapsed({ status: "sent", expiryDate }, new Date("2026-11-01T00:00:01+11:00")), true);
    assert.equal(expiryBeforeSentError(new Date("2026-10-31T18:00:00+11:00"), expiryDate), null);
    assert.ok(expiryBeforeSentError(new Date("2026-11-01T09:00:00+11:00"), expiryDate));
  });
  if (home === undefined) delete process.env.TZ; else process.env.TZ = home;

  // ── §5 allowances order ─────────────────────────────────────────────────
  const groups: any[] = [
    { id: "pc", name: "PC items", order: 2, position: "a2" },
    { id: "elec", name: "Electrical", order: 0, position: "a0" },
    { id: "wet", name: "Wet areas", order: 1, position: "a1" },
    { id: "tile", name: "Tiling", order: 0, position: "a0", parentGroupId: "wet" },
  ];
  const line = (id: string, groupId: string | null, position: string, extra = {}) => ({
    id, name: id, groupId, position, order: 0, quantity: 1, unitType: "ea", unitCostExTax: 100,
    allowance: "Provisional Sum", priceIncTax: 110, taxAmount: 10, markupPercent: 0, wastagePercent: 0, ...extra,
  });
  const items: any[] = withDerivedOrder([
    line("bath", "pc", "a0"), line("basin", "pc", "a1"),
    line("switchboard", "elec", "a0"), line("lights", "elec", "a1"),
    line("floor tile", "tile", "a0"), line("wall tile", "tile", "a1"),
    line("waterproofing", "wet", "a0"), line("loose", null, "a0"),
  ] as any[], lineContainer);
  const expected = ["switchboard", "lights", "waterproofing", "floor tile", "wall tile", "bath", "basin", "loose"];
  await test("the schedule follows the estimate, group by group", () => {
    const doc = (rows: any[]) => buildAllowancesDocument({ content: {}, estimateData: { estimate: { taxRate: 10 } as any, groups, items: rows } });
    assert.deepEqual(doc(items).rows.map((r) => r.name), expected);
    // Whatever order each caller's copy of the lines is in, the page is the same.
    for (const shuffled of [[...items].reverse(), [...items].sort((a, b) => a.name.localeCompare(b.name))]) {
      assert.deepEqual(doc(shuffled).rows.map((r) => r.name), expected);
      assert.equal(doc(shuffled).totalCents, doc(items).totalCents);
    }
  });
  await test("an assembly's parts stay under it, and nothing is lost", () => {
    const withParts = [line("part 2", "elec", "a1", { parentItemId: "switchboard" }), ...items, line("part 1", "elec", "a0", { parentItemId: "switchboard" }), line("orphan", "gone", "a0")] as any[];
    const out = inDocumentOrder(withParts, groups).map((i) => i.name);
    assert.deepEqual(out.slice(0, 4), ["switchboard", "part 1", "part 2", "lights"]);
    assert.equal(out.length, withParts.length);
  });
  await test("the PDF and the Client tab both use that one function", () => {
    for (const f of ["client/src/components/proposals/pdf/sections/AllowancesSection.tsx", "client/src/components/estimates/EstimateViews.tsx"]) {
      assert.match(readFileSync(f, "utf8"), /buildAllowancesDocument\(\{/);
    }
  });

  // ── §1 smaller stored PDFs ──────────────────────────────────────────────
  const withLogos = async () => {
    const doc = await PDFDocument.create();
    const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31) % 251);
    const image = (n: number, extra: Record<string, unknown> = {}) =>
      PDFRawStream.of(doc.context.obj({ Type: "XObject", Subtype: "Image", Width: 100, Height: 80, ColorSpace: "DeviceRGB", BitsPerComponent: 8, Length: n, ...extra } as any) as any, bytes(n));
    for (let p = 0; p < 5; p++) {
      const page = doc.addPage([595, 842]);
      const mask = doc.context.register(image(4_000, { ColorSpace: "DeviceGray" }));
      page.node.newXObject("Logo", doc.context.register(image(20_000, { SMask: mask })));
      if (p === 0) page.node.newXObject("Photo", doc.context.register(image(300_000, { Filter: "DCTDecode", Width: 7016, Height: 4000 })));
    }
    return doc.save();
  };
  const images = async (bytes: Uint8Array) =>
    (await PDFDocument.load(bytes)).context.enumerateIndirectObjects()
      .map(([, o]) => o).filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"));
  await test("the same logo on every page is stored once, every page still has it", async () => {
    const before = await withLogos();
    assert.equal((await images(before)).length, 11);
    const after = await compactPdfBytes(before, async () => null);
    assert.equal((await images(after)).length, 3); // logo, its mask, the photo
    const doc = await PDFDocument.load(after);
    for (const page of doc.getPages()) {
      const pictures = (page.node.Resources() as any).lookup(PDFName.of("XObject"));
      const logo = pictures.lookup(pictures.keys().find((k: PDFName) => k.asString().startsWith("/Logo")));
      assert.equal(logo.getContents().length, 20_000);
      assert.equal(logo.dict.lookup(PDFName.of("SMask")).getContents().length, 4_000);
    }
  });
  await test("a photo is re-saved only when it is clearly smaller, never under 300dpi", async () => {
    const sizes: any[] = [];
    const after = await compactPdfBytes(await withLogos(), async (_b, size) => { sizes.push(size); return new Uint8Array(50_000); });
    assert.deepEqual(sizes, [{ width: 3508, height: 2000 }]);
    const photo = (await images(after)).find((o) => o.getContents().length === 50_000)!;
    assert.equal((photo.dict.lookup(PDFName.of("Width")) as PDFNumber).asNumber(), 3508);
    const kept = await compactPdfBytes(await withLogos(), async () => new Uint8Array(290_000));
    assert.ok((await images(kept)).some((o) => o.getContents().length === 300_000));
  });

  // ── §1 what opening a sent proposal downloads ───────────────────────────
  await test("the proposal page reaches neither the PDF builder nor the editors statically", () => {
    const seen = new Map<string, string>();
    const resolve = (from: string, spec: string): string | null => {
      const base = spec.startsWith("@/") ? join("client/src", spec.slice(2))
        : spec.startsWith("@shared/") ? join("shared", spec.slice(8))
        : spec.startsWith(".") ? join(dirname(from), spec) : null;
      if (!base) return null;
      return [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find((f) => /\.tsx?$/.test(f) && existsSync(f)) ?? null;
    };
    const walk = (file: string, via: string) => {
      if (seen.has(file)) return;
      seen.set(file, via);
      const src = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
      for (const m of src.matchAll(/^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
        assert.ok(!["@react-pdf/renderer", "react-pdf", "pdf-lib"].includes(m[1]), `${m[1]} reached: ${via} → ${file}`);
        const next = resolve(file, m[1]);
        if (next) walk(next, `${via} → ${file}`);
      }
    };
    walk("client/src/pages/ProposalDetail.tsx", "");
    for (const f of ["AddSectionDialog.tsx", "SectionEditor.tsx", "pdf/ProposalDocument.tsx"]) {
      assert.ok(!seen.has(`client/src/components/proposals/${f}`), f);
    }
    assert.ok(seen.has("client/src/components/proposals/ProposalBuilder.tsx"), "the walk really walked");
  });

  console.log(`proposals-r3: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
})();
