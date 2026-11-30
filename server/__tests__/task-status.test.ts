import { test } from "node:test";
import assert from "node:assert/strict";
import {
  completedTaskStatus,
  isTaskStatusDone,
  normaliseTaskStatus,
  openTaskStatus,
  statusAfterChecklistChange,
} from "@shared/taskStatus";

const seeded = [
  { key: "todo", isDefault: true },
  { key: "in-progress" },
  { key: "done", isCompleted: true },
  { key: "on-hold" },
];
const unflagged = seeded.map((o) => ({ ...o, isCompleted: false }));
const custom = [
  { key: "new_1", isDefault: true },
  { key: "cancelled", isCompleted: true },
  { key: "finished", isCompleted: true },
];

test("done comes from the flagged options, every one of them", () => {
  assert.equal(isTaskStatusDone("cancelled", custom), true);
  assert.equal(isTaskStatusDone("finished", custom), true);
  assert.equal(isTaskStatusDone("new_1", custom), false);
  assert.equal(isTaskStatusDone("done", custom), true, "retired seeded key still reads as done");
  assert.equal(isTaskStatusDone("done", [{ key: "done" }, { key: "x", isCompleted: true }]), false, "an unflagged live option is not done");
});

test("nothing flagged, or options not loaded: the seeded key", () => {
  assert.equal(isTaskStatusDone("done", unflagged), true);
  assert.equal(isTaskStatusDone("done", undefined), true);
  assert.equal(isTaskStatusDone("todo", unflagged), false);
  assert.equal(completedTaskStatus(unflagged), "done");
  assert.equal(openTaskStatus([]), "todo");
});

test("tick and un-tick write real options", () => {
  assert.equal(completedTaskStatus(seeded), "done");
  assert.equal(completedTaskStatus([{ key: "cancelled", isCompleted: true }, { key: "done", isCompleted: true }]), "done");
  assert.equal(completedTaskStatus(custom), "cancelled");
  assert.equal(openTaskStatus(custom), "new_1");
  assert.equal(openTaskStatus([{ key: "done", isCompleted: true, isDefault: true }, { key: "a" }]), "a");
});

test("the phone's 'completed' becomes the company's own", () => {
  assert.equal(normaliseTaskStatus("completed", seeded), "done");
  assert.equal(normaliseTaskStatus("completed", [{ key: "completed", isCompleted: true }]), "completed");
  assert.equal(normaliseTaskStatus("in-progress", seeded), "in-progress");
});

const list = (...done: boolean[]) => done.map((completed, i) => ({ id: `c${i}`, text: `${i}`, completed }));

test("ticking the last item completes; un-ticking one reopens", () => {
  assert.equal(statusAfterChecklistChange(list(true, false), list(true, true), "todo", seeded), "done");
  assert.equal(statusAfterChecklistChange(list(true, true), list(true, false), "done", seeded), "todo");
  assert.equal(statusAfterChecklistChange(list(false, false), list(true, false), "todo", seeded), null);
});

test("on a done task, ticking, adding, removing or rewording never reopens", () => {
  assert.equal(statusAfterChecklistChange(list(false, false), list(true, false), "done", seeded), null);
  assert.equal(statusAfterChecklistChange(list(true), list(true, false), "done", seeded), null);
  assert.equal(statusAfterChecklistChange(list(true, false), list(true), "done", seeded), null);
});

test("removing the last open item or adding a ticked one doesn't complete", () => {
  assert.equal(statusAfterChecklistChange(list(true, false), list(true), "todo", seeded), null);
  assert.equal(statusAfterChecklistChange([], list(true), "todo", seeded), null);
  assert.equal(statusAfterChecklistChange(list(true, false), [], "todo", seeded), null);
});

test("items without ids are matched by position; reorder is not a change", () => {
  const bare = (...d: boolean[]) => d.map((completed) => ({ text: "x", completed }));
  assert.equal(statusAfterChecklistChange(bare(true, false), bare(true, true), "todo", seeded), "done");
  const [a, b] = list(true, false);
  assert.equal(statusAfterChecklistChange([a, b], [b, a], "done", seeded), null);
});
