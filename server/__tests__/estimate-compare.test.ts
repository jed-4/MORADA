/**
 * Revision compare (§4.4): matching, line diffs, group totals, KPIs. Run with:
 *   npx tsx server/__tests__/estimate-compare.test.ts
 */
import assert from "node:assert/strict";
import { compareEstimates, comparisonCsv, describeLineChange, signedCents, signedPercentOf, type CompareSide } from "@shared/estimateCompare";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const L = (id: string, name: string, groupId: string | null, rate: number, qty = 1, extra: Record<string, unknown> = {}) =>
  ({ id, name, groupId, quantity: qty, unitCostExTax: rate, markupPercent: 0, wastagePercent: 0, position: id, ...extra });

// Rev C: Plumbing (rough-in sub-group), Framing, Electrical; one ungrouped line.
const revC: CompareSide = {
  projectMarkupPercent: 25,
  taxRate: 10,
  groups: [
    { id: "f", name: "Framing", parentGroupId: null, position: "a" },
    { id: "p", name: "Plumbing", parentGroupId: null, position: "b" },
    { id: "pr", name: "Rough-in", parentGroupId: "p", position: "a" },
    { id: "e", name: "Electrical", parentGroupId: null, position: "c" },
  ],
  lines: [
    L("c1", "Wall frames", "f", 44180.5),
    L("c2", "Gas storage hot water unit 170L", "p", 3180),
    L("c3", "Drainage rough-in", "pr", 5550),
    L("c4", "Tapware set", "p", 2112.5, 1, { allowance: "Prime Cost" }),
    L("c5", "Spa bath", "p", 1000),
    L("c6", "Switchboard", "e", 30890),
    L("c7", "Site clean", null, 500),
  ],
};
// Rev D: framing up, plumbing changes, electrical same, new Flooring group.
const revD: CompareSide = {
  projectMarkupPercent: 25,
  taxRate: 10,
  groups: [
    { id: "F", name: "Framing", parentGroupId: null, position: "a" },
    { id: "P", name: "Plumbing", parentGroupId: null, position: "b" },
    { id: "PR", name: "Rough-in", parentGroupId: "P", position: "a" },
    { id: "E", name: "Electrical", parentGroupId: null, position: "c" },
    { id: "FL", name: "Flooring", parentGroupId: null, position: "d" },
  ],
  lines: [
    L("d1", "Wall frames", "F", 46920.5),
    L("d2", "Hot water system — heat pump", "P", 7360, 1, { allowance: "Prime Cost" }),
    L("d3", "Drainage rough-in", "PR", 6200),
    L("d4", "Tapware set", "P", 2107.5, 1, { allowance: "Provisional Sum" }),
    L("d6", "Switchboard", "E", 30890),
    L("d8", "Carpet", "FL", 90.91, 19, { markupPercent: 20 }),
    L("d7", "Site clean", null, 500),
  ],
};

const c = compareEstimates(revC, revD);
const g = (name: string) => c.groups.find((x) => x.name === name)!;

test("groups in the new revision's order, Other items last, numbered", () => {
  assert.deepEqual(c.groups.map((x) => `${x.number} ${x.name}`), ["1 Framing", "2 Plumbing", "3 Electrical", "4 Flooring", "— Other items"]);
});

test("group totals and changes", () => {
  assert.deepEqual([g("Framing").oldCents, g("Framing").newCents, g("Framing").changeCents], [4418050, 4692050, 274000]);
  assert.equal(g("Plumbing").oldCents, 318000 + 555000 + 211250 + 100000);
  assert.equal(g("Plumbing").newCents, 736000 + 620000 + 210750);
  assert.equal(g("Electrical").status, "same");
  assert.equal(g("Flooring").status, "added");
  assert.equal(g("Flooring").oldCents, null);
  assert.equal(g("Other items").status, "same");
});

test("line rows: added / removed / changed, removed placed where it was", () => {
  const rows = g("Plumbing").lines.map((r) => `${r.status}:${r.name}`);
  assert.deepEqual(rows, [
    "removed:Gas storage hot water unit 170L", // was first in Rev C
    "added:Hot water system — heat pump",
    "changed:Tapware set",
    "removed:Spa bath",
    "changed:Drainage rough-in",
  ]);
});

test("change details say what moved", () => {
  const rows = g("Plumbing").lines;
  assert.equal(rows.find((r) => r.name === "Drainage rough-in")!.detail, "rate $5,550.00 → $6,200.00");
  assert.equal(rows.find((r) => r.name === "Drainage rough-in")!.path, "Rough-in");
  assert.equal(rows.find((r) => r.name === "Tapware set")!.detail, "rate $2,112.50 → $2,107.50 · allowance PC → PS");
  assert.equal(rows.find((r) => r.name.startsWith("Hot water"))!.detail, "new · PC");
  assert.equal(rows.find((r) => r.name === "Spa bath")!.changeCents, -100000);
});

test("line counts", () => {
  assert.deepEqual(c.lines, { oldCount: 7, newCount: 7, added: 2, removed: 2, changed: 3 });
});

test("group rows + builder margin row = Ex GST, both sides", () => {
  for (const side of ["old", "new"] as const) {
    const groupsSum = c.groups.reduce((s, x) => s + ((side === "old" ? x.oldCents : x.newCents) ?? 0), 0);
    const m = side === "old" ? c.oldMoney : c.newMoney;
    const margin = side === "old" ? c.margin.oldCents : c.margin.newCents;
    assert.equal(groupsSum, m.costPlusMarkupCents, `${side} groups = cost + markup`);
    assert.equal(groupsSum + margin, m.exGstCents, `${side} groups + margin = Ex GST`);
  }
});

test("an assembly line is the sum of its sub-items; a sub-item change shows on the parent", () => {
  const base = (childRate: number): CompareSide => ({
    projectMarkupPercent: 0, taxRate: 10,
    groups: [{ id: "g", name: "Slab", parentGroupId: null }],
    lines: [
      L("p", "Slab pour", "g", 0, 1, { priceIncTax: 0 }),
      L("k1", "Concrete", "g", childRate, 10, { parentItemId: "p" }),
      L("k2", "Mesh", "g", 9.4, 100, { parentItemId: "p" }),
    ],
  });
  const r = compareEstimates(base(285), base(290));
  const row = r.groups[0].lines[0];
  assert.equal(r.groups[0].lines.length, 1, "sub-items aren't separate rows");
  assert.deepEqual([row.oldCents, row.newCents, row.status, row.detail], [285000 + 94000, 290000 + 94000, "changed", "sub-items changed"]);
});

test("duplicate names pair off in order; a renamed line is removed + added", () => {
  const side = (names: string[]): CompareSide => ({
    projectMarkupPercent: 0, taxRate: 10,
    groups: [{ id: "g", name: "Fit-off", parentGroupId: null }],
    lines: names.map((n, i) => L(`l${i}`, n, "g", 100 + i)),
  });
  const r = compareEstimates(side(["Tap", "Tap", "Basin"]), side(["Tap", "Tap", "Vanity basin"]));
  assert.deepEqual(r.groups[0].lines.map((x) => `${x.status}:${x.name}`), ["same:Tap", "same:Tap", "removed:Basin", "added:Vanity basin"]);
});

test("group names match case- and space-insensitively", () => {
  const a: CompareSide = { projectMarkupPercent: 0, taxRate: 10, groups: [{ id: "a", name: "Kitchen  & Joinery", parentGroupId: null }], lines: [L("x", "Bench", "a", 10)] };
  const b: CompareSide = { projectMarkupPercent: 0, taxRate: 10, groups: [{ id: "b", name: "kitchen & joinery", parentGroupId: null }], lines: [L("y", "bench", "b", 10)] };
  const r = compareEstimates(a, b);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].status, "same");
});

test("field change words", () => {
  const a = L("a", "x", "g", 10, 2, { wastagePercent: 0, markupPercent: null, unitType: "m2" }) as any;
  const b = L("b", "x", "g", 10, 3, { wastagePercent: 5, markupPercent: 15, unitType: "m3" }) as any;
  assert.deepEqual(describeLineChange(a, b), ["qty 2 → 3", "unit m2 → m3", "waste 0% → 5%", "markup default → 15%"]);
});

test("signed money and percent", () => {
  assert.equal(signedCents(1844270), "+$18,442.70");
  assert.equal(signedCents(-500), "−$5.00");
  assert.equal(signedCents(0), "±$0.00");
  assert.equal(signedPercentOf(1844270, 48677850), "+3.8%");
  assert.equal(signedPercentOf(5, 0), null);
});

test("CSV export: changed lines only, with totals", () => {
  const csv = comparisonCsv(c, "Rev C", "Rev D").split("\n");
  assert.equal(csv[0], "Group,Line,Change type,Rev C,Rev D,Change,What changed");
  assert.ok(csv.includes("Plumbing,Rough-in › Drainage rough-in,changed,5550.00,6200.00,650.00,rate $5,550.00 → $6,200.00".replace("rate $5,550.00 → $6,200.00", '"rate $5,550.00 → $6,200.00"')));
  assert.ok(!csv.some((r) => r.startsWith("Electrical,Switchboard")), "unchanged lines left out");
  assert.ok(csv[csv.length - 1].startsWith("Total inc GST,"));
});

console.log(`estimate compare: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
