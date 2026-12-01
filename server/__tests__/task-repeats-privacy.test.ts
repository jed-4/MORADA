import { test } from "node:test";
import assert from "node:assert/strict";
import { canSeeTask } from "@shared/taskAccess";
import { mergeChecklist } from "@shared/taskChecklist";
import { alreadyHasNext, nextStandardDueDate, nextStandardTask } from "../utils/recurringTasks";

const ymd = (d: Date | null) => d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const repeating = (over: any = {}) => ({
  id: "t1", title: "Weekly check", isRecurring: true, recurringType: "weekly", recurringDays: [],
  dueDate: new Date(2026, 11, 1), status: "done", assigneeId: "u1", assigneeIds: ["u1", "u2"],
  assigneeNames: ["A", "B"], projectId: "p1", isPrivate: true, ownerId: "boss",
  checklist: [{ id: "a", text: "Step", completed: true, assigneeId: "u2" }], ...over,
});

test("the next one keeps privacy, everyone assigned and a fresh checklist", () => {
  const next = nextStandardTask(repeating(), new Date(2026, 11, 8), "open_key");
  assert.equal(next.isPrivate, true);
  assert.deepEqual(next.assigneeIds, ["u1", "u2"]);
  assert.equal(next.status, "open_key");
  assert.equal(next.ownerId, "boss");
  assert.equal(next.checklist[0].completed, false);
  assert.equal(next.checklist[0].assigneeId, "u2");
  assert.notEqual(next.checklist[0].id, "a");
});

test("same title in two jobs, or for two people, are separate series", () => {
  const due = new Date(2026, 11, 8);
  const a = repeating();
  const b = repeating({ id: "t2", projectId: "p2" });
  const c = repeating({ id: "t3", assigneeId: "u9" });
  const nextOfA = { id: "n1", ...nextStandardTask(a, due, "todo") };
  assert.equal(alreadyHasNext(a, due, [nextOfA]), true);
  assert.equal(alreadyHasNext(b, due, [nextOfA]), false);
  assert.equal(alreadyHasNext(c, due, [nextOfA]), false);
  assert.equal(alreadyHasNext(a, due, [{ ...nextOfA, dueDate: new Date(2026, 11, 20), title: "renamed" }]), true, "moving or renaming the next one doesn't make a second");
});

test("ones made before the link are still recognised", () => {
  const due = new Date(2026, 11, 8);
  const legacy = { id: "n", author: "System", title: "Weekly check", recurringType: "weekly", dueDate: due, projectId: "p1", assigneeId: "u1" };
  assert.equal(alreadyHasNext(repeating(), due, [legacy]), true);
  assert.equal(alreadyHasNext(repeating({ projectId: "p2" }), due, [legacy]), false);
});

test("dates: weekdays, month ends, end date", () => {
  assert.equal(ymd(nextStandardDueDate(repeating({ recurringDays: [2, 4] }))), "2026-12-3");
  assert.equal(ymd(nextStandardDueDate(repeating({ recurringType: "daily", dueDate: new Date(2026, 11, 4) }))), "2026-12-7");
  const jan = repeating({ recurringType: "monthly", dueDate: new Date(2027, 0, 31) });
  const feb = nextStandardDueDate(jan)!;
  assert.equal(ymd(feb), "2027-2-28");
  const febTask = { ...nextStandardTask(jan, feb, "todo"), id: "f" };
  assert.equal(ymd(nextStandardDueDate(febTask)), "2027-3-31", "finds its way back to the 31st");
  assert.equal(ymd(nextStandardDueDate(repeating({ recurringType: "monthly", recurringDays: [1], dueDate: new Date(2027, 1, 28) }))), "2027-3-28");
  assert.equal(nextStandardDueDate(repeating({ recurringEndDate: new Date(2026, 11, 7) })), null);
  assert.equal(ymd(nextStandardDueDate(repeating({ recurringEndDate: new Date(2026, 11, 8) }))), "2026-12-8");
  assert.equal(nextStandardDueDate(repeating({ dueDate: null })), null);
});

test("a private task is for its people, its creator and admins", () => {
  const t = repeating();
  for (const id of ["u1", "u2", "boss"]) assert.equal(canSeeTask({ id }, t), true, id);
  assert.equal(canSeeTask({ id: "x", roleName: "Foreman" }, t), false);
  assert.equal(canSeeTask({ id: "x", roleName: "Admin" }, t), true);
  assert.equal(canSeeTask(undefined, t), false);
  assert.equal(canSeeTask({ id: "x" }, repeating({ isPrivate: false })), true);
});

const items = (spec: string) => [...spec].map((c) => ({ id: c.toLowerCase(), text: c.toLowerCase(), completed: c !== c.toLowerCase() }));
const show = (list: any[]) => list.map((i) => (i.completed ? i.id.toUpperCase() : i.id)).join("");

test("two people's ticks both count", () => {
  assert.equal(show(mergeChecklist(items("abc"), items("Abc"), items("abC"))), "AbC");
  assert.equal(show(mergeChecklist(items("ABc"), items("aBc"), items("ABC"))), "aBC");
});

test("adds, removes and reorders merge", () => {
  assert.equal(show(mergeChecklist(items("ab"), items("abx"), items("aby"))), "abyx");
  assert.equal(show(mergeChecklist(items("abc"), items("ac"), items("abC"))), "aC");
  assert.equal(show(mergeChecklist(items("abc"), items("abc"), items("ac"))), "ac", "removed by them");
  assert.equal(show(mergeChecklist(items("abc"), items("aBc"), items("ac"))), "acB", "ticked by us, so kept");
  assert.equal(show(mergeChecklist(items("abc"), items("cba"), items("Abcd"))), "cbAd");
  assert.equal(show(mergeChecklist(items("abc"), items("Abc"), items("cab"))), "cAb", "their order kept");
});

test("items without ids can't be lined up, so the sent list wins", () => {
  const bare = [{ text: "a", completed: false }];
  assert.deepEqual(mergeChecklist(items("a"), items("A"), bare), items("A"));
});
