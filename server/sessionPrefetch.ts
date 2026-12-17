/**
 * Round 9b §1.1 — one database trip for "who is this?".
 *
 * Every API request used to pay three round trips before its handler ran:
 * the session store read the `sessions` row, requireAuth read the `users` row
 * (twice on routes that also list requireAuth inline), and — because the
 * session ran with resave + rolling — the session row was written back as the
 * response finished. At ~400ms a trip to Neon that was over a second per
 * request, on every one of the 20-odd requests an estimate page opens with.
 *
 * Now:
 *  - The store's `get` reads the session, the signed-in user and the user's
 *    company plan in ONE joined query. Nothing is cached between requests, so
 *    a logout, a deactivation, a role change or a plan change is seen by the
 *    very next request on every server instance — the same freshness as
 *    before, one trip instead of two or three.
 *  - The session is only written when it changes, or once every
 *    SESSION_REFRESH_MS to slide its expiry forward (see sessionRefreshDue).
 *    A plain GET writes nothing.
 */
import type { NextFunction, Request, Response } from "express";
import { and, eq, gte, sql } from "drizzle-orm";
import { json, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";
import { db } from "./db";
import * as schema from "@shared/schema";
import type { User } from "@shared/schema";
import { sessionRefreshDue } from "./sessionRefresh";

export { SESSION_REFRESH_MS, sessionRefreshDue } from "./sessionRefresh";

/** The `sessions` table connect-pg-simple owns. Declared here only to read it. */
const sessionsTable = pgTable("sessions", {
  sid: varchar("sid").primaryKey(),
  sess: json("sess").notNull(),
  expire: timestamp("expire").notNull(),
});

export interface PrefetchedAuth {
  /** The userId the session carried when it was read. */
  userId: string;
  user: User | null;
  plan: { companyId: string; planStatus: string | null; trialEndsAt: Date | null } | null;
}

/** sid → what the store read alongside it. Taken by the request straight after. */
const pending = new Map<string, PrefetchedAuth & { at: number }>();
const PENDING_TTL_MS = 30_000;

function remember(sid: string, entry: PrefetchedAuth): void {
  pending.set(sid, { ...entry, at: Date.now() });
  if (pending.size > 200) {
    const cutoff = Date.now() - PENDING_TTL_MS;
    pending.forEach((v, k) => {
      if (v.at < cutoff) pending.delete(k);
    });
  }
}

/** Test hook. */
export function _pendingSize(): number {
  return pending.size;
}

/**
 * Replace a connect-pg-simple store's `get` with the joined read. Same
 * contract as the stock one: (err) on DB trouble, (null) for no/expired
 * session, (null, sess) otherwise; an unreadable row is destroyed.
 */
export function installSessionPrefetch(store: any): void {
  store.get = function prefetchingGet(sid: string, fn: (err: unknown, sess?: any) => void) {
    db.select({
      sess: sessionsTable.sess,
      user: schema.users,
      planCompanyId: schema.companies.id,
      planStatus: schema.companies.planStatus,
      trialEndsAt: schema.companies.trialEndsAt,
    })
      .from(sessionsTable)
      .leftJoin(schema.users, eq(schema.users.id, sql`(${sessionsTable.sess}->>'userId')`))
      .leftJoin(schema.companies, eq(schema.companies.id, schema.users.companyId))
      .where(and(eq(sessionsTable.sid, sid), gte(sessionsTable.expire, new Date())))
      .limit(1)
      .then(
        (rows) => {
          const row = rows[0];
          // eslint-disable-next-line unicorn/no-null
          if (!row) return fn(null);
          let sess: any;
          try {
            sess = typeof row.sess === "string" ? JSON.parse(row.sess) : row.sess;
          } catch {
            return this.destroy(sid, fn);
          }
          const userId = typeof sess?.userId === "string" ? sess.userId : null;
          if (userId) {
            remember(sid, {
              userId,
              user: (row.user as User | null) ?? null,
              plan: row.planCompanyId
                ? { companyId: row.planCompanyId, planStatus: row.planStatus ?? null, trialEndsAt: row.trialEndsAt ?? null }
                : null,
            });
          }
          // eslint-disable-next-line unicorn/no-null
          return fn(null, sess);
        },
        (err) => fn(err),
      );
  };
}

/**
 * Right after the session middleware: move what the store read for this
 * request's session onto the request. Only trusted while the session still
 * names the same user (an identity switch mid-request reads fresh).
 */
export function attachPrefetchedAuth(req: Request, _res: Response, next: NextFunction): void {
  const sid = (req as any).sessionID as string | undefined;
  if (sid) {
    const entry = pending.get(sid);
    if (entry) {
      pending.delete(sid);
      if (Date.now() - entry.at < PENDING_TTL_MS) (req as any).__prefetchedAuth = entry;
    }
  }
  next();
}

function prefetchFor(req: Request | undefined, userId: string): PrefetchedAuth | null {
  const entry = (req as any)?.__prefetchedAuth as PrefetchedAuth | undefined;
  return entry && entry.userId === userId ? entry : null;
}

/**
 * The signed-in user for this request: the row read with the session when it
 * is for the same user, else a fresh read. `undefined` = no such user.
 */
export async function sessionUser(
  req: Request | undefined,
  userId: string,
  load: (id: string) => Promise<User | undefined>,
): Promise<User | undefined> {
  const pre = prefetchFor(req, userId);
  if (pre) return pre.user ?? undefined;
  return load(userId);
}

/** The company plan read with the session, when it is for this company. */
export function prefetchedPlan(req: Request | undefined, companyId: string): PrefetchedAuth["plan"] {
  const userId = (req as any)?.session?.userId;
  if (!userId) return null;
  const pre = prefetchFor(req, userId);
  return pre?.plan && pre.plan.companyId === companyId ? pre.plan : null;
}

// ── Sliding expiry without a write per request ──────────────────────────────

/**
 * After the session middleware. A signed-in session is marked seen (which
 * re-saves it and re-sends the cookie with a fresh expiry) at most once every
 * SESSION_REFRESH_MS. Anything else leaves it untouched, so it isn't saved.
 */
export function refreshSessionWhenDue(req: Request, _res: Response, next: NextFunction): void {
  const s = req.session as any;
  if (s?.userId) {
    const maxAge = s.cookie?.originalMaxAge ?? undefined;
    const expires = s.cookie?.expires ? new Date(s.cookie.expires).getTime() : null;
    if (sessionRefreshDue(s.lastSeenAt, Date.now(), maxAge, expires)) {
      s.lastSeenAt = Date.now();
      if (typeof s.touch === "function") s.touch();
    }
  }
  next();
}
