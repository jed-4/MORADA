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
  pnl: "Profit & loss",
};
export const ALL_FS_SECTIONS_ON: FsSections = { cash: true, forecast: true, comingIn: true, goingOut: true, pnl: true };

/**
 * Which sections are on. Saved in the widget's config (so one dashboard can
 * hold several Financial Summaries, each showing different parts). Before
 * 12-10 they were saved per user; that saved choice is still read when the
 * widget has none of its own. Anything odd means on, and at least one
 * section always stays on.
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

/** How Cash in bank is drawn. */
export const FS_CASH_VIEWS = ["total", "list", "tiles", "bars"] as const;
export type FsCashView = (typeof FS_CASH_VIEWS)[number];
export const FS_CASH_VIEW_LABELS: Record<FsCashView, string> = { total: "Total", list: "List", tiles: "Tiles", bars: "Bars" };

export interface FinancialSummarySettings {
  weeks: FsHorizon;
  bufferCents: number;
  /**
   * Xero bank accounts this widget LISTS. null = every account. (The cash
   * position doesn't come from this: it adds up the operating accounts
   * chosen under Business → Cashflow settings, company-wide, so every
   * screen shows one cash figure.)
   */
  accountIds: string[] | null;
  /** Show the "Operating cash" total (the operating accounts) under the accounts. */
  showCashPosition: boolean;
  /** Show "All accounts", every Xero bank account added up, under it. */
  showAllTotal: boolean;
  /**
   * The safety buffer measures this one account (an operations account).
   * null = the total of the accounts counted.
   */
  bufferAccountId: string | null;
  cashView: FsCashView;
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
  accountIds: null,
  showCashPosition: true,
  showAllTotal: true,
  bufferAccountId: null,
  cashView: "total",
  claims: false,
  overheads: false,
  sections: ALL_FS_SECTIONS_ON,
};

const idList = (v: unknown): string[] | null => {
  if (typeof v === "string") v = v ? v.split(",") : [];
  if (!Array.isArray(v)) return null;
  const ids = v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64);
  return ids.length ? Array.from(new Set(ids)) : null;
};

/**
 * Reads saved config defensively; anything odd falls back to the default.
 * Sections come from the config; `legacySections` (the old per-user choice)
 * is used only when the config has none.
 */
export function readFsSettings(raw: unknown, legacySections?: unknown): FinancialSummarySettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const weeks = FS_HORIZONS.includes(Number(r.weeks) as FsHorizon) ? (Number(r.weeks) as FsHorizon) : DEFAULT_FS_SETTINGS.weeks;
  const buffer = Number(r.bufferCents);
  const bufferAccountId = typeof r.bufferAccountId === "string" && r.bufferAccountId ? r.bufferAccountId.slice(0, 64) : null;
  return {
    weeks,
    bufferCents: Number.isFinite(buffer) && buffer >= 0 ? Math.round(buffer) : DEFAULT_FS_SETTINGS.bufferCents,
    accountIds: idList(r.accountIds),
    showCashPosition: typeof r.showCashPosition === "boolean" ? r.showCashPosition : DEFAULT_FS_SETTINGS.showCashPosition,
    showAllTotal: typeof r.showAllTotal === "boolean" ? r.showAllTotal : DEFAULT_FS_SETTINGS.showAllTotal,
    bufferAccountId,
    cashView: FS_CASH_VIEWS.includes(r.cashView as FsCashView) ? (r.cashView as FsCashView) : DEFAULT_FS_SETTINGS.cashView,
    claims: typeof r.claims === "boolean" ? r.claims : DEFAULT_FS_SETTINGS.claims,
    overheads: typeof r.overheads === "boolean" ? r.overheads : DEFAULT_FS_SETTINGS.overheads,
    sections: readFsSections(r.sections && typeof r.sections === "object" ? r.sections : legacySections),
  };
}

/** True when the widget's config holds its own sections (not the old per-user ones). */
export function hasOwnSections(raw: unknown): boolean {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  return !!r && !!r.sections && typeof r.sections === "object";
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

/** One P&L span from Xero, ex GST. */
export interface PnlFigures {
  revenueCents: number;
  grossProfitCents: number;
  netProfitCents: number;
}

export interface PnlSummary {
  /** "2026-12" */
  month: string;
  thisMonth: PnlFigures;
  /** First day of the financial year (company setting, default 1 July). */
  fyFrom: DateKey;
  /** Financial year to date, this month included. */
  fy: PnlFigures;
}

/** 0161: money spoken for on an account that hasn't moved yet. */
export interface CashAdjustment {
  id: string;
  /** Xero bank AccountID. */
  accountId: string;
  /** Signed: negative = leaving the account. */
  amountCents: number;
  note: string | null;
  createdAt: string;
  /** Set by "Transferred"; open while null. */
  doneAt: string | null;
}

/** Each account's OPEN adjustments added up, by Xero account id. */
export function adjustmentTotals(adjs: CashAdjustment[] | undefined): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of adjs ?? []) if (!a.doneAt) m.set(a.accountId, (m.get(a.accountId) ?? 0) + a.amountCents);
  return m;
}

/** An open adjustment still there after this many days gets a reminder. */
export const ADJUSTMENT_REMIND_DAYS = 14;

/** What a bank account is for (Business → Accounting, 0165). */
export const BANK_ACCOUNT_PURPOSES = [
  { value: "operating", label: "Operating" },
  { value: "profit", label: "Profit" },
  { value: "savings", label: "Savings" },
  { value: "tax", label: "Tax" },
  { value: "loan_offset", label: "Loan offset" },
  { value: "credit_card", label: "Credit card" },
  { value: "other", label: "Other" },
] as const;
export type BankAccountPurpose = (typeof BANK_ACCOUNT_PURPOSES)[number]["value"];
export const isBankAccountPurpose = (v: unknown): v is BankAccountPurpose =>
  BANK_ACCOUNT_PURPOSES.some((p) => p.value === v);

/** How Morada shows one Xero bank account. No setting = Xero's name, shown. */
export interface BankAccountSetting {
  accountId: string;
  purpose: BankAccountPurpose;
  /** Short name; null = Xero's name. */
  displayName: string | null;
  /** Closed or unused: left out of lists and the All accounts total. */
  hidden: boolean;
}

export interface BankAccount {
  id: string;
  /** The short name from Business → Accounting, else Xero's name. */
  name: string;
  /** Xero's own name (set in figures). */
  xeroName?: string;
  purpose?: BankAccountPurpose;
  hidden?: boolean;
  /** What the cash position counts: Xero's balance plus any open adjustments. */
  balanceCents: number;
  /** Xero's own balance (set when the account has an open adjustment, or always in figures). */
  bankCents?: number;
  /** Open adjustments added up (0 = none). */
  adjustCents?: number;
  /** The bank statement balance (for the KPI widget's Cash Position). */
  statementCents?: number;
}

export interface FinancialSummaryRaw {
  /** EVERY Xero bank account; the widget's own choice is applied in the build. */
  bankAccounts: BankAccount[];
  /** Each account's closing balance last Monday, or null if unread. */
  mondayCents: Record<string, number> | null;
  receivables: OpenDoc[];
  bills: OpenDoc[];
  pnl: PnlSummary | null;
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
    /** The cash position: the operating accounts (Cashflow settings) added up. */
    totalCents: number;
    /** The accounts this widget lists, biggest balance first. */
    accounts: (BankAccount & { mondayCents: number | null; inCashPosition: boolean })[];
    /** How many accounts make up the cash position. */
    operatingCount: number;
    /** Their names, biggest balance first ("Lighthouse Projects, Westpac, Amex"). */
    operatingNames: string[];
    /** The widget shows the Operating cash row under the accounts. */
    showCashPosition: boolean;
    /** Every Xero bank account added up (adjusted), and how many. */
    allTotalCents: number;
    allCount: number;
    /** The widget shows the All accounts row. */
    showAllTotal: boolean;
    /** Every Xero bank account, for the account picker. */
    allAccounts: BankAccount[];
    /** Where the cash position's accounts came from. */
    accountSource: "cashflow" | "all";
    /** Accounts chosen under Cashflow settings (null = none chosen there). */
    cashflowAccountIds: string[] | null;
    /** Open adjustments (0161), with the account's name. */
    adjustments: (CashAdjustment & { accountName: string })[];
    /** The cash position before adjustments (Xero's balances). */
    bankTotalCents: number;
    lastMondayCents: number | null;
    lastMonday: DateKey;
    /** What the buffer is measured against. */
    buffer: { accountId: string | null; name: string; balanceCents: number };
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
  pnl: PnlSummary | null;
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

/** First day of the financial year `today` falls in. */
export function fyStartKey(today: DateKey, fyStartMonth: number): DateKey {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const year = m >= fyStartMonth ? y : y - 1;
  return `${year}-${String(fyStartMonth).padStart(2, "0")}-01`;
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

/** Which accounts a widget counts, and why. */
/** Each account with its short name, purpose and hidden flag (Xero's name kept as xeroName). */
export function applyAccountSettings<T extends { id: string; name: string }>(
  accounts: T[],
  settings: BankAccountSetting[] | undefined,
): (T & { xeroName: string; purpose: BankAccountPurpose; hidden: boolean })[] {
  const by = new Map((settings ?? []).map((s) => [s.accountId, s]));
  return accounts.map((a) => {
    const s = by.get(a.id);
    const short = s?.displayName?.trim();
    return { ...a, name: short || a.name, xeroName: a.name, purpose: s?.purpose ?? "other", hidden: !!s?.hidden };
  });
}

export function pickAccounts(
  all: BankAccount[],
  widgetIds: string[] | null,
  cashflowIds: string[] | null,
): { accounts: BankAccount[]; source: "widget" | "cashflow" | "all" } {
  const pick = (ids: string[] | null) => {
    if (!ids || ids.length === 0) return null;
    const want = new Set(ids);
    const got = all.filter((a) => want.has(a.id));
    return got.length ? got : null;
  };
  const w = pick(widgetIds);
  if (w) return { accounts: w, source: "widget" };
  const c = pick(cashflowIds);
  if (c) return { accounts: c, source: "cashflow" };
  return { accounts: all, source: "all" };
}

export function buildFinancialSummary(
  raw: FinancialSummaryRaw,
  opts: {
    today: DateKey;
    settings: FinancialSummarySettings;
    /** Accounts chosen under Business → Cashflow settings. */
    cashflowAccountIds?: string[] | null;
    /** Open cash adjustments (0161); they change what each account counts. */
    adjustments?: CashAdjustment[];
    /** Short names, purposes and hidden accounts (0165). */
    accountSettings?: BankAccountSetting[];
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
  // The cash position: the operating accounts chosen under Cashflow
  // settings (every account if none are). Company-wide, so the KPIs, the
  // Cashflow page and every copy of this widget show the same figure.
  // Open adjustments move each account's counted balance; Xero's own
  // balance is kept beside it (bankCents).
  const adjBy = adjustmentTotals(opts.adjustments);
  const named = applyAccountSettings(raw.bankAccounts, opts.accountSettings);
  const bankAccounts: BankAccount[] = named.map((a) => {
    const adj = adjBy.get(a.id) ?? 0;
    return { ...a, bankCents: a.balanceCents, adjustCents: adj, balanceCents: a.balanceCents + adj };
  });
  // Hidden accounts (closed, unused) stay out of lists and the All accounts
  // total — but an operating account still counts in operating cash.
  const visible = bankAccounts.filter((a) => !a.hidden);
  const operating = pickAccounts(bankAccounts, null, opts.cashflowAccountIds ?? null);
  const operatingIds = new Set(operating.accounts.map((a) => a.id));
  const monday = (id: string) => (raw.mondayCents ? raw.mondayCents[id] ?? 0 : null);
  const totalCents = operating.accounts.reduce((s, a) => s + a.balanceCents, 0);
  const bankTotalCents = operating.accounts.reduce((s, a) => s + (a.bankCents ?? a.balanceCents), 0);
  const lastMondayCents = raw.mondayCents ? operating.accounts.reduce((s, a) => s + (monday(a.id) ?? 0), 0) : null;
  // What this widget lists: its own ticks, else every account.
  const listed = pickAccounts(visible, settings.accountIds, null).accounts;
  const accounts = listed
    .map((a) => ({ ...a, mondayCents: monday(a.id), inCashPosition: operatingIds.has(a.id) }))
    .sort((a, b) => b.balanceCents - a.balanceCents);
  const bufferAccount = settings.bufferAccountId ? bankAccounts.find((a) => a.id === settings.bufferAccountId) : undefined;
  const buffer = bufferAccount
    ? { accountId: bufferAccount.id, name: bufferAccount.name, balanceCents: bufferAccount.balanceCents }
    : { accountId: null, name: "Operating cash", balanceCents: totalCents };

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
      accounts,
      operatingCount: operating.accounts.length,
      operatingNames: operating.accounts
        .slice()
        .sort((a, b) => b.balanceCents - a.balanceCents)
        .map((a) => a.name),
      showCashPosition: settings.showCashPosition,
      allTotalCents: visible.reduce((s, a) => s + a.balanceCents, 0),
      allCount: visible.length,
      showAllTotal: settings.showAllTotal,
      allAccounts: bankAccounts,
      accountSource: operating.source === "cashflow" ? "cashflow" : "all",
      cashflowAccountIds: opts.cashflowAccountIds ?? null,
      adjustments: (opts.adjustments ?? [])
        .filter((a) => !a.doneAt)
        .map((a) => ({ ...a, accountName: named.find((b) => b.id === a.accountId)?.name ?? "Account no longer in Xero" })),
      bankTotalCents,
      lastMondayCents,
      lastMonday: lastMondayOf(today),
      buffer,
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
      /** When the next scheduled Xero read is (4am / 12pm Sydney), ISO. */
      nextReadAt?: string;
      /** Xero failed this time; these are the last good figures. */
      stale: boolean;
      error: string | null;
      figures: FinancialSummaryFigures;
    };
