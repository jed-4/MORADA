/**
 * Estimate money in cents (shared/estimateMoney.ts) — estimates revamp PR 1.
 *
 * The two job fixtures are RECONSTRUCTED from the figures in the revamp brief,
 * not exported from prod: the carpet line is real (19 m² at $90.91, 20%), and
 * one 0%-markup line stands in for the rest of the job's cost. They pin the
 * header maths (margin, GST once, GP), not the line list.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/estimate-money.test.ts
 */
import assert from "node:assert/strict";
import {
  estimateMoneyCents,
  groupRollupCents,
  lineMoneyCents,
  showZeroMarkupHint,
  type MoneyLine,
} from "../../shared/estimateMoney";
import { computeEstimateSummary } from "../../shared/pricing";

let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

const line = (id: string, groupId: string | null, unitCostExTax: number, quantity: number, markupPercent = 0, extra: Partial<MoneyLine> = {}): MoneyLine =>
  ({ id, groupId, unitCostExTax, quantity, markupPercent, ...extra });

console.log("estimate money (cents)");

// ── 22 Boanyo Rev D ─────────────────────────────────────────────────────────
// Carpet: 19 m² shown as $90.91, 20% → $345.45 markup. Its stored rate is the
// one that produces the brief's $345.45 (1727.25 / 19); "$90.91" is display.
const carpetRate = 1727.25 / 19;
const boanyo: MoneyLine[] = [
  line("carpet", "flooring", carpetRate, 19, 20),
  line("rest", "other", 367_088.15 - 1727.25, 1, 0),
];

test("22 Boanyo Rev D header figures", () => {
  const m = estimateMoneyCents(boanyo, { projectMarkupPercent: 25, taxRate: 10 });
  assert.equal(m.costCents, 36_708_815);
  assert.equal(m.lineMarkupCents, 34_545);
  assert.equal(m.costPlusMarkupCents, 36_743_360);
  assert.equal(m.builderMarginCents, 9_185_840);
  assert.equal(m.exGstCents, 45_929_200);
  assert.equal(m.gstCents, 4_592_920);
  assert.equal(m.totalCents, 50_522_120);
  assert.equal(m.gpCents, 9_220_385);
  assert.equal(m.gpPercent, 20.1);
  assert.equal(m.showBuilderMargin, true);
});

// ── 7 Emperor: GST once on the total, never summed per line ─────────────────
// Three lines whose per-line GST rounds up (x.xx5 each) — summing the line GST
// gives $8,454.53; GST on the Ex GST total gives $8,454.51.
test("7 Emperor GST is computed once ($8,454.51, not $8,454.53)", () => {
  const items: MoneyLine[] = [
    line("a", "g", 0.05, 1), // GST 0.005 → line rounds to 0.01
    line("b", "g", 0.05, 1),
    line("c", "g", 0.05, 1),
    line("d", "g", 84_544.95, 1), // GST 8,454.495 → 8,454.50
  ];
  const m = estimateMoneyCents(items, { projectMarkupPercent: 0, taxRate: 10 });
  const perLineGst = items.reduce((s, it) => s + lineMoneyCents(it, 10).gstCents, 0);
  assert.equal(perLineGst, 845_453, "fixture should reproduce the per-line bug figure");
  assert.equal(m.exGstCents, 8_454_510);
  assert.equal(m.gstCents, 845_451);
});

// ── Group total == sum of its Amount column, markup included ────────────────
test("group header total equals the Amount column (Flooring $13,370.90)", () => {
  const items: MoneyLine[] = [
    line("carpet", "flooring", carpetRate, 19, 20), // 2,072.70
    line("oak", "flooring", 118, 62),               // 7,316.00
    line("underlay", "flooring", 28.5, 62),         // 1,767.00
    line("skirting", "flooring", 2215.2, 1),        // 2,215.20
  ];
  const groups = [{ id: "flooring", parentGroupId: null }];
  const g = groupRollupCents(items, groups, 10).get("flooring")!;
  const amountColumn = items.reduce((s, it) => s + lineMoneyCents(it, 10).amountCents, 0);
  assert.equal(g.amountCents, amountColumn);
  assert.equal(g.amountCents, 1_337_090);
  assert.equal(g.costCents + g.markupCents, g.amountCents);
  assert.equal(g.markupCents, 34_545);
});

test("totals roll up through three levels and match the summary", () => {
  const groups = [
    { id: "plumbing", parentGroupId: null },
    { id: "fitoff", parentGroupId: "plumbing" },
    { id: "ensuite", parentGroupId: "fitoff" },
  ];
  const items: MoneyLine[] = [
    line("p1", "plumbing", 100, 1, 10),
    line("f1", "fitoff", 200, 2, 0),
    line("e1", "ensuite", 50, 3, 15),
  ];
  const r = groupRollupCents(items, groups, 10);
  assert.equal(r.get("ensuite")!.amountCents, 17_250);
  assert.equal(r.get("fitoff")!.amountCents, 40_000 + 17_250);
  assert.equal(r.get("plumbing")!.amountCents, 11_000 + 40_000 + 17_250);
  const s = estimateMoneyCents(items, { projectMarkupPercent: 0, taxRate: 10 });
  assert.equal(r.get("plumbing")!.amountCents, s.costPlusMarkupCents);
});

test("a parent loop does not hang and counts nothing twice", () => {
  const groups = [{ id: "a", parentGroupId: "b" }, { id: "b", parentGroupId: "a" }];
  const r = groupRollupCents([line("x", "a", 10, 1)], groups, 10);
  assert.ok(r.get("a")!.amountCents <= 1000);
});

test("waste and markup compound: cost × (1 + waste) × (1 + markup)", () => {
  // 10 m² × $50 = 500; +10% waste = 550; +20% markup = 660.
  const l = lineMoneyCents({ unitCostExTax: 50, quantity: 10, wastagePercent: 10, markupPercent: 20 }, 10);
  assert.equal(l.costCents, 55_000);
  assert.equal(l.markupCents, 11_000);
  assert.equal(l.amountCents, 66_000);
});

test("builder margin step is hidden when it is 0", () => {
  const m = estimateMoneyCents([line("a", "g", 100, 1)], { projectMarkupPercent: 0, taxRate: 10 });
  assert.equal(m.showBuilderMargin, false);
  assert.equal(m.builderMarginCents, 0);
  assert.equal(m.exGstCents, 10_000);
});

test("flat PC/PS allowance counts at its cached amount, no markup", () => {
  const l = lineMoneyCents({ unitCostExTax: 0, quantity: 1, priceIncTax: 1100, taxAmount: 100, markupPercent: 20 }, 10);
  assert.equal(l.amountCents, 100_000);
  assert.equal(l.markupCents, 0);
  assert.equal(l.priced, false);
});

test("allPricedLinesZeroMarkup flags a group with no line markup", () => {
  const groups = [{ id: "a", parentGroupId: null }, { id: "b", parentGroupId: null }];
  const r = groupRollupCents([line("x", "a", 10, 1, 0), line("y", "b", 10, 1, 12)], groups, 10);
  assert.equal(r.get("a")!.allPricedLinesZeroMarkup, true);
  assert.equal(r.get("b")!.allPricedLinesZeroMarkup, false);
});

test("summary adds in cents: many 0.1-dollar lines total exactly", () => {
  const items = Array.from({ length: 1000 }, (_, i) => line(`l${i}`, "g", 0.1, 1));
  const s = computeEstimateSummary(items, { projectMarkupPercent: 0, taxRate: 10 });
  assert.equal(s.builderCostTotal, 100);
  assert.equal(s.total, 110);
});

test("amber hint only when the builder margin is 0 too", () => {
  const groups = [{ id: "a", parentGroupId: null }];
  const g = groupRollupCents([line("x", "a", 10, 1, 0)], groups, 10).get("a");
  assert.equal(showZeroMarkupHint(g, 0), true);
  assert.equal(showZeroMarkupHint(g, null), true);
  assert.equal(showZeroMarkupHint(g, 25), false);
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
