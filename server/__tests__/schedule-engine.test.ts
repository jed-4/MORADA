// Run: npx tsx server/__tests__/schedule-engine.test.ts
//
// The one engine behind every schedule move, in the browser and on the server
// (shared/scheduleEngine.ts), and the rule for which status means finished.
import assert from "node:assert";
import {
  baselineVariance, baselineVariances, criticalPath, dayNumber, dayString, linkKey, planDates, planDrag, planLinks, stoppedText, varianceLabel,
  type EngineItem, type MoveContext,
} from "../../shared/scheduleEngine";
import { clearedStatus, completeStatusKeys, isBlankStatus, isItemDone } from "../../shared/scheduleStatus";

let failed = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log(`  ✓ ${name}`); } catch (e: any) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};
const day = (s: string) => dayNumber(s)!;
const item = (id: string, startDate: string, endDate: string, extra: Partial<EngineItem> = {}): EngineItem =>
  ({ id, name: id.toUpperCase(), startDate, endDate, dependencies: [], parentItemId: null, progressPercent: 0, ...extra });
const after = (id: string, type = "FS", lag = 0) => ({ dependencies: [{ id, type, lag }] });
const ctx = (items: EngineItem[], holidays: string[] = []): MoveContext =>
  ({ items, calendar: { holidays }, isDone: (i) => (i.progressPercent ?? 0) >= 100 });
const dates = (r: { moved: { id: string; startDate: string; endDate: string }[] } | null) =>
  Object.fromEntries((r?.moved ?? []).map((m) => [m.id, `${m.startDate}→${m.endDate}`]));

// February 2027: the 1st is a Monday.
const chain = [
  item("a", "2027-02-01", "2027-02-03"),
  item("b", "2027-02-04", "2027-02-05", after("a")),
  item("c", "2027-02-08", "2027-02-10", after("b")),
];
// Christmas shutdown, Mon 21 Dec 2026 to Fri 8 Jan 2027: longer than any week-long search.
const shutdown = Array.from({ length: 19 }, (_, i) => dayString(day("2026-12-21") + i));

console.log("slides and resizes");
check("a slide keeps its working-day length and everything after it follows", () => {
  assert.deepEqual(dates(planDrag(ctx(chain), "a", "move", day("2027-02-03"))), {
    a: "2027-02-03→2027-02-05", b: "2027-02-08→2027-02-09", c: "2027-02-10→2027-02-12",
  });
});
check("never lands on a weekend, and one day off a Friday is the Monday", () => {
  const one = [item("a", "2027-02-05", "2027-02-05")];
  assert.deepEqual(dates(planDrag(ctx(one), "a", "move", day("2027-02-06"))), { a: "2027-02-08→2027-02-08" });
});
check("the same day gives the same answer whatever the zoom, a weekend goes to its nearest side", () => {
  assert.equal(dates(planDrag(ctx(chain), "a", "move", day("2027-02-13"))).a, "2027-02-12→2027-02-16");
  assert.equal(dates(planDrag(ctx(chain), "a", "move", day("2027-02-14"))).a, "2027-02-15→2027-02-17");
});
check("extending pushes what follows, shortening pulls it back", () => {
  assert.deepEqual(dates(planDrag(ctx(chain), "a", "resize-right", day("2027-02-05"))), {
    a: "2027-02-01→2027-02-05", b: "2027-02-08→2027-02-09", c: "2027-02-10→2027-02-12",
  });
  assert.deepEqual(dates(planDrag(ctx(chain), "a", "resize-right", day("2027-02-02"))), {
    a: "2027-02-01→2027-02-02", b: "2027-02-03→2027-02-04", c: "2027-02-05→2027-02-09",
  });
});
check("the left edge crosses a long shutdown to a working day, and the end stays", () => {
  const one = [item("a", "2027-01-12", "2027-01-14")];
  const plan = planDrag(ctx(one, shutdown), "a", "resize-left", day("2027-01-03"))!;
  assert.deepEqual(dates(plan), { a: "2027-01-11→2027-01-14" });
  assert.equal(plan.length, 4);
  assert.deepEqual(dates(planDrag(ctx(one, shutdown), "a", "resize-left", day("2026-12-19"))), { a: "2026-12-18→2027-01-14" });
});
check("an edge can't pass the other one", () => {
  assert.equal(planDrag(ctx(chain), "a", "resize-left", day("2027-03-01"))!.length, 1);
  assert.equal(planDrag(ctx(chain), "a", "resize-right", day("2027-01-01"))!.length, 1);
});
check("a slide over the shutdown keeps its length", () => {
  const plan = planDrag(ctx([item("a", "2026-12-14", "2026-12-16")], shutdown), "a", "move", day("2026-12-18"))!;
  assert.deepEqual(dates(plan), { a: "2026-12-18→2027-01-12" });
  assert.equal(plan.length, 3);
});

console.log("links");
check("stops at its predecessor and says which, moving nothing", () => {
  const plan = planDrag(ctx(chain), "b", "move", day("2027-02-01"))!;
  assert.deepEqual(plan.moved, []);
  assert.equal(stoppedText(plan.stoppedBy!), "Can't start until A finishes");
});
check("dragged back past its link from later, it lands on the link", () => {
  const items = [chain[0], item("b", "2027-02-11", "2027-02-12", after("a", "FS", 1))];
  const plan = planDrag(ctx(items), "b", "move", day("2027-02-02"))!;
  assert.deepEqual(dates(plan), { b: "2027-02-05→2027-02-08" });
  assert.equal(stoppedText(plan.stoppedBy!), "Can't start until A finishes + 1 day");
});
check("the left edge stops at the link too", () => {
  const items = [chain[0], item("b", "2027-02-09", "2027-02-10", after("a"))];
  assert.deepEqual(dates(planDrag(ctx(items), "b", "resize-left", day("2027-02-01"))), { b: "2027-02-04→2027-02-10" });
});
check("a gap is kept, not closed up", () => {
  const items = [chain[0], item("b", "2027-02-09", "2027-02-10", after("a"))];
  assert.equal(dates(planDrag(ctx(items), "a", "resize-right", day("2027-02-04"))).b, "2027-02-10→2027-02-11");
});
check("two predecessors: the later one decides", () => {
  const items = [item("a", "2027-02-01", "2027-02-02"), item("x", "2027-02-01", "2027-02-04"),
    item("b", "2027-02-05", "2027-02-05", { dependencies: [{ id: "a", type: "FS", lag: 0 }, { id: "x", type: "FS", lag: 0 }] })];
  assert.equal(dates(planDrag(ctx(items), "a", "resize-right", day("2027-02-03"))).b, undefined);
  assert.equal(dates(planDrag(ctx(items), "a", "resize-right", day("2027-02-05"))).b, "2027-02-08→2027-02-08");
});
check("start-to-start follows the start, finish-to-finish the end", () => {
  const items = [chain[0], item("s", "2027-02-01", "2027-02-02", after("a", "SS")), item("f", "2027-02-02", "2027-02-03", after("a", "FF"))];
  const right = dates(planDrag(ctx(items), "a", "resize-right", day("2027-02-05")));
  assert.equal(right.s, undefined);
  assert.equal(right.f, "2027-02-04→2027-02-05");
  assert.equal(dates(planDrag(ctx(items), "a", "resize-left", day("2027-02-02"))).s, "2027-02-02→2027-02-03");
});
check("adding a link only pushes later; changing its lag lands on it", () => {
  const early = [chain[0], item("b", "2027-02-01", "2027-02-02", after("a"))];
  const late = [chain[0], item("b", "2027-02-15", "2027-02-16", after("a", "FS", 2))];
  assert.deepEqual(dates(planLinks(ctx(early), "b", "atLeast")), { b: "2027-02-04→2027-02-05" });
  assert.deepEqual(dates(planLinks(ctx(late), "b", "atLeast")), {});
  assert.deepEqual(dates(planLinks(ctx(late), "b", "exactly")), { b: "2027-02-08→2027-02-09" });
});
check("links in a circle are left alone and reported", () => {
  const items = [item("a", "2027-02-01", "2027-02-01"), item("b", "2027-02-02", "2027-02-02", after("c")), item("c", "2027-02-03", "2027-02-03", { dependencies: [{ id: "b", type: "FS", lag: 0 }, { id: "a", type: "FS", lag: 0 }] })];
  const plan = planDrag(ctx(items), "a", "move", day("2027-02-04"))!;
  assert.equal(plan.loop, true);
  assert.deepEqual(Object.keys(dates(plan)), ["a"]);
});

console.log("finished work");
check("stays put while what's unfinished moves, even past it", () => {
  const items = [chain[0], { ...chain[1], progressPercent: 100 }, item("c", "2027-02-04", "2027-02-05", after("a"))];
  const out = dates(planDrag(ctx(items), "a", "resize-right", day("2027-02-05")));
  assert.equal(out.b, undefined);
  assert.equal(out.c, "2027-02-08→2027-02-09");
});

console.log("groups");
const phases = [
  item("p", "2027-02-01", "2027-02-05"), item("p1", "2027-02-01", "2027-02-02", { parentItemId: "p" }), item("p2", "2027-02-03", "2027-02-05", { parentItemId: "p", ...after("p1") }),
  item("q", "2027-02-08", "2027-02-12", after("p")), item("q1", "2027-02-08", "2027-02-09", { parentItemId: "q" }), item("q2", "2027-02-10", "2027-02-12", { parentItemId: "q", ...after("q1") }),
];
check("a group moves its work, and the group after it with its own, once each", () => {
  assert.deepEqual(dates(planDrag(ctx(phases), "p", "move", day("2027-02-03"))), {
    p: "2027-02-03→2027-02-09", p1: "2027-02-03→2027-02-04", p2: "2027-02-05→2027-02-09",
    q: "2027-02-10→2027-02-16", q1: "2027-02-10→2027-02-11", q2: "2027-02-12→2027-02-16",
  });
});
check("one task stretching its group pushes the group after it", () => {
  const out = dates(planDrag(ctx(phases), "p2", "resize-right", day("2027-02-08")));
  assert.equal(out.p, "2027-02-01→2027-02-08");
  assert.equal(out.p1, undefined);
  assert.equal(out.q2, "2027-02-11→2027-02-15");
});
check("finished work in a moved group stays, and a finished group doesn't move", () => {
  const some = phases.map((i) => (i.id === "p1" ? { ...i, progressPercent: 100 } : i));
  const out = dates(planDrag(ctx(some), "p", "move", day("2027-02-03")));
  assert.equal(out.p1, undefined);
  assert.equal(out.p2, "2027-02-05→2027-02-09");
  assert.equal(planDrag(ctx(phases.map((i) => ({ ...i, progressPercent: 100 }))), "p", "move", day("2027-02-03"))!.allDone, true);
});
check("a group stops where its first task would run into something outside", () => {
  const items = [item("x", "2027-01-28", "2027-01-29"), ...phases.map((i) => (i.id === "p1" ? { ...i, ...after("x") } : i))];
  const plan = planDrag(ctx(items), "p", "move", day("2027-01-20"))!;
  assert.deepEqual(plan.moved, []);
  assert.equal(plan.stoppedBy?.id, "x");
});
check("a task can't be dragged ahead of what its group is waiting for", () => {
  assert.equal(planDrag(ctx(phases), "q1", "move", day("2027-02-02"))!.stoppedBy?.id, "p");
});
check("dates typed for a group move its work by as much; typed for a task they're kept as typed", () => {
  assert.equal(dates(planDates(ctx(phases), "p", day("2027-02-02"), day("2027-02-08"))).p1, "2027-02-02→2027-02-03");
  assert.equal(dates(planDates(ctx(chain), "a", day("2027-02-06"), day("2027-02-07"))).a, "2027-02-06→2027-02-07");
});

console.log("critical path and baselines");
check("the chain to the last day, not what has room to slip", () => {
  const items = [...chain, item("d", "2027-02-04", "2027-02-04", after("a"))];
  const path = criticalPath(ctx(items));
  assert.deepEqual(Array.from(path.items).sort(), ["a", "b", "c"]);
  assert.deepEqual(Array.from(path.links).sort(), [linkKey("a", "b"), linkKey("b", "c")]);
});
check("a gap before the last item is room to slip; finished work and claims aren't on it", () => {
  const gap = [chain[0], item("b", "2027-02-09", "2027-02-10", after("a"))];
  assert.deepEqual(Array.from(criticalPath(ctx(gap)).items), ["b"]);
  const some = [{ ...chain[0], progressPercent: 100 }, chain[1], chain[2], item("inv", "2027-03-30", "2027-03-30", { type: "invoice" })];
  assert.deepEqual(Array.from(criticalPath(ctx(some)).items).sort(), ["b", "c"]);
});
check("reaches back through a link between groups", () => {
  assert.deepEqual(Array.from(criticalPath(ctx(phases)).items).sort(), ["p", "p1", "p2", "q", "q1", "q2"]);
});
check("variance counts working days", () => {
  assert.equal(baselineVariance(item("a", "2027-02-01", "2027-02-10"), { endDate: "2027-02-05" }, {}), 3);
  assert.equal(varianceLabel(3), "+3d");
  assert.equal(varianceLabel(baselineVariance(item("a", "2027-02-01", "2027-02-03"), { endDate: "2027-02-05" }, {})!), "-2d");
  assert.equal(varianceLabel(0), "On track");
});

check("a group's variance is its work's, and an item added since has none", () => {
  const was = phases.map((i) => ({ scheduleItemId: i.id, startDate: i.startDate, endDate: i.endDate }));
  const plan = planDrag(ctx(phases), "q2", "resize-right", day("2027-03-10"));
  assert.ok(plan, "the drag plans");
  const now = phases.map((i) => { const m = plan!.moved.find((x) => x.id === i.id); return m ? { ...i, startDate: m.startDate, endDate: m.endDate } : i; });
  const v = baselineVariances([...now, item("new", "2027-02-01", "2027-02-01")] as any, was as any, {});
  assert.equal(v.get("p1")!.days, 0);
  assert.ok(v.get("q2")!.days > 0);
  assert.equal(v.get("q")!.days, v.get("q2")!.days);
  assert.equal(v.has("new"), false);
});

console.log("statuses");
const statuses = [
  { key: "not_started", name: "Unknown" }, { key: "completed", name: "Revise", isCompleted: true },
  { key: "cancelled", name: "Lighthouse" }, { key: "x1", name: "Complete" },
];
check("the status named Complete finishes an item; one renamed from it doesn't", () => {
  assert.deepEqual(Array.from(completeStatusKeys(statuses)), ["x1"]);
  assert.equal(isItemDone({ status: "completed", progressPercent: 0 }, statuses), false);
  assert.equal(isItemDone({ status: "x1", progressPercent: 0 }, statuses), true);
});
check("with none named for it, the one marked completed does", () => {
  assert.deepEqual(Array.from(completeStatusKeys([{ key: "a", name: "Signed off", isCompleted: true }, { key: "b", name: "Booked" }])), ["a"]);
});
check("Unknown, no status and a deleted status are blank", () => {
  assert.equal(isBlankStatus("not_started", statuses), true);
  assert.equal(isBlankStatus(null, statuses), true);
  assert.equal(isBlankStatus("gone", statuses), true);
  assert.equal(isBlankStatus("cancelled", statuses), false);
  assert.equal(clearedStatus(statuses), "not_started");
});

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nAll schedule engine checks passed");
