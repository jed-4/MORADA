import type { Request, RequestHandler, Response } from "express";

/**
 * Session authentication, kept free of the storage import so it can be tested
 * without a database (see server/__tests__/auth-session-errors.test.ts).
 *
 * The rule that matters: **401 means "you are not signed in" and nothing
 * else.** The web and phone clients send the user to the login page on a 401,
 * so answering 401 when the database merely hiccupped (Neon timeout,
 * ECONNRESET, a TLS drop) signed people out for no reason — and a refresh
 * "fixed" it, because their session row was never touched. A failure to look
 * the user up is answered 503, which the clients treat as "try again".
 */

/** Body sent with the 503. `code` lets a client tell this apart from a real 503. */
export const AUTH_STORE_UNAVAILABLE = {
  message: "We couldn't check your sign-in just now. Please try again in a moment.",
  error: "We couldn't check your sign-in just now. Please try again in a moment.",
  code: "AUTH_STORE_UNAVAILABLE",
} as const;

export function respondAuthStoreUnavailable(res: Response): void {
  if (res.headersSent) return;
  // Short hint for anything that honours it; the clients retry on their own.
  res.setHeader("Retry-After", "2");
  res.status(503).json(AUTH_STORE_UNAVAILABLE);
}

type SessionUser = {
  id: string;
  isActive?: boolean | null;
  companyId?: string | null;
  roleId?: string | null;
};

/**
 * Builds the `isAuthenticated` middleware around a user lookup.
 *
 *   no session userId          → 401
 *   lookup finds no user       → 401
 *   user is deactivated        → 401 (and the session is destroyed)
 *   lookup THROWS (DB trouble) → 503, session left alone
 */
export function createIsAuthenticated(
  getUser: (id: string) => Promise<SessionUser | undefined | null>,
): RequestHandler {
  return async (req: Request, res: Response, next) => {
    const userId = (req.session as any)?.userId;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    let user: SessionUser | undefined | null;
    try {
      user = await getUser(userId);
    } catch (error) {
      console.error("[Auth] Could not load the signed-in user (answering 503, not 401):", error);
      return respondAuthStoreUnavailable(res);
    }

    if (!user) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    // Deactivated (revoked) accounts must not keep an authenticated session
    // alive — mirrors the isActive check in middleware/auth.ts requireAuth.
    if (!user.isActive) {
      req.session.destroy(() => {});
      return res.status(401).json({ message: "Unauthorized" });
    }

    // Attach user to request for use in routes
    (req as any).user = user;
    (req as any).userId = user.id;
    (req as any).companyId = user.companyId;
    (req as any).roleId = user.roleId;

    next();
  };
}
