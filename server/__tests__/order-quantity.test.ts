/**
 * The Qty shown on an estimate line and its proposal is the quantity ORDERED:
 * measured + wastage. It must be the same quantity the line is priced on, so
 * Qty × unit cost is the builder cost.
 */
import assert from "node:assert";
import { orderQuantity, computeEstimateItemPrice } from "../../shared/pricing";

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log(`  ✓ ${name}`); };

check("10% on 13.42 m² orders 14.76", () => assert.strictEqual(orderQuantity(13.42, 10), 14.76));
check("no wastage leaves the quantity alone", () => {
  assert.strictEqual(orderQuantity(13.42, 0), 13.42);
  assert.strictEqual(orderQuantity(13.42, null), 13.42);
});
check("zero / missing quantity stays 0", () => {
  assert.strictEqual(orderQuantity(0, 10), 0);
  assert.strictEqual(orderQuantity(null, 10), 0);
});
check("Qty shown × unit cost = builder cost", () => {
  for (const [qty, w, unit] of [[13.42, 10, 85], [4.97, 15, 62.5], [100, 20, 3.1]] as const) {
    const price = computeEstimateItemPrice({ quantity: qty, unitCostExTax: unit, wastagePercent: w, markupPercent: 0, taxRate: 10 } as any);
    assert.ok(Math.abs(orderQuantity(qty, w) * unit - price.builderCost) < 0.01 * unit,
      `${qty} +${w}% × ${unit}: ${orderQuantity(qty, w) * unit} vs ${price.builderCost}`);
  }
});
console.log(`\norder-quantity: ${n} checks passed`);
