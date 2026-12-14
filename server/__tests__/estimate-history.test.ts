/**
 * shared/estimateHistory.ts — what counts as a change, and the words the
 * History popover shows (frame 1c). Pure.
 *
 * Run with:  npx tsx server/__tests__/estimate-history.test.ts
 */
import assert from "node:assert/strict";
import { describeBatch, describeHistory, diffRow, historyIcon, type HistoryPayload } from "../../shared/estimateHistory";

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

const edit = (name: string, before: object, after: object): HistoryPayload => ({
  kind: "line_edit", changes: [{ id: "1", name, before: before as any, after: after as any }],
});

test("a re-derived price alone is not a change", () => {
  assert.equal(diffRow({ priceIncTax: 1, updatedAt: "a" }, { priceIncTax: 2, updatedAt: "b" }), null);
});
test("opening a group is not a change", () => {
  assert.equal(diffRow({ isCollapsed: false }, { isCollapsed: true }), null);
});
test("a typed change carries its derived columns with it", () => {
  const d = diffRow({ quantity: 1, priceIncTax: 10, name: "x" }, { quantity: 2, priceIncTax: 20, name: "x" })!;
  assert.deepEqual(d.before, { quantity: 1, priceIncTax: 10 });
  assert.deepEqual(d.after, { quantity: 2, priceIncTax: 20 });
});
test("dates compare by value", () => {
  assert.equal(diffRow({ name: "a", x: new Date(0) }, { name: "a", x: new Date(0).toISOString() }), null);
});

test("frame 1c labels", () => {
  assert.equal(describeHistory(edit("Carpet Supply & Install", { unitCostExTax: 85 }, { unitCostExTax: 90.91 })),
    'Rate $85.00 → $90.91 on "Carpet Supply & Install"');
  assert.equal(describeHistory(edit("Carpet", { markupPercent: 15 }, { markupPercent: 20 })), 'Markup 15% → 20% on "Carpet"');
  assert.equal(describeHistory(edit("Hot water system", { allowance: "None" }, { allowance: "Prime Cost" })),
    'Allowance – → PC on "Hot water system"');
  assert.equal(describeHistory({ kind: "add", groups: [{ id: "g", name: "Landscaping" }], lines: [] }), "Added group Landscaping");
  assert.equal(describeHistory({ kind: "delete", groups: [], lines: [{ id: "1", name: "Skirting boards" }], ungrouped: [], groupName: "Flooring" }),
    'Deleted line "Skirting boards" from Flooring');
});

test("an assembly line's components don't change the label", () => {
  const p: HistoryPayload = {
    kind: "line_edit",
    changes: [
      { id: "a", name: "Slab", before: { quantity: 2 }, after: { quantity: 3 } },
      { id: "c", name: "Mesh", parentId: "a", before: { quantity: 4 }, after: { quantity: 6 } },
    ],
  };
  assert.equal(describeHistory(p), 'Qty 2 → 3 on "Slab"');
});

test("a bulk change names the field once", () => {
  const p: HistoryPayload = {
    kind: "line_edit",
    changes: [1, 2, 3].map((i) => ({ id: String(i), name: `L${i}`, before: { markupPercent: 10 }, after: { markupPercent: 20 } })),
  };
  assert.equal(describeHistory(p), "Markup → 20% on 3 lines");
  assert.equal(historyIcon(p), "percent");
});

test("a batch of moves reads as one", () => {
  const mv = (name: string): HistoryPayload => ({
    kind: "move", itemType: "line", itemId: name, name, toName: "5.2 Fit-off",
    before: { parentId: null, position: null }, after: { parentId: "g", position: "a0" },
  });
  const entries = ["A", "B", "C"].map((n) => ({ label: describeHistory(mv(n)), kind: "move", payload: mv(n) }));
  assert.equal(describeBatch(entries), "Moved 3 items to 5.2 Fit-off");
});

test("a pasted block reads as lines added to its group", () => {
  const add = (name: string, group = "Flooring"): HistoryPayload => ({
    kind: "add", groups: [], lines: [{ id: name, name }], groupName: group,
  });
  const entries = ["A", "B", "C"].map((n) => ({ label: describeHistory(add(n)), kind: "add", payload: add(n) }));
  assert.equal(describeBatch(entries), "Added 3 lines to Flooring");
  const mixed = [add("A"), add("B", "Kitchen")].map((p) => ({ label: describeHistory(p), kind: "add", payload: p }));
  assert.equal(describeBatch(mixed), "Added 2 items");
});

test("builder margin", () => {
  assert.equal(describeHistory({ kind: "estimate_edit", before: { projectMarkupPercent: 20 }, after: { projectMarkupPercent: 25 } }),
    "Builder margin 20% → 25%");
});

console.log(`estimate history labels: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
