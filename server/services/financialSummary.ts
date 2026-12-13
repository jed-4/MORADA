// Financial Summary widget — reads Xero (READ-ONLY: nothing is created,
// approved, edited or synced) and hands plain figures to the pure maths in
// shared/financialSummary.ts.
//
// Xero is read twice a day per company — 4am and 12pm Sydney time (see
// runScheduledXeroReads) — and when someone presses Refresh (at most every 5
// minutes). Opening the dashboard never reads Xero by itself, except the very
// first time a section is shown. The last good read is kept in memory AND in
// xero_dashboard_snapshots (0159), so a restart doesn't re-read Xero, and when
// Xero fails the widget shows those figures greyed with a warning rather than
// $0 or an error.
//
// Only the reads the widget's sections need are made (xeroPartsFor): with
// just the P&L on, no bank, invoice or bill read happens. Each read (banks,
// invoices, bills, P&L…) is cached on its own clock, so several widgets
// showing different sections share reads instead of pushing each other out.

import { storage } from "../storage";
import { db } from "../db";
import { xeroDashboardSnapshots } from "@shared/schema";
import { eq } from "drizzle-orm";
import { fyStartMonthFrom } from "@shared/businessPeriod";
import { xeroService } from "./xeroService";
import { getCashflowSettings, getForecast } from "./cashflowService";
import { openAdjustments } from "./cashAdjustments";
import { getBankAccountSettings } from "./bankAccountSettings";
import { toDateKey, type DateKey } from "@shared/cashflow/dates";
import { summarisePnl, toCents, toGstDoc, toOpenDoc } from "./financialSummaryReaders";
import { basPeriodFor } from "@shared/cashflow/gst";
import {
  buildFinancialSummary,
  fyStartKey,
  lastMondayOf,
  xeroPartsFor,
  type ExtraEvent,
  type FsXeroPart,
  type FinancialSummaryRaw,
  type FinancialSummaryResponse,
  type FinancialSummarySettings,
  type GstDoc,
  type OpenDoc,
  type PnlSummary,
} from "@shared/financialSummary";

/** Local hours (Sydney) the scheduled reads happen. */
export const FS_READ_HOURS = [4, 12];
const FS_TZ = "Australia/Sydney";
/** Refresh still waits this long between Xero reads. */
const FS_MIN_REFRESH_MS = 5 * 60 * 1000;

interface CacheEntry {
  raw: FinancialSummaryRaw;
  /** Day + BAS period + FY start the reads were for; a change starts afresh. */
  key: string;
  /** When each Xero read this entry holds was made. */
  partAt: Map<FsXeroPart, number>;
}

const EMPTY_RAW: FinancialSummaryRaw = {
  bankAccounts: [],
  mondayCents: null,
  receivables: [],
  bills: [],
  pnl: null,
  gstSales: [],
  gstPurchases: [],
};

const holds = (e: CacheEntry, need: Set<FsXeroPart>) => Array.from(need).every((p) => e.partAt.has(p));
/** When the oldest of `need` was read (they're all held). */
const oldest = (e: CacheEntry, need: Set<FsXeroPart>) =>
  Math.min(...Array.from(need).map((p) => e.partAt.get(p) ?? 0), Date.now());
const partsKey = (parts: Set<FsXeroPart>) => Array.from(parts).sort().join(",");
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<void>>();

// ── Saved copy (0159) ───────────────────────────────────────────────────────

const loadedFromDb = new Set<string>();

/** After a restart, pick up the last read from the database (once). */
async function loadSaved(companyId: string, force = false): Promise<void> {
  if (!force && (cache.has(companyId) || loadedFromDb.has(companyId))) return;
  loadedFromDb.add(companyId);
  try {
    const [row] = await db.select().from(xeroDashboardSnapshots).where(eq(xeroDashboardSnapshots.companyId, companyId));
    if (!row) return;
    const partAt = new Map<FsXeroPart, number>(Object.entries((row.partAt ?? {}) as Record<string, number>) as [FsXeroPart, number][]);
    const mine = cache.get(companyId);
    // Keep whichever is newer (another server may have read since).
    const newest = (e: { partAt: Map<FsXeroPart, number> }) => Math.max(0, ...Array.from(e.partAt.values()));
    if (!mine || newest({ partAt }) > newest(mine)) {
      cache.set(companyId, { key: row.cacheKey, raw: { ...EMPTY_RAW, ...(row.raw as FinancialSummaryRaw) }, partAt });
    }
  } catch (err: any) {
    // Table not there yet (0159 not applied): memory only, as before.
    console.warn("[financial-summary] saved read unavailable:", err?.message || err);
  }
}

async function save(companyId: string, e: CacheEntry): Promise<void> {
  try {
    const row = { cacheKey: e.key, raw: e.raw, partAt: Object.fromEntries(e.partAt), updatedAt: new Date() };
    await db
      .insert(xeroDashboardSnapshots)
      .values({ companyId, ...row })
      .onConflictDoUpdate({ target: xeroDashboardSnapshots.companyId, set: row });
  } catch (err: any) {
    console.warn("[financial-summary] couldn't save the Xero read:", err?.message || err);
  }
}

/** The most recent 4am or 12pm (Sydney) at or before `now`, as epoch ms. */
export function lastScheduledRead(now: Date = new Date(), hours = FS_READ_HOURS, tz = FS_TZ): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-AU", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const h = Number(parts.hour), m = Number(parts.minute), sec = Number(parts.second);
  const sinceMidnightMs = ((h * 60 + m) * 60 + sec) * 1000 + now.getMilliseconds();
  const midnight = now.getTime() - sinceMidnightMs;
  const today = [...hours].sort((a, b) => b - a).find((x) => x <= h);
  // Before the first slot: yesterday's last one (DST shifts are ignored — an hour either way is fine).
  return today != null ? midnight + today * 3_600_000 : midnight - (24 - Math.max(...hours)) * 3_600_000;
}

/** Copies the reads in `parts` from `add` over `base`. */
function mergeRaw(base: FinancialSummaryRaw, add: FinancialSummaryRaw, parts: Set<FsXeroPart>): FinancialSummaryRaw {
  const out = { ...base };
  if (parts.has("banks")) out.bankAccounts = add.bankAccounts;
  if (parts.has("banksMonday")) out.mondayCents = add.mondayCents;
  if (parts.has("receivables")) out.receivables = add.receivables;
  if (parts.has("bills")) out.bills = add.bills;
  if (parts.has("pnl")) out.pnl = add.pnl;
  if (parts.has("gst")) {
    out.gstSales = add.gstSales;
    out.gstPurchases = add.gstPurchases;
  }
  return out;
}

// ── The Xero read ───────────────────────────────────────────────────────────

/** Runs reads two at a time: Xero allows 5 concurrent calls per org. */
async function inPairs<T>(tasks: (() => Promise<T>)[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < tasks.length; i += 2) {
    out.push(...(await Promise.all(tasks.slice(i, i + 2).map((t) => t()))));
  }
  return out;
}

async function readXero(
  connectionId: string,
  today: DateKey,
  basStart: DateKey,
  fyFrom: DateKey,
  parts: Set<FsXeroPart>,
): Promise<FinancialSummaryRaw> {
  const basStartDate = new Date(`${basStart}T00:00:00Z`);
  const none = async () => [] as any[];
  const want = (p: FsXeroPart, read: () => Promise<any>) => (parts.has(p) ? read : none);

  const [banks, banksMonday, receivables, bills, gstSales, gstPurchases] = (await inPairs<any>([
    want("banks", () => xeroService.getBankAccountBalances(connectionId)),
    // "vs last Monday" is a nice-to-have: a failure here doesn't sink the read.
    parts.has("banksMonday")
      ? () => xeroService.getBankAccountBalances(connectionId, lastMondayOf(today)).catch(() => null)
      : async () => null,
    want("receivables", () => xeroService.listAllBills(connectionId, { type: "ACCREC", statuses: ["AUTHORISED"] })),
    want("bills", () => xeroService.listAllBills(connectionId, { type: "ACCPAY", statuses: ["AUTHORISED"] })),
    // GST: anything changed since the BAS period began — that catches every
    // document dated in it and every one paid in it.
    want("gst", () => xeroService.listAllBills(connectionId, { type: "ACCREC", statuses: ["AUTHORISED", "PAID"], modifiedSince: basStartDate })),
    want("gst", () => xeroService.listAllBills(connectionId, { type: "ACCPAY", statuses: ["AUTHORISED", "PAID"], modifiedSince: basStartDate })),
  ])) as [any[], any[] | null, any[], any[], any[], any[]];

  // One P&L read from the start of the financial year: it comes back month
  // by month, so this month and the year to date both come from it.
  let pnl: PnlSummary | null = null;
  if (parts.has("pnl")) {
    try {
      const report = await xeroService.getProfitAndLossReport(connectionId, fyFrom, today);
      const ym = today.slice(0, 7);
      const figs = (p: ReturnType<typeof summarisePnl>) => ({
        revenueCents: toCents(p.revenue),
        grossProfitCents: toCents(p.grossProfit),
        netProfitCents: toCents(p.netProfit),
      });
      pnl = {
        month: ym,
        thisMonth: figs(summarisePnl(report, ym, ym)),
        fyFrom,
        fy: figs(summarisePnl(report, fyFrom.slice(0, 7), ym)),
      };
    } catch (err: any) {
      console.warn("[financial-summary] P&L read failed:", err?.message || err);
    }
  }

  return {
    bankAccounts: banks.map((a: any) => ({
      id: a.accountId,
      name: a.name,
      balanceCents: toCents(a.xeroBalance),
      statementCents: toCents(a.statementBalance),
    })),
    mondayCents: banksMonday
      ? Object.fromEntries(banksMonday.map((a: any) => [a.accountId as string, toCents(a.xeroBalance)]))
      : null,
    receivables: receivables.map(toOpenDoc).filter((d): d is OpenDoc => !!d),
    bills: bills.map(toOpenDoc).filter((d): d is OpenDoc => !!d),
    pnl,
    gstSales: gstSales.map(toGstDoc).filter((d): d is GstDoc => !!d),
    gstPurchases: gstPurchases.map(toGstDoc).filter((d): d is GstDoc => !!d),
  };
}

// The cashflow engine takes a few seconds, so its claims/expenses are kept
// for 5 minutes too.
const EXTRAS_TTL_MS = 5 * 60 * 1000;
const extrasCache = new Map<string, { value: { claims: ExtraEvent[]; overheads: ExtraEvent[] }; expiresAt: number }>();

/** Claim stages and recurring expenses from the Cashflow page's engine. */
async function cashflowExtras(
  companyId: string,
  today: DateKey,
  weeks: number,
): Promise<{ claims: ExtraEvent[]; overheads: ExtraEvent[] }> {
  const cacheKey = `${companyId}|${today}|${weeks}`;
  const hit = extrasCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const { forecast, input } = await getForecast(companyId, {
    today,
    granularity: "fortnight",
    periodCount: Math.ceil(weeks / 2) + 1,
  });
  // Only jobs on a claim schedule: their stages are dated, not spread guesses.
  const scheduled = new Set(input.jobs.filter((j) => j.mode === "claims").map((j) => j.projectId));
  const claims: ExtraEvent[] = [];
  const overheads: ExtraEvent[] = [];
  for (const e of forecast.events) {
    if (e.source === "claim" && e.projectId && scheduled.has(e.projectId) && e.amountCents > 0) {
      claims.push({ date: e.date, amountCents: e.amountCents, label: e.label });
    } else if (e.source === "expense") {
      overheads.push({ date: e.date, amountCents: e.amountCents, label: e.label });
    }
  }
  extrasCache.set(cacheKey, { value: { claims, overheads }, expiresAt: Date.now() + EXTRAS_TTL_MS });
  return { claims, overheads };
}

// ── Entry point ─────────────────────────────────────────────────────────────

interface ReadContext {
  connectionId: string;
  today: DateKey;
  basStart: DateKey;
  fyFrom: DateKey;
  /** Connection + BAS period + FY start. Not the day: a read lasts until the next scheduled one. */
  key: string;
}

async function readContext(companyId: string): Promise<(ReadContext & { cf: Awaited<ReturnType<typeof getCashflowSettings>>; basFrequency: "monthly" | "quarterly" }) | null> {
  const connection = await storage.getXeroConnectionByCompanyId(companyId);
  if (!connection) return null;
  const today = toDateKey(new Date())!;
  const cf = await getCashflowSettings(companyId);
  const basFrequency = cf.basFrequency === "monthly" ? "monthly" : "quarterly";
  const bas = basPeriodFor(today, basFrequency, cf.basViaAgent);
  let fyStartMonth = fyStartMonthFrom(null);
  try {
    fyStartMonth = fyStartMonthFrom(((await storage.getCompanySettings(companyId)) as any)?.fiscalYearStart);
  } catch {
    // default (July)
  }
  const fyFrom = fyStartKey(today, fyStartMonth);
  return {
    connectionId: connection.id,
    today,
    basStart: bas.start,
    fyFrom,
    key: `${connection.id}|${bas.start}|${fyFrom}`,
    cf,
    basFrequency,
  };
}

/** Reads `toRead` from Xero (shared with any same read already running), then keeps and saves it. */
async function readAndKeep(companyId: string, ctx: ReadContext, toRead: Set<FsXeroPart>): Promise<void> {
  const flightKey = `${companyId}|${ctx.key}|${partsKey(toRead)}`;
  let p = inFlight.get(flightKey);
  if (!p) {
    p = readXero(ctx.connectionId, ctx.today, ctx.basStart, ctx.fyFrom, toRead)
      .then(async (raw) => {
        // Merge into whatever is held NOW (another widget's read may have landed meanwhile).
        const held = cache.get(companyId);
        const base = held && held.key === ctx.key ? held : undefined;
        const now = Date.now();
        const partAt = new Map(base?.partAt ?? []);
        toRead.forEach((part) => partAt.set(part, now));
        const entry = { key: ctx.key, raw: mergeRaw(base?.raw ?? EMPTY_RAW, raw, toRead), partAt };
        cache.set(companyId, entry);
        await save(companyId, entry);
      })
      .finally(() => inFlight.delete(flightKey));
    inFlight.set(flightKey, p);
  }
  await p;
}

const xeroErrorText = (err: any): string => {
  const msg = String(err?.message || err);
  return /reconnect Xero|refresh token has expired|invalid_grant|not active|\b401\b/i.test(msg)
    ? "Xero needs reconnecting"
    : /429|rate-limit/i.test(msg)
    ? "Xero is busy (rate limit)"
    : "Couldn't read Xero";
};

export async function getFinancialSummary(
  companyId: string,
  settings: FinancialSummarySettings,
  opts: { refresh?: boolean } = {},
): Promise<FinancialSummaryResponse> {
  const ctx = await readContext(companyId);
  if (!ctx) return { status: "not_connected" };
  const { cf, basFrequency } = ctx;
  const cashflowAccountIds = cf.bankAccountIds && cf.bankAccountIds.length > 0 ? cf.bankAccountIds : null;

  await loadSaved(companyId);
  const need = xeroPartsFor(settings.sections);
  const cur = () => {
    const e = cache.get(companyId);
    return e && e.key === ctx.key ? e : undefined;
  };
  // Opening the dashboard only reads what has never been read (a new
  // section, a new BAS period). Refresh re-reads, at most every 5 minutes.
  const hit = cur();
  const toRead = new Set(Array.from(need).filter((p) => {
    const at = hit?.partAt.get(p);
    if (at == null) return true;
    return !!opts.refresh && Date.now() - at >= FS_MIN_REFRESH_MS;
  }));

  let error: string | null = null;
  if (toRead.size > 0) {
    try {
      await readAndKeep(companyId, ctx, toRead);
    } catch (err: any) {
      console.error("[financial-summary] Xero read failed:", String(err?.message || err));
      error = xeroErrorText(err);
    }
  }
  // Last good figures (flagged stale when this read failed) — only if they
  // cover every section asked for.
  const entry = cur();
  if (!entry || !holds(entry, need)) return { status: "error", error: error ?? "Couldn't read Xero" };

  let extras: { claims: ExtraEvent[]; overheads: ExtraEvent[] } = { claims: [], overheads: [] };
  if (settings.sections.forecast && (settings.claims || settings.overheads)) {
    try {
      extras = await cashflowExtras(companyId, ctx.today, settings.weeks);
    } catch (err: any) {
      console.warn("[financial-summary] cashflow extras failed:", err?.message || err);
    }
  }

  // Open cash adjustments (0161) and each account's short name / hidden
  // flag (0165). Both used to be missing here, so the widget's operating
  // cash ignored adjustments that the KPI counted.
  const [adjustments, accountSettings] = await Promise.all([
    openAdjustments(companyId),
    getBankAccountSettings(companyId),
  ]);

  const figures = buildFinancialSummary(entry.raw, {
    today: ctx.today,
    settings,
    cashflowAccountIds,
    adjustments,
    accountSettings,
    claims: extras.claims,
    overheads: extras.overheads,
    gst: { frequency: basFrequency, viaAgent: cf.basViaAgent, basis: cf.gstBasis === "accrual" ? "accrual" : "cash" },
  });
  return {
    status: "ok",
    fetchedAt: new Date(oldest(entry, need)).toISOString(),
    nextReadAt: new Date(nextScheduledRead()).toISOString(),
    stale: !!error,
    error,
    figures,
  };
}

/** The next 4am or 12pm (Sydney) after now. */
export function nextScheduledRead(now: Date = new Date()): number {
  // The next slot is the last one as seen just before the following slot.
  let t = lastScheduledRead(now);
  for (let h = 1; h <= 25; h++) {
    const later = lastScheduledRead(new Date(now.getTime() + h * 3_600_000));
    if (later > t) return later;
  }
  return t + 12 * 3_600_000;
}

// ── Scheduled reads ─────────────────────────────────────────────────────────

/**
 * Called every 10 minutes. For each company whose dashboard has read Xero
 * before, re-reads the same sections once the 4am or 12pm read is due. A
 * failed read (e.g. Xero busy) is tried again on the next tick.
 */
export async function runScheduledXeroReads(): Promise<void> {
  let rows: { companyId: string }[] = [];
  try {
    rows = await db.select({ companyId: xeroDashboardSnapshots.companyId }).from(xeroDashboardSnapshots);
  } catch {
    rows = Array.from(cache.keys()).map((companyId) => ({ companyId }));
  }
  const due = lastScheduledRead();
  for (const { companyId } of rows) {
    try {
      // Another server may have done it already.
      await loadSaved(companyId, true);
      const held = cache.get(companyId);
      if (!held || held.partAt.size === 0) continue;
      const ctx = await readContext(companyId);
      if (!ctx) continue;
      const parts = new Set(held.partAt.keys());
      const stale = held.key !== ctx.key || Array.from(held.partAt.values()).some((at) => at < due);
      if (!stale) continue;
      await readAndKeep(companyId, ctx, parts);
    } catch (err: any) {
      console.warn(`[financial-summary] scheduled Xero read failed for ${companyId}:`, err?.message || err);
    }
  }
}

/** The saved bank balances, for the KPI widget's Cash Position (null = none yet). */
export async function savedBankAccounts(companyId: string): Promise<FinancialSummaryRaw["bankAccounts"] | null> {
  await loadSaved(companyId);
  const e = cache.get(companyId);
  return e && e.partAt.has("banks") ? e.raw.bankAccounts : null;
}
