/**
 * Estimate tree moves (shared/estimateTree.ts) — estimates revamp PR 2.
 * Pure: no DB. The endpoint's one-row write and rollback are covered by
 * estimate-tree-move.db.test.ts against the dev database.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/estimate-tree.test.ts
 */
import assert from "node:assert/strict";
import {
  applyMove,
  compareTreeRows,
  containerSiblings,
  groupDepth,
  isValidPosition,
  keysFor,
  materialisePositions,
  MAX_GROUP_DEPTH,
  outlineNumbers,
  resolveDrop,
  nudgeMove,
  indentMove,
  outdentMove,
  positionAtIndex,
  subtreeHeight,
  validateMove,
  withDerivedOrder,
  groupContainer,
  lineContainer,
  type TreeGroup,
  type TreeLine,
} from "../../shared/estimateTree";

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

const [k0, k1, k2, k3] = keysFor(4);
// Plumbing ─ Rough-in
//          └ Fit-off ─ Ensuite
// Framing
// Flooring
const groups: TreeGroup[] = [
  { id: "plumbing", parentGroupId: null, position: k0 },
  { id: "framing", parentGroupId: null, position: k1 },
  { id: "flooring", parentGroupId: null, position: k2 },
  { id: "roughin", parentGroupId: "plumbing", position: k0 },
  { id: "fitoff", parentGroupId: "plumbing", position: k1 },
  { id: "ensuite", parentGroupId: "fitoff", position: k0 },
];
const lines: TreeLine[] = [
  { id: "a", groupId: "flooring", position: k0 },
  { id: "b", groupId: "flooring", position: k1 },
  { id: "c", groupId: "flooring", position: k2 },
  { id: "a-sub", groupId: "flooring", parentItemId: "a", position: k0 },
  { id: "toilet", groupId: "ensuite", position: k0 },
];
const tree = { groups, lines };

const order = (rows: Array<TreeGroup | TreeLine>, parent: string | null, type: "group" | "line") =>
  containerSiblings(rows, type, parent).map((r) => r.id);

console.log("estimate tree");

test("depth and subtree height", () => {
  assert.equal(groupDepth(groups, "plumbing"), 1);
  assert.equal(groupDepth(groups, "ensuite"), 3);
  assert.equal(subtreeHeight(groups, "plumbing"), 3);
  assert.equal(subtreeHeight(groups, "flooring"), 1);
});

test("drop ABOVE: Flooring above Framing", () => {
  const siblings = containerSiblings(groups, "group", null, "flooring");
  const pos = positionAtIndex(siblings, siblings.findIndex((g) => g.id === "framing"));
  const r = applyMove(tree, { itemId: "flooring", itemType: "group", newParentId: null, newPosition: pos });
  assert.deepEqual(order(r.groups, null, "group"), ["plumbing", "flooring", "framing"]);
});

test("drop BELOW: line a below c", () => {
  const siblings = containerSiblings(lines, "line", "flooring", "a");
  const pos = positionAtIndex(siblings, siblings.findIndex((l) => l.id === "c") + 1);
  const r = applyMove(tree, { itemId: "a", itemType: "line", newParentId: "flooring", newPosition: pos });
  assert.deepEqual(order(r.lines, "flooring", "line"), ["b", "c", "a"]);
});

test("drop INSIDE: Framing into Plumbing, carries no extra rows", () => {
  assert.deepEqual(validateMove(tree, { itemId: "framing", itemType: "group", newParentId: "plumbing" }), { ok: true });
  const siblings = containerSiblings(groups, "group", "plumbing", "framing");
  const r = applyMove(tree, { itemId: "framing", itemType: "group", newParentId: "plumbing", newPosition: positionAtIndex(siblings, siblings.length) });
  assert.deepEqual(order(r.groups, "plumbing", "group"), ["roughin", "fitoff", "framing"]);
  // Only the moved row changed.
  const changed = r.groups.filter((g) => {
    const before = groups.find((x) => x.id === g.id)!;
    return before.parentGroupId !== g.parentGroupId || before.position !== g.position;
  });
  assert.deepEqual(changed.map((g) => g.id), ["framing"]);
});

test("a moved line takes its sub-items' groupId with it", () => {
  const r = applyMove(tree, { itemId: "a", itemType: "line", newParentId: "ensuite", newPosition: k1 });
  assert.equal(r.lines.find((l) => l.id === "a-sub")!.groupId, "ensuite");
});

test(`depth limit ${MAX_GROUP_DEPTH}: Plumbing (3 levels) cannot go under Framing`, () => {
  const v = validateMove(tree, { itemId: "plumbing", itemType: "group", newParentId: "framing" });
  assert.equal(v.ok, false);
  assert.equal((v as any).error, "depth");
});

test("depth limit: a leaf can go under a level-2 group, not a level-3 one", () => {
  assert.equal(validateMove(tree, { itemId: "flooring", itemType: "group", newParentId: "fitoff" }).ok, true);
  assert.equal((validateMove(tree, { itemId: "flooring", itemType: "group", newParentId: "ensuite" }) as any).error, "depth");
});

test("cycle rejected: Plumbing into its own Ensuite, and into itself", () => {
  assert.equal((validateMove(tree, { itemId: "plumbing", itemType: "group", newParentId: "ensuite" }) as any).error, "cycle");
  assert.equal((validateMove(tree, { itemId: "plumbing", itemType: "group", newParentId: "plumbing" }) as any).error, "cycle");
});

test("sub-items can't move on their own; unknown parent refused; bad key refused", () => {
  assert.equal((validateMove(tree, { itemId: "a-sub", itemType: "line", newParentId: "framing" }) as any).error, "sub_item");
  assert.equal((validateMove(tree, { itemId: "a", itemType: "line", newParentId: "nope" }) as any).error, "bad_parent");
  assert.equal((validateMove(tree, { itemId: "a", itemType: "line", newParentId: null, newPosition: "!!" }) as any).error, "bad_position");
  assert.equal(isValidPosition(k1), true);
});

test("rows without a key sort after keyed ones, by legacy order", () => {
  const rows = [
    { id: "x", position: null, order: 5 },
    { id: "y", position: k1, order: 0 },
    { id: "z", position: null, order: 2 },
    { id: "w", position: k0, order: 9 },
  ];
  assert.deepEqual([...rows].sort(compareTreeRows).map((r) => r.id), ["w", "y", "z", "x"]);
  const fill = materialisePositions([...rows].sort(compareTreeRows));
  assert.deepEqual(fill.map((f) => f.id), ["z", "x"]);
  assert.ok(fill[0].position > k1 && fill[1].position > fill[0].position);
});

test("legacy `order` is derived from position, per container", () => {
  const derived = withDerivedOrder(groups, groupContainer);
  const o = (id: string) => derived.find((g) => g.id === id)!.order;
  assert.deepEqual([o("plumbing"), o("framing"), o("flooring"), o("roughin"), o("fitoff"), o("ensuite")], [0, 1, 2, 0, 1, 0]);
  const dl = withDerivedOrder(lines, lineContainer);
  assert.equal(dl.find((l) => l.id === "a-sub")!.order, 0);
  assert.equal(dl.find((l) => l.id === "c")!.order, 2);
});

test("100 moves into the same gap keep keys valid and ordered", () => {
  let lo = k0;
  const hi = k1;
  for (let i = 0; i < 100; i++) {
    const k = positionAtIndex([{ position: lo }, { position: hi }], 1);
    assert.ok(lo < k && k < hi && isValidPosition(k));
    lo = k;
  }
});

test("outline numbers 1 / 1.2 / 1.2.1", () => {
  const n = outlineNumbers(groups);
  assert.equal(n.get("plumbing"), "1");
  assert.equal(n.get("fitoff"), "1.2");
  assert.equal(n.get("ensuite"), "1.2.1");
  assert.equal(n.get("flooring"), "3");
});

test("resolveDrop: line below a line, line onto a group, group onto a line refused", () => {
  const m1 = resolveDrop(tree, { id: "a", type: "line" }, { id: "c", type: "line" }, "below")!;
  assert.deepEqual(order(applyMove(tree, m1).lines, "flooring", "line"), ["b", "c", "a"]);
  const m2 = resolveDrop(tree, { id: "a", type: "line" }, { id: "framing", type: "group" }, "above")!;
  assert.equal(m2.newParentId, "framing");
  assert.equal(resolveDrop(tree, { id: "framing", type: "group" }, { id: "a", type: "line" }, "above"), null);
  assert.equal(resolveDrop(tree, { id: "plumbing", type: "group" }, { id: "ensuite", type: "group" }, "inside"), null);
});

test("Alt+↑/↓ nudges within the container, stops at the edges", () => {
  const up = nudgeMove(tree, { id: "framing", type: "group" }, "up")!;
  assert.deepEqual(order(applyMove(tree, up).groups, null, "group"), ["framing", "plumbing", "flooring"]);
  assert.equal(nudgeMove(tree, { id: "plumbing", type: "group" }, "up"), null);
  assert.equal(nudgeMove(tree, { id: "c", type: "line" }, "down"), null);
});

test("Tab indents a group under the one above; Shift+Tab outdents", () => {
  const ind = indentMove(tree, { id: "framing", type: "group" })!;
  assert.equal(ind.newParentId, "plumbing");
  assert.equal(indentMove(tree, { id: "plumbing", type: "group" }), null, "nothing above");
  assert.equal(indentMove(tree, { id: "a", type: "line" }), null, "lines don't indent");
  const out = outdentMove(tree, { id: "ensuite", type: "group" })!;
  const after = applyMove(tree, out);
  assert.deepEqual(order(after.groups, "plumbing", "group"), ["roughin", "fitoff", "ensuite"]);
  const outLine = outdentMove(tree, { id: "a", type: "line" })!;
  assert.equal(outLine.newParentId, null);
  assert.equal(outdentMove(tree, { id: "plumbing", type: "group" }), null, "already top level");
});

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
