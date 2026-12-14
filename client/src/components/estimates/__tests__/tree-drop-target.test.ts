/**
 * Where a drag on the estimate grid lands (treeDropTarget). Run with:
 *   npx tsx client/src/components/estimates/__tests__/tree-drop-target.test.ts
 */
import assert from "node:assert/strict";
import { pickTreeDrop, type MeasuredRow } from "../treeDropTarget";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

// Screen, 40px rows:
//   0  Plumbing (group, depth 0)            card to 200
//   40   L1 (line in Plumbing)
//   80   Rough-in (group, depth 1)          card to 160
//   120    L2 (line in Rough-in)
//   160  [Plumbing card padding to 200]
//   200 Electrical (group, depth 0, collapsed) card to 240
const row = (r: Partial<MeasuredRow> & Pick<MeasuredRow, "id" | "type" | "top" | "depth">): MeasuredRow => ({
  bottom: r.top + 40, left: 0, right: 1000, parentId: null, ...r,
});
const rows: MeasuredRow[] = [
  row({ id: "plumbing", type: "group", top: 0, depth: 0, cardBottom: 200 }),
  row({ id: "L1", type: "line", top: 40, depth: 1, parentId: "plumbing" }),
  row({ id: "rough", type: "group", top: 80, depth: 1, parentId: "plumbing", cardBottom: 160 }),
  row({ id: "L2", type: "line", top: 120, depth: 2, parentId: "rough" }),
  row({ id: "elec", type: "group", top: 200, depth: 0, collapsed: true, cardBottom: 240 }),
];
// The drag starts on a grip at x = 100; dx is how far the pointer has moved.
const at = (y: number, dragType: "group" | "line", dx = 0) =>
  pickTreeDrop({ x: 100 + dx, y, startX: 100, dragType, rows });

test("group over a group row: top quarter above, middle inside", () => {
  assert.deepEqual(at(205, "group"), { kind: "between", target: { id: "elec", type: "group" }, edge: "above", lineY: 200, depth: 0, left: 0, right: 1000 });
  assert.deepEqual(at(220, "group"), { kind: "inside", target: { id: "elec", type: "group" }, rowId: "elec" });
});

test("group, bottom quarter of an open group with a subgroup → above that subgroup", () => {
  const d = at(36, "group")!;
  assert.equal(d.kind, "between");
  assert.deepEqual(d.kind === "between" && [d.target?.id, d.edge, d.lineY, d.depth], ["rough", "above", 80, 1]);
});

test("group, bottom quarter of a collapsed group → below it", () => {
  const d = at(236, "group")!;
  assert.ok(d.kind === "between" && d.target?.id === "elec" && d.edge === "below" && d.lineY === 240);
});

test("group over another group's lines → into that group", () => {
  assert.deepEqual(at(130, "group"), { kind: "inside", target: { id: "rough", type: "group" }, rowId: "rough" });
  assert.deepEqual(at(50, "group"), { kind: "inside", target: { id: "plumbing", type: "group" }, rowId: "plumbing" });
});

test("group below everything → below the last top-level group", () => {
  const d = at(400, "group")!;
  assert.ok(d.kind === "between" && d.target?.id === "elec" && d.edge === "below");
});

test("group sideways: 24px left on a last child lifts it a level; right never nests", () => {
  // Rough-in collapsed and the last child of Plumbing.
  const r2 = rows.map((r) => (r.id === "rough" ? { ...r, collapsed: true, cardBottom: 120 } : r)).filter((r) => r.id !== "L2");
  const pick = (dx: number) => pickTreeDrop({ x: 100 + dx, y: 116, startX: 100, dragType: "group", rows: r2 })!;
  for (const dx of [0, -20, 300, 800]) {
    const flat = pick(dx);
    assert.ok(flat.kind === "between" && flat.target?.id === "rough" && flat.edge === "below", `dx=${dx}`);
  }
  const out = pick(-30);
  assert.ok(out.kind === "between" && out.target?.id === "plumbing" && out.edge === "below" && out.depth === 0);
});

test("a drag that heads right from the grip lands where it points (regression)", () => {
  // Grip at x≈10, dropped mid-row on the top quarter of Electrical.
  const d = pickTreeDrop({ x: 600, y: 204, startX: 10, dragType: "group", rows })!;
  assert.ok(d.kind === "between" && d.target?.id === "elec" && d.edge === "above");
});

test("line over a line: halves; over a group row: inside", () => {
  const up = at(45, "line")!;
  assert.ok(up.kind === "between" && up.target?.id === "L1" && up.edge === "above");
  const down = at(75, "line")!;
  assert.ok(down.kind === "between" && down.target?.id === "L1" && down.edge === "below");
  assert.deepEqual(at(10, "line"), { kind: "inside", target: { id: "plumbing", type: "group" }, rowId: "plumbing" });
  assert.deepEqual(at(230, "line"), { kind: "inside", target: { id: "elec", type: "group" }, rowId: "elec" });
});

test("a straight drag down the grip column never lifts a line out", () => {
  const d = at(150, "line", 0)!;
  assert.ok(d.kind === "between" && d.target?.id === "L2" && d.edge === "below");
});

test("line in a gap → the nearest row decides", () => {
  const d = at(180, "line")!;
  assert.ok(d.kind === "between" && d.target?.id === "L2" && d.edge === "below");
});

test("line sideways off the end of a subgroup → into its parent; off a top group → Ungrouped", () => {
  assert.deepEqual(at(150, "line", -30), { kind: "inside", target: { id: "plumbing", type: "group" }, rowId: "plumbing" });
  const two = at(150, "line", -50)!;
  assert.ok(two.kind === "between" && two.target === null && two.depth === 0);
  // L1 isn't free to leave: Plumbing has a subgroup after it.
  const held = at(75, "line", -30)!;
  assert.ok(held.kind === "between" && held.target?.id === "L1");
});

console.log(`tree drop target: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
