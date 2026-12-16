/**
 * All Estimates list (§1.8): tabs, groups, group sums, Total sort. Run with:
 *   npx tsx client/src/components/estimates/__tests__/list-model.test.ts
 */
import assert from "node:assert/strict";
import {
  compareByTotal, lifecycleGroup, matchesTab, revLetter, sumTotalsCents, tabCounts,
  splitArchived, archivedInline, archivedSectionOpen, archivedOpenPrefKey,
} from "../estimateListModel";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const rows = [
  { id: "a", status: "draft", projectId: "p1" },
  { id: "b", status: "working", projectId: "p1" }, // legacy → pricing
  { id: "c", status: "approved", projectId: "p2" },
  { id: "d", status: "contract", projectId: "p2" },
  { id: "e", status: "archived", projectId: "p1" },
  { id: "f", status: "review", projectId: null },
  { id: "g", status: "sent", projectId: "gone" }, // project deleted / not visible
];

test("tab counts: all / active / contracted / archived", () => {
  // All leaves the archived one out (it sits in the collapsed section).
  assert.deepEqual(tabCounts(rows), { all: 6, active: 5, contracted: 1, archived: 1 });
});

test("archived: split, newest first; inline only on the tab or when picked in the filter", () => {
  const { live, archived } = splitArchived([
    { status: "draft", updatedAt: "2026-01-01" },
    { status: "archived", updatedAt: "2026-02-01" },
    { status: "Archive", updatedAt: "2026-03-01" },
  ]);
  assert.equal(live.length, 1);
  assert.deepEqual(archived.map((r) => r.updatedAt), ["2026-03-01", "2026-02-01"]);
  assert.equal(archivedInline("all", false, true), false);
  assert.equal(archivedInline("all", true, true), true);
  assert.equal(archivedInline("all", true, false), false);
  assert.equal(archivedInline("archived", false, true), true);
  assert.equal(archivedSectionOpen(false, true, 2), true, "a search hit opens it");
  assert.equal(archivedSectionOpen(false, true, 0), false);
  assert.equal(archivedSectionOpen(false, false, 3), false, "closed by default");
  assert.notEqual(archivedOpenPrefKey(true), archivedOpenPrefKey(false));
});

test("approved is active, not contracted (two-stage ruling)", () => {
  assert.equal(matchesTab("active", { status: "approved" }), true);
  assert.equal(matchesTab("contracted", { status: "approved" }), false);
});

test("legacy locked counts as active", () => {
  assert.equal(matchesTab("active", { status: "locked" }), true);
});

test("groups: no project first — projectId presence only (round 5 §16)", () => {
  assert.equal(lifecycleGroup(rows[5]), "no-project");
  // A project the viewer's list can't name is still a project.
  assert.equal(lifecycleGroup(rows[6]), "in-progress");
  assert.equal(lifecycleGroup({ id: "x", status: "contract", projectId: null }), "no-project");
});

test("groups: archived never needs a project (round 5 §16)", () => {
  assert.equal(lifecycleGroup({ id: "y", status: "archived", projectId: null }), "archived");
  assert.equal(lifecycleGroup({ id: "z", status: "Archive", projectId: "p1" }), "archived");
});

test("groups: in progress / approved / contracted / archived", () => {
  assert.equal(lifecycleGroup(rows[0]), "in-progress");
  assert.equal(lifecycleGroup(rows[1]), "in-progress");
  assert.equal(lifecycleGroup(rows[2]), "approved");
  assert.equal(lifecycleGroup(rows[3]), "contracted");
  assert.equal(lifecycleGroup(rows[4]), "archived");
});

const totals: Record<string, number | undefined> = { a: 0.1, b: 0.2, c: 505221.2, d: 92999.64 };
const totalOf = (id: string) => totals[id];

test("group sum is exact in cents (0.1 + 0.2 = 30c)", () => {
  assert.equal(sumTotalsCents([{ id: "a" }, { id: "b" }], totalOf), 30);
});

test("group sum skips totals not loaded yet", () => {
  assert.equal(sumTotalsCents([{ id: "c" }, { id: "zzz" }, { id: "d" }], totalOf), 59822084);
});

test("Total sort: largest first, unknown last", () => {
  const ids = ["a", "zzz", "d", "c", "b"].map((id) => ({ id }));
  const desc = [...ids].sort((x, y) => compareByTotal(x, y, totalOf, "desc")).map((r) => r.id);
  assert.deepEqual(desc, ["c", "d", "b", "a", "zzz"]);
  const asc = [...ids].sort((x, y) => compareByTotal(x, y, totalOf, "asc")).map((r) => r.id);
  assert.deepEqual(asc, ["a", "b", "d", "c", "zzz"]);
});

test("rev letters", () => {
  assert.equal(revLetter(1), "A");
  assert.equal(revLetter(4), "D");
  assert.equal(revLetter(null), "A");
});

console.log(`list-model: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
