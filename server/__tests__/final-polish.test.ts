/**
 * Tick hold, scope stage completion, activity wording, proposal filter.
 *   npx tsx --test server/__tests__/final-polish.test.ts
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { clearedChecklist, isScopeItemDone, isScopeStageDone } from "@shared/scopeDone";
import { insertScopeItemSchema, insertScopeStageSchema } from "@shared/schema";
import { taskActivityText } from "@shared/taskActivityText";
import { companyTaskStatus } from "@shared/taskStatus";
import { HOLD_MS, LEAVE_MS, dropTick, flushTicks, holdTick, tickPhase } from "../../client/src/lib/taskTickHold";
import { proposalActions } from "../../client/src/components/proposals/proposalActions";
import { buildStageViews } from "../../client/src/components/scope/scopeView";

const options = [
  { id: "a", key: "todo", name: "CAPTURE", isDefault: true },
  { id: "b", key: "new_option_1759127717846", name: "DAY" },
  { id: "c", key: "in-progress", name: "PROGRESS" },
  { id: "d", key: "done", name: "DONE", isCompleted: true },
] as any[];

test("a tick waits, rapid ticks go together, an un-tick sends nothing", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const saved: string[][] = [];
  const finish = (ids: string[]) => saved.push(ids);
  holdTick("1", finish);
  mock.timers.tick(HOLD_MS - 100);
  holdTick("2", finish);
  mock.timers.tick(HOLD_MS - 100);
  assert.equal(saved.length, 0, "the second tick started the wait again");
  assert.equal(tickPhase("1"), "held");
  mock.timers.tick(100);
  assert.equal(tickPhase("1"), "leaving");
  mock.timers.tick(LEAVE_MS);
  assert.deepEqual(saved, [["1", "2"]]);
  assert.equal(tickPhase("1"), undefined);

  holdTick("3", finish);
  assert.equal(dropTick("3"), true);
  assert.equal(dropTick("3"), false);
  mock.timers.tick(5000);
  assert.equal(saved.length, 1, "cancelled: no write");

  holdTick("4", finish);
  flushTicks();
  assert.deepEqual(saved[1], ["4"], "leaving the page saves it");
  mock.timers.tick(5000);
  assert.equal(saved.length, 2, "once only");
  mock.timers.reset();
});

test("status lines use today's names, never a raw key", () => {
  const line = (summary: string, previousValue: string | null, newValue: string | null) =>
    taskActivityText({ eventType: "status", summary, previousValue, newValue }, options);
  assert.equal(line("changed status from To Do to In Progress", "todo", "in-progress"), "changed status from CAPTURE to PROGRESS");
  assert.equal(line("changed status from New_option_1759127717846 to Done", "new_option_1759127717846", "done"), "changed status from DAY to DONE");
  assert.equal(line("changed status from To Do to Done", null, null), "changed status from CAPTURE to DONE");
  assert.doesNotMatch(line("changed status from To Do to New_option_1700000000000", "todo", "new_option_1700000000000"), /option/i);
  assert.equal(taskActivityText({ eventType: "status", summary: "changed status from To Do to Done" }, []), "changed status from To Do to Done", "options still loading");
});

test("assignee lines name each person once", () => {
  const line = (summary: string) => taskActivityText({ eventType: "assignee", summary }, options);
  assert.equal(line("changed assignee from Kye Lee, Kye Lee to Sam Fox"), "changed assignee from Kye Lee to Sam Fox");
  assert.equal(line("assigned Sam Fox, Sam Fox"), "assigned Sam Fox");
  assert.equal(line("changed assignee from Kye Lee to Sam Fox"), "changed assignee from Kye Lee to Sam Fox");
});

test("legacy 'completed' is DONE", () => assert.equal(companyTaskStatus("completed", options), "done"));

test("a stage follows its items; un-ticking a full checklist opens it", () => {
  const full = { itemType: "Checklist", isCompleted: false, checklistItems: [{ id: "a", completed: true }, { id: "b", completed: true }] };
  assert.equal(isScopeStageDone([]), null);
  assert.equal(isScopeStageDone([{ isCompleted: true }, full]), true);
  assert.equal(isScopeStageDone([{ isCompleted: true }, { isCompleted: false }]), false);
  assert.equal(isScopeItemDone({ ...full, checklistItems: clearedChecklist(full) }), false);
  assert.equal(clearedChecklist({ itemType: "scope", isCompleted: true }), null);
  assert.equal(clearedChecklist({ ...full, isCompleted: true, checklistItems: [{ completed: true }, { completed: false }] }), null, "partly ticked lines are kept");
  const view = (stage: object, items: object[]) =>
    buildStageViews([{ id: "s", name: "S", ...stage }] as any, { itemsOf: () => items, canSee: () => true, types: new Set(), typeGroups: [], search: "", hideEmpty: false } as any)[0] as any;
  assert.equal(view({ isCompleted: true }, [{ id: "1", title: "x", isCompleted: false }]).complete, false, "an open item wins over a stale flag");
  assert.equal(view({ isCompleted: true }, []).complete, true);
});

test("only a draft can be deleted from the list", () => {
  for (const status of ["ready", "sent", "viewed", "accepted", "rejected", "expired", "superseded"]) {
    assert.equal(proposalActions({ status, isArchived: false } as any).remove, false, status);
  }
  assert.equal(proposalActions({ status: "draft", isArchived: false } as any).remove, true);
  assert.equal(proposalActions({ status: "draft", isArchived: true } as any).remove, false);
});

test("ticking done is accepted: the date arrives as text", () => {
  for (const schema of [insertScopeItemSchema, insertScopeStageSchema]) {
    const tick = schema.partial().parse({ isCompleted: true, completedAt: "2026-12-20T01:02:03.000Z" }) as any;
    assert.ok(tick.completedAt instanceof Date);
    assert.equal((schema.partial().parse({ isCompleted: false, completedAt: null }) as any).completedAt, null);
    assert.equal("completedAt" in schema.partial().parse({ isCompleted: true }), false);
  }
});
