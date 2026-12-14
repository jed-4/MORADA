/**
 * Phone viewer (§4.5): group totals, line cards, Other items. Run with:
 *   npx tsx client/src/components/estimates/__tests__/phone-view.test.ts
 */
import assert from "node:assert/strict";
import { buildPhoneGroups } from "../phoneViewModel";
import { estimateMoneyCents } from "@shared/estimateMoney";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const groups = [
  { id: "fl", name: "Flooring", parentGroupId: null, position: "b" },
  { id: "pr", name: "Preliminaries", parentGroupId: null, position: "a" },
  { id: "fx", name: "Fit-off", parentGroupId: "fl", position: "a" },
];
const lines = [
  { id: "c", name: "Carpet Supply & Install", groupId: "fl", position: "a", quantity: 19, unitType: "m2", unitCostExTax: 90.91, markupPercent: 20, allowance: "Prime Cost" },
  { id: "o", name: "Engineered oak floating floor", groupId: "fl", position: "b", quantity: 62, unitType: "m2", unitCostExTax: 118 },
  { id: "s", name: "Skirting", groupId: "fx", position: "a", quantity: 1, unitType: "each", unitCostExTax: 2215.15 },
  { id: "p", name: "Site setup", groupId: "pr", position: "a", quantity: 1, unitCostExTax: 0, priceIncTax: 1100, taxAmount: 100, allowance: "Provisional Sum" },
  { id: "a", name: "Slab", groupId: "pr", position: "b", quantity: 1, unitCostExTax: 0, priceIncTax: 0 },
  { id: "a1", name: "Concrete", groupId: "pr", parentItemId: "a", quantity: 10, unitCostExTax: 285 },
  { id: "a2", name: "Mesh", groupId: "pr", parentItemId: "a", quantity: 100, unitCostExTax: 9.4, wastagePercent: 10 },
  { id: "u", name: "Skip bin", groupId: null, position: "a", quantity: 2, unitCostExTax: 450 },
];
const out = buildPhoneGroups(groups, lines, 10);

test("groups in tree order, numbered, Other items last", () => {
  assert.deepEqual(out.map((g) => `${g.number} ${g.name} (${g.itemCount})`), ["1 Preliminaries (2)", "2 Flooring (3)", "— Other items (1)"]);
});

test("line card details", () => {
  const fl = out[1].lines;
  assert.equal(fl[0].detail, "19 m² × $90.91 · 20% markup");
  assert.equal(fl[0].tag, "PC");
  assert.equal(fl[0].cents, 207275);
  assert.equal(fl[1].detail, "62 m² × $118.00");
  assert.equal(fl[2].path, "Fit-off");
  const pr = out[0].lines;
  assert.equal(pr[0].detail, "Fixed amount");
  assert.equal(pr[0].tag, "PS");
  assert.equal(pr[0].cents, 100000);
  assert.equal(pr[1].detail, "Sum of 2 sub-items");
  assert.equal(pr[1].cents, 285000 + 103400);
});

test("group totals add up to the summary's cost + markup", () => {
  const sum = out.reduce((s, g) => s + g.cents, 0);
  const m = estimateMoneyCents(lines as any, { projectMarkupPercent: 0, taxRate: 10 });
  assert.equal(sum, m.costPlusMarkupCents);
});

test("empty estimate", () => {
  assert.deepEqual(buildPhoneGroups([], [], 10), []);
});

console.log(`phone view: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
