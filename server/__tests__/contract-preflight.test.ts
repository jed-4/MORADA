/**
 * Mark as Contract pre-flight. Run with:
 *   npx tsx server/__tests__/contract-preflight.test.ts
 */
import assert from "node:assert/strict";
import { contractPreflight } from "../../shared/contractPreflight";

const line = (o: Record<string, unknown>) => ({ unitCostExTax: 10, quantity: 2, wastagePercent: 0, priceIncTax: 0, taxAmount: 0, ...o });

// Coded lines are fine; whitespace is not a code.
{
  const r = contractPreflight([line({ costCode: "cc-1" }), line({ costCode: "  " })]);
  assert.deepEqual(r, { uncodedCount: 1, categoryOnlyCount: 0, uncodedCostCents: 2000 });
}

// Category-only lines are uncoded but counted separately.
{
  const r = contractPreflight([line({ costCategoryId: "cat-1" }), line({})]);
  assert.equal(r.uncodedCount, 2);
  assert.equal(r.categoryOnlyCount, 1);
  assert.equal(r.uncodedCostCents, 4000);
}

// $0 lines (assembly parents, empty rows) are skipped.
{
  const r = contractPreflight([line({ unitCostExTax: 0 }), line({ quantity: 0 })]);
  assert.equal(r.uncodedCount, 0);
}

// Fixed-price (lump sum) lines count at their ex-GST amount, wastage counts on priced lines.
{
  const r = contractPreflight([
    line({ unitCostExTax: 0, priceIncTax: 110, taxAmount: 10 }),
    line({ unitCostExTax: 100, quantity: 1, wastagePercent: 10 }),
  ]);
  assert.equal(r.uncodedCount, 2);
  assert.equal(r.uncodedCostCents, 10000 + 11000);
}

console.log("contract-preflight: all passed");
