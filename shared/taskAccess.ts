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
