/**
 * Hidden margin on allowances (shared/hiddenMargin.ts).
 *
 * The client split moves; the estimate's total never does.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/hidden-margin.test.ts
 */

process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import { computeEstimateSummary } from "../../shared/pricing";
import { dollarsToCents } from "../../shared/money";
import {
  allocateCents,
  computeClientLineValues,
  lineHidesMargin,
  type HiddenMarginGroupInput,
  type HiddenMarginItemInput,
} from "../../shared/hiddenMargin";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

console.log("\nhidden-margin");

const line = (id: string, groupId: string, unitCostExTax: number, extra: Partial<HiddenMarginItemInput> = {}) =>
  ({ id, groupId, unitCostExTax, quantity: 1, markupPercent: 0, allowance: "None", ...extra }) as HiddenMarginItemInput;

// 8 Lutana: Kitchen PS at cost $36,363.64 ex GST, builder's margin 25%.
const groups: HiddenMarginGroupInput[] = [
  { id: "prelims" },
  { id: "structure" },
  { id: "kitchen" },
  { id: "finishes" },
];
const items: HiddenMarginItemInput[] = [
  line("p1", "prelims", 18_250.37),
  line("s1", "structure", 96_412.18),
  line("s2", "structure", 41_007.09, { markupPercent: 10 }),
  line("k1", "kitchen", 36_363.64, { allowance: "Provisional Sum" }),
  line("f1", "finishes", 22_731.5),
];
const opts = { projectMarkupPercent: 25, taxRate: 10, hideAllowanceMargin: true };

const sumBy = (r: ReturnType<typeof computeClientLineValues>, ids: string[], k: "incTaxCents" | "exTaxCents") =>
  ids.reduce((s, id) => s + r.lines.get(id)![k], 0);

// The spec quotes the kitchen's sell as $50,000.01 (36,363.64 × 1.25 × 1.1 =
// 50,000.005). Morada's per-line client figure applies the margin to the
// rounded inc-GST line ($40,000.00 × 1.25), so the line reads $50,000.00. The
// estimate TOTAL is unaffected either way — it comes from computeEstimateSummary.
check("8 Lutana: kitchen shows $40,000.00 inc GST; internal sell stays $50,000.00", () => {
  const r = computeClientLineValues(items, groups, opts);
  assert.ok(r.active);
  const k = r.lines.get("k1")!;
  assert.strictEqual(k.incTaxCents, 4_000_000);
  assert.strictEqual(k.trueIncTaxCents, 5_000_000);
  assert.strictEqual(k.hidesMargin, true);
});

check("8 Lutana: $10,000 inc GST moves onto the other groups, total unchanged to the cent", () => {
  const r = computeClientLineValues(items, groups, opts);
  const summary = computeEstimateSummary(items, { projectMarkupPercent: 25, taxRate: 10 });
  const all = items.map((i) => i.id);
  assert.strictEqual(sumBy(r, all, "incTaxCents"), dollarsToCents(summary.total));
  assert.strictEqual(sumBy(r, all, "exTaxCents"), dollarsToCents(summary.totalExTax));
  // Margin moved = kitchen true − kitchen shown: exactly $10,000.00 inc GST.
  assert.strictEqual(r.movedIncTaxCents, 1_000_000);
  const others = ["p1", "s1", "s2", "f1"];
  const gained = others.reduce((s, id) => s + r.lines.get(id)!.redistributedIncTaxCents, 0);
  // Everything the kitchen lost, the others gained, plus/minus summary rounding.
  assert.ok(Math.abs(gained - r.movedIncTaxCents) <= items.length, `gained ${gained}`);
  // Pro rata by sell: structure (largest) gains the most.
  const s = r.lines.get("s1")!.redistributedIncTaxCents;
  assert.ok(s > r.lines.get("p1")!.redistributedIncTaxCents);
});

check("the margin can't be backed out: kitchen group == its Allowances-table figure", () => {
  const r = computeClientLineValues(items, groups, opts);
  assert.strictEqual(r.lines.get("k1")!.incTaxCents, 4_000_000);
  assert.strictEqual(r.lines.get("k1")!.exTaxCents, 3_636_364);
});

check("switch off = identity: client values are the true values", () => {
  const r = computeClientLineValues(items, groups, { ...opts, hideAllowanceMargin: false });
  assert.strictEqual(r.active, false);
  assert.strictEqual(r.inactiveReason, "off");
  for (const v of Array.from(r.lines.values())) assert.strictEqual(v.incTaxCents, v.trueIncTaxCents);
});

check("per-line override: hideMargin false on a PS keeps its margin; true on a normal line hides it", () => {
  assert.strictEqual(lineHidesMargin({ allowance: "Prime Cost", hideMargin: null }), true);
  assert.strictEqual(lineHidesMargin({ allowance: "Provisional Sum", hideMargin: false }), false);
  assert.strictEqual(lineHidesMargin({ allowance: "None", hideMargin: true }), true);
  assert.strictEqual(lineHidesMargin({ allowance: "None", hideMargin: null }), false);
  const r = computeClientLineValues(
    items.map((i) => (i.id === "k1" ? { ...i, hideMargin: false } : i)),
    groups,
    opts,
  );
  assert.strictEqual(r.inactiveReason, "nothing-to-hide");
});

check("selected groups: an opted-out group gets none of the margin", () => {
  const r = computeClientLineValues(
    items,
    groups.map((g) => (g.id === "prelims" ? { ...g, receivesMargin: false } : g)),
    opts,
  );
  assert.strictEqual(r.lines.get("p1")!.redistributedIncTaxCents, 0);
  const all = items.map((i) => i.id);
  const summary = computeEstimateSummary(items, { projectMarkupPercent: 25, taxRate: 10 });
  assert.strictEqual(sumBy(r, all, "incTaxCents"), dollarsToCents(summary.total));
});

check("opting out a parent opts out its sub-groups; hidden groups receive nothing", () => {
  const nested: HiddenMarginGroupInput[] = [
    ...groups,
    { id: "struct-sub", parentGroupId: "structure" },
    { id: "secret", proposalVisible: false },
  ];
  const its = [...items, line("ss1", "struct-sub", 5_000), line("x1", "secret", 9_000)];
  const r = computeClientLineValues(
    its,
    nested.map((g) => (g.id === "structure" ? { ...g, receivesMargin: false } : g)),
    opts,
  );
  assert.strictEqual(r.lines.get("ss1")!.redistributedIncTaxCents, 0);
  assert.strictEqual(r.lines.get("x1")!.redistributedIncTaxCents, 0);
});

check("no receiving lines: falls back to the true split rather than losing the margin", () => {
  const r = computeClientLineValues(
    items,
    groups.map((g) => ({ ...g, receivesMargin: g.id === "kitchen" })),
    opts,
  );
  assert.strictEqual(r.active, false);
  assert.strictEqual(r.inactiveReason, "no-receiving-lines");
});

check("rounding: receiving groups land on whole dollars; the largest takes the cents; total ties", () => {
  const r = computeClientLineValues(items, groups, { ...opts, roundRedistributedGroups: true });
  const byGroup = new Map<string, number>();
  for (const it of items) byGroup.set(it.groupId!, (byGroup.get(it.groupId!) ?? 0) + r.lines.get(it.id)!.incTaxCents);
  const summary = computeEstimateSummary(items, { projectMarkupPercent: 25, taxRate: 10 });
  const total = Array.from(byGroup.values()).reduce((a, b) => a + b, 0);
  assert.strictEqual(total, dollarsToCents(summary.total));
  assert.strictEqual(byGroup.get("prelims")! % 100, 0);
  assert.strictEqual(byGroup.get("finishes")! % 100, 0);
  // Structure is the largest receiving group: it absorbs the leftover cents.
  assert.strictEqual(byGroup.get("kitchen"), 4_000_000);
});

check("a fixed-price PC allowance (unit cost 0) hides its margin too", () => {
  const its = [
    line("a", "prelims", 10_000),
    { id: "pc", groupId: "kitchen", unitCostExTax: 0, quantity: 1, priceIncTax: 11_000, taxAmount: 1_000, allowance: "Prime Cost" } as HiddenMarginItemInput,
  ];
  const r = computeClientLineValues(its, groups, opts);
  assert.strictEqual(r.lines.get("pc")!.incTaxCents, 1_100_000);
  const summary = computeEstimateSummary(its, { projectMarkupPercent: 25, taxRate: 10 });
  assert.strictEqual(r.lines.get("a")!.incTaxCents, dollarsToCents(summary.total) - 1_100_000);
});

check("allocateCents never creates or loses a cent", () => {
  for (const [amt, ws] of [[100, [1, 1, 1]], [1_000_001, [3, 7, 11, 13]], [-7, [2, 5]], [5, [0.1, 0.2]]] as const) {
    const out = allocateCents(amt, [...ws]);
    assert.strictEqual(out.reduce((s, c) => s + c, 0), amt);
  }
});

console.log(`\n  ${passed} passed\n`);
