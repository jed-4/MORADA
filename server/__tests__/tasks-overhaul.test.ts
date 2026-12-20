import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays } from "date-fns";
import { auDate, auDateTime, auTime, dayKey, dueChipDay, isTaskOverdue, overdueText } from "@shared/auDate";
import { resolveTaskAssignees } from "@shared/taskAssignees";
import { doneTaskStatuses } from "@shared/taskStatus";
import { parseTaskPageQuery, wantsTaskPage, TASK_PAGE_DEFAULT, TASK_PAGE_MAX } from "../task-list-query";
import { applyTaskFilters } from "../../client/src/utils/taskFilters";
import { WEEKS_EACH_WAY, calendarDays, calendarOrigin, dayIndex, movedTimes, splitByDueDay, weekIndex } from "../../client/src/utils/taskCalendar";
import { uniqueTaskViews } from "../../client/src/utils/taskViews";
import { serverSort, workspaceTaskQuery } from "../../client/src/utils/workspaceTaskQuery";

const options = [{ key: "new_1", isDefault: true }, { key: "new_2" }, { key: "done", isCompleted: true }];
const isDone = (s: any) => s === "done";
const task = (t: object) => ({ title: "T", status: "new_1", ...t }) as any;
const daysFromNow = (n: number) => dueChipDay(n);

test("dates read dd MMM yyyy, September included", () => {
  assert.equal(auDate("2026-01-09"), "09 Jan 2026");
  assert.equal(auDate("2026-09-03"), "03 Sep 2026");
  assert.equal(auDate(null), "");
  assert.equal(auDate("rubbish"), "");
  assert.equal(auDateTime(new Date(2026, 11, 18, 15, 40)), "18 Dec 2026 · 3:40 pm");
  assert.equal(auTime("00:15"), "12:15 am");
  assert.equal(dayKey("2026-01-09"), "2026-01-09");
});

test("overdue means an open task due before today", () => {
  const now = new Date(2026, 11, 19, 9);
  assert.equal(isTaskOverdue("2026-12-18", false, now), true);
  assert.equal(isTaskOverdue("2026-12-19", false, now), false);
  assert.equal(isTaskOverdue("2026-12-18", true, now), false);
  assert.equal(isTaskOverdue(null, false, now), false);
});

test("a task with only the older single assignee still has a name", () => {
  const names = new Map([["u1", "Ana Lee"], ["u2", "Bo Tran"]]);
  assert.deepEqual(resolveTaskAssignees({ assigneeId: "u1" }, (id) => names.get(id)), { ids: ["u1"], names: ["Ana Lee"] });
  assert.deepEqual(resolveTaskAssignees({ assigneeId: "u1", assigneeIds: ["u1", "u2"] }, (id) => names.get(id)).names, ["Ana Lee", "Bo Tran"]);
  assert.deepEqual(resolveTaskAssignees({}, () => undefined), { ids: [], names: [] });
});

test("done statuses for the database include retired ones but not unflagged live ones", () => {
  assert.ok(doneTaskStatuses(options).includes("done"));
  assert.ok(doneTaskStatuses([{ key: "finished", isCompleted: true }]).includes("finished"));
  assert.ok(!doneTaskStatuses([{ key: "done" }, { key: "x", isCompleted: true }]).includes("done"));
});

test("only a paged request gets a page", () => {
  for (const q of [{}, { projectId: "p" }, { businessTasks: "true" }, { status: "done" }, { assigneeId: "u" }]) assert.equal(wantsTaskPage(q), false);
  for (const q of [{ limit: "50" }, { status: "open" }, { hideRecurring: "true" }, { search: "x" }]) assert.equal(wantsTaskPage(q), true);
  const q = parseTaskPageQuery({ businessTasks: "true", limit: "99999", cursor: "-4", dueFrom: "nope", projectId: "a,b", label: ["x, y", "z"] });
  assert.equal(q.limit, TASK_PAGE_MAX);
  assert.equal(q.offset, 0);
  assert.equal(q.dueFrom, undefined);
  assert.deepEqual(q.projectIds, ["a", "b"]);
  assert.deepEqual(q.labels, ["x, y", "z"]);
  assert.equal(parseTaskPageQuery({}).limit, TASK_PAGE_DEFAULT);
});

test("the workspace asks for open, one-off tasks unless told otherwise", () => {
  const base = { idsForName: (name: string) => (name === "Ana" ? ["u1"] : []) };
  const first = workspaceTaskQuery({ filters: {}, ...base });
  assert.equal(first.get("status"), "open");
  assert.equal(first.get("hideRecurring"), "true");
  const all = workspaceTaskQuery({ filters: { includeDone: true, includeRecurring: true }, ...base });
  assert.equal(all.get("status"), "all");
  assert.equal(all.get("hideRecurring"), "false");
  assert.equal(workspaceTaskQuery({ filters: { assignee: ["Ana"] }, ...base }).get("assigneeId"), "u1");
  assert.equal(workspaceTaskQuery({ filters: { assignee: ["Gone"] }, ...base }).get("assigneeId"), "nobody");
  assert.equal(workspaceTaskQuery({ filters: { dueDatePreset: "no-date" }, ...base }).get("due"), "none");
  assert.deepEqual(serverSort("col:dueDate:desc"), { sort: "due", order: "desc" });
  assert.deepEqual(serverSort("priority"), { sort: "priority", order: "desc" });
});

test("All Items asks for every project's tasks, never the workspace's own", () => {
  const q = workspaceTaskQuery({ filters: { project: ["p1"] }, idsForName: () => [], everyProject: true });
  assert.equal(q.get("projectTasks"), "true");
  assert.equal(q.get("businessTasks"), null);
  const parsed = parseTaskPageQuery(Object.fromEntries(q));
  assert.deepEqual([parsed.projectTasks, parsed.businessTasks, parsed.projectIds], [true, false, ["p1"]]);
  assert.equal(parseTaskPageQuery({ businessTasks: "true" }).projectTasks, false);
});

test("filters: My tasks sees the older assignee, Overdue skips done", () => {
  const tasks = [
    task({ id: "a", assigneeId: "me", dueDate: daysFromNow(-1) }),
    task({ id: "b", assigneeIds: ["me"], dueDate: daysFromNow(0) }),
    task({ id: "c", status: "done", dueDate: daysFromNow(-9) }),
    task({ id: "d" }),
  ];
  const ids = (f: any) => applyTaskFilters(tasks, f, 1, { isDone, userId: "me" }).map((t) => t.id);
  assert.deepEqual(ids({ mine: true }), ["a", "b"]);
  assert.deepEqual(ids({ dueDatePreset: "overdue" }), ["a"]);
  assert.deepEqual(ids({ dueDatePreset: "today" }), ["b"]);
});

test("undated tasks never land on a calendar day", () => {
  const { byDay, undated } = splitByDueDay([task({ id: "a" }), task({ id: "b", dueDate: "2026-12-18" })]);
  assert.deepEqual(undated.map((t) => t.id), ["a"]);
  assert.deepEqual(Array.from(byDay.keys()), ["2026-12-18"]);
});

test("the calendar loads the month on screen and the ones either side, Monday to Sunday", () => {
  const days = calendarDays(new Date(2026, 11, 19));
  assert.equal(dayKey(days[0]), "2026-10-26");
  assert.equal(dayKey(days[days.length - 1]), "2027-01-31");
  assert.equal(days[0].getDay(), 1);
});

test("the calendar counts weeks and days from its Monday, across daylight saving", () => {
  const origin = calendarOrigin(new Date(2026, 11, 20, 18, 30));
  assert.equal(origin.getDay(), 1);
  assert.equal(weekIndex(origin, new Date(2026, 11, 20)), WEEKS_EACH_WAY);
  assert.equal(weekIndex(origin, new Date(2026, 11, 21)), WEEKS_EACH_WAY + 1);
  for (const day of [new Date(2026, 3, 5), new Date(2026, 9, 4), new Date(2027, 0, 1)]) {
    assert.equal(dayKey(addDays(origin, dayIndex(origin, day))), dayKey(day));
  }
});

test("overdue days are counted in calendar days", () => {
  const now = new Date(2026, 11, 20, 9);
  assert.equal(overdueText("2026-11-03", false, now), "47 days overdue");
  assert.equal(overdueText("2026-12-19", false, now), "1 day overdue");
  assert.equal(overdueText("2026-12-20", false, now), "");
  assert.equal(overdueText("2026-11-03", true, now), "");
});

test("moving a timed task keeps its length", () => {
  assert.deepEqual(movedTimes("09:30", "11:00", 14), { startTime: "14:30", endTime: "16:00" });
  assert.deepEqual(movedTimes(null, null, 8), { startTime: "08:00" });
});

test("identical saved views show once; same name with other filters is another view", () => {
  const view = (id: string, filters: object) => ({ id, name: "Site", groupBy: "none", filters }) as any;
  const out = uniqueTaskViews([view("1", { status: ["a"], tags: [] }), view("2", { status: ["a"] }), view("3", { status: ["b"] })]);
  assert.deepEqual(out.map((v) => [v.view.id, v.copies]), [["1", ["2"]], ["3", []]]);
});
