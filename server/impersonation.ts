/**
 * "View as client" — a staff admin sees the signed-in client portal exactly as
 * one client does, to audit what clients can reach.
 *
 * This is SERVER-side impersonation on purpose. Everything a client may see is
 * decided on the server (clientAccessGate's allow-list and response shapers,
 * plus the client branches in routes.ts). A browser-only "pretend to be a
 * client" would still receive staff-shaped responses and hide exactly the
 * leaks the mode exists to find.
 *
 * How it works: starting swaps the session's identity fields
 * (userId / companyId / roleId) to the client's and parks the real staff id in
 * `session.impersonation`. Everything that resolves the acting user reads
 * those session fields — requireAuth, isAuthenticated, the development
 * injection in routes.ts (which builds req.user.dbUser from session.userId),
 * clientAccessGate's resolveActingUser, the socket handshake — so req.user IS
 * the client for every route, permission check and getUserProjectAccess
 * lookup. Only four things know about impersonation:
 *
 *  1. Read-only. The guard (impersonationPolicy.ts) refuses every
 *     non-GET/HEAD/OPTIONS request except exit and logout. That covers
 *     notification mark-read and POST /api/channels/:id/read.
 *  2. No view tracking. GET handlers that stamp "client opened this" call
 *     isImpersonating(req) and skip the write.
 *  3. No socket. socketManager refuses the connection (mark_read, presence,
 *     and the "viewing" flag that suppresses the real client's pushes).
 *  4. Audit. Start and stop each write an `activities` row on the company.
 */
import type { Express, NextFunction, Request, Response } from "express";
import { db } from "./db";
import { activities } from "@shared/schema";
import { storage } from "./storage";
import { allowIdentitySwitch, newIdentityEpoch } from "./sessionIdentityGuard";
import {
  IMPERSONATION_EXIT_PATH,
  IMPERSONATION_START_PATH,
  createImpersonationReadOnlyGuard,
  createImpersonationExpiry,
  decideImpersonationStart,
  getImpersonation,
  isImpersonating,
  returnPathFor,
  type ImpersonationState,
} from "./impersonationPolicy";

export { isImpersonating, impersonationSummary } from "./impersonationPolicy";

function displayName(u: any): string {
  const full = [u?.firstName, u?.lastName].filter(Boolean).join(" ").trim();
  return full || u?.name || u?.email || "Unknown";
}

async function recordImpersonationEvent(
  kind: "started" | "ended",
  state: ImpersonationState,
  extra: Record<string, unknown> = {},
): Promise<void> {
  try {
    await db.insert(activities).values({
      companyId: state.companyId,
      projectId: null,
      userId: state.staffUserId,
      userName: state.staffName,
      activityType: "other",
      action: kind === "started" ? "impersonation_started" : "impersonation_ended",
      description:
        kind === "started"
          ? `${state.staffName} started viewing the client portal as ${state.clientName} (read-only)`
          : `${state.staffName} stopped viewing the client portal as ${state.clientName}`,
      entityId: state.clientUserId,
      entityName: state.clientName,
      metadata: {
        staffUserId: state.staffUserId,
        clientUserId: state.clientUserId,
        contactId: state.contactId,
        startedAt: state.startedAt,
        ...(kind === "ended" ? { endedAt: new Date().toISOString() } : {}),
        ...extra,
      },
    } as any);
  } catch (error) {
    console.error(`[impersonation] failed to record ${kind}:`, error);
    // No audit row, no impersonation. An unrecorded END still ends it.
    if (kind === "started") throw error;
  }
}

export const impersonationReadOnlyGuard = createImpersonationReadOnlyGuard((state) =>
  recordImpersonationEvent("ended", state, { reason: "logout" }),
);

function saveSession(req: Request): Promise<void> {
  return new Promise((resolve, reject) => req.session.save((err) => (err ? reject(err) : resolve())));
}

/**
 * Change who the session is. A new identityEpoch makes the store drop the
 * late saves of requests that loaded the session before this (see
 * sessionIdentityGuard.ts) — without it they write the old identity back.
 */
async function switchSessionIdentity(req: Request, apply: (session: any) => void): Promise<void> {
  const session = req.session as any;
  apply(session);
  session.identityEpoch = newIdentityEpoch();
  allowIdentitySwitch(req.sessionID, session.identityEpoch);
  await saveSession(req);
}

/**
 * Put the staff member's own identity back on the session. Shared by Exit
 * and the 30-minute timeout. Returns false when the staff account has since
 * been deactivated — the session is then destroyed, not handed back.
 */
async function endImpersonation(
  req: Request,
  state: ImpersonationState,
  reason: "exit" | "timeout",
): Promise<boolean> {
  const staff = await storage.getUser(state.staffUserId);
  if (!staff || !staff.isActive) {
    const session = req.session as any;
    delete session.impersonation;
    session.userId = undefined;
    await recordImpersonationEvent("ended", state, { reason: "staff_inactive" });
    req.session.destroy(() => {});
    return false;
  }
  await switchSessionIdentity(req, (session) => {
    delete session.impersonation;
    session.userId = staff.id;
    session.companyId = staff.companyId;
    session.roleId = staff.roleId;
  });
  // Several requests can arrive together after the deadline (a reload pulls
  // in /api/auth/user alongside the page): one audit row per view.
  if (claimEndRecord(state)) await recordImpersonationEvent("ended", state, { reason });
  return true;
}

const endedViews = new Map<string, number>();
function claimEndRecord(state: ImpersonationState): boolean {
  const key = `${state.staffUserId}:${state.clientUserId}:${state.startedAt}`;
  const now = Date.now();
  endedViews.forEach((at, k) => {
    if (now - at > 10 * 60_000) endedViews.delete(k);
  });
  if (endedViews.has(key)) return false;
  endedViews.set(key, now);
  return true;
}

/** Ends a client view that has run its 30 minutes, on the next request. */
export const impersonationExpiry = createImpersonationExpiry(async (req, state) => {
  await endImpersonation(req, state, "timeout");
});

/**
 * Exit is registered BEFORE the global /api auth middleware and
 * clientAccessGate: while impersonating, the session is a client session, and
 * the gate (correctly) refuses a client anything off its allow-list.
 */
export function registerImpersonationExit(app: Express): void {
  app.post(IMPERSONATION_EXIT_PATH, async (req, res) => {
    const state = getImpersonation(req);
    if (!state) return res.json({ ok: true, returnTo: "/" });
    try {
      // Past 30 minutes this still ends it as a plain exit: the person was
      // here and pressed the button.
      const ok = await endImpersonation(req, state, "exit");
      if (!ok) return res.status(401).json({ error: "Your account is no longer active." });
      res.json({ ok: true, returnTo: returnPathFor(state) });
    } catch (error) {
      console.error("[impersonation] exit failed:", error);
      res.status(500).json({ error: "Couldn't exit the client view. Log out to end it." });
    }
  });
}

/** Start sits behind the normal auth stack; `auth` is requireAuth. */
export function registerImpersonationStart(
  app: Express,
  auth: (req: Request, res: Response, next: NextFunction) => unknown,
): void {
  app.post(IMPERSONATION_START_PATH, auth as any, async (req, res) => {
    try {
      const contactId = typeof req.body?.contactId === "string" ? req.body.contactId : "";
      if (!contactId) return res.status(400).json({ error: "contactId is required" });

      // Resolve the real user from the session row, never from req.user's
      // shape (the development injection builds a lighter object).
      const sessionUserId = (req.session as any)?.userId as string | undefined;
      const staff = sessionUserId ? await storage.getUser(sessionUserId) : undefined;
      const staffRole =
        staff?.roleId && staff.companyId ? await storage.getUserRole(staff.roleId, staff.companyId) : undefined;

      // The contact must be this company's before we look up its login.
      const contact = staff?.companyId ? await storage.getContact(contactId, staff.companyId) : undefined;
      const target = contact ? await storage.getUserByContactId(contact.id) : undefined;

      const decision = decideImpersonationStart({
        staff: staff as any,
        staffRole: staffRole as any,
        target: target as any,
        alreadyImpersonating: isImpersonating(req),
      });
      if (!decision.ok) return res.status(decision.status).json({ error: decision.error });

      const clientName = displayName(target);
      const state: ImpersonationState = {
        staffUserId: staff!.id,
        staffName: displayName(staff),
        clientUserId: target!.id,
        clientName: clientName === "Unknown" ? displayName(contact) : clientName,
        contactId: contact!.id,
        companyId: staff!.companyId!,
        startedAt: new Date().toISOString(),
      };

      // Audit first: no record, no impersonation.
      await recordImpersonationEvent("started", state, {
        ip: req.ip,
        userAgent: req.headers["user-agent"] ?? null,
      });

      await switchSessionIdentity(req, (session) => {
        session.impersonation = state;
        session.userId = target!.id;
        session.companyId = target!.companyId;
        session.roleId = target!.roleId;
      });

      res.json({ ok: true, clientName: state.clientName });
    } catch (error) {
      console.error("[impersonation] start failed:", error);
      res.status(500).json({ error: "Couldn't start the client view." });
    }
  });
}
