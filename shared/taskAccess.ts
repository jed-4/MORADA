/**
 * Who may see a private task: the people assigned to it, whoever created it,
 * and admins. One rule for the list, the task itself, its comments and edits —
 * the list used to hide private tasks that could still be opened by id.
 */
interface TaskViewer {
  id?: string | number | null;
  roleName?: string | null;
}

interface MaybePrivateTask {
  isPrivate?: boolean | null;
  assigneeId?: string | null;
  assigneeIds?: string[] | null;
  ownerId?: string | null;
}

export function isTaskAdmin(user: TaskViewer | null | undefined): boolean {
  const role = user?.roleName?.toLowerCase() ?? "";
  return role.includes("admin") || role.includes("owner") || role.includes("general manager");
}

export function canSeeTask(user: TaskViewer | null | undefined, task: MaybePrivateTask): boolean {
  if (!task.isPrivate) return true;
  if (!user?.id) return false;
  if (isTaskAdmin(user)) return true;
  const id = String(user.id);
  return task.assigneeId === id || task.ownerId === id || (task.assigneeIds ?? []).includes(id);
}

/**
 * What a role's Tasks settings allow, worked out once per request.
 *
 * - `scope` is the "Tasks" (tasks.manage) dropdown on the Roles page:
 *   own = tasks they're on; selected_roles = also tasks of people in the
 *   chosen roles; all = every task they could otherwise reach. Without the
 *   View tick on Tasks the scope is "own".
 * - `projectView` / `businessView` are the View ticks on "Project Tasks"
 *   (tasks.project) and "Business Tasks" (tasks.business).
 * - `teammateIds` are the people in the selected roles (selected_roles only).
 *
 * A task the person is assigned to or created is always theirs to see,
 * whatever the role says — that's their own work.
 */
export type TaskViewScope = "own" | "selected_roles" | "all";

export interface TaskViewAccess {
  admin: boolean;
  scope: TaskViewScope;
  projectView: boolean;
  businessView: boolean;
  teammateIds: Set<string>;
}

interface ScopedTask extends MaybePrivateTask {
  projectId?: string | null;
  taskContextType?: string | null;
  taskContextId?: string | null;
}

export const FULL_TASK_ACCESS: TaskViewAccess = {
  admin: true,
  scope: "all",
  projectView: true,
  businessView: true,
  teammateIds: new Set(),
};

export function isOwnTask(userId: string, task: MaybePrivateTask): boolean {
  return task.assigneeId === userId || task.ownerId === userId || (task.assigneeIds ?? []).includes(userId);
}

/** The project a task belongs to, or null for a business / unfiled task. */
export function taskProjectId(task: ScopedTask): string | null {
  if (task.projectId) return task.projectId;
  if (task.taskContextType === "project" && task.taskContextId) return task.taskContextId;
  return null;
}

/**
 * Whether someone may see a task under their role's Tasks settings.
 * `canOpenProject` says whether they can open a given project.
 */
export function canSeeTaskUnderRole(
  user: TaskViewer | null | undefined,
  access: TaskViewAccess,
  task: ScopedTask,
  canOpenProject: (projectId: string) => boolean,
): boolean {
  if (!user?.id) return false;
  if (!canSeeTask(user, task)) return false;
  if (access.admin) return true;
  const userId = String(user.id);
  if (isOwnTask(userId, task)) return true;

  if (access.scope === "own") return false;
  if (access.scope === "selected_roles") {
    const people = [task.assigneeId, task.ownerId, ...(task.assigneeIds ?? [])];
    if (!people.some((id) => id && access.teammateIds.has(String(id)))) return false;
  }

  const projectId = taskProjectId(task);
  if (projectId) return access.projectView && canOpenProject(projectId);
  return access.businessView;
}

/** One role_permissions row for tasks.manage / tasks.project / tasks.business. */
export type TaskPermissionRow = {
  key: string;
  allowedActions: unknown;
  viewScope: string | null;
  viewableRoleIds: unknown;
};

const grantsView = (row: TaskPermissionRow | undefined): boolean =>
  Array.isArray(row?.allowedActions) && (row!.allowedActions as unknown[]).includes("view");

/** Turn a role's task permission rows into its scope and View ticks. */
export function resolveTaskPermissionRows(rows: TaskPermissionRow[]): {
  scope: TaskViewScope;
  viewableRoleIds: string[];
  projectView: boolean;
  businessView: boolean;
} {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const manage = byKey.get("tasks.manage");
  let scope: TaskViewScope = "own";
  let viewableRoleIds: string[] = [];
  if (manage && grantsView(manage)) {
    if (manage.viewScope === "all") scope = "all";
    else if (manage.viewScope === "selected_roles") {
      scope = "selected_roles";
      viewableRoleIds = Array.isArray(manage.viewableRoleIds)
        ? (manage.viewableRoleIds as unknown[]).filter((id): id is string => typeof id === "string")
        : [];
    }
  }
  return {
    scope,
    viewableRoleIds,
    projectView: grantsView(byKey.get("tasks.project")),
    businessView: grantsView(byKey.get("tasks.business")),
  };
}
