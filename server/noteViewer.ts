import { storage } from "./storage";
import { isAdminRole } from "./middleware/adminRole";
import { isTaskAdmin } from "@shared/taskAccess";
import type { NoteViewer } from "./noteAccess";

/**
 * Build the NoteViewer for a signed-in user: one read of their role's
 * permissions (not one per key) and, unless they are an admin, the projects
 * they are on — the same rule GET /api/projects uses (user_project_access, or
 * owning the project), so a note is never readable on a project the person
 * can't open.
 *
 * Development grants every permission, as requirePermission does.
 */
export async function noteViewerFor(user: any): Promise<NoteViewer | null> {
  if (!user?.id) return null;
  const id = String(user.id);
  const dev = process.env.NODE_ENV === "development";

  const role = user.roleId && user.companyId
    ? await storage.getUserRole(user.roleId, user.companyId)
    : undefined;
  const builtInAdmin = !!role && isAdminRole(role);
  const isAdmin = builtInAdmin || isTaskAdmin(user);

  let actions = new Map<string, string[]>();
  if (!dev && !builtInAdmin && user.roleId) {
    const [rolePermissions, allPermissions] = await Promise.all([
      storage.getRolePermissions(user.roleId),
      storage.getPermissions(),
    ]);
    const keyById = new Map(allPermissions.map((p) => [p.id, p.key]));
    for (const rp of rolePermissions) {
      const key = keyById.get(rp.permissionId);
      if (key) actions.set(key, Array.isArray(rp.allowedActions) ? (rp.allowedActions as string[]) : []);
    }
  }
  const can = (key: string, action = "view") => dev || builtInAdmin || (actions.get(key) ?? []).includes(action);

  let projectIds: Set<string> | null = null;
  if (!isAdmin) {
    const [access, owned] = await Promise.all([
      storage.getUserProjectAccess(id),
      storage.getProjects(id),
    ]);
    projectIds = new Set([...access.map((a) => String(a.projectId)), ...owned.map((p) => String(p.id))]);
  }

  return {
    id,
    isAdmin,
    canSeeOffice: isAdmin || can("projects.notes_office"),
    canReadProjectNotes: can("projects.notes"),
    canReadBusinessNotes: can("business.notes"),
    projectIds,
  };
}

/** Same lookup, for a write: may this user add/edit/delete notes in this place? */
export async function userCanWriteNotes(
  user: any,
  projectId: string | null | undefined,
  action: "add" | "edit" | "delete",
): Promise<boolean> {
  if (process.env.NODE_ENV === "development") return true;
  if (!user?.roleId || !user?.companyId) return false;
  const role = await storage.getUserRole(user.roleId, user.companyId);
  if (role && isAdminRole(role)) return true;
  const key = projectId ? "projects.notes" : "business.notes";
  const [rolePermissions, allPermissions] = await Promise.all([
    storage.getRolePermissions(user.roleId),
    storage.getPermissions(),
  ]);
  const perm = allPermissions.find((p) => p.key === key);
  const rp = perm && rolePermissions.find((r) => r.permissionId === perm.id);
  return !!rp && Array.isArray(rp.allowedActions) && (rp.allowedActions as string[]).includes(action);
}
