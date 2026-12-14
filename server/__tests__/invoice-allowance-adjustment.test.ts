/**
 * Allowance lines on a client invoice charge the difference from the
 * allowance (+ margin), never the allowance amount the contract already holds.
 *
 * Run with:  npx tsx server/__tests__/invoice-allowance-adjustment.test.ts
 */
import assert from "node:assert";
import { allowanceAdjustmentCents } from "@shared/invoiceAllowance";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

// Variances (actual − allowance, cents inc GST) from a real job's allowance
// table: an insurance fee over, two doors over, a door under, plumbing under,
// insulation almost entirely unspent, tile waste over.
const lines = [
  { name: "Insurance fee", variance: 103687, margin: false },
  { name: "Front door", variance: -24501, margin: true },
  { name: "Laundry door", variance: 17501, margin: true },
  { name: "Garage door", variance: 17501, margin: true },
  { name: "Plumbing", variance: -212386, margin: true },
  { name: "Insulation", variance: -299890, margin: true },
  { name: "Tile waste", variance: 13198, margin: true },
];

check("no margin = the bare difference (the sum of the variances)", () => {
  const total = lines.reduce((s, l) => s + allowanceAdjustmentCents(l.variance, 25, false), 0);
  assert.strictEqual(total, -384890); // −$3,848.90, not +$22,591.99
});

check("an overrun is charged with margin", () => {
  assert.strictEqual(allowanceAdjustmentCents(17501, 25, true), 21876); // 175.01 × 1.25 = 218.7625
});

check("an underspend is credited with margin too", () => {
  assert.strictEqual(allowanceAdjustmentCents(-299890, 25, true), -374863); // −2,998.90 × 1.25
});

check("an unticked line is at cost", () => {
  assert.strictEqual(allowanceAdjustmentCents(103687, 25, false), 103687);
});

check("an allowance spent exactly charges nothing", () => {
  assert.strictEqual(allowanceAdjustmentCents(0, 25, true), 0);
});

check("0% margin equals at cost", () => {
  assert.strictEqual(allowanceAdjustmentCents(-24501, 0, true), -24501);
});

check("bad input never produces NaN", () => {
  assert.strictEqual(allowanceAdjustmentCents(NaN, 25, true), 0);
  assert.strictEqual(allowanceAdjustmentCents(1000, NaN, true), 1000);
});

check("the whole job: margin on every line but the insurance fee", () => {
  const total = lines.reduce((s, l) => s + allowanceAdjustmentCents(l.variance, 25, l.margin), 0);
  // Per line: +1,036.87 (at cost) −306.26 +218.76 +218.76 −2,654.83 −3,748.63 +164.98
  assert.strictEqual(total, -507035);
});

console.log(`\n${passed} passed`);
