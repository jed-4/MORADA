/**
 * "Show margin / markup line" switched off: the markup goes into the prices.
 *
 * What must hold: the rows still add up to the same Subtotal and Total to the
 * cent, and nothing in the document says there was a markup.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/variation-markup-roll-in.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import { buildVariationDocumentModel } from "../../client/src/components/variations/variationDocumentModel";
import { projectClientVariationItems } from "../clientProjections";
import { DEFAULT_VARIATION_DOCUMENT_COLUMNS, normaliseVariationDocumentColumns } from "@shared/variationDocumentColumns";
import { rollVariationMarkup } from "@shared/variationMarkupRollIn";
import { computeVariationTotals } from "@shared/variationTotals";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const line = (id: string, totalPrice: number, more: object = {}) => ({
  id, name: id, type: "Material", itemType: "cost_line", quantity: 1, unitPrice: totalPrice, totalPrice, unitCostExTax: totalPrice / 100, taxable: true, showInPdf: true, ...more,
});

function variationOf(items: any[], percent: number, bills: any[] = [], timesheets: any[] = []) {
  const t = computeVariationTotals({ items, bills, timesheets, globalMarkupPercent: percent });
  return { subtotal: t.subtotalCents, gstAmount: t.gstCents, totalAmount: t.totalCents, globalMarkupAmount: t.globalMarkupCents, globalMarkupPercent: percent };
}

/** Everything the client reads, added up. */
const pageTotal = (m: ReturnType<typeof buildVariationDocumentModel>) =>
  m.costLines.reduce((s, l) => s + l.amountIncCents, 0) + m.allowanceLines.reduce((s, l) => s + l.amountIncCents, 0) +
  m.bills.reduce((s, b) => s + b.totalIncCents, 0) + m.labourIncCents + m.notItemisedIncCents + m.globalMarkupIncCents;

function assertExact(items: any[], percent: number, bills: any[] = [], hours: any[] = [], columns: any = {}) {
  const variation = variationOf(items, percent, bills, hours);
  const labourExCents = hours.reduce((s, h) => s + Math.round(Number(h.total) * 100), 0);
  const on = buildVariationDocumentModel({ variation, items, bills, labourExCents, columns: { markupLine: true, ...columns } });
  const off = buildVariationDocumentModel({ variation, items, bills, labourExCents, columns: { markupLine: false, ...columns } });
  assert.equal(off.globalMarkupExCents, 0);
  assert.equal(off.globalMarkupIncCents, 0);
  assert.equal(off.globalMarkupPercent, 0);
  for (const k of ["subtotalCents", "gstCents", "totalCents"] as const) assert.equal(off[k], on[k], k);
  assert.equal(pageTotal(off), off.totalCents, "rows add up to the Total");
  return { variation, off, labourExCents };
}

check("the brief's VAR-014: $19,699.53 + 20% = $23,639.44, $26,003.38 inc GST", () => {
  const items = [line("Labour", 1392000, { quantity: 174, unitPrice: 8000 }), line("Timber", 577953)];
  const { off } = assertExact(items, 20);
  assert.equal(off.subtotalCents, 2363944);
  assert.equal(off.totalCents, 2600338);
  assert.equal(off.costLines.reduce((s, l) => s + l.amountExCents, 0), 2363944);
  assert.equal(off.costLines[0].unitPriceExCents, 9600);
});

check("awkward percentages and many small lines stay exact", () => {
  for (const p of [0.5, 7.25, 12.5, 17.33, 33.33]) assertExact(Array.from({ length: 23 }, (_, i) => line(`l${i}`, 101 + i * 37)), p);
});

check("lines with and without GST together", () => {
  assertExact([line("a", 12345), line("b", 6789, { taxable: false }), line("c", 333)], 15);
});

check("bills, hours, and allowances up, down and at cost", () => {
  const { off } = assertExact(
    [
      line("a", 50001), line("up", 20003, { itemType: "allowance", applyGlobalMarkup: true }),
      line("down", -10007, { itemType: "allowance", applyGlobalMarkup: true }), line("at cost", 7001, { itemType: "allowance", applyGlobalMarkup: false }),
    ],
    18, [{ id: "b1", subtotal: 30303, tax: 3030, total: 33333 }], [{ id: "t1", total: "412.35" }],
  );
  assert.equal(off.allowanceLines.find((l) => l.id === "at cost")!.amountIncCents, 7701, "an at-cost line is left alone");
});

check("hidden lines and hidden bills are carried by the not-itemised row", () => {
  const items = [line("a", 50001), line("hidden", 22222, { showInPdf: false })];
  const { off } = assertExact(items, 20, [{ id: "b1", subtotal: 10000, tax: 1000, total: 11000 }], [], { bills: false });
  assert.ok(off.notItemisedIncCents > 0);
  assert.equal(off.bills.length, 0);
});

check("no markup: nothing changes", () => {
  const items = [line("a", 50001)];
  assert.equal(rollVariationMarkup({ variation: variationOf(items, 0), items }).items, items);
});

check("a client payload carries no cost, markup or percentage", () => {
  const items = [line("a", 50001, { markupPercent: 10 })];
  const columns = normaliseVariationDocumentColumns({ ...DEFAULT_VARIATION_DOCUMENT_COLUMNS, markupLine: false, unitCost: true, markupPercent: true, markupAmount: true });
  assert.equal(columns.unitCost, false);
  const rolled = rollVariationMarkup({ variation: variationOf(items, 20), items });
  const sent = projectClientVariationItems(rolled.items, columns)[0] as Record<string, unknown>;
  for (const k of ["unitCostExTax", "markupPercent", "markupAmount", "applyGlobalMarkup"]) assert.ok(sent[k] == null, `${k} left the server`);
  assert.ok(!JSON.stringify(sent).includes("50001"), "the price before markup left the server");
  assert.equal(rolled.variation.globalMarkupPercent, null);
});

console.log(`\n${passed} passed`);
