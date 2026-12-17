import type { Request, RequestHandler, Response } from "express";
import * as signature from "cookie-signature";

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
 * Why a request was answered 401. Logged on every 401 so a sign-out can be
 * traced to its cause instead of guessed at.
 *
 *   no_cookie            the browser sent no session cookie at all
 *   cookie_unreadable    a cookie came, but its signature doesn't match
 *                        SESSION_SECRET (the secret changed, or a mangled cookie)
 *   session_not_found    a valid cookie came, but the store had no row for it:
 *                        expired, pruned, or deleted
 *   session_has_no_user  the row exists but carries no userId: the normal state
 *                        of a signed-out browser, or a signed-in session whose
 *                        userId was overwritten
 *   user_not_found       the session names a user that no longer exists
 *   user_inactive        the user is archived / deactivated (session destroyed)
 */
export type SignedOutReason =
  | "no_cookie"
  | "cookie_unreadable"
  | "session_not_found"
  | "session_has_no_user"
  | "user_not_found"
  | "user_inactive";

export type SignedOutEvent = {
  reason: SignedOutReason;
  /** Request path, without the query string. */
  path: string;
  /** "mobile" when the phone app sent its session header, otherwise "web". */
  client: "web" | "mobile";
  /** The page the request came from (Referer path), ids replaced by *. */
  page: string | null;
  /** The user the session named, for user_not_found / user_inactive. */
  userId?: string;
};

const SESSION_COOKIE = "connect.sid";

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * Why there is no userId on this request's session. express-session swaps in a
 * fresh, empty session when the cookie's id has no row in the store, so a
 * cookie id that differs from req.sessionID means the row was gone.
 */
export function missingSessionReason(
  req: Pick<Request, "headers"> & { sessionID?: string },
  secret: string | undefined,
): SignedOutReason {
  const value = readCookie(req.headers.cookie as string | undefined, SESSION_COOKIE);
  if (!value) return "no_cookie";
  if (!value.startsWith("s:")) return "cookie_unreadable";
  // Without the secret the id can still be read, just not verified.
  const sid = secret
    ? signature.unsign(value.slice(2), secret)
    : value.slice(2, value.lastIndexOf(".") > 2 ? value.lastIndexOf(".") : undefined);
  if (sid === false || !sid) return "cookie_unreadable";
  return sid === req.sessionID ? "session_has_no_user" : "session_not_found";
}

// The page a request came from, with ids and the query string stripped:
// "/projects/3f2a…/estimates/9b1c…?x=1" becomes "/projects/*/estimates/*".
export function pageFromReferer(referer: string | undefined): string | null {
  if (!referer) return null;
  let path: string;
  try {
    path = new URL(referer).pathname;
  } catch {
    return null;
  }
  return path
    .split("/")
    .map((seg) => (/^[0-9a-f-]{8,}$/i.test(seg) || /^\d+$/.test(seg) ? "*" : seg))
    .join("/");
}

export function describeSignedOut(
  req: Request,
  reason: SignedOutReason,
  userId?: string,
): SignedOutEvent {
  const client =
    req.headers["x-client"] === "mobile" && req.headers["x-session-id"] ? "mobile" : "web";
  return {
    reason,
    path: (req.originalUrl || req.url || "").split("?")[0],
    client,
    page: pageFromReferer(req.headers.referer as string | undefined),
    ...(userId ? { userId } : {}),
  };
}

export function logSignedOut(event: SignedOutEvent): void {
  const parts = [`reason=${event.reason}`, `client=${event.client}`, `path=${event.path}`];
  if (event.page) parts.push(`page=${event.page}`);
  if (event.userId) parts.push(`user=${event.userId}`);
  console.warn(`[Auth] 401 ${parts.join(" ")}`);
}

export type IsAuthenticatedOptions = {
  /** SESSION_SECRET, to tell an unreadable cookie from a missing session row. */
  sessionSecret?: string;
  /** Called on every 401. Defaults to a console line (logSignedOut). */
  onSignedOut?: (event: SignedOutEvent) => void;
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
  getUser: (id: string, req?: Request) => Promise<SessionUser | undefined | null>,
  options: IsAuthenticatedOptions = {},
): RequestHandler {
  const report = (event: SignedOutEvent) => {
    try {
      (options.onSignedOut ?? logSignedOut)(event);
    } catch {
      /* reporting must never change the answer */
    }
  };

  return async (req: Request, res: Response, next) => {
    const userId = (req.session as any)?.userId;

    if (!userId) {
      report(describeSignedOut(req, missingSessionReason(req as any, options.sessionSecret)));
      return res.status(401).json({ message: "Unauthorized" });
    }

    let user: SessionUser | undefined | null;
    try {
      user = await getUser(userId, req);
    } catch (error) {
      console.error("[Auth] Could not load the signed-in user (answering 503, not 401):", error);
      return respondAuthStoreUnavailable(res);
    }

    if (!user) {
      report(describeSignedOut(req, "user_not_found", userId));
      return res.status(401).json({ message: "Unauthorized" });
    }

    // Deactivated (revoked) accounts must not keep an authenticated session
    // alive — mirrors the isActive check in middleware/auth.ts requireAuth.
    if (!user.isActive) {
      report(describeSignedOut(req, "user_inactive", userId));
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
