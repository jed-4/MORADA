/**
 * A bill charged on at cost (cost-plus client invoice) goes in EX GST.
 *
 * The invoice editor used `bill.total` — which INCLUDES the supplier's GST — as
 * the ex-GST amount, then added the client's GST on top, so every taxable bill
 * was charged ~10% too much (plus markup on that GST).
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/cost-plus-bill-cost.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import { billSubtotalCostExGstCents, computeBillTotalsCents } from "@shared/billTotals";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// A $1,100 inc-GST bill: $1,000 ex + $100 GST.
const taxable = { subtotal: 100000, tax: 10000, total: 110000, billType: "bill" };

check("taxable bill costs its ex-GST subtotal, not its inc-GST total", () => {
  assert.strictEqual(billSubtotalCostExGstCents(taxable), 100000);
});

check("GST is charged once on a cost-plus bill line", () => {
  const ex = billSubtotalCostExGstCents(taxable);
  const gst = Math.round(ex * 0.1);
  assert.strictEqual(ex + gst, 110000); // what the supplier charged — not $1,210
});

check("a No-GST bill costs its full amount", () => {
  assert.strictEqual(billSubtotalCostExGstCents({ subtotal: 50000, billType: "bill" }), 50000);
});

check("a credit note reduces cost", () => {
  assert.strictEqual(billSubtotalCostExGstCents({ subtotal: 440000, billType: "credit" }), -440000);
});

check("missing subtotal counts as $0", () => {
  assert.strictEqual(billSubtotalCostExGstCents({ subtotal: null }), 0);
});

check("subtotal agrees with the bill's own line maths (inclusive bill)", () => {
  const t = computeBillTotalsCents(
    [{ total: 110000, tax: "GST on expenses" }, { total: 25000, tax: "No GST" }],
    "inclusive",
    10,
  );
  assert.strictEqual(billSubtotalCostExGstCents({ subtotal: t.subtotal, billType: "bill" }), 125000);
});

console.log(`\n${passed} passed`);
