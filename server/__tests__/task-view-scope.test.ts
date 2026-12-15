/**
 * Task view scope: the Roles page's Tasks settings must decide which tasks a
 * role sees. Before this they were saved but never read, so a Carpenter
 * (Tasks: View, scope Own) saw every non-private task on every project.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canSeeTaskUnderRole,
  FULL_TASK_ACCESS,
  resolveTaskPermissionRows,
  type TaskPermissionRow,
  type TaskViewAccess,
} from "@shared/taskAccess";

const row = (key: string, allowedActions: unknown = ["view"], viewScope: string | null = "own", viewableRoleIds: unknown = []): TaskPermissionRow =>
  ({ key, allowedActions, viewScope, viewableRoleIds });

const access = (over: Partial<TaskViewAccess> = {}): TaskViewAccess =>
  ({ admin: false, scope: "all", projectView: true, businessView: true, teammateIds: new Set(), ...over });

const me = { id: "me", roleName: "Carpenter" };
const onP1 = (pid: string) => pid === "p1";
const task = (over: any = {}) => ({ isPrivate: false, assigneeId: "other", assigneeIds: ["other"], ownerId: "boss", projectId: "p1", ...over });

test("rows: carpenter seed (View, scope left as own) resolves to own", () => {
  const r = resolveTaskPermissionRows([row("tasks.manage"), row("tasks.project")]);
  assert.deepEqual(r, { scope: "own", viewableRoleIds: [], projectView: true, businessView: false });
});

test("rows: a scope only counts when Tasks has View ticked", () => {
  assert.equal(resolveTaskPermissionRows([row("tasks.manage", ["add"], "all")]).scope, "own");
  assert.equal(resolveTaskPermissionRows([row("tasks.manage", ["view"], "all")]).scope, "all");
});

test("rows: selected roles keeps only string role ids", () => {
  const r = resolveTaskPermissionRows([row("tasks.manage", ["view"], "selected_roles", ["r1", 5, null])]);
  assert.equal(r.scope, "selected_roles");
  assert.deepEqual(r.viewableRoleIds, ["r1"]);
});

test("rows: no rows → own, nothing ticked", () => {
  assert.deepEqual(resolveTaskPermissionRows([]), { scope: "own", viewableRoleIds: [], projectView: false, businessView: false });
});

test("own scope: someone else's task on a project I can open is hidden", () => {
  assert.equal(canSeeTaskUnderRole(me, access({ scope: "own" }), task(), onP1), false);
});

test("own scope: tasks I'm assigned to, on any list of assignees, or created, show", () => {
  const a = access({ scope: "own", projectView: false, businessView: false });
  assert.equal(canSeeTaskUnderRole(me, a, task({ assigneeId: "me" }), onP1), true);
  assert.equal(canSeeTaskUnderRole(me, a, task({ assigneeIds: ["x", "me"] }), onP1), true);
  assert.equal(canSeeTaskUnderRole(me, a, task({ ownerId: "me", projectId: null }), onP1), true);
});

test("all scope: project tasks need the project and the Project Tasks tick", () => {
  assert.equal(canSeeTaskUnderRole(me, access(), task(), onP1), true);
  assert.equal(canSeeTaskUnderRole(me, access(), task({ projectId: "p2" }), onP1), false);
  assert.equal(canSeeTaskUnderRole(me, access({ projectView: false }), task(), onP1), false);
  // new-style project context
  assert.equal(canSeeTaskUnderRole(me, access(), task({ projectId: null, taskContextType: "project", taskContextId: "p1" }), onP1), true);
});

test("all scope: business tasks need the Business Tasks tick", () => {
  const biz = task({ projectId: null, taskContextType: "business", taskContextId: "co" });
  assert.equal(canSeeTaskUnderRole(me, access(), biz, onP1), true);
  assert.equal(canSeeTaskUnderRole(me, access({ businessView: false }), biz, onP1), false);
});

test("selected roles: only tasks of people in those roles (plus my own)", () => {
  const a = access({ scope: "selected_roles", teammateIds: new Set(["mate"]) });
  assert.equal(canSeeTaskUnderRole(me, a, task({ assigneeIds: ["mate"], assigneeId: null }), onP1), true);
  assert.equal(canSeeTaskUnderRole(me, a, task({ ownerId: "mate" }), onP1), true);
  assert.equal(canSeeTaskUnderRole(me, a, task(), onP1), false);
  // a teammate's task still needs the project
  assert.equal(canSeeTaskUnderRole(me, a, task({ assigneeId: "mate", projectId: "p2" }), onP1), false);
});

test("private tasks stay hidden whatever the scope", () => {
  assert.equal(canSeeTaskUnderRole(me, access(), task({ isPrivate: true }), onP1), false);
  assert.equal(canSeeTaskUnderRole(me, access(), task({ isPrivate: true, assigneeId: "me" }), onP1), true);
});

test("admins see everything, private tasks included, as before", () => {
  const admin = { id: "a", roleName: "Admin" };
  assert.equal(canSeeTaskUnderRole(admin, FULL_TASK_ACCESS, task({ isPrivate: true, projectId: "p9" }), () => false), true);
});

test("signed out sees nothing", () => {
  assert.equal(canSeeTaskUnderRole(null, access(), task(), onP1), false);
});
