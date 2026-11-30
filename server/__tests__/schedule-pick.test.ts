/**
 * shared/schedulePick.ts — which schedule stands for a project.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/schedule-pick.test.ts
 */
import assert from "node:assert/strict";
import { pickSchedule, type PickableSchedule } from "../../shared/schedulePick";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const con = (o: Partial<PickableSchedule> = {}): PickableSchedule =>
  ({ id: "con", scheduleCategory: "construction", isOnline: true, createdAt: "2026-02-04", ...o });
const pre = (o: Partial<PickableSchedule> = {}): PickableSchedule =>
  ({ id: "pre", scheduleCategory: "preconstruction", isOnline: true, createdAt: "2026-01-01", ...o });

/** The answer must be the same whichever way the database returns the rows. */
function expectPick(rows: PickableSchedule[], withItems: string[], id: string) {
  const has = (x: string) => withItems.includes(x);
  assert.equal(pickSchedule(rows, has)?.id, id);
  assert.equal(pickSchedule([...rows].reverse(), has)?.id, id);
}

test("14 Byrne: empty preconstruction loses to construction with items", () =>
  expectPick([pre(), con()], ["con"], "con"));
test("preconstruction with items beats an empty construction", () =>
  expectPick([pre(), con()], ["pre"], "pre"));
test("30 Golfers: both have items, construction wins", () =>
  expectPick([pre(), con()], ["pre", "con"], "con"));
test("22 Boanyo: two construction schedules, the one with items wins", () =>
  expectPick([con({ id: "full", createdAt: "2026-08-18" }), con({ id: "empty" })], ["full"], "full"));
test("online beats a draft, both with items", () =>
  expectPick([pre(), con({ isOnline: false })], ["pre", "con"], "pre"));
test("an archived schedule loses even with items", () =>
  expectPick([pre(), con({ isArchived: true })], ["con"], "pre"));
test("otherwise the oldest, then the id", () => {
  expectPick([con({ id: "b", createdAt: "2026-01-01" }), con({ id: "a", createdAt: "2026-02-01" })], [], "b");
  expectPick([con({ id: "b" }), con({ id: "a" })], [], "a");
});
test("no schedules, no pick; input order untouched", () => {
  assert.equal(pickSchedule([], () => true), undefined);
  const rows = [pre(), con()];
  pickSchedule(rows, () => false);
  assert.deepEqual(rows.map(r => r.id), ["pre", "con"]);
});

console.log(`\n${passed} passed`);
