/**
 * Field Settings is the only place a task status comes from.
 *   npx tsx --test server/__tests__/tasks-overhaul-r2.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient } from "@tanstack/react-query";
import { PgDialect } from "drizzle-orm/pg-core";
import { padDatesIn } from "@shared/auDate";
import { resolveTaskAssignees, uniqueNames } from "@shared/taskAssignees";
import { companyTaskStatus, isTaskStatusDone, matchTaskStatus, withCompanyStatus } from "@shared/taskStatus";
import { boardColumns } from "../../client/src/utils/taskBoardColumns";
import { refreshFieldSettings } from "../../client/src/lib/fieldSettings";
import { taskGroups } from "../../client/src/components/tasks/taskTableParts";
import { withCompanyStatusFilter } from "../../client/src/utils/taskFilters";
import { uniqueTaskViews, viewHints, viewNameTaken } from "../../client/src/utils/taskViews";

const before = [
  { id: "a", key: "todo", name: "Not started", isDefault: true },
  { id: "b", key: "in-progress", name: "In progress" },
  { id: "c", key: "done", name: "Done", isCompleted: true },
];
/** The same company after Field Settings: renamed, reordered, "todo" deleted, one added. */
const after = [
  { id: "b", key: "in-progress", name: "On site" },
  { id: "d", key: "New_option_1759127717846", name: "Waiting on client" },
  { id: "e", key: "to_start", name: "To start", isDefault: true },
  { id: "c", key: "done", name: "Finished up", isCompleted: true },
];
const stored = [
  { id: "1", status: "todo" }, { id: "2", status: "in_progress" }, { id: "3", status: "completed" },
  { id: "4", status: null }, { id: "5", status: "Cancelled_option_1700000000000" }, { id: "6", status: "d" },
] as any[];

/** What each screen would draw from these options, the way the pages do it. */
function screens(options: any[]) {
  const tasks = withCompanyStatus(stored, options);
  const ctx = { statusOptions: options, priorityOptions: [], labelOptions: [], assigneesOf: () => ({ ids: [], names: [] }) } as any;
  const group = taskGroups(ctx).find((g) => g.id === "status")!;
  const used = new Set(tasks.map((t) => group.key(t)));
  const keys = [...group.allKeys!(), ...Array.from(used).filter((k) => !group.allKeys!().includes(k))];
  return {
    list: keys.map((k) => group.groupLabel(k, [])),
    board: boardColumns({ groupBy: "status", used: tasks.map((t) => t.status), statusOptions: options, priorityOptions: [], labelOptions: [], projects: [], tasks, isDone: (s) => isTaskStatusDone(s, options) }).map((c) => c.title),
    // The picker and the filter list the options themselves; the task must be on one of them.
    picker: tasks.every((t) => options.some((o) => o.key === companyTaskStatus(t.status, options))),
    statusOf: Object.fromEntries(tasks.map((t) => [t.id, t.status])),
  };
}

test("renaming, reordering, adding and deleting a status moves every task screen, with no extra statuses", () => {
  const one = screens(before);
  assert.deepEqual(one.list, ["Not started", "In progress", "Done"]);
  assert.deepEqual(one.board, one.list);
  const two = screens(after);
  assert.deepEqual(two.list, ["On site", "Waiting on client", "To start", "Finished up"]);
  assert.deepEqual(two.board, two.list);
  assert.ok(one.picker && two.picker);
  // Old keys land on the option that means the same, else the company's starting status.
  assert.deepEqual(two.statusOf, { 1: "to_start", 2: "in-progress", 3: "done", 4: "to_start", 5: "to_start", 6: "New_option_1759127717846" });
});

test("a change in Field Settings refreshes the options Tasks reads, and the tasks", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const read = [["/api/field-options", "cat"], ["/api/field-categories", "task-options"], ["/api/field-categories"], ["/api/field-categories/by-key/estimate.status"], ["/api/tasks", "p1"]];
  [...read, ["/api/projects"]].forEach((key) => client.setQueryData(key, []));
  await refreshFieldSettings(client);
  read.forEach((key) => assert.equal(client.getQueryState(key)!.isInvalidated, true, key.join(" ")));
  assert.equal(client.getQueryState(["/api/projects"])!.isInvalidated, false);
  client.clear();
});

test("a saved filter follows a reworded status and drops a deleted one", () => {
  assert.deepEqual(withCompanyStatusFilter({ status: ["in_progress"] }, after as any).status, ["in-progress"]);
  assert.equal(withCompanyStatusFilter({ status: ["gone_1"] }, after as any).status, undefined);
  const same = { status: ["done"] };
  assert.equal(withCompanyStatusFilter(same, after as any), same);
});

test("legacy words match by meaning; done never reopens", () => {
  assert.equal(matchTaskStatus("gone_1", after), null);
  assert.equal(companyTaskStatus("done", [{ key: "a", name: "Open" }, { key: "b", name: "Completed" }]), "b");
  assert.equal(isTaskStatusDone("b", [{ key: "a", name: "Open" }, { key: "b", name: "Completed" }]), true);
  assert.equal(companyTaskStatus("done", [{ key: "a", name: "Open" }]), "done");
  assert.equal(companyTaskStatus("todo", []), "todo");
});

test("the server sorts and filters by the same statuses", async () => {
  const { companyStatusSql } = await import("../task-list");
  const { sql, params } = new PgDialect().sqlToQuery(companyStatusSql(after));
  assert.match(sql, /^case/);
  assert.ok(params.includes("completed"));
  assert.equal(params[params.length - 1], "to_start");
});

test("one person twice on a task is shown once, and both logins stay on it", () => {
  const nameOf = (id: string) => ({ u1: "Ana Lee", u2: "Bo Tran", u3: "ana  lee" } as Record<string, string>)[id];
  assert.deepEqual(resolveTaskAssignees({ assigneeIds: ["u1", "u3", "u2"] }, nameOf), { ids: ["u1", "u2", "u3"], names: ["Ana Lee", "Bo Tran"] });
  assert.deepEqual(resolveTaskAssignees({ assigneeId: "u1", assigneeIds: ["u1", "u1"] }, nameOf), { ids: ["u1"], names: ["Ana Lee"] });
  // Through the server, then again in the browser, where the second login isn't listed.
  const sent = resolveTaskAssignees({ assigneeIds: ["u1", "old"], assigneeNames: ["Ana Lee", "Ana Lee"] }, nameOf);
  assert.deepEqual(sent, { ids: ["u1", "old"], names: ["Ana Lee"] });
  assert.deepEqual(resolveTaskAssignees({ assigneeIds: sent.ids, assigneeNames: sent.names }, nameOf), sent);
  assert.deepEqual(resolveTaskAssignees({ assigneeNames: ["Ana Lee", "Ana Lee"] }, nameOf).names, ["Ana Lee"]);
  assert.deepEqual(uniqueNames(["Ana Lee", "ANA LEE ", ""]), ["Ana Lee"]);
});

test("two views with one name can be told apart, and a third can't be made", () => {
  const view = (id: string, name: string, filters: object = {}) => ({ id, name, filters, groupBy: "none" }) as any;
  const views = uniqueTaskViews([view("1", "Schedule", { mine: true }), view("2", "schedule ", { status: ["x"] }), view("3", "Schedule", { mine: true }), view("4", "Site")]).map((v) => v.view);
  assert.deepEqual(views.map((v) => v.id), ["1", "2", "4"]);
  assert.deepEqual(Array.from(viewHints(views, (_f, v) => v.toUpperCase())), [["1", "My tasks"], ["2", "X"]]);
  assert.equal(viewNameTaken(" SITE", views), true);
  assert.equal(viewNameTaken("Site", views, "4"), false);
});

test("older activity lines read with a two-digit day", () => {
  assert.equal(padDatesIn("changed due date to 3 Nov 2026"), "changed due date to 03 Nov 2026");
  assert.equal(padDatesIn("set due date to 13 Sept 2026"), "set due date to 13 Sep 2026");
});
