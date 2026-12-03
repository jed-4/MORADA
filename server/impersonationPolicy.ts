/**
 * "View as client" — the pure half: who may start it, what it may do, and how
 * to tell a request is impersonating. No database imports, so it is testable
 * on its own. The routes and audit writes are in server/impersonation.ts,
 * which also explains the design.
 */
import type { NextFunction, Request, Response } from "express";
import { isAdminRole } from "./middleware/adminRole";

export const IMPERSONATION_EXIT_PATH = "/api/impersonation/exit";
export const IMPERSONATION_START_PATH = "/api/impersonation/start";

export type ImpersonationState = {
  staffUserId: string;
  staffName: string;
  clientUserId: string;
  clientName: string;
  contactId: string | null;
  companyId: string;
  startedAt: string;
};

/** What GET /api/auth/user tells the browser, so it can draw the banner. */
export type ImpersonationSummary = {
  staffName: string;
  clientName: string;
  contactId: string | null;
  startedAt: string;
  returnTo: string;
};

export function getImpersonation(req: Request): ImpersonationState | null {
  const state = (req.session as any)?.impersonation as ImpersonationState | undefined;
  return state && state.staffUserId && state.clientUserId ? state : null;
}

/**
 * True while a staff admin is viewing as a client. GET handlers that record
 * "the client opened this" must skip the write when this is true.
 */
export function isImpersonating(req: Request): boolean {
  return getImpersonation(req) !== null;
}

export function returnPathFor(state: Pick<ImpersonationState, "contactId">): string {
  return state.contactId
    ? `/contacts?id=${encodeURIComponent(state.contactId)}`
    : "/contacts";
}

export function impersonationSummary(req: Request): ImpersonationSummary | null {
  const state = getImpersonation(req);
  if (!state) return null;
  return {
    staffName: state.staffName,
    clientName: state.clientName,
    contactId: state.contactId,
    startedAt: state.startedAt,
    returnTo: returnPathFor(state),
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
export const LOGOUT_PATHS = new Set(["/api/logout", "/api/auth/logout"]);

/** The one decision the read-only guard makes. */
export function impersonationAllows(method: string, path: string): boolean {
  const m = method.toUpperCase();
  if (SAFE_METHODS.has(m)) return true;
  if (m === "POST" && path === IMPERSONATION_EXIT_PATH) return true;
  // Logging out ends the staff session altogether, which is a safe way out.
  if (LOGOUT_PATHS.has(path)) return true;
  return false;
}

/**
 * Refuse every write while impersonating. Mounted app-wide right after the
 * session middleware (server/auth.ts setupAuth), ahead of every route — the
 * login routes included — so a route added later cannot slip past it.
 * `onLogout` records the end of the session before logout destroys it.
 */
export function createImpersonationReadOnlyGuard(
  onLogout: (state: ImpersonationState) => Promise<void>,
) {
  return function impersonationReadOnlyGuard(req: Request, res: Response, next: NextFunction): void {
    const state = getImpersonation(req);
    if (!state) return next();
    // originalUrl, not req.path: this is app-level, and a router mount must
    // not change what is matched.
    const path = (req.originalUrl || req.url || "").split("?")[0];
    if (impersonationAllows(req.method, path)) {
      if (LOGOUT_PATHS.has(path)) {
        onLogout(state).catch(() => {}).finally(() => next());
        return;
      }
      return next();
    }
    res.status(403).json({
      error: "read_only_view_as_client",
      message: `You're viewing the portal as ${state.clientName}. It's read-only — exit to make changes.`,
    });
  };
}

export type StartDecision =
  | { ok: true }
  | { ok: false; status: number; error: string };

type UserLike = {
  id: string;
  companyId?: string | null;
  userCategory?: string | null;
  isActive?: boolean | null;
};

/**
 * Who may view as whom. Only a team member on a BUILT-IN admin-like role (the
 * same rule as requirePermission's admin bypass), and only an active client
 * user in the same company. No development bypass: this is the one check that
 * keeps staff from borrowing a client's identity.
 */
export function decideImpersonationStart(input: {
  staff: UserLike | null | undefined;
  staffRole: { name?: string | null; isBuiltIn?: boolean | null } | null | undefined;
  target: UserLike | null | undefined;
  alreadyImpersonating: boolean;
}): StartDecision {
  const { staff, staffRole, target, alreadyImpersonating } = input;
  const noLogin = { ok: false as const, status: 404, error: "This contact has no portal login to view as." };
  if (alreadyImpersonating) return { ok: false, status: 409, error: "Exit the current client view first." };
  if (!staff || staff.isActive === false) return { ok: false, status: 401, error: "Authentication required" };
  if (staff.userCategory !== "team") return { ok: false, status: 403, error: "Only team admins can view as a client." };
  if (!staffRole || !isAdminRole(staffRole)) {
    return { ok: false, status: 403, error: "Only admins can view as a client." };
  }
  if (!staff.companyId) return { ok: false, status: 403, error: "No company context" };
  if (!target || target.companyId !== staff.companyId) return noLogin;
  if (target.userCategory !== "client") {
    return { ok: false, status: 400, error: "You can only view as a client portal user." };
  }
  if (target.id === staff.id) return { ok: false, status: 400, error: "You can't view as yourself." };
  if (target.isActive === false) {
    return { ok: false, status: 400, error: "This client's portal access is revoked, so there's nothing to view." };
  }
  return { ok: true };
}
