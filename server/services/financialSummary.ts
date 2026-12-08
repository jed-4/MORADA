// Financial Summary widget — reads Xero (READ-ONLY: nothing is created,
// approved, edited or synced) and hands plain figures to the pure maths in
// shared/financialSummary.ts.
//
// One Xero read per company every 15 minutes at most. The last good read is
// kept, so when Xero fails the widget shows those figures greyed with a
// warning rather than $0 or an error.
//
// Only the reads the user's sections need are made (xeroPartsFor): with just
// the P&L footer on, no bank, invoice or bill read happens. A cached read
// serves any request whose parts it already holds.

import { storage } from "../storage";
import { xeroService } from "./xeroService";
import { getCashflowSettings, getForecast } from "./cashflowService";
import { toDateKey, monthStart, type DateKey } from "@shared/cashflow/dates";
import { summarisePnl, toCents, toGstDoc, toOpenDoc } from "./financialSummaryReaders";
import { basPeriodFor } from "@shared/cashflow/gst";
import {
  buildFinancialSummary,
  lastMondayOf,
  xeroPartsFor,
  type ExtraEvent,
  type FsXeroPart,
  type FinancialSummaryRaw,
  type FinancialSummaryResponse,
  type FinancialSummarySettings,
  type GstDoc,
  type OpenDoc,
  type PnlMonth,
} from "@shared/financialSummary";

export const FS_TTL_MS = 15 * 60 * 1000;
/** A forced refresh still waits this long between Xero reads. */
const FS_MIN_REFRESH_MS = 60 * 1000;

interface CacheEntry {
  raw: FinancialSummaryRaw;
  fetchedAt: number;
  /** Bank accounts chosen + BAS period the read was for; a change re-reads. */
  key: string;
  /** Which Xero reads this entry holds. */
  parts: Set<FsXeroPart>;
}

const holds = (have: Set<FsXeroPart>, need: Set<FsXeroPart>) => Array.from(need).every((p) => have.has(p));
const partsKey = (parts: Set<FsXeroPart>) => Array.from(parts).sort().join(",");
const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<CacheEntry>>();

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
  bankIds: Set<string> | null,
  basStart: DateKey,
  parts: Set<FsXeroPart>,
): Promise<FinancialSummaryRaw> {
  const pick = <T extends { accountId: string }>(rows: T[]) => (bankIds ? rows.filter((a) => bankIds.has(a.accountId)) : rows);
  const monthFrom = monthStart(today);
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

  let pnl: PnlMonth | null = null;
  if (parts.has("pnl")) {
    try {
      const report = await xeroService.getProfitAndLossReport(connectionId, monthFrom, today);
      const ym = today.slice(0, 7);
      const p = summarisePnl(report, ym, ym);
      pnl = {
        month: ym,
        revenueCents: toCents(p.revenue),
        grossProfitCents: toCents(p.grossProfit),
        netProfitCents: toCents(p.netProfit),
      };
    } catch (err: any) {
      console.warn("[financial-summary] P&L read failed:", err?.message || err);
    }
  }

  const chosen = pick(banks);
  const chosenMonday = banksMonday ? pick(banksMonday) : null;
  return {
    bankAccounts: chosen.map((a: any) => ({ id: a.accountId, name: a.name, balanceCents: toCents(a.xeroBalance) })),
    lastMondayCents: chosenMonday ? chosenMonday.reduce((s: number, a: any) => s + toCents(a.xeroBalance), 0) : null,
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
  const bankIds = cf.bankAccountIds && cf.bankAccountIds.length > 0 ? new Set(cf.bankAccountIds) : null;
  const basFrequency = cf.basFrequency === "monthly" ? "monthly" : "quarterly";
  const bas = basPeriodFor(today, basFrequency, cf.basViaAgent);
  const key = `${connection.id}|${today}|${bankIds ? Array.from(bankIds).sort().join(",") : "all"}|${bas.start}`;

  const need = xeroPartsFor(settings.sections);
  const hit = cache.get(companyId);
  const age = hit ? Date.now() - hit.fetchedAt : Infinity;
  const usable = !!hit && hit.key === key && holds(hit.parts, need);
  const fresh = usable && (opts.refresh ? age < FS_MIN_REFRESH_MS : age < FS_TTL_MS);

  let entry: CacheEntry | undefined = fresh ? hit : undefined;
  let error: string | null = null;
  if (!entry) {
    // Same-company reads for the same parts share one call to Xero.
    const flightKey = `${companyId}|${partsKey(need)}`;
    let p = inFlight.get(flightKey);
    if (!p) {
      p = readXero(connection.id, today, bankIds, bas.start, need)
        .then((raw) => {
          const e: CacheEntry = { raw, fetchedAt: Date.now(), key, parts: need };
          // Keep the wider read if a narrower one would replace it while it's
          // still fresh — the next "all sections" view shouldn't re-read.
          const cur = cache.get(companyId);
          const curFresh = cur && cur.key === key && Date.now() - cur.fetchedAt < FS_TTL_MS;
          if (!curFresh || holds(need, cur!.parts)) cache.set(companyId, e);
          return e;
        })
        .finally(() => inFlight.delete(flightKey));
      inFlight.set(flightKey, p);
    }
    try {
      entry = await p;
    } catch (err: any) {
      const msg = String(err?.message || err);
      console.error("[financial-summary] Xero read failed:", msg);
      error = /reconnect Xero|refresh token has expired|invalid_grant|not active|\b401\b/i.test(msg)
        ? "Xero needs reconnecting"
        : /429|rate-limit/i.test(msg)
        ? "Xero is busy (rate limit)"
        : "Couldn't read Xero";
      // Last good figures, flagged stale — only if they cover these sections.
      if (!hit || !holds(hit.parts, need)) return { status: "error", error };
      entry = hit;
    }
  }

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
    claims: extras.claims,
    overheads: extras.overheads,
    gst: { frequency: basFrequency, viaAgent: cf.basViaAgent, basis: cf.gstBasis === "accrual" ? "accrual" : "cash" },
  });
  return {
    status: "ok",
    fetchedAt: new Date(entry.fetchedAt).toISOString(),
    stale: !!error,
    error,
    figures,
  };
}
