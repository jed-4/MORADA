/**
 * Hidden margin on allowances, as the client reads it on the proposal PDF.
 *
 * Run:
 *   PDF_FONT_DIR="$PWD/client/public/fonts" npx tsx --tsconfig tsconfig.pdfrender.json server/__tests__/proposal-hidden-margin.test.ts
 *
 * 8 Lutana: Kitchen PS costs $36,363.64 ex GST, builder's margin 25%. With the
 * switch on, the Kitchen group prints $40,000.00 (the same figure as the
 * Allowances table), the $10,000 margin moves onto the other groups, and the
 * estimate total doesn't move.
 */
import assert from "node:assert";
import { createElement } from "react";
import { renderToBuffer } from "@react-pdf/renderer";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { ProposalDocument } from "../../client/src/components/proposals/pdf/ProposalDocument";

let passed = 0;
async function check(name: string, fn: () => Promise<void>) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err) { console.error(`  ✗ ${name}`); throw err; }
}

const TOGGLES = {
  description: true, quantity: false, unit: false, markup: false,
  unitCostExTax: false, unitCostIncTax: false, amountExTax: false, amountIncTax: true,
  showSubtotals: true, showZeroLines: true, showColumnHeader: true, showAllowanceType: true,
};

const group = (id: string, name: string, order: number) =>
  ({ id, estimateId: "e1", name, description: null, parentGroupId: null, order, proposalVisible: true, receivesMargin: true });
const GROUPS = [group("prelims", "Preliminaries", 0), group("structure", "Structure", 1), group("kitchen", "Kitchen", 2)];
const item = (id: string, groupId: string, name: string, cost: number, over: Record<string, unknown> = {}) => ({
  id, estimateId: "e1", groupId, name, description: null, quantity: 1, unitType: "item",
  unitCostExTax: cost, markupPercent: 0, wastagePercent: 0, proposalVisible: true,
  shownAs: null, allowance: "None", order: 0, ...over,
});
const ITEMS = [
  item("p1", "prelims", "Site establishment", 20_000),
  item("s1", "structure", "Frame", 80_000),
  item("k1", "kitchen", "Kitchen", 36_363.64, { allowance: "Provisional Sum" }),
];
// Cost 136,363.64 → ×1.25 = 170,454.55 ex → GST 17,045.45 → 187,500.00 inc.
const TOTAL = "$187,500.00";

async function renderText(hide: boolean) {
  const proposal = {
    id: "p1", proposalNumber: "P", name: "T", projectId: "x", estimateId: "e1",
    subtotal: 0, gstAmount: 0, totalAmount: 0, status: "draft", showPricing: true,
    layoutSettings: { showGst: true },
  };
  const sections = [
    {
      id: "s1", proposalId: "p1", sectionType: "estimate", name: "Estimate", order: 0, isEnabled: true,
      content: { columnToggles: TOGGLES }, description: null, descriptionHtml: null,
      showPricing: true, showSubtotal: true,
    },
    {
      id: "s2", proposalId: "p1", sectionType: "allowances", name: "Allowances", order: 1, isEnabled: true,
      content: {}, description: null, descriptionHtml: null, showPricing: true, showSubtotal: true,
    },
  ];
  const buf = await renderToBuffer(createElement(ProposalDocument as any, {
    proposal, sections, companyName: "L", showGst: true,
    estimatesData: {
      e1: {
        estimate: { id: "e1", projectMarkupPercent: 25, taxRate: 10, hideAllowanceMargin: hide },
        groups: GROUPS,
        items: ITEMS,
      },
    },
  }));
  const doc = await getDocument({ data: new Uint8Array(buf), useSystemFonts: true }).promise;
  let t = "";
  for (let i = 1; i <= doc.numPages; i++) {
    t += " " + (await (await doc.getPage(i)).getTextContent()).items.map((x: any) => x.str).join(" ");
  }
  return t.replace(/\s+/g, " ").replace(/(\d) ([.,])(\d)/g, "$1$2$3");
}

const money = (t: string) => Array.from(t.matchAll(/\$[\d,]+\.\d{2}/g)).map((m) => m[0]);

console.log("\nproposal-hidden-margin");

await check("off: the kitchen carries its margin ($50,000.00) — today's behaviour", async () => {
  const t = await renderText(false);
  assert.ok(t.includes("$50,000.00"), `got: ${t.slice(0, 600)}`);
  assert.ok(t.includes(TOTAL), `estimate total — got: ${money(t).join(" ")}`);
});

await check("on: the kitchen prints $40,000.00, and $50,000.00 is nowhere", async () => {
  const t = await renderText(true);
  assert.ok(t.includes("$40,000.00"), `kitchen at cost + GST — got: ${t.slice(0, 600)}`);
  assert.ok(!t.includes("$50,000.00"), `the marked-up kitchen leaked — got: ${t.slice(0, 600)}`);
});

await check("on: the estimate total is unchanged to the cent", async () => {
  const t = await renderText(true);
  assert.ok(t.includes(TOTAL), `got: ${money(t).join(" ")}`);
});

await check("on: the other groups carry the moved $10,000 and the groups sum to the total", async () => {
  const off = money(await renderText(false));
  const on = money(await renderText(true));
  const n = (s: string) => Math.round(Number(s.replace(/[$,]/g, "")) * 100);
  // Off: prelims 27,500.00, structure 110,000.00. On they're bigger.
  assert.ok(off.includes("$27,500.00") && off.includes("$110,000.00"), `off figures: ${off.join(" ")}`);
  assert.ok(!on.includes("$27,500.00") && !on.includes("$110,000.00"), `on figures: ${on.join(" ")}`);
  // Find the two receiving group subtotals: the on-figures bigger than their off twins.
  const prelims = on.find((s) => n(s) > 2_750_000 && n(s) < 3_200_000)!;
  const structure = on.find((s) => n(s) > 11_000_000 && n(s) < 12_000_000)!;
  assert.ok(prelims && structure, `on figures: ${on.join(" ")}`);
  assert.strictEqual(n(prelims) + n(structure) + 4_000_000, n(TOTAL));
});

console.log(`\n  ${passed} passed\n`);
