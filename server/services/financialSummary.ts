// Financial Summary widget — reads Xero (READ-ONLY: nothing is created,
// approved, edited or synced) and hands plain figures to the pure maths in
// shared/financialSummary.ts.
//
// One Xero read per company every 15 minutes at most. The last good read is
// kept, so when Xero fails the widget shows those figures greyed with a
// warning rather than $0 or an error.
//
// Only the reads the widget's sections need are made (xeroPartsFor): with
// just the P&L on, no bank, invoice or bill read happens. Each read (banks,
// invoices, bills, P&L…) is cached on its own clock, so several widgets
// showing different sections share reads instead of pushing each other out.

import { storage } from "../storage";
import { fyStartMonthFrom } from "@shared/businessPeriod";
import { xeroService } from "./xeroService";
import { getCashflowSettings, getForecast } from "./cashflowService";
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

export const FS_TTL_MS = 15 * 60 * 1000;
/** A forced refresh still waits this long between Xero reads. */
const FS_MIN_REFRESH_MS = 60 * 1000;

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
    bankAccounts: banks.map((a: any) => ({ id: a.accountId, name: a.name, balanceCents: toCents(a.xeroBalance) })),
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

export async function getFinancialSummary(
  companyId: string,
  settings: FinancialSummarySettings,
  opts: { refresh?: boolean } = {},
): Promise<FinancialSummaryResponse> {
  const connection = await storage.getXeroConnectionByCompanyId(companyId);
  if (!connection) return { status: "not_connected" };

  const today = toDateKey(new Date())!;
  const cf = await getCashflowSettings(companyId);
  const cashflowAccountIds = cf.bankAccountIds && cf.bankAccountIds.length > 0 ? cf.bankAccountIds : null;
  const basFrequency = cf.basFrequency === "monthly" ? "monthly" : "quarterly";
  const bas = basPeriodFor(today, basFrequency, cf.basViaAgent);
  let fyStartMonth = fyStartMonthFrom(null);
  try {
    fyStartMonth = fyStartMonthFrom(((await storage.getCompanySettings(companyId)) as any)?.fiscalYearStart);
  } catch {
    // default (July)
  }
  const fyFrom = fyStartKey(today, fyStartMonth);
  // Every bank account is read; which ones a widget counts is applied after,
  // so the account choice isn't part of the key.
  const key = `${connection.id}|${today}|${bas.start}|${fyFrom}`;

  const need = xeroPartsFor(settings.sections);
  const maxAge = opts.refresh ? FS_MIN_REFRESH_MS : FS_TTL_MS;
  const cur = () => {
    const e = cache.get(companyId);
    return e && e.key === key ? e : undefined;
  };
  // The reads this request needs that aren't held, or are too old.
  const hit = cur();
  const toRead = new Set(Array.from(need).filter((p) => {
    const at = hit?.partAt.get(p);
    return at == null || Date.now() - at >= maxAge;
  }));

  let error: string | null = null;
  if (toRead.size > 0) {
    // Same-company reads of the same parts share one call to Xero.
    const flightKey = `${companyId}|${key}|${partsKey(toRead)}`;
    let p = inFlight.get(flightKey);
    if (!p) {
      p = readXero(connection.id, today, bas.start, fyFrom, toRead)
        .then((raw) => {
          // Merge into whatever is cached NOW (another widget's read may
          // have landed meanwhile).
          const base = cur();
          const now = Date.now();
          const partAt = new Map(base?.partAt ?? []);
          toRead.forEach((part) => partAt.set(part, now));
          cache.set(companyId, { key, raw: mergeRaw(base?.raw ?? EMPTY_RAW, raw, toRead), partAt });
        })
        .finally(() => inFlight.delete(flightKey));
      inFlight.set(flightKey, p);
    }
    try {
      await p;
    } catch (err: any) {
      const msg = String(err?.message || err);
      console.error("[financial-summary] Xero read failed:", msg);
      error = /reconnect Xero|refresh token has expired|invalid_grant|not active|\b401\b/i.test(msg)
        ? "Xero needs reconnecting"
        : /429|rate-limit/i.test(msg)
        ? "Xero is busy (rate limit)"
        : "Couldn't read Xero";
    }
  }
  // Last good figures (flagged stale when this read failed) — only if they
  // cover every section asked for.
  const entry = cur();
  if (!entry || !holds(entry, need)) return { status: "error", error: error ?? "Couldn't read Xero" };

  let extras: { claims: ExtraEvent[]; overheads: ExtraEvent[] } = { claims: [], overheads: [] };
  if (settings.sections.forecast && (settings.claims || settings.overheads)) {
    try {
      extras = await cashflowExtras(companyId, today, settings.weeks);
    } catch (err: any) {
      console.warn("[financial-summary] cashflow extras failed:", err?.message || err);
    }
  }

  const figures = buildFinancialSummary(entry.raw, {
    today,
    settings,
    cashflowAccountIds,
    claims: extras.claims,
    overheads: extras.overheads,
    gst: { frequency: basFrequency, viaAgent: cf.basViaAgent, basis: cf.gstBasis === "accrual" ? "accrual" : "cash" },
  });
  return {
    status: "ok",
    fetchedAt: new Date(oldest(entry, need)).toISOString(),
    stale: !!error,
    error,
    figures,
  };
}
