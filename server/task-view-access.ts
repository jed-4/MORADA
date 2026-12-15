import { and, eq, inArray } from "drizzle-orm";
import * as schema from "@shared/schema";
import { db } from "./db";
import { storage } from "./storage";
import {
  FULL_TASK_ACCESS,
  isTaskAdmin,
  resolveTaskPermissionRows,
  type TaskPermissionRow,
  type TaskViewAccess,
} from "@shared/taskAccess";

const TASK_PERMISSION_KEYS = ["tasks.manage", "tasks.project", "tasks.business"];

/**
 * The signed-in person's task access from their role (Roles & Permissions →
 * Tasks). Admin-like roles (Admin / Owner / General Manager) see everything,
 * as before. Someone with no role sees only their own tasks.
 */
export async function loadTaskViewAccess(user: any): Promise<TaskViewAccess> {
  if (isTaskAdmin(user)) return FULL_TASK_ACCESS;
  const ownOnly: TaskViewAccess = { admin: false, scope: "own", projectView: false, businessView: false, teammateIds: new Set() };
  if (!user?.id) return ownOnly;

  let roleId: string | null | undefined = user.roleId;
  if (!roleId) roleId = (await storage.getUser(String(user.id)))?.roleId;
  if (!roleId) return ownOnly;

  const rows = await db
    .select({
      key: schema.permissions.key,
      allowedActions: schema.rolePermissions.allowedActions,
      viewScope: schema.rolePermissions.viewScope,
      viewableRoleIds: schema.rolePermissions.viewableRoleIds,
    })
    .from(schema.rolePermissions)
    .innerJoin(schema.permissions, eq(schema.rolePermissions.permissionId, schema.permissions.id))
    .where(and(
      eq(schema.rolePermissions.roleId, roleId),
      inArray(schema.permissions.key, TASK_PERMISSION_KEYS),
    ));

  const resolved = resolveTaskPermissionRows(rows as TaskPermissionRow[]);
  const teammateIds = new Set<string>();
  if (resolved.scope === "selected_roles" && resolved.viewableRoleIds.length > 0 && user.companyId) {
    const people = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(
        eq(schema.users.companyId, user.companyId),
        inArray(schema.users.roleId, resolved.viewableRoleIds),
      ));
    for (const p of people) teammateIds.add(String(p.id));
  }

  return {
    admin: false,
    scope: resolved.scope,
    projectView: resolved.projectView,
    businessView: resolved.businessView,
    teammateIds,
  };
}
