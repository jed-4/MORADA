import { sessionUser } from "../sessionPrefetch";
import type { Request, Response, NextFunction } from "express";
import { storage } from "../storage";
import { respondAuthStoreUnavailable } from "../authSession";
import type { User } from "@shared/schema";
import { resolveVariationDocumentColumns } from "@shared/variationDocumentColumns";
import { PORTAL_KEYS } from "@shared/clientPortalPermissions";
import { isClaimInClientSchedule } from "@shared/claimSchedule";
import { isPublicProposalShareRoute } from "./publicProposalRoutes";
import {
  isSiteDiaryClientVisible,
  projectClientScheduleItem,
  projectClientSiteDiaryEntry,
  isInvoiceClientVisible,
  projectClientClaimForecast,
  isVariationClientVisible,
  projectClientAllowance,
  projectClientProject,
  projectClientInvoice,
  projectClientInvoiceItem,
  projectClientInvoicePayments,
  projectClientVariation,
  projectClientVariationItems,
} from "../clientProjections";
import { rollVariationMarkup } from "@shared/variationMarkupRollIn";
import { timesheetTotalExGstCents } from "@shared/money";

/**
 * Client-session gate.
 *
 * Clients (users.userCategory === "client") live inside the same app as the
 * team, so every route they can reach must be deliberate. This middleware is
 * the single choke point for that: it runs once, early, and is a no-op for
 * every non-client session — team/supplier/admin paths are untouched.
 *
 * For a client session it enforces three things:
 *   1. Deny-by-default. Only routes in ALLOW_RULES are reachable; anything
 *      else 403s. Most project sub-resource routes have no permission check of
 *      their own, so this allow-list — not the routes — is what contains a
 *      client.
 *   2. Permission. Each rule names a client portal key (portal.*, see
 *      shared/clientPortalPermissions.ts) + action, checked against the
 *      role's persisted permissions, so a tick in Roles & Permissions is the
 *      single source of truth for what a client can see.
 *   3. Project scope. Project-scoped rules resolve the target project and
 *      reject anything outside the client's userProjectAccess grants. Without
 *      this a client could read any project in the builder's company, since
 *      the routes themselves only check companyId.
 *
 * Deliberately has NO development bypass (unlike requirePermission /
 * requireTeamMember): client containment is the whole point of this gate, so
 * it must behave identically in dev and prod.
 */

type PermissionAction =
  | "view"
  | "add"
  | "edit"
  | "delete"
  | "approve"
  | "send"
  | "convert"
  | "summary_only";

type ProjectResolver = (req: Request) => Promise<string | null>;

/** Returned by a shaper to answer 404 instead of the route's body. */
export const HIDE_FROM_CLIENT = Symbol("hideFromClient");

/**
 * Rewrites a successful JSON body into what the client may see. Runs AFTER the
 * route handler, so the route stays client-agnostic and this file remains the
 * one place that decides what a client session receives.
 */
type ResponseShaper = (
  body: any,
  req: Request,
  user: User,
  /**
   * The gate-relative path ("/variations/:id/items"), captured when the gate
   * ran. Shapers run inside the route's res.json, and by then Express has
   * restored req.url to the full "/api/..." path — so req.path must NOT be
   * read inside a shaper.
   */
  path: string,
) => Promise<any | typeof HIDE_FROM_CLIENT>;

interface AllowRule {
  methods: string[];
  pattern: RegExp;
  /** Omitted = reachable by any client session (app-shell essentials). */
  permission?: [string, PermissionAction];
  /** Resolves the project this request targets; omit for non-project routes. */
  project?: ProjectResolver;
  /** Extra resource-level check (e.g. channel membership). false → 403. */
  check?: (req: Request, user: User) => Promise<boolean>;
  /** Projects the response body for a client. Omitted = sent as-is. */
  shape?: ResponseShaper;
  /**
   * Narrows the match beyond method + path (e.g. on the query string). A rule
   * whose `when` is false is skipped and matching moves on to the next rule.
   */
  when?: (req: Request) => boolean;
}

// Paths are matched WITHOUT the /api prefix — this middleware is mounted with
// app.use('/api', ...), so req.path is already relative.

const projectFromQuery: ProjectResolver = async (req) =>
  (req.query.projectId as string) || null;

/** /projects/:projectId/... */
const projectParam: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/projects\/([^/]+)/);
  return m ? m[1] : null;
};

/** Resolve the project by loading the resource the path points at. */
const projectViaSelection: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/selections\/([^/]+)/);
  if (!m) return null;
  const selection = await storage.getSelection(m[1]);
  return selection?.projectId ?? null;
};

const projectViaSelectionOption: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/selection-options\/([^/]+)/);
  if (!m) return null;
  const option = await storage.getSelectionOption(m[1]);
  if (!option) return null;
  const selection = await storage.getSelection(option.selectionId);
  return selection?.projectId ?? null;
};

/**
 * /reviews/:id/... — resolve the project a review item belongs to.
 *
 * Company-scoped at the lookup: a client quoting another tenant's review id
 * resolves to nothing and the gate denies, rather than leaking the fact that
 * the id exists by returning a project the client then fails on.
 */
const projectViaReviewItem: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/reviews\/([^/]+)/);
  if (!m) return null;
  const companyId = (req as any).__clientAccessUser?.companyId;
  if (!companyId) return null;
  const item = await storage.getReviewItem(m[1], companyId);
  return item?.projectId ?? null;
};

const projectViaVariation: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/variations\/([^/]+)/);
  if (!m) return null;
  const variation = await storage.getVariation(m[1]);
  return variation?.projectId ?? null;
};

const projectViaClientInvoice: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/client-invoices\/([^/]+)/);
  if (!m) return null;
  const invoice = await storage.getClientInvoice(m[1]);
  return invoice?.projectId ?? null;
};

const projectViaSchedule: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/schedules\/([^/]+)/);
  if (!m) return null;
  // getSchedule() takes a projectId — getScheduleById() is the id lookup.
  const schedule = await storage.getScheduleById(m[1]);
  return schedule?.projectId ?? null;
};

const projectViaSiteDiaryEntry: ProjectResolver = async (req) => {
  const m = req.path.match(/^\/site-diary-entries\/([^/]+)/);
  if (!m) return null;
  const entry = await storage.getSiteDiaryEntry(m[1]);
  return (entry as any)?.projectId ?? null;
};

// ── Resource checks ─────────────────────────────────────────────────────────

/**
 * /channels/:id/... — the client must be a MEMBER of the channel. The routes
 * only check the channel is in the caller's company, so without this a client
 * holding any channel id could post into an internal team channel.
 */
const isChannelMember = async (req: Request, user: User): Promise<boolean> => {
  const m = req.path.match(/^\/channels\/([^/]+)/);
  if (!m || !user.companyId) return false;
  const channel = await storage.getChannel(m[1], user.companyId);
  if (!channel) return false;
  const members = await storage.getChannelMembers(m[1]);
  return members.some((member) => member.userId === user.id);
};

/** /messages/:id/... — the message's channel, then the same membership test. */
const isMessageChannelMember = async (req: Request, user: User): Promise<boolean> => {
  const m = req.path.match(/^\/messages\/([^/]+)/);
  if (!m || !user.companyId) return false;
  const message = await storage.getMessage(m[1]);
  if (!message) return false;
  const channel = await storage.getChannel(message.channelId, user.companyId);
  if (!channel) return false;
  const members = await storage.getChannelMembers(message.channelId);
  return members.some((member) => member.userId === user.id);
};

// ── Response shapers ────────────────────────────────────────────────────────

const variationIdFromPath = (path: string) => path.match(/^\/variations\/([^/]+)/)?.[1] ?? null;
const invoiceIdFromPath = (path: string) => path.match(/^\/client-invoices\/([^/]+)/)?.[1] ?? null;

/** A variation for the client, by its own columns: the markup is left out when
 *  the document was set not to show it. */
const clientVariation = (v: any, settings: any) => ({
  ...projectClientVariation(v, resolveVariationDocumentColumns(v.pdfColumns, settings?.variationPdfColumns)),
  projectId: v.projectId,
});
const companySettingsFor = async (user: { companyId?: string | null }): Promise<any> =>
  user.companyId ? await storage.getCompanySettings(user.companyId).catch(() => undefined) : undefined;

const shapeVariationList: ResponseShaper = async (body, _req, user) => {
  if (!Array.isArray(body)) return HIDE_FROM_CLIENT;
  const settings = await companySettingsFor(user);
  return body.filter(isVariationClientVisible).map((v: any) => clientVariation(v, settings));
};

const shapeVariation: ResponseShaper = async (body, _req, user) =>
  isVariationClientVisible(body) ? clientVariation(body, await companySettingsFor(user)) : HIDE_FROM_CLIENT;

const shapeVariationItems: ResponseShaper = async (body, _req, user, path) => {
  const id = variationIdFromPath(path);
  const variation = id ? await storage.getVariation(id) : undefined;
  if (!isVariationClientVisible(variation) || !Array.isArray(body)) return HIDE_FROM_CLIENT;
  const settings = user.companyId
    ? await storage.getCompanySettings(user.companyId).catch(() => undefined)
    : undefined;
  // Same column resolution as the emailed portal: a column the builder turned
  // off on this document never leaves the server.
  const columns = resolveVariationDocumentColumns(
    (variation as any).pdfColumns,
    (settings as any)?.variationPdfColumns,
  );
  const costCodeLabels: Record<string, string> = {};
  if (columns.costCode && user.companyId) {
    const codes = await storage.getCostCodes(user.companyId).catch(() => []);
    for (const c of codes as any[]) costCodeLabels[c.id] = `${c.code} - ${c.title}`;
  }
  let items = body;
  if (!columns.markupLine) {
    // Same roll-in as the document, over the same rows, so the two agree.
    const [bills, timesheets] = await Promise.all([
      storage.getVariationBills(id!),
      storage.getVariationTimesheets(id!),
    ]);
    const labourExCents = timesheets.reduce((sum: number, t: any) => sum + timesheetTotalExGstCents(t), 0);
    items = rollVariationMarkup({ variation, items: body, bills, labourExCents }).items;
  }
  return projectClientVariationItems(items, columns, costCodeLabels);
};

/** Projects: an allow-list, never the raw row (see projectClientProject). */
const shapeProjectList: ResponseShaper = async (body) =>
  Array.isArray(body) ? body.map(projectClientProject) : HIDE_FROM_CLIENT;

const shapeProject: ResponseShaper = async (body) =>
  body && typeof body === "object" && !Array.isArray(body) ? projectClientProject(body) : HIDE_FROM_CLIENT;

/**
 * The claims list a client gets: issued claims in full, plus the SHARED but
 * not-yet-sent ones reduced to a forecast (name, date, frozen figure).
 *
 * Two different projections on purpose. An issued claim is a document they
 * have been given; an unsent one is still being worked on, so it must carry
 * none of its live money — see projectClientClaimForecast. Anything the
 * builder has not shared is dropped entirely, which is what makes a draft safe
 * to keep editing.
 */
const shapeInvoiceList: ResponseShaper = async (body) => {
  if (!Array.isArray(body)) return HIDE_FROM_CLIENT;
  return body
    .filter(isClaimInClientSchedule)
    .map((invoice: any) =>
      isInvoiceClientVisible(invoice)
        ? projectClientInvoice(invoice)
        : projectClientClaimForecast(invoice),
    );
};

/**
 * A single claim. Issued only — deliberately NOT widened to shared forecasts.
 *
 * There is no document to open for a claim that has not been sent: its lines,
 * items and payments are all live and still moving. The client's schedule
 * shows the forecast as a row and nothing more, so there is nothing here to
 * drill into until it is issued.
 */
const shapeInvoice: ResponseShaper = async (body) =>
  isInvoiceClientVisible(body) ? projectClientInvoice(body) : HIDE_FROM_CLIENT;

const shapeInvoiceChild: ResponseShaper = async (body, _req, _user, path) => {
  const id = invoiceIdFromPath(path);
  const invoice = id ? await storage.getClientInvoice(id) : undefined;
  if (!isInvoiceClientVisible(invoice) || !Array.isArray(body)) return HIDE_FROM_CLIENT;
  return path.endsWith("/payments")
    ? projectClientInvoicePayments(body)
    : body.map(projectClientInvoiceItem);
};

// The route itself only ever returns the contracted estimate's rows
// (shared/contractedEstimate.ts), so there is nothing left to scope here:
// re-filtering by `selectedEstimateId` would blank the client's page whenever
// the builder had another revision selected.
const shapeAllowances: ResponseShaper = async (body) => {
  if (!Array.isArray(body?.items)) return HIDE_FROM_CLIENT;
  return {
    items: body.hasContractedEstimate === true ? body.items.map(projectClientAllowance) : [],
    hasContractedEstimate: body.hasContractedEstimate === true,
  };
};

/**
 * Schedule items: without "every item", a client sees the top-level phases
 * only (items with no parent). Rolled-up dates and progress already live on
 * the parent rows, so nothing is lost from the phase view.
 */
const shapeScheduleItems: ResponseShaper = async (body, _req, user) => {
  if (!Array.isArray(body)) return HIDE_FROM_CLIENT;
  const allItems = await storage.checkUserPermission(user.id, PORTAL_KEYS.scheduleAllItems, "view");
  const items = allItems ? body : body.filter((item: any) => !item?.parentItemId);
  return items.map(projectClientScheduleItem);
};

/** Site diary: only entries ticked "share with client", trimmed. */
const shapeSiteDiaryList: ResponseShaper = async (body) => {
  if (!Array.isArray(body)) return HIDE_FROM_CLIENT;
  return body.filter(isSiteDiaryClientVisible).map(projectClientSiteDiaryEntry);
};

const shapeSiteDiaryEntry: ResponseShaper = async (body) =>
  isSiteDiaryClientVisible(body) ? projectClientSiteDiaryEntry(body) : HIDE_FROM_CLIENT;

/**
 * Review detail: drop the bearer portal token, internal ids and the audit
 * trail's IP/user-agent. Comments are already filtered to non-internal by the
 * route's query.
 */
const shapeReview: ResponseShaper = async (body) => {
  if (!body || typeof body !== "object") return body;
  const { portalToken, reviewerContactId, createdById, approvals, ...rest } = body;
  return {
    ...rest,
    approvals: Array.isArray(approvals)
      ? approvals.map(({ decidedIp, decidedUserAgent, ...a }: any) => a)
      : approvals,
  };
};

/**
 * Attach a shaper to res.json for this request. Error responses pass through
 * untouched; a shaper failure answers 500 rather than falling back to the
 * unshaped body.
 */
function installShaper(req: Request, res: Response, user: User, shape: ResponseShaper) {
  const originalJson = res.json.bind(res);
  const path = req.path; // gate-relative; see ResponseShaper
  res.json = ((body: any) => {
    if (res.statusCode >= 400) return originalJson(body);
    shape(body, req, user, path)
      .then((shaped) => {
        if (shaped === HIDE_FROM_CLIENT) {
          res.status(404);
          return originalJson({ error: "Not found" });
        }
        return originalJson(shaped);
      })
      .catch((error) => {
        console.error("[clientAccess] response shaping failed:", error);
        res.status(500);
        originalJson({ error: "Failed to load" });
      });
    return res;
  }) as Response["json"];
}

/**
 * The client user resolved by the gate, or null for any non-client session.
 * Routes should prefer this to req.user.userCategory, which the development
 * auth injection does not populate.
 */
export function getClientUser(req: Request): User | null {
  return ((req as any).__clientUser as User | undefined) ?? null;
}

const shapeSystemConfigForClient: ResponseShaper = async (body) => {
  if (!body || typeof body !== "object") return body;
  const { language, measurementSystem, currency, currencySymbol, timezone, temperatureFormat, dateFormat, timeFormat } = body;
  return { language, measurementSystem, currency, currencySymbol, timezone, temperatureFormat, dateFormat, timeFormat };
};

/** The builder as a client may see them: what is on their letterhead. */
const shapeCompanyForClient: ResponseShaper = async (body) => {
  if (!body || typeof body !== "object") return body;
  const { id, name, nickname, logo, abn, phone, email, website, address } = body;
  return { id, name, nickname, logo, abn, phone, email, website, address };
};

/**
 * The Messages page loads /users/assignable for @mentions, DM names and member
 * names. For the team it is every user in the company with phone, email, role
 * and Xero contact. A client gets only the people they share a conversation
 * with, and only what a name or avatar needs.
 */
const shapeAssignableUsersForClient: ResponseShaper = async (body, _req, user) => {
  if (!Array.isArray(body) || !user.companyId) return [];
  const channels = await storage.getChannels(user.companyId, user.id);
  const coMembers = new Set<string>();
  for (const channel of channels) {
    for (const member of await storage.getChannelMembers(channel.id)) {
      coMembers.add(member.userId);
    }
  }
  return body
    .filter((u: any) => coMembers.has(u.id))
    .map((u: any) => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      displayName: u.displayName,
      profileImageUrl: u.profileImageUrl,
      userCategory: u.userCategory,
    }));
};

const ALLOW_RULES: AllowRule[] = [
  // --- App shell essentials (no project, no permission) ---
  { methods: ["GET"], pattern: /^\/auth\/user$/ },
  { methods: ["GET", "POST"], pattern: /^\/(auth\/)?logout$/ },
  { methods: ["GET"], pattern: /^\/billing\/status$/ },
  { methods: ["GET"], pattern: /^\/company-settings$/ },
  { methods: ["GET"], pattern: /^\/notifications(\/.*)?$/ },
  // The bell's own writes. Each route scopes to req.user.id, so a client can
  // only ever touch their own rows. (This used to allow POST …/:id/read — a
  // route that does not exist; the real one is PATCH — so a client could see
  // notifications but never clear one: "All read" and click-to-read both 403'd.)
  { methods: ["PATCH"], pattern: /^\/notifications\/[^/]+\/read$/ },
  { methods: ["POST"], pattern: /^\/notifications\/(mark-all-read|read-all)$/ },
  { methods: ["POST"], pattern: /^\/notifications\/[^/]+\/dismiss$/ },
  { methods: ["DELETE"], pattern: /^\/notifications\/[^/]+$/ },
  // The builder's name for the header. The route already refuses any id but
  // the session's own company; the shaper cuts the row to letterhead fields.
  {
    methods: ["GET"],
    pattern: /^\/companies\/[^/]+$/,
    shape: shapeCompanyForClient,
  },
  // Locale only: useTimezone reads the builder's timezone from here, so a
  // client's dates were falling back to Sydney time. The row also holds
  // document numbering; the shaper drops it.
  {
    methods: ["GET"],
    pattern: /^\/system-configuration$/,
    shape: shapeSystemConfigForClient,
  },
  // Self only — each route takes the user from the session, never the body.
  // /profile writes firstName, lastName and phone and nothing else.
  { methods: ["PATCH"], pattern: /^\/profile$/ },
  // Notification settings (the bell's gear) store per-user view preferences.
  { methods: ["GET"], pattern: /^\/user-view-preferences\/[^/]+$/ },
  { methods: ["POST"], pattern: /^\/user-view-preferences$/ },

  // --- Projects (the list route scopes itself to userProjectAccess) ---
  // No permission key: being granted the project (userProjectAccess) is what
  // lets a client see it; the sections inside are each gated below.
  { methods: ["GET"], pattern: /^\/projects$/, shape: shapeProjectList },
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+$/,
    project: projectParam,
    shape: shapeProject,
  },

  // --- Schedule ---
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/schedules?$/,
    permission: [PORTAL_KEYS.schedule, "view"],
    project: projectParam,
  },
  {
    methods: ["GET"],
    pattern: /^\/schedules\/[^/]+\/items$/,
    permission: [PORTAL_KEYS.schedule, "view"],
    project: projectViaSchedule,
    shape: shapeScheduleItems,
  },
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/schedule-items$/,
    permission: [PORTAL_KEYS.schedule, "view"],
    project: projectParam,
    shape: shapeScheduleItems,
  },
  {
    methods: ["GET"],
    pattern: /^\/schedules\/[^/]+$/,
    permission: [PORTAL_KEYS.schedule, "view"],
    project: projectViaSchedule,
  },

  // --- Selections ---
  {
    methods: ["GET"],
    pattern: /^\/selections(\/with-options)?$/,
    permission: [PORTAL_KEYS.selections, "view"],
    project: projectFromQuery,
  },
  {
    methods: ["GET"],
    pattern: /^\/selections\/[^/]+$/,
    permission: [PORTAL_KEYS.selections, "view"],
    project: projectViaSelection,
  },
  {
    methods: ["GET"],
    pattern: /^\/selections\/[^/]+\/options$/,
    permission: [PORTAL_KEYS.selections, "view"],
    project: projectViaSelection,
  },
  {
    methods: ["GET"],
    pattern: /^\/selection-options\/[^/]+\/attachments$/,
    permission: [PORTAL_KEYS.selections, "view"],
    project: projectViaSelectionOption,
  },
  // The client's sign-off. It takes the team's as well to approve a selection
  // (shared/selectionSignoff.ts), so the team's approve route is not here.
  {
    methods: ["PATCH"],
    pattern: /^\/selections\/[^/]+\/options\/[^/]+\/client-select$/,
    permission: [PORTAL_KEYS.selections, "edit"],
    project: projectViaSelection,
  },
  {
    methods: ["POST"],
    pattern: /^\/selections\/[^/]+\/request-change$/,
    permission: [PORTAL_KEYS.selections, "edit"],
    project: projectViaSelection,
  },
  // Suggest an option — only on selections where the builder allows it
  // (clientCanAddOption); the route checks that, and that it isn't locked.
  {
    methods: ["POST"],
    pattern: /^\/selections\/[^/]+\/client-options$/,
    permission: [PORTAL_KEYS.selections, "edit"],
    project: projectViaSelection,
  },
  {
    methods: ["GET"],
    pattern: /^\/selections\/[^/]+\/client-comments$/,
    permission: [PORTAL_KEYS.selections, "view"],
    project: projectViaSelection,
  },
  {
    methods: ["POST"],
    pattern: /^\/selections\/[^/]+\/client-comments$/,
    permission: [PORTAL_KEYS.selections, "add"],
    project: projectViaSelection,
  },
  // The allowance list only. The /detail route is deliberately NOT here: it
  // is the builder's cost ledger (bills, suppliers, staff cost rates, markup).
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/allowances$/,
    permission: [PORTAL_KEYS.allowances, "view"],
    project: projectParam,
    shape: shapeAllowances,
  },

  // --- Client Reviews ---
  // Reads are gated on projects.reviews:view; posting a comment needs :add and
  // recording a decision needs :approve, so a read-only client can follow a
  // review without being able to answer it.
  {
    methods: ["GET"],
    pattern: /^\/reviews$/,
    permission: [PORTAL_KEYS.reviews, "view"],
    project: projectFromQuery,
  },
  {
    methods: ["GET"],
    pattern: /^\/reviews\/[^/]+$/,
    permission: [PORTAL_KEYS.reviews, "view"],
    project: projectViaReviewItem,
    shape: shapeReview,
  },
  {
    methods: ["POST"],
    pattern: /^\/reviews\/[^/]+\/comments$/,
    permission: [PORTAL_KEYS.reviews, "add"],
    project: projectViaReviewItem,
  },
  {
    methods: ["POST"],
    pattern: /^\/reviews\/[^/]+\/decision$/,
    permission: [PORTAL_KEYS.reviews, "approve"],
    project: projectViaReviewItem,
  },

  // --- Handover defects (Defects v2 stage 3) ---
  // Read-only list + photos, and the client's sign-off. The route itself also
  // refuses unless the project has "Share handover list with client" on, and
  // drops trade names; no money is ever in it.
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/handover$/,
    permission: [PORTAL_KEYS.handover, "view"],
    project: projectParam,
  },
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/handover\/photos\/[^/]+\/\d+$/,
    permission: [PORTAL_KEYS.handover, "view"],
    project: projectParam,
  },
  {
    methods: ["POST"],
    pattern: /^\/projects\/[^/]+\/handover\/signoff$/,
    permission: [PORTAL_KEYS.handover, "approve"],
    project: projectParam,
  },

  // --- Defects the builder shows the client (PR 3) ---
  // The routes refuse team sessions and serve only client-visible defects,
  // projected (no trade names, checker, comments or money).
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/client-defects$/,
    permission: [PORTAL_KEYS.defects, "view"],
    project: projectParam,
  },
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/client-defects\/[^/]+\/photos\/\d+$/,
    permission: [PORTAL_KEYS.defects, "view"],
    project: projectParam,
  },
  // Room names for "Report an issue" (paths only, read-only).
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/client-defects\/locations$/,
    permission: [PORTAL_KEYS.defects, "add"],
    project: projectParam,
  },
  {
    methods: ["POST"],
    pattern: /^\/projects\/[^/]+\/client-defects$/,
    permission: [PORTAL_KEYS.defects, "add"],
    project: projectParam,
  },
  {
    methods: ["POST"],
    pattern: /^\/projects\/[^/]+\/client-defects\/[^/]+\/done$/,
    permission: [PORTAL_KEYS.defects, "edit"],
    project: projectParam,
  },

  // --- Variations ---
  {
    methods: ["GET"],
    pattern: /^\/variations$/,
    permission: [PORTAL_KEYS.variations, "view"],
    project: projectFromQuery,
    shape: shapeVariationList,
  },
  {
    methods: ["GET"],
    pattern: /^\/variations\/[^/]+$/,
    permission: [PORTAL_KEYS.variations, "view"],
    project: projectViaVariation,
    shape: shapeVariation,
  },
  {
    methods: ["GET"],
    pattern: /^\/variations\/[^/]+\/items$/,
    permission: [PORTAL_KEYS.variations, "view"],
    project: projectViaVariation,
    shape: shapeVariationItems,
  },
  // The document itself: the same payload the emailed link renders, its
  // attachments, and the archived PDF that was sent (and signed).
  {
    methods: ["GET"],
    pattern: /^\/variations\/[^/]+\/client-view$/,
    permission: [PORTAL_KEYS.variations, "view"],
    project: projectViaVariation,
  },
  {
    methods: ["GET"],
    pattern: /^\/variations\/[^/]+\/client-attachments\/\d+$/,
    permission: [PORTAL_KEYS.variations, "view"],
    project: projectViaVariation,
  },
  {
    methods: ["GET"],
    pattern: /^\/variations\/[^/]+\/client-document$/,
    permission: [PORTAL_KEYS.variations, "view"],
    project: projectViaVariation,
  },
  // Signing in the portal. Same handler as the emailed link, so the role's
  // "Sign to approve or reject" tick is what decides whether it is offered.
  {
    methods: ["POST"],
    pattern: /^\/variations\/[^/]+\/client-sign$/,
    permission: [PORTAL_KEYS.variations, "approve"],
    project: projectViaVariation,
  },

  // --- Progress claims (client invoices) ---
  {
    methods: ["GET"],
    pattern: /^\/client-invoices$/,
    permission: [PORTAL_KEYS.invoices, "view"],
    project: projectFromQuery,
    shape: shapeInvoiceList,
  },
  {
    methods: ["GET"],
    pattern: /^\/client-invoices\/[^/]+$/,
    permission: [PORTAL_KEYS.invoices, "view"],
    project: projectViaClientInvoice,
    shape: shapeInvoice,
  },
  {
    methods: ["GET"],
    pattern: /^\/client-invoices\/[^/]+\/(items|payments)$/,
    permission: [PORTAL_KEYS.invoices, "view"],
    project: projectViaClientInvoice,
    shape: shapeInvoiceChild,
  },
  // The claim as a document (letterhead, addressee, lines, payments). The
  // route projects its own payload, so no shaper here.
  {
    methods: ["GET"],
    pattern: /^\/client-invoices\/[^/]+\/client-view$/,
    permission: [PORTAL_KEYS.invoices, "view"],
    project: projectViaClientInvoice,
  },

  // --- Site diary ---
  {
    methods: ["GET"],
    pattern: /^\/projects\/[^/]+\/site-diary-entries$/,
    permission: [PORTAL_KEYS.siteDiary, "view"],
    project: projectParam,
    shape: shapeSiteDiaryList,
  },
  {
    methods: ["GET"],
    pattern: /^\/site-diary-entries\/[^/]+$/,
    permission: [PORTAL_KEYS.siteDiary, "view"],
    project: projectViaSiteDiaryEntry,
    shape: shapeSiteDiaryEntry,
  },

  // --- Messages ---
  {
    methods: ["GET"],
    pattern: /^\/channels$/,
    when: (req) => !!req.query.projectId,
    permission: [PORTAL_KEYS.messages, "view"],
    project: projectFromQuery,
  },
  // No projectId: the header's messages dropdown and new-message notifier
  // list every conversation the client is in. Both routes scope to channels
  // the session user is a MEMBER of (getChannels with userId /
  // getLatestMessagePerChannel join channel_members), which is the same test
  // isChannelMember applies to reading a channel's messages below.
  {
    methods: ["GET"],
    pattern: /^\/channels$/,
    when: (req) => !req.query.projectId,
    permission: [PORTAL_KEYS.messages, "view"],
  },
  {
    methods: ["GET"],
    pattern: /^\/messages\/recent$/,
    permission: [PORTAL_KEYS.messages, "view"],
  },
  {
    methods: ["GET"],
    pattern: /^\/channels\/unread\/counts$/,
    permission: [PORTAL_KEYS.messages, "view"],
  },
  {
    methods: ["GET"],
    pattern: /^\/channels\/[^/]+\/(messages|members|reactions|pinned|scheduled)$/,
    permission: [PORTAL_KEYS.messages, "view"],
    check: isChannelMember,
  },
  // Thread replies and reactions on one message. Each route also checks
  // membership itself (requireMessageChannelAccess).
  {
    methods: ["GET"],
    pattern: /^\/messages\/[^/]+\/(replies|reactions)$/,
    permission: [PORTAL_KEYS.messages, "view"],
    check: isMessageChannelMember,
  },
  {
    methods: ["POST"],
    pattern: /^\/messages\/[^/]+\/reactions$/,
    permission: [PORTAL_KEYS.messages, "send"],
    check: isMessageChannelMember,
  },
  // Attaching a file to a message. The upload lands in the builder's company
  // storage (the client's companyId IS the builder's); the message that
  // references it still goes through the channel-membership check above.
  // Also a photo for "Report an issue" (portal.defects:add); the report then
  // checks the photo is under the company's own upload prefix.
  {
    methods: ["POST"],
    pattern: /^\/uploads\/file$/,
    check: async (_req, user) =>
      (await storage.checkUserPermission(user.id, PORTAL_KEYS.messages, "send")) ||
      (await storage.checkUserPermission(user.id, PORTAL_KEYS.defects, "add")),
  },
  {
    methods: ["GET"],
    pattern: /^\/users\/assignable$/,
    permission: [PORTAL_KEYS.messages, "view"],
    shape: shapeAssignableUsersForClient,
  },
  {
    methods: ["POST"],
    pattern: /^\/channels\/[^/]+\/messages$/,
    permission: [PORTAL_KEYS.messages, "send"],
    check: isChannelMember,
  },
  {
    methods: ["POST"],
    pattern: /^\/channels\/[^/]+\/read$/,
    permission: [PORTAL_KEYS.messages, "view"],
    check: isChannelMember,
  },
];

/**
 * Resolve the acting user.
 *
 * In development the global auth block (routes.ts) injects a synthetic req.user
 * that has NO userCategory and whose `id` may be a replitId rather than
 * users.id. Trusting req.user directly would make this gate silently inert in
 * dev and would break project-access lookups, so always resolve to a real user
 * row.
 */
async function resolveActingUser(req: Request): Promise<User | null> {
  const injected = (req as any).user;
  if (injected?.dbUser) return injected.dbUser as User;
  if (injected?.userCategory && injected?.id) return injected as User;

  const sessionUserId = (req.session as any)?.userId;
  if (sessionUserId) {
    return (await sessionUser(req, sessionUserId, (id) => storage.getUser(id))) ?? null;
  }
  return null;
}

function matchRule(method: string, path: string, req: Request): AllowRule | undefined {
  return ALLOW_RULES.find(
    (rule) =>
      rule.methods.includes(method) &&
      rule.pattern.test(path) &&
      (!rule.when || rule.when(req)),
  );
}

function deny(res: Response, reason: string, detail: Record<string, unknown>) {
  console.warn(`[clientAccess] denied (${reason})`, detail);
  return res.status(403).json({ error: "not_available_for_client" });
}

export async function clientAccessGate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  let user: User | null;
  try {
    user = await resolveActingUser(req);
  } catch (error) {
    console.error("[clientAccess] failed to resolve acting user:", error);
    // Database trouble: 503 so clients retry rather than give up on the page.
    respondAuthStoreUnavailable(res);
    return;
  }

  // Not a client session → this gate does not apply.
  if (!user || user.userCategory !== "client") {
    next();
    return;
  }
  (req as any).__clientUser = user;

  const path = req.path;

  // Public, token-authenticated portal endpoints are outside this gate's remit.
  // It exists to contain what a SESSION can reach; /api/portal/* is reachable
  // by any anonymous visitor holding the link, so exempting a signed-in client
  // grants them nothing they could not get by logging out — while without the
  // exemption a client who follows an emailed link while signed in is refused
  // the very document that was addressed to them. Each portal route does its
  // own token lookup and projection.
  // The proposal share link is the same kind of endpoint under another prefix.
  if (path.startsWith("/portal/") || isPublicProposalShareRoute(req.method, path)) {
    next();
    return;
  }
  const method = req.method.toUpperCase();
  const rule = matchRule(method, path, req);

  if (!rule) {
    deny(res, "route not on client allow-list", { method, path, userId: user.id });
    return;
  }

  try {
    if (rule.permission) {
      const [key, action] = rule.permission;
      const allowed = await storage.checkUserPermission(user.id, key, action);
      if (!allowed) {
        deny(res, `missing ${key}:${action}`, { method, path, userId: user.id });
        return;
      }
    }

    if (rule.project) {
      // Some resolvers need the acting user's company to scope their lookup.
      (req as any).__clientAccessUser = user;
      const projectId = await rule.project(req);
      if (!projectId) {
        // A project-scoped route we cannot scope is not safe to serve.
        deny(res, "could not resolve target project", { method, path, userId: user.id });
        return;
      }
      const access = await storage.getUserProjectAccess(user.id);
      const granted = new Set(access.map((a) => a.projectId));
      if (!granted.has(projectId)) {
        deny(res, "project not granted to this client", {
          method,
          path,
          projectId,
          userId: user.id,
        });
        return;
      }
    }

    if (rule.check && !(await rule.check(req, user))) {
      deny(res, "resource check failed", { method, path, userId: user.id });
      return;
    }

    if (rule.shape) installShaper(req, res, user, rule.shape);

    next();
  } catch (error) {
    console.error("[clientAccess] check failed:", error);
    res.status(500).json({ error: "Access check failed" });
  }
}
