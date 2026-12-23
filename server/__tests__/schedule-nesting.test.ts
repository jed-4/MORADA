/**
 * Nesting/ordering tests for the schedule Gantt.
 *
 * The Gantt used to understand only two levels. An item with a grandparent was
 * bucketed under its parent, but the render only ever read the buckets of
 * TOP-LEVEL items — so a third-level row silently never drew, while the list
 * view (<MoradaScheduleList>) happily rendered the same three levels. These
 * tests pin the corrected behaviour so the two views cannot drift apart again.
 *
 * What is verified:
 *   1. Three real levels survive, in tree order, at the depths they claim.
 *   2. A FOURTH level is clamped up to the cap, not dropped — a too-deep row
 *      draws as a sibling of its own parent rather than vanishing.
 *   3. Collapsing hides exactly one subtree, at any level.
 *   4. A parent removed by a search/filter promotes its children instead of
 *      orphaning them.
 *   5. The original contract holds: every visible row is emitted exactly once,
 *      and groups stay contiguous however the input is interleaved.
 *   6. A malformed (cyclic) parent link strands rows at top level instead of
 *      blanking the Gantt or hanging the render.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/schedule-nesting.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import {
  MAX_NEST_DEPTH,
  resolveDisplayParents,
  buildNormalizedOrder,
  dateOrder,
  placeItem,
  resolveRowDrop,
} from "../../shared/scheduleNesting";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

/** Build the parent lookup the helpers take. */
const parents = (o: Record<string, string | null>) =>
  new Map<string, string | null | undefined>(Object.entries(o));

const noneCollapsed = new Set<string>();

console.log("schedule nesting:");

check("the cap is three levels, matching the list view", () => {
  assert.strictEqual(MAX_NEST_DEPTH, 2);
});

check("three levels all survive, in tree order", () => {
  const p = parents({ g: null, i1: "g", s1: "i1", s2: "i1", i2: "g" });
  const ids = ["g", "i1", "s1", "s2", "i2"];
  const { depthOf } = resolveDisplayParents(ids, p);
  assert.deepStrictEqual(ids.map(i => depthOf.get(i)), [0, 1, 2, 2, 1]);
  assert.deepStrictEqual(
    buildNormalizedOrder(ids, p, noneCollapsed),
    ["g", "i1", "s1", "s2", "i2"],
  );
});

check("a fourth level is clamped to the cap, never dropped", () => {
  const p = parents({ g: null, i: "g", s: "i", deep: "s" });
  const ids = ["g", "i", "s", "deep"];
  const { depthOf, displayParentOf } = resolveDisplayParents(ids, p);
  assert.strictEqual(depthOf.get("deep"), MAX_NEST_DEPTH);
  // Re-attached to its grandparent, so it draws beside its own parent.
  assert.strictEqual(displayParentOf.get("deep"), "i");
  assert.ok(buildNormalizedOrder(ids, p, noneCollapsed).includes("deep"));
});

check("collapsing a mid-level item hides only its own subtree", () => {
  const p = parents({ g: null, i1: "g", s1: "i1", i2: "g" });
  const ids = ["g", "i1", "s1", "i2"];
  assert.deepStrictEqual(
    buildNormalizedOrder(ids, p, new Set(["i1"])),
    ["g", "i1", "i2"],
  );
});

check("collapsing a root hides every level beneath it", () => {
  const p = parents({ g: null, i1: "g", s1: "i1", i2: "g" });
  const ids = ["g", "i1", "s1", "i2"];
  // s1 is a grandchild: it must stay hidden, not be "rescued" to top level.
  assert.deepStrictEqual(buildNormalizedOrder(ids, p, new Set(["g"])), ["g"]);
});

check("a filtered-out parent promotes its children", () => {
  const p = parents({ i1: "g", s1: "i1" }); // "g" removed by a filter
  const ids = ["i1", "s1"];
  const { depthOf } = resolveDisplayParents(ids, p);
  assert.deepStrictEqual([depthOf.get("i1"), depthOf.get("s1")], [0, 1]);
  assert.deepStrictEqual(buildNormalizedOrder(ids, p, noneCollapsed), ["i1", "s1"]);
});

check("every visible row is emitted exactly once", () => {
  const p = parents({ a: null, b: "a", c: "b", d: "c", e: null, f: "e" });
  const ids = ["a", "b", "c", "d", "e", "f"];
  const out = buildNormalizedOrder(ids, p, noneCollapsed);
  assert.strictEqual(out.length, ids.length, "no row dropped");
  assert.strictEqual(new Set(out).size, ids.length, "no row duplicated");
});

check("groups stay contiguous however the input is interleaved", () => {
  const p = parents({ g1: null, a: "g1", a2: "a", g2: null, b: "g2" });
  assert.deepStrictEqual(
    buildNormalizedOrder(["g1", "g2", "a", "b", "a2"], p, noneCollapsed),
    ["g1", "a", "a2", "g2", "b"],
  );
});

check("a cyclic parent link strands rows instead of blanking the Gantt", () => {
  const p = parents({ x: "y", y: "x" });
  const out = buildNormalizedOrder(["x", "y"], p, noneCollapsed);
  assert.strictEqual(out.length, 2);
  assert.strictEqual(new Set(out).size, 2);
});

// ── moving a row ──
// Frame [Walls [Brace], Roof]   Fitout [Doors]   Bins
const job = [
  { id: "frame", parentItemId: null, sortOrder: 10 },
  { id: "walls", parentItemId: "frame", sortOrder: 10 },
  { id: "brace", parentItemId: "walls", sortOrder: 10 },
  { id: "roof", parentItemId: "frame", sortOrder: 20 },
  { id: "fitout", parentItemId: null, sortOrder: 20 },
  { id: "doors", parentItemId: "fitout", sortOrder: 10 },
  { id: "bins", parentItemId: null, sortOrder: 30 },
];
const rows = [["frame", 0], ["walls", 1], ["brace", 2], ["roof", 1], ["fitout", 0], ["doors", 1], ["bins", 0]].map(([id, depth]) => ({ id: id as string, depth: depth as number }));
const drop = (dragId: string, id: string, where: "above" | "middle" | "below", pull: { outdent?: boolean; indent?: boolean } = {}) => {
  const d = resolveRowDrop({ rows, items: job, dragId, over: { id, half: where === "above" ? "above" : "below", middle: where === "middle" }, ...pull });
  return d && [d.kind, d.parentId, d.afterId ?? (d.beforeId && `<${d.beforeId}`), d.depth];
};

check("the middle of a row is inside it, at the end", () => {
  assert.deepStrictEqual(drop("bins", "fitout", "middle"), ["inside", "fitout", "doors", 1]);
  assert.deepStrictEqual(drop("bins", "doors", "middle"), ["inside", "doors", null, 2]);
});
check("nothing goes a fourth level down", () => {
  assert.strictEqual(drop("bins", "brace", "middle"), null);
  assert.strictEqual(drop("walls", "roof", "middle"), null);
});
check("an edge is the gap, at that row's level", () => {
  assert.deepStrictEqual(drop("bins", "roof", "below"), ["line", "frame", "roof", 1]);
  assert.deepStrictEqual(drop("bins", "fitout", "above"), ["line", null, "frame", 0]);
  assert.deepStrictEqual(drop("bins", "fitout", "below"), ["line", "fitout", null, 1]);
  assert.deepStrictEqual(drop("bins", "frame", "above"), ["line", null, "<frame", 0]);
});
check("an item leaves its phase above the next one, or pulled left", () => {
  assert.deepStrictEqual(drop("roof", "fitout", "above"), ["line", null, "frame", 0]);
  assert.deepStrictEqual(drop("doors", "roof", "below", { outdent: true }), ["line", null, "frame", 0]);
});
check("an item with sub-items lands beside sub-items' parent, not among them", () => {
  assert.deepStrictEqual(resolveRowDrop({ rows: [...rows, { id: "x", depth: 1 }, { id: "y", depth: 2 }], items: [...job, { id: "x", parentItemId: "bins" }, { id: "y", parentItemId: "x" }], dragId: "walls", over: { id: "y", half: "above", middle: false } })?.afterId, "x");
});
check("a phase lands between phases, unless pulled right", () => {
  assert.deepStrictEqual(drop("fitout", "walls", "middle"), ["line", null, "frame", 0]);
  assert.deepStrictEqual(drop("frame", "fitout", "middle", { indent: true }), null); // walls has brace: too deep
  assert.deepStrictEqual(drop("fitout", "bins", "middle", { indent: true }), ["inside", "bins", null, 1]);
});
check("placing renumbers only what moved", () => {
  assert.deepStrictEqual(placeItem(job, "bins", { parentId: "frame", afterId: "walls", beforeId: null }), [
    { id: "bins", sortOrder: 20, parentItemId: "frame" }, { id: "roof", sortOrder: 30 },
  ]);
  assert.deepStrictEqual(placeItem(job, "roof", { parentId: "frame", afterId: "walls", beforeId: null }), []);
  assert.deepStrictEqual(placeItem(job, "roof", { parentId: null, afterId: null, beforeId: "frame" })[0], { id: "roof", sortOrder: 10, parentItemId: null });
});
check("placing refuses a loop, another schedule and a fourth level", () => {
  const to = (parentId: string) => ({ parentId, afterId: null, beforeId: null });
  assert.throws(() => placeItem(job, "frame", to("brace")), /inside itself/);
  assert.throws(() => placeItem(job, "bins", to("elsewhere")), /same schedule/);
  assert.throws(() => placeItem(job, "bins", to("brace")), /three levels/);
  assert.throws(() => placeItem(job, "walls", to("roof")), /three levels/);
});
check("date order reaches sub-items, and a group starts with its first", () => {
  const d = (n: number) => `2026-01-${String(n).padStart(2, "0")}`;
  const out = dateOrder([
    { id: "p", parentItemId: null, sortOrder: 10, startDate: d(1) },
    { id: "i", parentItemId: "p", sortOrder: 10, startDate: d(9) },
    { id: "s1", parentItemId: "i", sortOrder: 10, startDate: d(20) },
    { id: "s2", parentItemId: "i", sortOrder: 20, startDate: d(12) },
    { id: "q", parentItemId: null, sortOrder: 20, startDate: d(10) },
  ]);
  assert.deepStrictEqual(Object.fromEntries(out.map((u) => [u.id, u.sortOrder])), { q: 10, p: 20, s2: 10, s1: 20 });
});

console.log(`\n${passed} checks passed`);
