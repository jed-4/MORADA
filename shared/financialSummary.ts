// Financial Summary widget (Business → Overview) — the maths, kept pure so it
// can be tested without Xero.
//
// The server (server/services/financialSummary.ts) reads Xero READ-ONLY,
// turns invoices / bills into the plain shapes below, caches them, and calls
// buildFinancialSummary with the widget's settings. Every money figure is
// integer cents. Cash, receivables and bills are what actually moves through
// the bank, so they are inc GST; the P&L footer is ex GST (Xero's P&L is).

import { addDays, parseKey, type DateKey } from "./cashflow/dates";
import { basPeriodFor, type BasFrequency } from "./cashflow/gst";

// ── Settings (saved in the widget's config, per company dashboard view) ────

export const FS_HORIZONS = [4, 6, 8, 12] as const;
export type FsHorizon = (typeof FS_HORIZONS)[number];

/** The widget's five parts, in the order they sit left to right. */
export const FS_SECTIONS = ["cash", "forecast", "comingIn", "goingOut", "pnl"] as const;
export type FsSection = (typeof FS_SECTIONS)[number];
export type FsSections = Record<FsSection, boolean>;
export const FS_SECTION_LABELS: Record<FsSection, string> = {
  cash: "Cash in bank",
  forecast: "Forecast",
  comingIn: "Coming in",
  goingOut: "Going out",
  pnl: "P&L footer",
};
export const ALL_FS_SECTIONS_ON: FsSections = { cash: true, forecast: true, comingIn: true, goingOut: true, pnl: true };

/**
 * Which sections are on. Saved per user per dashboard (user view
 * preferences), not in the shared widget config. Anything odd means on, and
 * at least one section always stays on.
 */
export function readFsSections(raw: unknown): FsSections {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out = { ...ALL_FS_SECTIONS_ON };
  for (const k of FS_SECTIONS) if (r[k] === false) out[k] = false;
  return FS_SECTIONS.some((k) => out[k]) ? out : { ...ALL_FS_SECTIONS_ON };
}

/** "cash,forecast" ⇄ sections, for the API query string. */
export function sectionsToParam(s: FsSections): string {
  return FS_SECTIONS.filter((k) => s[k]).join(",");
}
export function sectionsFromParam(param: unknown): FsSections {
  if (typeof param !== "string" || !param) return { ...ALL_FS_SECTIONS_ON };
  const on = new Set(param.split(","));
  const out = Object.fromEntries(FS_SECTIONS.map((k) => [k, on.has(k)])) as FsSections;
  return FS_SECTIONS.some((k) => out[k]) ? out : { ...ALL_FS_SECTIONS_ON };
}

/** The Xero reads a set of sections needs; nothing else is fetched. */
export type FsXeroPart = "banks" | "banksMonday" | "receivables" | "bills" | "gst" | "pnl";
export function xeroPartsFor(s: FsSections): Set<FsXeroPart> {
  const parts = new Set<FsXeroPart>();
  // The forecast starts from today's cash and moves with invoices and bills.
  if (s.cash || s.forecast) parts.add("banks");
  if (s.cash) parts.add("banksMonday");
  if (s.comingIn || s.forecast) parts.add("receivables");
  if (s.goingOut || s.forecast) parts.add("bills");
  if (s.pnl) {
    parts.add("pnl");
    parts.add("gst");
  }
  return parts;
}

export interface FinancialSummarySettings {
  weeks: FsHorizon;
  bufferCents: number;
  /** Add claim-schedule stages not yet invoiced (Business → Cashflow). */
  claims: boolean;
  /** Add recurring business expenses (Cashflow → Expenses, fed by Overheads). */
  overheads: boolean;
  /** Which parts show (and get fetched). */
  sections: FsSections;
}

export const DEFAULT_FS_SETTINGS: FinancialSummarySettings = {
  weeks: 6,
  bufferCents: 5_000_000,
  claims: false,
  overheads: false,
  sections: ALL_FS_SECTIONS_ON,
};

/**
 * Reads saved config defensively; anything odd falls back to the default.
 * `sections` isn't in the widget config (it's per user); pass it separately.
 */
export function readFsSettings(raw: unknown, sections?: unknown): FinancialSummarySettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const weeks = FS_HORIZONS.includes(Number(r.weeks) as FsHorizon) ? (Number(r.weeks) as FsHorizon) : DEFAULT_FS_SETTINGS.weeks;
  const buffer = Number(r.bufferCents);
  return {
    weeks,
    bufferCents: Number.isFinite(buffer) && buffer >= 0 ? Math.round(buffer) : DEFAULT_FS_SETTINGS.bufferCents,
    claims: typeof r.claims === "boolean" ? r.claims : DEFAULT_FS_SETTINGS.claims,
    overheads: typeof r.overheads === "boolean" ? r.overheads : DEFAULT_FS_SETTINGS.overheads,
    sections: readFsSections(sections),
  };
}

// ── Inputs (what the server hands over after reading Xero) ──────────────────

/** An open (AUTHORISED, amount due > 0) Xero invoice or bill. */
export interface OpenDoc {
  id: string;
  contact: string;
  reference: string | null;
  date: DateKey;
  /** Falls back to the document date when Xero has none. */
  dueDate: DateKey;
  amountDueCents: number;
}

/** A Xero invoice or bill touched in the BAS period, for the GST estimate. */
export interface GstDoc {
  date: DateKey;
  totalCents: number;
  taxCents: number;
  payments: { date: DateKey; amountCents: number }[];
}

/** A dated cash movement from Morada's cashflow engine (claims, expenses). */
export interface ExtraEvent {
  date: DateKey;
  /** Positive = in, negative = out. */
  amountCents: number;
  label: string;
}

export interface PnlMonth {
  /** "2026-12" */
  month: string;
  revenueCents: number;
  grossProfitCents: number;
  netProfitCents: number;
}

export interface FinancialSummaryRaw {
  bankAccounts: { id: string; name: string; balanceCents: number }[];
  /** Same accounts' total at the close of last Monday, or null if unread. */
  lastMondayCents: number | null;
  receivables: OpenDoc[];
  bills: OpenDoc[];
  pnl: PnlMonth | null;
  gstSales: GstDoc[];
  gstPurchases: GstDoc[];
}

// ── Output (the API response's figures) ─────────────────────────────────────

export interface FsWeek {
  /** Monday the week starts. */
  start: DateKey;
  inCents: number;
  outCents: number;
  closeCents: number;
}

export interface FsParty {
  name: string;
  amountCents: number;
  /** Debtors: the oldest invoice's days past due (0 = not yet due). */
  daysOverdue: number;
  count: number;
}

export interface FsBill {
  name: string;
  amountCents: number;
  dueDate: DateKey;
  overdue: boolean;
}

export interface FinancialSummaryFigures {
  /** The sections these figures were read for; others hold empty values. */
  sections: FsSections;
  today: DateKey;
  cash: {
    totalCents: number;
    accounts: { id: string; name: string; balanceCents: number }[];
    lastMondayCents: number | null;
    lastMonday: DateKey;
  };
  bufferCents: number;
  forecast: {
    weeks: FsWeek[];
    lowest: { index: number; closeCents: number };
    /** What went in, for the hover text. */
    counts: { receivables: number; bills: number; claims: number; overheads: number };
    claimsCents: number;
    overheadsCents: number;
  };
  comingIn: {
    owedCents: number;
    dueThisWeekCents: number;
    count: number;
    aging: { currentCents: number; d1to30Cents: number; d31to60Cents: number; d60plusCents: number };
    top: FsParty[];
  };
  goingOut: {
    thisWeekCents: number;
    nextWeekCents: number;
    thisWeekCount: number;
    nextWeekCount: number;
    count: number;
    top: FsBill[];
  };
  pnl: PnlMonth | null;
  gst: {
    start: DateKey;
    end: DateKey;
    due: DateKey;
    basis: "cash" | "accrual";
    collectedCents: number;
    paidCents: number;
    setAsideCents: number;
    docCount: number;
  } | null;
}

// ── Dates ───────────────────────────────────────────────────────────────────

/** Monday of the week `key` falls in. */
export function mondayOf(key: DateKey): DateKey {
  const { year, month, day } = parseKey(key);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0 = Sun
  return addDays(key, -((dow + 6) % 7));
}

/** The Monday before this week's Monday — "vs last Monday". */
export function lastMondayOf(today: DateKey): DateKey {
  const m = mondayOf(today);
  return m === today ? addDays(m, -7) : m;
}

function daysPast(due: DateKey, today: DateKey): number {
  const a = parseKey(due);
  const b = parseKey(today);
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

// ── The build ───────────────────────────────────────────────────────────────

export function buildFinancialSummary(
  raw: FinancialSummaryRaw,
  opts: {
    today: DateKey;
    settings: FinancialSummarySettings;
    claims?: ExtraEvent[];
    overheads?: ExtraEvent[];
    gst?: { frequency: BasFrequency; viaAgent: boolean; basis: "cash" | "accrual" };
  },
): FinancialSummaryFigures {
  const { today, settings } = opts;
  const weekStart = mondayOf(today);
  const horizonEnd = addDays(weekStart, settings.weeks * 7 - 1);
  const weekIndex = (date: DateKey): number | null => {
    if (date < today) return 0; // overdue lands now
    if (date > horizonEnd) return null;
    return Math.floor(daysPast(weekStart, date) / 7);
  };

  // Cash
  const totalCents = raw.bankAccounts.reduce((s, a) => s + a.balanceCents, 0);

  // Forecast
  const weeks: FsWeek[] = Array.from({ length: settings.weeks }, (_, i) => ({
    start: addDays(weekStart, i * 7),
    inCents: 0,
    outCents: 0,
    closeCents: 0,
  }));
  const counts = { receivables: 0, bills: 0, claims: 0, overheads: 0 };
  let claimsCents = 0;
  let overheadsCents = 0;
  for (const d of raw.receivables) {
    const i = weekIndex(d.dueDate);
    if (i == null) continue;
    weeks[i].inCents += d.amountDueCents;
    counts.receivables++;
  }
  for (const d of raw.bills) {
    const i = weekIndex(d.dueDate);
    if (i == null) continue;
    weeks[i].outCents += d.amountDueCents;
    counts.bills++;
  }
  const addExtra = (events: ExtraEvent[] | undefined, kind: "claims" | "overheads") => {
    for (const e of events ?? []) {
      const i = weekIndex(e.date);
      if (i == null || !e.amountCents) continue;
      if (e.amountCents > 0) weeks[i].inCents += e.amountCents;
      else weeks[i].outCents += -e.amountCents;
      counts[kind]++;
      if (kind === "claims") claimsCents += e.amountCents;
      else overheadsCents += -e.amountCents;
    }
  };
  if (settings.claims) addExtra(opts.claims, "claims");
  if (settings.overheads) addExtra(opts.overheads, "overheads");
  let running = totalCents;
  let lowest = { index: 0, closeCents: Number.POSITIVE_INFINITY };
  weeks.forEach((w, i) => {
    running += w.inCents - w.outCents;
    w.closeCents = running;
    if (running < lowest.closeCents) lowest = { index: i, closeCents: running };
  });
  if (!Number.isFinite(lowest.closeCents)) lowest = { index: 0, closeCents: totalCents };

  // Coming in
  const weekEnd = addDays(weekStart, 6);
  const aging = { currentCents: 0, d1to30Cents: 0, d31to60Cents: 0, d60plusCents: 0 };
  const debtors = new Map<string, FsParty>();
  let owedCents = 0;
  let dueThisWeekCents = 0;
  for (const d of raw.receivables) {
    owedCents += d.amountDueCents;
    const past = daysPast(d.dueDate, today);
    if (past <= 0) aging.currentCents += d.amountDueCents;
    else if (past <= 30) aging.d1to30Cents += d.amountDueCents;
    else if (past <= 60) aging.d31to60Cents += d.amountDueCents;
    else aging.d60plusCents += d.amountDueCents;
    if (d.dueDate >= today && d.dueDate <= weekEnd) dueThisWeekCents += d.amountDueCents;
    const key = d.contact || "Unnamed contact";
    const p = debtors.get(key) ?? { name: key, amountCents: 0, daysOverdue: 0, count: 0 };
    p.amountCents += d.amountDueCents;
    p.daysOverdue = Math.max(p.daysOverdue, Math.max(0, past));
    p.count++;
    debtors.set(key, p);
  }
  const top = Array.from(debtors.values())
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 3);

  // Going out: this week includes anything already overdue.
  const nextWeekStart = addDays(weekStart, 7);
  const nextWeekEnd = addDays(weekStart, 13);
  let thisWeekCents = 0;
  let nextWeekCents = 0;
  let thisWeekCount = 0;
  let nextWeekCount = 0;
  const thisWeekBills: FsBill[] = [];
  for (const d of raw.bills) {
    if (d.dueDate <= weekEnd) {
      thisWeekCents += d.amountDueCents;
      thisWeekCount++;
      thisWeekBills.push({
        name: d.contact || "Unnamed supplier",
        amountCents: d.amountDueCents,
        dueDate: d.dueDate,
        overdue: d.dueDate < today,
      });
    } else if (d.dueDate >= nextWeekStart && d.dueDate <= nextWeekEnd) {
      nextWeekCents += d.amountDueCents;
      nextWeekCount++;
    }
  }
  thisWeekBills.sort((a, b) => b.amountCents - a.amountCents);

  // GST for the BAS period today falls in.
  let gst: FinancialSummaryFigures["gst"] = null;
  if (opts.gst) {
    const period = basPeriodFor(today, opts.gst.frequency, opts.gst.viaAgent);
    const inPeriod = (k: DateKey) => k >= period.start && k <= period.end && k <= today;
    const gstOf = (docs: GstDoc[]): { cents: number; n: number } => {
      let cents = 0;
      let n = 0;
      for (const d of docs) {
        if (opts.gst!.basis === "accrual") {
          if (!inPeriod(d.date)) continue;
          cents += d.taxCents;
          n++;
        } else {
          // Cash basis: the GST share of each payment made in the period.
          if (!d.totalCents) continue;
          let paid = 0;
          for (const p of d.payments) if (inPeriod(p.date)) paid += p.amountCents;
          if (!paid) continue;
          cents += Math.round((paid * d.taxCents) / d.totalCents);
          n++;
        }
      }
      return { cents, n };
    };
    const collected = gstOf(raw.gstSales);
    const paid = gstOf(raw.gstPurchases);
    gst = {
      start: period.start,
      end: period.end,
      due: period.due,
      basis: opts.gst.basis,
      collectedCents: collected.cents,
      paidCents: paid.cents,
      setAsideCents: collected.cents - paid.cents,
      docCount: collected.n + paid.n,
    };
  }

  return {
    sections: settings.sections,
    today,
    cash: {
      totalCents,
      accounts: raw.bankAccounts,
      lastMondayCents: raw.lastMondayCents,
      lastMonday: lastMondayOf(today),
    },
    bufferCents: settings.bufferCents,
    forecast: { weeks, lowest, counts, claimsCents, overheadsCents },
    comingIn: { owedCents, dueThisWeekCents, count: raw.receivables.length, aging, top },
    goingOut: {
      thisWeekCents,
      nextWeekCents,
      thisWeekCount,
      nextWeekCount,
      count: raw.bills.length,
      top: thisWeekBills.slice(0, 3),
    },
    pnl: raw.pnl,
    gst,
  };
}

// ── API response ────────────────────────────────────────────────────────────

export type FinancialSummaryResponse =
  | { status: "not_connected" }
  | { status: "error"; error: string }
  | {
      status: "ok";
      /** When the Xero figures were read (ISO). */
      fetchedAt: string;
      /** Xero failed this time; these are the last good figures. */
      stale: boolean;
      error: string | null;
      figures: FinancialSummaryFigures;
    };
