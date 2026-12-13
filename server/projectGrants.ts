/**
 * Which of the company's projects a signed-in team member may see.
 *
 * GET /api/projects already answers this: admins, owners and general managers
 * see every project in the company; everyone else sees the projects they were
 * granted (user_project_access) plus the ones they own. Routes that read a
 * project's records by id only checked the COMPANY, so a carpenter who could
 * not see a job in their project list could still read its minutes by asking
 * for them. This is the same rule, in one place, for those routes to use.
 *
 * Clients never get here: clientAccess.ts contains them before any route runs.
 */

export interface GrantUser {
  id?: string | number | null;
  roleName?: string | null;
}

export interface GrantDeps {
  getUserProjectAccess(userId: string): Promise<Array<{ projectId: string | null }>>;
}

/** Same test as GET /api/projects: these roles see every company project. */
export function seesAllProjects(user: GrantUser | null | undefined): boolean {
  const role = String(user?.roleName ?? "").toLowerCase();
  return role.includes("admin") || role.includes("owner") || role.includes("general manager");
}

/**
 * The project ids this user is granted, or `null` for "every project in the
 * company". Callers have already confirmed the project is in their company.
 */
export async function grantedProjectIds(
  deps: GrantDeps,
  user: GrantUser | null | undefined,
): Promise<Set<string> | null> {
  if (seesAllProjects(user)) return null;
  if (!user?.id) return new Set();
  const rows = await deps.getUserProjectAccess(String(user.id));
  return new Set(rows.map((r) => r.projectId).filter((id): id is string => !!id));
}

/**
 * May this user see this project? `ownerId` is the project's owner — owning a
 * project counts as access, as it does in the project list.
 */
export function projectVisible(
  granted: Set<string> | null,
  user: GrantUser | null | undefined,
  project: { id: string; ownerId?: string | null },
): boolean {
  if (granted === null) return true;
  if (granted.has(project.id)) return true;
  return !!user?.id && project.ownerId === String(user.id);
}
