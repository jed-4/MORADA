import type { Request, Response, NextFunction } from 'express';
import { storage } from '../storage';
import { respondAuthStoreUnavailable } from '../authSession';
import { User, Company } from '@shared/schema';
import { sessionUser } from '../sessionPrefetch';

// Extend Express Request and Session to include user
declare global {
  namespace Express {
    interface Request {
      user?: User;
      userId?: string;
    }
  }
}

declare module 'express-session' {
  interface SessionData {
    userId?: string;
  }
}

/**
 * Safe user helper that removes all sensitive fields before sending to the
 * client. The User schema does not have a `password` column — credentials
 * live in `passwordHash`, plus OAuth tokens. All of these must be stripped.
 */
export type SafeUser = Omit<
  User,
  | 'passwordHash'
  | 'googleCalendarAccessToken'
  | 'googleCalendarRefreshToken'
  | 'googleCalendarTokenExpiry'
>;

export function toSafeUser(user: User): SafeUser {
  const {
    passwordHash: _ph,
    googleCalendarAccessToken: _gat,
    googleCalendarRefreshToken: _grt,
    googleCalendarTokenExpiry: _gte,
    ...safeUser
  } = user;
  return safeUser;
}

/**
 * A company row minus its credentials. GET /api/companies/:id and /api/company
 * used to send the raw row to every signed-in user, which included the Google
 * Drive OAuth client secret and access/refresh tokens plus the Stripe ids.
 * Nothing in the web or mobile client reads any of them.
 */
export function toSafeCompany<T extends Partial<Company>>(company: T) {
  const {
    googleDriveClientId: _gci,
    googleDriveClientSecret: _gcs,
    googleDriveAccessToken: _gat,
    googleDriveRefreshToken: _grt,
    googleDriveTokenExpiry: _gte,
    stripeCustomerId: _sci,
    stripeSubscriptionId: _ssi,
    ...safe
  } = company;
  return safe;
}

/**
 * The caller's owning company, or undefined when the session has none.
 *
 * Two shapes have to be handled: production sets `req.user` to the full DB user
 * via requireAuth, while the development bypass in routes.ts injects a lighter
 * object plus the legacy `req.session.companyId` fields. Reading both keeps
 * tenancy scoping identical in dev and prod.
 */
export function getSessionCompanyId(req: Request): string | undefined {
  const fromUser = (req.user as any)?.companyId;
  if (fromUser) return String(fromUser);
  const fromSession = (req.session as any)?.companyId;
  return fromSession ? String(fromSession) : undefined;
}

/**
 * Session-based authentication middleware
 * Validates user session and loads user data
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    // Check for valid session
    if (!req.session || !req.session.userId) {
      res.status(401).json({ error: 'Authentication required. Please log in.' });
      return;
    }

    let user: User | undefined;
    try {
      // Round 9b: the row read with the session, when it's the same user.
      user = await sessionUser(req, req.session.userId, (id) => storage.getUser(id));
    } catch (error) {
      // Database trouble, not a signed-out user: 503 so the client retries
      // instead of treating it as a sign-out. See server/authSession.ts.
      console.error('Authentication lookup failed (answering 503):', error);
      respondAuthStoreUnavailable(res);
      return;
    }
    if (!user || !user.isActive) {
      // Clear invalid session
      req.session.userId = undefined;
      res.status(401).json({ error: 'Invalid or inactive user. Please log in again.' });
      return;
    }

    // Enrich roleName from the roles table when the cached column is empty.
    // This happens for users created before the role_name cache was introduced,
    // or when a role was assigned without updating the cached column.
    if (!user.roleName && user.roleId) {
      try {
        const role = user.companyId ? await storage.getUserRole(user.roleId, user.companyId) : undefined;
        if (role?.name) {
          (user as any).roleName = role.name;
        }
      } catch {
        // Non-fatal — proceed without roleName enrichment
      }
    }

    req.user = user;
    req.userId = req.session.userId;
    next();
  } catch (error) {
    console.error('Authentication error:', error);
    respondAuthStoreUnavailable(res);
  }
}

/**
 * Admin-only middleware - requires team user with admin role
 */
export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  // Check if user is team member (not supplier/client)
  if (req.user.userCategory !== 'team') {
    res.status(403).json({ error: 'Admin access required - team members only' });
    return;
  }

  // Check if user has admin role
  if (!req.user.roleId) {
    res.status(403).json({ error: 'Admin role required' });
    return;
  }

  const role = req.user.companyId ? await storage.getUserRole(req.user.roleId, req.user.companyId) : undefined;
  if (!role || !isAdminRole(role)) {
    res.status(403).json({ error: 'Admin role required' });
    return;
  }

  next();
}

/**
 * Shared helper — returns true when the given role is considered an admin-level role
 * that should bypass per-permission checks. Lives in ./adminRole (no imports).
 */
import { isAdminRole } from './adminRole';
export { isAdminRole };

/**
 * Role-based permission checker
 */
export function requirePermission(permissionKey: string, action: 'view' | 'add' | 'edit' | 'delete' | 'approve' | 'send' | 'convert' | 'summary_only' | 'close' | 'manage_templates' | 'manage_visibility') {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Development bypass
    if (process.env.NODE_ENV === 'development') {
      next();
      return;
    }

    if (!req.user || !req.user.roleId) {
      res.status(403).json({ error: 'Insufficient permissions' });
      return;
    }

    try {
      // Check if user has an admin-level role (bypass permission check for admins)
      const role = req.user.companyId ? await storage.getUserRole(req.user.roleId, req.user.companyId) : undefined;
      if (role && isAdminRole(role)) {
        next();
        return;
      }

      // Get role permissions + the permission catalogue in one round trip each.
      // Looking each permission up individually inside the loop below was an N+1:
      // one DB round trip per permission on the role (59 for an admin), on every
      // permission-gated request.
      const [rolePermissions, allPermissions] = await Promise.all([
        storage.getRolePermissions(req.user.roleId),
        storage.getPermissions(),
      ]);
      const permById = new Map(allPermissions.map((p) => [p.id, p]));

      // Find the specific permission
      for (const rp of rolePermissions) {
        const permission = permById.get(rp.permissionId);
        if (permission && permission.key === permissionKey) {
          // Type-safe check for allowed actions
          const allowedActions = Array.isArray(rp.allowedActions) ? rp.allowedActions as string[] : [];
          if (allowedActions.includes(action)) {
            next();
            return;
          }
        }
      }

      res.status(403).json({ 
        error: `Insufficient permissions: ${permissionKey}:${action} required` 
      });
    } catch (error) {
      res.status(500).json({ error: 'Permission check failed' });
    }
  };
}

/**
 * The same decision as requirePermission, for code that isn't a route: AI
 * tools, a figure inside a larger response. Development passes, as it does
 * for requirePermission; admin-like roles pass; otherwise the role's actions.
 */
export async function userHasPermission(
  user: { roleId?: string | null; companyId?: string | null } | null | undefined,
  permissionKey: string,
  action: 'view' | 'add' | 'edit' | 'delete' | 'approve' | 'send' | 'close' | 'manage_templates' | 'manage_visibility',
): Promise<boolean> {
  if (process.env.NODE_ENV === 'development') return true;
  if (!user?.roleId || !user.companyId) return false;
  const role = await storage.getUserRole(user.roleId, user.companyId);
  if (role && isAdminRole(role)) return true;
  const [rolePermissions, allPermissions] = await Promise.all([
    storage.getRolePermissions(user.roleId),
    storage.getPermissions(),
  ]);
  const permission = allPermissions.find((p) => p.key === permissionKey);
  if (!permission) return false;
  const rp = rolePermissions.find((r) => r.permissionId === permission.id);
  return Array.isArray(rp?.allowedActions) && (rp!.allowedActions as string[]).includes(action);
}

/**
 * How much of the cost budget (financial.budget_actuals) a user may see.
 *   full    — admin-like role, or View ticked
 *   summary — Summary Only ticked WITHOUT View: % used and status by
 *             category, no dollar figures, margin or drill-downs
 *   none    — neither ticked
 * View wins when both are ticked: the default roles (Project Manager,
 * Accounts) are seeded with both, and must keep the full budget.
 * In development everyone is full, as with requirePermission; set
 * DEV_BUDGET_ACCESS=summary to try the summary view locally.
 */
export type BudgetAccess = 'full' | 'summary' | 'none';

export async function getBudgetAccess(
  user: { roleId?: string | null; companyId?: string | null } | null | undefined,
): Promise<BudgetAccess> {
  if (process.env.NODE_ENV === 'development') {
    return process.env.DEV_BUDGET_ACCESS === 'summary' ? 'summary' : 'full';
  }
  if (!user?.roleId || !user.companyId) return 'none';
  const role = await storage.getUserRole(user.roleId, user.companyId);
  if (role && isAdminRole(role)) return 'full';
  const [rolePermissions, allPermissions] = await Promise.all([
    storage.getRolePermissions(user.roleId),
    storage.getPermissions(),
  ]);
  const permission = allPermissions.find((p) => p.key === 'financial.budget_actuals');
  if (!permission) return 'none';
  const rp = rolePermissions.find((r) => r.permissionId === permission.id);
  const actions = Array.isArray(rp?.allowedActions) ? (rp!.allowedActions as string[]) : [];
  if (actions.includes('view')) return 'full';
  if (actions.includes('summary_only')) return 'summary';
  return 'none';
}

/**
 * Gate a cost-budget route. "full" routes (dollar figures, drill-downs, KPIs)
 * refuse summary-only users; "summary" routes admit them and leave the level
 * on req.budgetAccess so the handler can shape its response.
 */
export function requireBudgetAccess(min: 'full' | 'summary') {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const access = await getBudgetAccess(req.user as any);
      if (access === 'full' || (min === 'summary' && access === 'summary')) {
        (req as any).budgetAccess = access;
        next();
        return;
      }
      res.status(403).json({
        error: access === 'summary'
          ? 'Insufficient permissions: this role sees the budget summary only'
          : 'Insufficient permissions: financial.budget_actuals:view required',
      });
    } catch {
      res.status(500).json({ error: 'Permission check failed' });
    }
  };
}

/**
 * requirePermission for the builder's side of a route the client portal also
 * uses. A client login carries only portal.* keys, so the team key would 403
 * them; their access is already decided by clientAccessGate (deny-by-default,
 * per-route portal permission, response shaping). Everyone else — team and
 * suppliers — is checked against the team permission as usual.
 */
export function requireTeamPermission(...args: Parameters<typeof requirePermission>) {
  const check = requirePermission(...args);
  return (req: Request, res: Response, next: NextFunction): Promise<void> | void => {
    if ((req.user as any)?.userCategory === 'client') {
      next();
      return;
    }
    return check(req, res, next);
  };
}

/**
 * Team member access only (excludes suppliers and clients from admin functions)
 */
export function requireTeamMember(req: Request, res: Response, next: NextFunction): void {
  // Development bypass
  if (process.env.NODE_ENV === 'development') {
    next();
    return;
  }

  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (req.user.userCategory !== 'team') {
    res.status(403).json({ error: 'Team member access required' });
    return;
  }

  next();
}

/**
 * Team members plus client-portal users.
 *
 * For the handful of routes a client legitimately needs that were previously
 * team-only (project messaging). Clients only reach these after
 * clientAccessGate has verified the matching permission and confined the
 * request to a project they've been granted, so this does not widen access on
 * its own. Suppliers remain excluded.
 */
export function requireTeamMemberOrClient(req: Request, res: Response, next: NextFunction): void {
  // Development bypass — matches requireTeamMember. Client containment does not
  // depend on this middleware; clientAccessGate has no dev bypass.
  if (process.env.NODE_ENV === 'development') {
    next();
    return;
  }

  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (req.user.userCategory !== 'team' && req.user.userCategory !== 'client') {
    res.status(403).json({ error: 'Team member access required' });
    return;
  }

  next();
}

/**
 * BuildPro platform-staff (super-admin) middleware. Gates cross-tenant features
 * that intentionally cross company isolation (e.g. the suggestion review page).
 * This is deliberately NOT bypassed in development — staff status is a real
 * server-side flag on the user record (`isPlatformStaff`) so the gate behaves
 * identically in dev and production. Grant access by setting the column on a
 * user row directly (no self-serve UI).
 */
export function requirePlatformStaff(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (!req.user.isPlatformStaff) {
    res.status(403).json({ error: 'Morada staff access required' });
    return;
  }

  next();
}