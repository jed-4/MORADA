/**
 * Day-of repeats: one to-do per person per day, made on the day, with the
 * template's "If missed" rule. Run: npx tsx server/__tests__/recurring-day-of.test.ts
 */
import assert from "node:assert";
import { planRepeatsForToday, afterDoneGapDays, generateRecurringTaskInstances, type ExistingRepeat } from "../utils/recurringTasks";

let failures = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log(`  ok   ${name}`); } catch (e: any) { failures++; console.log(`  FAIL ${name}\n       ${e.message}`); }
};
const ex = (id: string, occ: string, o: Partial<ExistingRepeat> = {}): ExistingRepeat => ({
  id, templateId: "t", assigneeId: "a", occurrenceKey: occ, done: false, untouched: true, fromWorkflow: false, ...o,
});
const base = { todayKey: "2026-12-10", scheduledToday: true, assigneeKeys: ["a"] };

check("nothing yet: makes today's", () => {
  const p = planRepeatsForToday({ ...base, ifMissed: "carry", existing: [] });
  assert.deepStrictEqual(p, { create: ["a"], carry: [], remove: [] });
});
check("already made today: nothing", () => {
  const p = planRepeatsForToday({ ...base, ifMissed: "carry", existing: [ex("1", "2026-12-10")] });
  assert.deepStrictEqual(p, { create: [], carry: [], remove: [] });
});
check("carry: yesterday's open one moves to today, no new one", () => {
  const p = planRepeatsForToday({ ...base, ifMissed: "carry", existing: [ex("1", "2026-12-08"), ex("2", "2026-12-09")] });
  assert.deepStrictEqual(p, { create: [], carry: ["2"], remove: [] });
});
check("carry: yesterday's done → fresh one", () => {
  const p = planRepeatsForToday({ ...base, ifMissed: "carry", existing: [ex("1", "2026-12-09", { done: true })] });
  assert.deepStrictEqual(p.create, ["a"]);
});
check("skip: untouched missed one goes, fresh one made", () => {
  const p = planRepeatsForToday({ ...base, ifMissed: "skip", existing: [ex("1", "2026-12-09")] });
  assert.deepStrictEqual(p, { create: ["a"], carry: [], remove: ["1"] });
});
check("skip: a missed one somebody started stays", () => {
  const p = planRepeatsForToday({ ...base, ifMissed: "skip", existing: [ex("1", "2026-12-09", { untouched: false })] });
  assert.deepStrictEqual(p, { create: ["a"], carry: [], remove: [] });
});
check("old pre-made future copies go unless touched, even on an off day", () => {
  const p = planRepeatsForToday({ ...base, scheduledToday: false, ifMissed: "carry", existing: [ex("1", "2026-12-12"), ex("2", "2026-12-13", { untouched: false })] });
  assert.deepStrictEqual(p, { create: [], carry: [], remove: ["1"] });
});
check("each person separately; workflow copies ignored", () => {
  const p = planRepeatsForToday({ ...base, assigneeKeys: ["a", "b"], ifMissed: "carry", existing: [ex("1", "2026-12-10"), ex("w", "2026-12-10", { assigneeId: "b", fromWorkflow: true })] });
  assert.deepStrictEqual(p.create, ["b"]);
});
check("after it's done: waits for the gap after the last finish", () => {
  const done = ex("1", "2026-12-05", { done: true, doneKey: "2026-12-06" });
  assert.deepStrictEqual(planRepeatsForToday({ ...base, ifMissed: "carry", afterDoneGapDays: 7, existing: [done] }).create, []);
  assert.deepStrictEqual(planRepeatsForToday({ ...base, ifMissed: "carry", afterDoneGapDays: 4, existing: [done] }).create, ["a"]);
});
check("after it's done: an open one blocks a new one and is carried", () => {
  const p = planRepeatsForToday({ ...base, ifMissed: "carry", afterDoneGapDays: 1, existing: [ex("1", "2026-12-01")] });
  assert.deepStrictEqual(p, { create: [], carry: ["1"], remove: [] });
});
check("gap from frequency", () => {
  assert.strictEqual(afterDoneGapDays({ repeatMode: "after_done", frequency: "weekly", frequencyInterval: 2 }), 14);
  assert.strictEqual(afterDoneGapDays({ repeatMode: "schedule", frequency: "weekly" }), null);
});
check("one-day window gives only today", () => {
  const out = generateRecurringTaskInstances({ id: "t", title: "x", recurringDays: [0, 1, 2, 3, 4, 5, 6] }, new Date(2026, 11, 10), 1);
  assert.strictEqual(out.length, 1);
});

if (failures) { console.log(`\n${failures} failing`); process.exit(1); }
console.log("\nall passed");
