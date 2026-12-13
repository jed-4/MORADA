/**
 * Financial Summary (Business → Overview) — Figma "Morada UI Review",
 * section 87:353. Cash in the bank against a safety buffer, a weekly cash
 * forecast, who owes us, bills going out, and this month's P&L.
 *
 * Every figure comes from ONE endpoint, /api/business/financial-summary/xero,
 * which reads Xero read-only at 4am and 12pm (Sydney) and on Refresh (maths in
 * shared/financialSummary.ts). No figure is ever shown as a made-up $0:
 * loading is grey shapes, no Xero is a "Connect Xero" row, and a failed
 * refresh keeps the last good figures greyed with Retry.
 *
 * Each widget picks which sections show (Cash in bank, Forecast, Coming in,
 * Going out, Profit & loss), saved in its own config, so a dashboard can hold
 * several (one for cash, one for the forecast…); only those are fetched. The columns
 * reflow to the sections that are on and to the widget's own width (see
 * DesktopLayout); phones get their own stack. Folded (one line) is saved in
 * the widget's config and drawn by BusinessOverview.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  MoreVertical,
  Plug,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { WidgetProps, Widget } from "@/types/widgets";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePermission } from "@/hooks/use-permission";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  ADJUSTMENT_REMIND_DAYS,
  ALL_FS_SECTIONS_ON,
  DEFAULT_FS_SETTINGS,
  FS_CASH_VIEW_LABELS,
  FS_CASH_VIEWS,
  FS_HORIZONS,
  FS_SECTION_LABELS,
  FS_SECTIONS,
  hasOwnSections,
  readFsSections,
  readFsSettings,
  sectionsToParam,
  type BankAccount,
  type FsCashView,
  type PnlFigures,
  type FsSection,
  type FsSections,
  type FinancialSummaryFigures,
  type FinancialSummaryResponse,
  type FinancialSummarySettings,
  type FsHorizon,
} from "@shared/financialSummary";

// Xero is read at 4am and 12pm, so the longest normal gap is 16 hours.
const STALE_AFTER_MS = 17 * 60 * 60 * 1000;
const CASHFLOW_HREF = "/business/cashflow";
const CONNECT_XERO_HREF = "/settings?tab=integrations";

// ── Formatting ──────────────────────────────────────────────────────────────

/** "$182,460" */
function money(cents: number): string {
  if (!Number.isFinite(cents)) return "—";
  const sign = cents < 0 ? "−" : "";
  return `${sign}$${Math.round(Math.abs(cents) / 100).toLocaleString("en-AU")}`;
}

/** "$950", "$96.3k", "$196k", "$1.25M" */
function moneyK(cents: number): string {
  if (!Number.isFinite(cents)) return "—";
  const sign = cents < 0 ? "−" : "";
  const d = Math.abs(cents) / 100;
  if (d < 1000) return `${sign}$${Math.round(d)}`;
  if (d < 100_000) return `${sign}$${(d / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (d < 1_000_000) return `${sign}$${Math.round(d / 1000)}k`;
  return `${sign}$${(d / 1_000_000).toFixed(2).replace(/0$/, "")}M`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
function dayMonth(key: string): string {
  const [, m, d] = key.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}
function weekday(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}
function clock(iso: string): string {
  const d = new Date(iso);
  const t = d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
  const day = (x: Date) => x.toDateString();
  const now = new Date();
  if (day(d) === day(now)) return t;
  if (day(d) === day(new Date(now.getTime() - 86_400_000))) return `${t} yesterday`;
  return `${t} ${d.getDate()} ${d.toLocaleDateString("en-AU", { month: "short" })}`;
}
function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ── Data ────────────────────────────────────────────────────────────────────

/**
 * Before 12-10 sections were saved per user per dashboard view (user view
 * preferences). Now each widget keeps its own in its config; the old
 * per-user choice is only read for a widget that has none of its own yet.
 */
const sectionsPrefKey = (widget: Widget, viewId?: string) => `business_fs_sections:${viewId || "default"}:${widget.id}`;
const sectionsQueryKey = (widget: Widget, viewId?: string) => ["/api/user-view-preferences", sectionsPrefKey(widget, viewId)] as const;

function useLegacySections(widget: Widget, viewId?: string) {
  const own = hasOwnSections(widget.config?.fs);
  const q = useQuery<{ preferences?: unknown } | null>({
    queryKey: sectionsQueryKey(widget, viewId),
    staleTime: Infinity,
    enabled: !own,
  });
  return { sections: own ? undefined : q.data?.preferences, loaded: own || !q.isLoading };
}

export function readFsConfig(widget: Widget, legacySections?: unknown): { settings: FinancialSummarySettings; folded: boolean } {
  return { settings: readFsSettings(widget.config?.fs, legacySections), folded: widget.config?.folded === true };
}

/** The settings the server needs (cashView is drawing only). */
function serverSettings(s: FinancialSummarySettings) {
  // Display-only choices stay out of the query key.
  const { cashView: _v, showCashPosition: _p, showAllTotal: _a, ...rest } = s;
  return rest;
}

function summaryUrl(s: FinancialSummarySettings, refresh = false): string {
  const q = new URLSearchParams({
    weeks: String(s.weeks),
    buffer: String(s.bufferCents),
    claims: s.claims ? "1" : "0",
    overheads: s.overheads ? "1" : "0",
    sections: sectionsToParam(s.sections),
  });
  if (s.accountIds?.length) q.set("accounts", s.accountIds.join(","));
  if (s.bufferAccountId) q.set("bufferAccount", s.bufferAccountId);
  if (refresh) q.set("refresh", "1");
  return `/api/business/financial-summary/xero?${q}`;
}

const summaryKey = (s: FinancialSummarySettings) => ["/api/business/financial-summary/xero", serverSettings(s)] as const;

async function fetchSummary(url: string): Promise<FinancialSummaryResponse> {
  const r = await fetch(url, { credentials: "include" });
  if (r.status === 403) throw new Error("forbidden");
  const body = await r.json().catch(() => null);
  if (!r.ok && !body?.status) throw new Error(`Failed to load (${r.status})`);
  return body as FinancialSummaryResponse;
}

/** The summary, plus a Refresh that asks the server to re-read Xero. */
export function useFinancialSummary(widget: Widget, viewId?: string) {
  const canSee = usePermission("dashboard.financial", "view");
  const legacy = useLegacySections(widget, viewId);
  const { settings } = readFsConfig(widget, legacy.sections);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: summaryKey(settings),
    queryFn: () => fetchSummary(summaryUrl(settings)),
    // Wait for the saved sections so we don't fetch every section first.
    enabled: canSee && legacy.loaded,
    staleTime: 5 * 60 * 1000,
    // Changing a setting keeps the old figures up until the new ones land.
    placeholderData: keepPreviousData,
    retry: (n, err: any) => err?.message !== "forbidden" && n < 1,
  });
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      qc.setQueryData(summaryKey(settings), await fetchSummary(summaryUrl(settings, true)));
    } catch {
      // Keep what's on screen; the banner already says when it's from.
    } finally {
      setRefreshing(false);
    }
  };
  return { canSee, settings, q, refresh, refreshing };
}


// ── Small parts ─────────────────────────────────────────────────────────────

/** A figure whose source shows on hover ("Xero · 14 open invoices"). */
function Src({ tip, children, className }: { tip: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("cursor-help", className)}>{children}</span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[280px] text-xs">
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}

function Label({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-[13px] font-medium text-bp-card-foreground">{children}</span>
      {right && <span className="text-[11px] text-bp-muted">{right}</span>}
    </div>
  );
}

function LowestLine({ f, short = false }: { f: FinancialSummaryFigures; short?: boolean }) {
  const w = f.forecast.weeks[f.forecast.lowest.index];
  if (!w) return null;
  const close = f.forecast.lowest.closeCents;
  const gap = close - f.bufferCents;
  const below = gap < 0;
  return (
    <div
      className={cn("flex items-start gap-1.5 text-[12px] leading-snug", below ? "text-status-danger" : "text-bp-muted")}
      data-testid="fs-lowest"
    >
      {below && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
      <span className="min-w-0">
        {short ? "Lowest" : "Lowest:"} wk of {dayMonth(w.start)} · <span className="font-medium tabular-nums">{moneyK(close)}</span> ·{" "}
        <span className="tabular-nums">{moneyK(Math.abs(gap))}</span> {below ? "below" : "above"} buffer
      </span>
    </div>
  );
}

// ── Cash ────────────────────────────────────────────────────────────────────

type CountedAccount = FinancialSummaryFigures["cash"]["accounts"][number];

const sourceNote = (f: FinancialSummaryFigures) =>
  f.cash.accountSource === "cashflow"
    ? "the operating accounts chosen under Cashflow settings"
    : "every Xero bank account — choose operating accounts in Edit";

/** "↑ $12k vs last Monday" for one account or the total. */
function Delta({ now, then, f, className }: { now: number; then: number | null; f: FinancialSummaryFigures; className?: string }) {
  if (then == null) return null;
  const d = now - then;
  return (
    <Src tip={`Xero · closing balance on Mon ${dayMonth(f.cash.lastMonday)} was ${money(then)}`} className={cn("self-start", className)}>
      <span className={cn("tabular-nums", d >= 0 ? "text-status-success" : "text-status-danger")}>
        {d >= 0 ? "↑" : "↓"} {moneyK(Math.abs(d))}
      </span>
    </Src>
  );
}

/** The safety buffer against the cash position, or one operations account. */
function BufferBar({ f }: { f: FinancialSummaryFigures }) {
  const base = f.cash.buffer;
  const gap = base.balanceCents - f.bufferCents;
  const scale = Math.max(base.balanceCents, f.bufferCents, 1) * 1.05;
  const fill = Math.max(0, Math.min(1, base.balanceCents / scale));
  const marker = Math.max(0, Math.min(1, f.bufferCents / scale));
  return (
    <div className="space-y-1.5" data-testid="fs-buffer">
      <div className="flex items-baseline justify-between gap-2 whitespace-nowrap text-[12px]">
        <Src
          tip={
            base.accountId
              ? `Measured against ${base.name} only (${money(base.balanceCents)}). Change it in Edit.`
              : `Measured against operating cash (${money(base.balanceCents)}). Pick one operations account in Edit.`
          }
          className="min-w-0 truncate text-bp-muted"
        >
          Safety buffer <span className="tabular-nums text-bp-card-foreground">{money(f.bufferCents)}</span>
          {base.accountId && <span> · {base.name}</span>}
        </Src>
        <span className={cn("tabular-nums", gap >= 0 ? "text-status-success" : "text-status-danger")} data-testid="fs-cash-gap">
          {moneyK(Math.abs(gap))} {gap >= 0 ? "above" : "below"}
        </span>
      </div>
      <div className="relative h-1.5 rounded-full bg-bp-subtle">
        <div
          className={cn("absolute inset-y-0 left-0 rounded-full", gap >= 0 ? "bg-bp-green" : "bg-bp-coral")}
          style={{ width: `${fill * 100}%` }}
        />
        <div className="absolute -top-1 h-3.5 w-px bg-bp-card-foreground" style={{ left: `${marker * 100}%` }} />
      </div>
    </div>
  );
}

/** "Lighthouse Projects, Westpac, Amex" — what the operating cash adds up. */
const operatingNames = (f: FinancialSummaryFigures) =>
  f.cash.operatingNames.length ? f.cash.operatingNames.join(", ") : plural(f.cash.operatingCount, "account");

/** "Operating cash $182,460 ↑ $12k vs last Monday" — the tally under the accounts. */
function CashPosition({ f, big }: { f: FinancialSummaryFigures; big?: boolean }) {
  const { totalCents, lastMondayCents } = f.cash;
  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-2 gap-y-0.5", !big && "border-t border-bp-border pt-2")} data-testid="fs-cash-position">
      {big ? (
        <span className="basis-full truncate text-[12px] text-bp-muted" data-testid="fs-cash-operating-names">
          Operating cash · {operatingNames(f)}
        </span>
      ) : (
        <span className="min-w-0 truncate text-[12px] font-medium text-bp-card-foreground" title={operatingNames(f)}>
          Operating cash <span className="font-normal text-bp-muted">· {operatingNames(f)}</span>
        </span>
      )}
      <Src tip={`Xero · ${plural(f.cash.operatingCount, "operating account")} added up: ${sourceNote(f)}. The same figure as the KPIs' Operating Cash and Cashflow.`} className={cn(!big && "ml-auto")}>
        <span
          className={cn(
            "font-semibold tabular-nums text-bp-card-foreground",
            big ? "text-[34px] leading-none tracking-tight" : "text-[16px]",
          )}
          data-testid="fs-cash-total"
        >
          {money(totalCents)}
        </span>
      </Src>
      {lastMondayCents != null && (
        <span className={cn("text-[12px]", big ? "basis-full pt-1" : "")}>
          {/* Real balances against real balances: an adjustment isn't a movement. */}
          <Delta now={f.cash.bankTotalCents} then={lastMondayCents} f={f} /> <span className="text-bp-muted">vs last Monday</span>
        </span>
      )}
      {totalCents !== f.cash.bankTotalCents && (
        <span className="basis-full text-[11px] text-bp-muted" data-testid="fs-cash-adjusted-note">
          Bank {money(f.cash.bankTotalCents)} · adjusted {signedMoney(totalCents - f.cash.bankTotalCents)}
        </span>
      )}
    </div>
  );
}

/** "All accounts $391,200" — every Xero bank account added up. */
function AllAccountsTotal({ f, big }: { f: FinancialSummaryFigures; big?: boolean }) {
  if (!f.cash.showAllTotal || f.cash.allCount <= f.cash.operatingCount) return null;
  return (
    <div
      className={cn("flex items-baseline gap-2 text-[12px]", big ? "pt-1" : "border-t border-dashed border-bp-border pt-1.5")}
      data-testid="fs-cash-all-total"
    >
      <span className="text-bp-muted">All accounts</span>
      <span className="text-[11px] text-bp-muted">· {plural(f.cash.allCount, "account")}</span>
      <Src tip="Every Xero bank account added up, including the ones not in operating cash (after any cash adjustments)." className="ml-auto">
        <span className="font-medium tabular-nums text-bp-card-foreground">{money(f.cash.allTotalCents)}</span>
      </Src>
    </div>
  );
}

const signedMoney = (cents: number) => `${cents < 0 ? "−" : "+"}${money(Math.abs(cents))}`;
const bankOf = (a: CountedAccount) => a.bankCents ?? a.balanceCents;

/** "Bank $260,000 · −$100,000 to home loan offset" under an adjusted account. */
function AdjustLine({ f, a, className }: { f: FinancialSummaryFigures; a: CountedAccount; className?: string }) {
  if (!a.adjustCents) return null;
  const notes = f.cash.adjustments.filter((x) => x.accountId === a.id);
  const what = notes.length === 1 && notes[0].note ? ` ${notes[0].note}` : notes.length > 1 ? ` (${notes.length} adjustments)` : "";
  return (
    <div className={cn("truncate text-[11px] text-bp-muted", className)} data-testid={`fs-acct-adjust-${a.id}`}>
      Bank {money(bankOf(a))} · <span className="text-bp-amber">{signedMoney(a.adjustCents)}</span>
      {what}
    </div>
  );
}

const isBufferAcct = (f: FinancialSummaryFigures, a: CountedAccount) => f.cash.buffer.accountId === a.id;
const NotCountedTag = () => (
  <span className="ml-1 rounded bg-bp-subtle px-1 py-px text-[10px] text-bp-muted">not operating</span>
);
const BufferTag = () => (
  <span className="ml-1 rounded bg-primary/10 px-1 py-px text-[10px] font-medium text-primary">buffer</span>
);

function AccountsList({ f }: { f: FinancialSummaryFigures }) {
  return (
    <div className="ap-col-scroll max-h-[180px] space-y-1 overflow-y-auto pr-1" data-testid="fs-cash-list">
      {f.cash.accounts.map((a) => (
        <div key={a.id} data-testid={`fs-acct-${a.id}`}>
          <div className="flex items-baseline gap-2 text-[13px]">
            <span className={cn("min-w-0 flex-1 truncate", a.inCashPosition ? "text-bp-card-foreground" : "text-bp-muted")} title={a.inCashPosition ? undefined : "Not in operating cash (not an operating account)"}>
              {a.name}
              {isBufferAcct(f, a) && <BufferTag />}
              {!a.inCashPosition && <NotCountedTag />}
            </span>
            <Delta now={bankOf(a)} then={a.mondayCents} f={f} className="text-[11px]" />
            <span className={cn("w-[88px] shrink-0 text-right tabular-nums", a.balanceCents < 0 && "text-status-danger")}>{money(a.balanceCents)}</span>
          </div>
          <AdjustLine f={f} a={a} className="text-right" />
        </div>
      ))}
    </div>
  );
}

function AccountsTiles({ f }: { f: FinancialSummaryFigures }) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))" }} data-testid="fs-cash-tiles">
      {f.cash.accounts.map((a) => (
        <div
          key={a.id}
          className={cn("min-w-0 rounded-md border px-2.5 py-2", isBufferAcct(f, a) ? "border-primary/40" : "border-bp-border")}
          data-testid={`fs-acct-${a.id}`}
        >
          <div className="truncate text-[11px] text-bp-muted">
            {a.name}
            {isBufferAcct(f, a) && <BufferTag />}
            {!a.inCashPosition && <NotCountedTag />}
          </div>
          <div className={cn("text-[17px] font-semibold tabular-nums", a.balanceCents < 0 ? "text-status-danger" : "text-bp-card-foreground")}>
            {moneyK(a.balanceCents)}
          </div>
          <div className="text-[11px]">
            <Delta now={bankOf(a)} then={a.mondayCents} f={f} />
          </div>
          <AdjustLine f={f} a={a} />
        </div>
      ))}
    </div>
  );
}

function AccountsBars({ f }: { f: FinancialSummaryFigures }) {
  const max = Math.max(1, ...f.cash.accounts.map((a) => Math.abs(a.balanceCents)));
  return (
    <div className="ap-col-scroll max-h-[200px] space-y-2 overflow-y-auto pr-1" data-testid="fs-cash-bars">
      {f.cash.accounts.map((a) => {
        const share = a.inCashPosition && f.cash.totalCents > 0 && a.balanceCents > 0 ? Math.round((a.balanceCents / f.cash.totalCents) * 100) : null;
        return (
          <div key={a.id} className="space-y-1" data-testid={`fs-acct-${a.id}`}>
            <div className="flex items-baseline gap-2 text-[12px]">
              <span className={cn("min-w-0 flex-1 truncate", a.inCashPosition ? "text-bp-card-foreground" : "text-bp-muted")}>
                {a.name}
                {isBufferAcct(f, a) && <BufferTag />}
                {!a.inCashPosition && <NotCountedTag />}
              </span>
              {share != null && <span className="text-[11px] tabular-nums text-bp-muted">{share}%</span>}
              <span className={cn("tabular-nums", a.balanceCents < 0 && "text-status-danger")}>{moneyK(a.balanceCents)}</span>
            </div>
            <div className="h-1.5 rounded-full bg-bp-subtle">
              <div
                className={cn("h-full rounded-full", a.balanceCents < 0 ? "bg-bp-coral" : "bg-primary/70")}
                style={{ width: `${Math.max(2, (Math.abs(a.balanceCents) / max) * 100)}%` }}
              />
            </div>
            <AdjustLine f={f} a={a} />
          </div>
        );
      })}
    </div>
  );
}

// ── Cash adjustments (0161) ────────────────────────────────────────────────

/** Refetch everything that shows the cash position. */
export async function invalidateCash() {
  await queryClient.invalidateQueries({
    predicate: (q) => {
      const k = String(q.queryKey[0] ?? "");
      return (
        k.startsWith("/api/business/financial-summary") ||
        k.startsWith("/api/kpis/cash-xero") ||
        k.startsWith("/api/business/cash-adjustments") ||
        k.startsWith("/api/business/bank-accounts") ||
        k.startsWith("/api/cashflow")
      );
    },
  });
}

function useAdjustmentActions() {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await invalidateCash();
    } finally {
      setBusy(false);
    }
  };
  return {
    busy,
    add: (accountId: string, amountCents: number, note: string) =>
      run(() => apiRequest("/api/business/cash-adjustments", "POST", { accountId, amountCents, note })),
    done: (id: string, done = true) => run(() => apiRequest(`/api/business/cash-adjustments/${id}/done`, "POST", { done })),
    remove: (id: string) => run(() => apiRequest(`/api/business/cash-adjustments/${id}`, "DELETE")),
  };
}

const daysSince = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);

/** Adjustments open for 14+ days: "Still not transferred?" with a Transferred button. */
function AdjustReminders({ f }: { f: FinancialSummaryFigures }) {
  const canEdit = usePermission("business.cashflow", "edit");
  const { busy, done } = useAdjustmentActions();
  const old = f.cash.adjustments.filter((a) => daysSince(a.createdAt) >= ADJUSTMENT_REMIND_DAYS);
  if (!old.length) return null;
  return (
    <div className="space-y-1" data-testid="fs-adjust-reminders">
      {old.map((a) => (
        <div key={a.id} className="flex items-center gap-2 rounded-md bg-status-warning-bg px-2 py-1 text-[11px] text-status-warning">
          <span className="min-w-0 flex-1 truncate">
            {signedMoney(a.amountCents)} {a.accountName}
            {a.note ? ` (${a.note})` : ""} · {daysSince(a.createdAt)} days — still not transferred?
          </span>
          {canEdit && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void done(a.id)}
              className="shrink-0 font-medium underline-offset-2 hover:underline disabled:opacity-50"
              data-testid={`fs-adjust-done-${a.id}`}
            >
              Transferred
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function CashBlock({ f, fetchedAt, stale, view }: { f: FinancialSummaryFigures; fetchedAt: string; stale: boolean; view: FsCashView }) {
  const { accounts } = f.cash;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="fs-cash" data-view={view}>
      <div className="flex items-center gap-2">
        <span className="whitespace-nowrap text-[13px] text-bp-muted">Cash in bank</span>
        <Src
          tip={
            <div className="space-y-0.5">
              {accounts.map((a) => (
                <div key={a.id} className="flex justify-between gap-4">
                  <span className="truncate">{a.name}</span>
                  <span className="tabular-nums">{money(a.balanceCents)}</span>
                </div>
              ))}
              <div className="pt-1 text-[11px] opacity-70">Xero bank balances · {sourceNote(f)}</div>
            </div>
          }
        >
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-status-success-bg px-2 py-0.5 text-[11px] text-status-success">
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            Xero · {view === "total" ? plural(f.cash.operatingCount, "operating account") : plural(accounts.length, "account")}
          </span>
        </Src>
      </div>
      {view === "total" ? (
        <>
          <CashPosition f={f} big />
          <AllAccountsTotal f={f} big />
        </>
      ) : (
        <>
          {view === "list" ? <AccountsList f={f} /> : view === "tiles" ? <AccountsTiles f={f} /> : <AccountsBars f={f} />}
          {f.cash.showCashPosition && <CashPosition f={f} />}
          <AllAccountsTotal f={f} />
        </>
      )}
      <div className="mt-1">
        <BufferBar f={f} />
      </div>
      <AdjustReminders f={f} />
      <div className="mt-auto flex items-center gap-1.5 pt-2 text-[11px] text-bp-muted">
        <span className={cn("h-1.5 w-1.5 rounded-full", stale ? "bg-bp-amber" : "bg-status-success")} />
        as at {clock(fetchedAt)} · Xero balances{stale && <span className="text-status-warning"> · stale</span>}
      </div>
    </div>
  );
}

// ── Forecast chart ──────────────────────────────────────────────────────────

function ForecastChart({ f, height = 150, scroll = false }: { f: FinancialSummaryFigures; height?: number; scroll?: boolean }) {
  const { weeks, lowest } = f.forecast;
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(f.bufferCents, ...weeks.map((w) => w.closeCents), 1) * 1.1;
  const y = (cents: number) => Math.max(0, Math.min(1, cents / max));
  const lowBelow = lowest.closeCents < f.bufferCents;
  const colW = scroll ? 62 : undefined;
  return (
    <div className={cn("relative", scroll && "-mx-1 overflow-x-auto px-1")} data-testid="fs-forecast-chart">
      <div className="relative flex items-end gap-2" style={{ height: height + 22, minWidth: scroll ? weeks.length * (colW! + 8) : undefined }}>
        {/* Buffer: dashed line across the plot */}
        <div
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-bp-muted/70"
          style={{ bottom: 22 + y(f.bufferCents) * height }}
        />
        {weeks.map((w, i) => {
          const isLow = i === lowest.index && lowBelow;
          const barH = y(Math.max(0, w.closeCents)) * height;
          const inH = Math.min(barH, y(w.inCents) * height);
          return (
            <div
              key={w.start}
              className={cn("relative flex h-full flex-1 flex-col items-center justify-end rounded-md", isLow && "bg-status-danger-bg/60")}
              style={colW ? { flex: `0 0 ${colW}px` } : undefined}
              onMouseEnter={() => setHover(i)}
              onMouseLeave={() => setHover(null)}
              data-testid={`fs-week-${i}`}
            >
              <span
                className={cn(
                  "absolute text-[11px] tabular-nums",
                  isLow ? "font-medium text-status-danger" : "text-bp-muted",
                )}
                style={isLow ? { bottom: 26 } : { bottom: 26 + barH }}
              >
                {moneyK(w.closeCents)}
              </span>
              <div className="relative w-[58%] max-w-[44px] overflow-hidden rounded-t-[4px]" style={{ height: Math.max(barH, 2) }}>
                <div className={cn("absolute inset-0", isLow ? "bg-bp-coral" : "bg-bp-purple/15")} />
                {!isLow && inH > 0 && <div className="absolute inset-x-0 top-0 bg-bp-green/80" style={{ height: Math.max(inH, 3) }} />}
              </div>
              <span className={cn("mt-1.5 h-4 text-[11px]", isLow ? "font-medium text-status-danger" : "text-bp-muted")}>
                {dayMonth(w.start)}
              </span>
              {hover === i && (
                <div className="pointer-events-none absolute bottom-full z-20 mb-1 w-[150px] rounded-md bg-bp-card-foreground px-3 py-2 text-[12px] text-bp-card shadow-lg">
                  <div className="mb-1 font-medium">Wk of {dayMonth(w.start)}</div>
                  <div className="flex justify-between"><span className="opacity-70">In</span><span className="tabular-nums text-bp-green">+{moneyK(w.inCents)}</span></div>
                  <div className="flex justify-between"><span className="opacity-70">Out</span><span className="tabular-nums text-bp-coral">−{moneyK(w.outCents)}</span></div>
                  <div className="flex justify-between"><span className="opacity-70">Close</span><span className="font-medium tabular-nums">{moneyK(w.closeCents)}</span></div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function forecastSourcesTip(f: FinancialSummaryFigures): string {
  const c = f.forecast.counts;
  const parts = [
    `Xero · ${plural(c.receivables, "open invoice")} and ${plural(c.bills, "bill")} by due date (overdue in week 1)`,
  ];
  if (c.claims) parts.push(`${plural(c.claims, "scheduled claim")} not yet invoiced (${moneyK(f.forecast.claimsCents)})`);
  if (c.overheads) parts.push(`${plural(c.overheads, "recurring expense")} (${moneyK(f.forecast.overheadsCents)})`);
  return `${parts.join(" · ")}. Starts from today's cash.`;
}

function ForecastBlock({
  f,
  chartHeight,
  scroll,
  title,
  fullLegend = true,
}: {
  f: FinancialSummaryFigures;
  chartHeight?: number;
  scroll?: boolean;
  title?: ReactNode;
  /** Narrow columns keep only the buffer in the legend. */
  fullLegend?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="fs-forecast">
      <Label
        right={
          <span className="flex shrink-0 items-center gap-3 whitespace-nowrap">
            {fullLegend && <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-bp-green" />In</span>}
            {fullLegend && <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-bp-coral" />Low week</span>}
            <span className="flex items-center gap-1"><span className="w-3 border-t border-dashed border-bp-muted" />Buffer {moneyK(f.bufferCents)}</span>
          </span>
        }
      >
        <Src tip={forecastSourcesTip(f)}>{title ?? `${f.forecast.weeks.length}-week cash forecast`}</Src>
      </Label>
      <LowestLine f={f} />
      <div className="pt-6">
        <ForecastChart f={f} height={chartHeight} scroll={scroll} />
      </div>
    </div>
  );
}

// ── Coming in / Going out ───────────────────────────────────────────────────

const AGING = [
  { key: "currentCents", label: "Current", cls: "bg-bp-green" },
  { key: "d1to30Cents", label: "1–30", cls: "bg-bp-amber" },
  { key: "d31to60Cents", label: "31–60", cls: "bg-bp-coral" },
  { key: "d60plusCents", label: "60+", cls: "bg-status-danger" },
] as const;

function agingDot(days: number): string {
  return days <= 0 ? "bg-bp-green" : days <= 30 ? "bg-bp-amber" : days <= 60 ? "bg-bp-coral" : "bg-status-danger";
}

function AgingBar({ f }: { f: FinancialSummaryFigures }) {
  const a = f.comingIn.aging;
  const total = Math.max(1, f.comingIn.owedCents);
  return (
    <div className="space-y-1.5">
      <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-bp-subtle">
        {AGING.map((b) => (a[b.key] > 0 ? <div key={b.key} className={b.cls} style={{ width: `${(a[b.key] / total) * 100}%` }} /> : null))}
      </div>
      <div className="grid grid-cols-4 gap-1 text-[11px]">
        {AGING.map((b) => (
          <div key={b.key} className="min-w-0">
            <div className="flex items-center gap-1 tabular-nums text-bp-card-foreground">
              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", b.cls)} />
              {moneyK(a[b.key])}
            </div>
            <div className="pl-2.5 text-bp-muted">{b.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ComingIn({ f, full }: { f: FinancialSummaryFigures; full: boolean }) {
  const c = f.comingIn;
  const tip = `Xero · ${plural(c.count, "open invoice")} (authorised, amount due)`;
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="fs-coming-in">
      <Label right={full ? undefined : "owed to you"}>Coming in</Label>
      <div className="flex items-end gap-4">
        <Src tip={tip}>
          <div className="text-[22px] font-semibold leading-tight tabular-nums text-bp-card-foreground" data-testid="fs-owed">{moneyK(c.owedCents)}</div>
          {full && <div className="text-[11px] text-bp-muted">owed to you</div>}
        </Src>
        {full && (
          <Src tip="Xero · invoices due between today and Sunday">
            <div className="text-[22px] font-semibold leading-tight tabular-nums text-bp-muted">{moneyK(c.dueThisWeekCents)}</div>
            <div className="text-[11px] text-bp-muted">due this week</div>
          </Src>
        )}
      </div>
      <Src tip="Days past each invoice's due date, from Xero" className="block">
        <AgingBar f={f} />
      </Src>
      {full && c.top.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {c.top.map((p) => (
            <li key={p.name}>
              <Src
                tip={`${plural(p.count, "invoice")} · ${p.daysOverdue > 0 ? `oldest ${p.daysOverdue} days overdue` : "not yet due"}`}
                className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-[13px] hover:bg-bp-subtle"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", agingDot(p.daysOverdue))} />
                  <span className="truncate text-bp-card-foreground">{p.name}</span>
                </span>
                <span className="shrink-0 tabular-nums text-bp-card-foreground">{money(p.amountCents)}</span>
              </Src>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GoingOut({ f, full }: { f: FinancialSummaryFigures; full: boolean }) {
  const g = f.goingOut;
  const both = Math.max(1, g.thisWeekCents + g.nextWeekCents);
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="fs-going-out">
      <Label right={full ? undefined : "bills due"}>Going out</Label>
      <div className="flex items-end gap-4">
        <Src tip={`Xero · ${plural(g.thisWeekCount, "bill")} due by Sunday, overdue included`}>
          <div className="text-[22px] font-semibold leading-tight tabular-nums text-bp-card-foreground" data-testid="fs-bills-this-week">{moneyK(g.thisWeekCents)}</div>
          <div className="text-[11px] text-bp-muted">{full ? "bills this week" : "this week"}</div>
        </Src>
        <Src tip={`Xero · ${plural(g.nextWeekCount, "bill")} due next Monday to Sunday`}>
          <div className="text-[22px] font-semibold leading-tight tabular-nums text-bp-muted">{moneyK(g.nextWeekCents)}</div>
          <div className="text-[11px] text-bp-muted">next week</div>
        </Src>
      </div>
      {full && (
        <>
          <div className="flex h-1.5 gap-px overflow-hidden rounded-full bg-bp-subtle">
            <div className="bg-bp-coral" style={{ width: `${(g.thisWeekCents / both) * 100}%` }} />
            <div className="bg-bp-coral/35" style={{ width: `${(g.nextWeekCents / both) * 100}%` }} />
          </div>
          <div className="flex justify-between text-[11px] text-bp-muted">
            <span>{plural(g.thisWeekCount, "bill")}</span>
            <span>{plural(g.nextWeekCount, "bill")}</span>
          </div>
          {g.top.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {g.top.map((b, i) => (
                <li key={`${b.name}-${i}`} className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-2 px-1.5 py-1 text-[13px]">
                  <span className={cn("text-[11px]", b.overdue ? "text-status-danger" : "text-bp-muted")}>{b.overdue ? "Late" : weekday(b.dueDate)}</span>
                  <span className="truncate text-bp-card-foreground">{b.name}</span>
                  <span className="tabular-nums text-bp-card-foreground">{money(b.amountCents)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

// ── Footer: this month's P&L + GST ──────────────────────────────────────────

function PnlRow({ label, tip, p, testId }: { label: string; tip: string; p: PnlFigures; testId: string }) {
  const gp = p.revenueCents ? (p.grossProfitCents / p.revenueCents) * 100 : null;
  const cell = (name: string, value: ReactNode, hint: string, cls?: string) => (
    <Src tip={hint} className="flex items-baseline gap-1.5 whitespace-nowrap">
      <span className="text-bp-muted">{name}</span>
      <span className={cn("tabular-nums text-bp-card-foreground", cls)}>{value}</span>
    </Src>
  );
  return (
    <>
      <Src tip={tip} className="whitespace-nowrap font-medium text-bp-card-foreground">
        <span data-testid={testId}>{label}</span>
      </Src>
      {cell("Revenue", money(p.revenueCents), `Xero Profit & Loss · income, ex GST · ${tip}`)}
      {cell("Gross profit", money(p.grossProfitCents), "Income less cost of sales, ex GST")}
      {cell("GP", gp != null ? `${gp.toFixed(1)}%` : "—", "Gross profit ÷ revenue")}
      {cell("Net", money(p.netProfitCents), "Gross profit less overheads, ex GST", p.netProfitCents >= 0 ? "text-status-success" : "text-status-danger")}
    </>
  );
}

function Footer({ f, bare = false }: { f: FinancialSummaryFigures; bare?: boolean }) {
  const p = f.pnl;
  const item = (label: string, value: ReactNode, tip: string, cls?: string) => (
    <Src tip={tip} className="flex items-baseline gap-1.5">
      <span className="text-bp-muted">{label}</span>
      <span className={cn("tabular-nums text-bp-card-foreground", cls)}>{value}</span>
    </Src>
  );
  const [y, m] = (p?.month ?? "2000-01").split("-").map(Number);
  return (
    <div
      className={cn("flex flex-wrap items-end justify-between gap-x-6 gap-y-3 text-[12px]", !bare && "border-t border-bp-border pt-3")}
      data-testid="fs-footer"
    >
      {p ? (
        // Two rows in one grid, so Revenue / GP / Net line up month over year.
        <div className="max-w-full overflow-x-auto">
        {/* Says where Revenue comes from: the KPIs' Revenue is Morada's invoices, so the two differ. */}
        <div className="pb-1 text-[10.5px] font-medium uppercase tracking-[0.06em] text-bp-muted" data-testid="fs-pnl-source">
          Xero P&amp;L · ex GST
        </div>
        <div className="grid items-baseline gap-x-5 gap-y-1.5" style={{ gridTemplateColumns: "auto auto auto auto auto" }} data-testid="fs-pnl">
          <PnlRow label="This month" tip={`${MONTHS[m - 1]} ${y}, the whole month in Xero`} p={p.thisMonth} testId="fs-pnl-month" />
          <PnlRow
            label="FY to date"
            tip={`${dayMonth(p.fyFrom)} ${p.fyFrom.slice(0, 4)} to the end of ${MONTHS[m - 1]} (financial year start is in Company settings)`}
            p={p.fy}
            testId="fs-pnl-fy"
          />
        </div>
        </div>
      ) : (
        <span className="text-bp-muted">P&L unavailable from Xero</span>
      )}
      <div className="flex items-center gap-3">
        {f.gst &&
          item(
            "GST set aside",
            <>≈ {money(f.gst.setAsideCents)}</>,
            `${f.gst.basis === "cash" ? "Cash" : "Accrual"} basis · BAS period ${dayMonth(f.gst.start)}–${dayMonth(f.gst.end)} (due ${dayMonth(f.gst.due)}). GST on sales ${money(f.gst.collectedCents)} less GST on purchases ${money(f.gst.paidCents)}, from ${plural(f.gst.docCount, "Xero invoice/bill", "Xero invoices and bills")}. Estimate: credit notes and spend/receive money aren't counted.`,
          )}
        <span className="rounded bg-bp-subtle px-1.5 py-0.5 text-[11px] text-bp-muted">ex GST</span>
        <Link href={CASHFLOW_HREF} className="flex items-center gap-1 text-primary hover:underline" data-testid="fs-open-cashflow">
          Cashflow <ArrowRight className="h-3 w-3" />
        </Link>
      </div>
    </div>
  );
}

// ── States ──────────────────────────────────────────────────────────────────

/** Grey shapes for one section while its figures load. */
function SectionSkeleton({ section }: { section: FsSection }) {
  const title = (t: string) => <div className="text-[13px] font-medium text-bp-card-foreground">{t}</div>;
  if (section === "cash")
    return (
      <div className="space-y-3" data-testid="fs-skeleton-cash">
        <div className="text-[13px] text-bp-muted">Cash in bank</div>
        <Skeleton className="h-9 w-40 bg-bp-subtle" />
        <Skeleton className="h-3 w-28 bg-bp-subtle" />
        <Skeleton className="mt-4 h-1.5 w-full bg-bp-subtle" />
        <div className="pt-6 text-[11px] text-bp-muted">• Reading Xero…</div>
      </div>
    );
  if (section === "forecast")
    return (
      <div className="space-y-3" data-testid="fs-skeleton-forecast">
        {title("Cash forecast")}
        <Skeleton className="h-3 w-48 bg-bp-subtle" />
        <div className="flex h-32 items-end gap-3">
          {[60, 75, 50, 30, 40, 52].map((h, i) => (
            <Skeleton key={i} className="flex-1 rounded-b-none bg-bp-subtle" style={{ height: `${h}%` }} />
          ))}
        </div>
      </div>
    );
  if (section === "pnl")
    return (
      <div className="flex items-center gap-6 border-t border-bp-border pt-3" data-testid="fs-skeleton-pnl">
        <span className="text-[12px] text-bp-muted">This month</span>
        <Skeleton className="h-3 w-24 bg-bp-subtle" />
        <Skeleton className="h-3 w-24 bg-bp-subtle" />
        <Skeleton className="h-3 w-16 bg-bp-subtle" />
      </div>
    );
  return (
    <div className="space-y-3" data-testid={`fs-skeleton-${section}`}>
      {title(section === "comingIn" ? "Coming in" : "Going out")}
      <Skeleton className="h-6 w-28 bg-bp-subtle" />
      <Skeleton className="h-1.5 w-full bg-bp-subtle" />
      <Skeleton className="h-3 w-full bg-bp-subtle" />
      <Skeleton className="h-3 w-4/5 bg-bp-subtle" />
    </div>
  );
}

function NotConnected() {
  return (
    <div className="flex flex-wrap items-center gap-4 py-2" data-testid="fs-not-connected">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <Plug className="h-4 w-4" />
      </div>
      <div className="min-w-[220px] flex-1">
        <div className="text-[14px] font-medium text-bp-card-foreground">Connect Xero to see your cash</div>
        <div className="text-[12px] text-bp-muted">
          Cash in the bank, bills due and what you're owed appear here once Xero is connected. Needs a Morada admin.
        </div>
      </div>
      <Button asChild size="sm">
        <Link href={CONNECT_XERO_HREF} data-testid="fs-connect-xero">
          <Plug className="mr-1.5 h-3.5 w-3.5" />
          Connect Xero
        </Link>
      </Button>
    </div>
  );
}

function ErrorState({ message, onRetry, retrying }: { message: string; onRetry: () => void; retrying: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-status-warning-bg px-4 py-3 text-[13px] text-status-warning" data-testid="fs-error">
      <span className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4" />
        {message} · no figures to show yet
      </span>
      <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
        <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", retrying && "animate-spin")} />
        Retry
      </Button>
    </div>
  );
}

function StaleBanner({ fetchedAt, error, onRefresh, refreshing }: { fetchedAt: string; error: string | null; onRefresh: () => void; refreshing: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg px-4 py-2 text-[13px]",
        error ? "bg-status-warning-bg text-status-warning" : "text-bp-muted",
      )}
      data-testid="fs-stale"
    >
      <span className="flex items-center gap-2">
        {error && <AlertTriangle className="h-4 w-4" />}
        {error ? `${error} · showing figures from ${clock(fetchedAt)}` : `Updated ${ago(fetchedAt)}`}
      </span>
      <Button variant={error ? "outline" : "ghost"} size="sm" onClick={onRefresh} disabled={refreshing} data-testid="fs-refresh">
        <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", refreshing && "animate-spin")} />
        {error ? "Retry" : "Refresh"}
      </Button>
    </div>
  );
}

// ── Layouts ─────────────────────────────────────────────────────────────────
//
// The columns are whichever of Cash / Forecast / Coming in / Going out are on.
// They share the width evenly, except Forecast, which takes two shares (Cash +
// Forecast = 1/3 + 2/3; Forecast alone = full width). When they don't all fit
// on one line, Coming in + Going out move to a second line; below
// COMPACT_BELOW everything stacks. Nothing is hidden for lack of room: the
// widget grows to fit (BusinessOverview gives it no fixed height).

const TOP_SECTIONS: FsSection[] = ["cash", "forecast", "comingIn", "goingOut"];
const MIN_COL: Record<FsSection, number> = { cash: 220, forecast: 340, comingIn: 240, goingOut: 240, pnl: 0 };
const COL_GAP = 40;
const COMPACT_BELOW = 560;
/** A Forecast column at least this wide fits the full legend. */
const FULL_LEGEND_FROM = 430;

function useWidth(): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** Lines of columns that fit `width`. */
function planRows(on: FsSection[], width: number): FsSection[][] {
  const need = (row: FsSection[]) => row.reduce((s, k) => s + MIN_COL[k], 0) + COL_GAP * (row.length - 1);
  if (on.length <= 1 || need(on) <= width) return [on];
  const money = on.filter((k) => k === "cash" || k === "forecast");
  const flows = on.filter((k) => k === "comingIn" || k === "goingOut");
  return [money, flows].filter((r) => r.length > 0);
}

const shares = (k: FsSection, row: FsSection[]) => (k === "forecast" && row.length > 1 ? 2 : 1);

function NextTwoWeeks({ f }: { f: FinancialSummaryFigures }) {
  const [a, b] = f.forecast.weeks;
  const inC = (a?.inCents ?? 0) + (b?.inCents ?? 0);
  const outC = (a?.outCents ?? 0) + (b?.outCents ?? 0);
  const net = inC - outC;
  const low = f.forecast.weeks[f.forecast.lowest.index];
  const below = low && f.forecast.lowest.closeCents < f.bufferCents;
  return (
    <div className="space-y-2" data-testid="fs-next-two-weeks">
      <Src tip={forecastSourcesTip(f)} className="block text-[12px] text-bp-muted">Next 2 weeks</Src>
      <div className="flex items-baseline gap-3 text-[13px]">
        <span className="text-[20px] font-semibold tabular-nums text-status-success">+{moneyK(inC)}</span>
        <span className="text-bp-muted">in</span>
        <span className="text-[20px] font-semibold tabular-nums text-status-danger">−{moneyK(outC)}</span>
        <span className="text-bp-muted">out</span>
        <span className="ml-auto text-bp-muted">net</span>
        <span className={cn("font-medium tabular-nums", net >= 0 ? "text-status-success" : "text-status-danger")}>
          {net >= 0 ? "+" : "−"}{moneyK(Math.abs(net))}
        </span>
      </div>
      {below && (
        <div className="flex items-center gap-2 rounded-md bg-status-danger-bg px-3 py-2 text-[12px] text-status-danger">
          <AlertTriangle className="h-3.5 w-3.5" />
          Wk of {dayMonth(low.start)} dips {moneyK(f.bufferCents - f.forecast.lowest.closeCents)} below buffer
        </div>
      )}
    </div>
  );
}

interface Shown {
  /** null while the first read is in flight. */
  f: FinancialSummaryFigures | null;
  fetchedAt: string;
  stale: boolean;
  cashView: FsCashView;
}

/** One section, or its skeleton while its figures aren't here yet. */
function SectionView({ k, s, compact, colWidth, bare }: { k: FsSection; s: Shown; compact: boolean; colWidth: number; bare?: boolean }) {
  const f = s.f;
  if (!f || !f.sections[k]) return <SectionSkeleton section={k} />;
  switch (k) {
    case "cash":
      return <CashBlock f={f} fetchedAt={s.fetchedAt} stale={s.stale} view={s.cashView} />;
    case "forecast":
      return compact ? (
        <NextTwoWeeks f={f} />
      ) : (
        <ForecastBlock f={f} chartHeight={colWidth >= 600 ? 150 : 130} fullLegend={colWidth >= FULL_LEGEND_FROM} />
      );
    case "comingIn":
      return <ComingIn f={f} full />;
    case "goingOut":
      return <GoingOut f={f} full />;
    case "pnl":
      return <Footer f={f} bare={bare} />;
  }
}

function DesktopLayout({ sections, s, width }: { sections: FsSections; s: Shown; width: number }) {
  const top = TOP_SECTIONS.filter((k) => sections[k]);
  const compact = width > 0 && width < COMPACT_BELOW;
  const footer = sections.pnl ? <SectionView k="pnl" s={s} compact={compact} colWidth={width} bare={top.length === 0} /> : null;
  if (compact) {
    return (
      <div className="space-y-5" data-testid="fs-rows">
        {top.map((k) => (
          <SectionView key={k} k={k} s={s} compact colWidth={width} />
        ))}
        {footer}
      </div>
    );
  }
  const rows = planRows(top, width);
  return (
    <div className="space-y-6" data-testid="fs-rows">
      {rows.map((row) => {
        const total = row.reduce((n, k) => n + shares(k, row), 0);
        return (
          <div
            key={row.join("-")}
            className="grid"
            style={{ gridTemplateColumns: row.map((k) => `minmax(0, ${shares(k, row)}fr)`).join(" "), columnGap: COL_GAP }}
            data-testid="fs-row"
          >
            {row.map((k) => (
              <SectionView key={k} k={k} s={s} compact={false} colWidth={((width - COL_GAP * (row.length - 1)) * shares(k, row)) / total} />
            ))}
          </div>
        );
      })}
      {footer}
    </div>
  );
}

function PhoneLayout({ sections, s }: { sections: FsSections; s: Shown }) {
  const f = s.f;
  const card = "flex items-center justify-between rounded-xl border border-bp-border px-4 py-3";
  const ready = (k: FsSection) => !!f && f.sections[k];
  return (
    <div className="space-y-5" data-testid="fs-phone">
      {sections.cash && (ready("cash") ? <CashBlock f={f!} fetchedAt={s.fetchedAt} stale={s.stale} view={s.cashView} /> : <SectionSkeleton section="cash" />)}
      {sections.forecast &&
        (ready("forecast") ? (
          <ForecastBlock f={f!} chartHeight={120} scroll fullLegend={false} />
        ) : (
          <SectionSkeleton section="forecast" />
        ))}
      {sections.comingIn &&
        (ready("comingIn") ? (
          <Link href={CASHFLOW_HREF} className={card} data-testid="fs-phone-coming-in">
            <div>
              <div className="text-[12px] text-bp-muted">Coming in</div>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-[20px] font-semibold tabular-nums">{moneyK(f!.comingIn.owedCents)}</span>
                <span className="text-[12px] text-bp-muted">owed · {moneyK(f!.comingIn.dueThisWeekCents)} due this week</span>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-bp-muted" />
          </Link>
        ) : (
          <SectionSkeleton section="comingIn" />
        ))}
      {sections.goingOut &&
        (ready("goingOut") ? (
          <Link href={CASHFLOW_HREF} className={card} data-testid="fs-phone-going-out">
            <div>
              <div className="text-[12px] text-bp-muted">Going out</div>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-[20px] font-semibold tabular-nums">{moneyK(f!.goingOut.thisWeekCents)}</span>
                <span className="text-[12px] text-bp-muted">due this week · {moneyK(f!.goingOut.nextWeekCents)} next</span>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-bp-muted" />
          </Link>
        ) : (
          <SectionSkeleton section="goingOut" />
        ))}
      {sections.pnl && (ready("pnl") ? <Footer f={f!} bare={!TOP_SECTIONS.some((k) => sections[k])} /> : <SectionSkeleton section="pnl" />)}
    </div>
  );
}

// ── Edit (Figma 88:524) ─────────────────────────────────────────────────────
//
// An anchored popover under the ⋮ menu on desktop, a bottom sheet on phones.
// No Save / Cancel: every change applies to the widget as you make it (saved
// after a short pause, and straight away when the popover closes).

const SAVE_AFTER_MS = 400;

interface EditDraft {
  s: FinancialSummarySettings;
  title: string;
}

function useLiveEdit(initial: EditDraft, persist: (next: EditDraft) => void) {
  const [draft, setDraft] = useState(initial);
  const timer = useRef<number | null>(null);
  const pending = useRef<EditDraft | null>(null);
  const persistRef = useRef(persist);
  persistRef.current = persist;
  const flush = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    if (pending.current) persistRef.current(pending.current);
    pending.current = null;
  };
  const change = (next: EditDraft) => {
    setDraft(next);
    pending.current = next;
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_AFTER_MS);
  };
  // Save anything still waiting when the editor goes away.
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return { draft, change, flush };
}

/** Two-to-four way switch ("Total | List | Tiles | Bars"). */
function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  testId,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  testId: string;
}) {
  return (
    <div className="inline-flex shrink-0 rounded-md bg-bp-subtle p-0.5" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-7 min-w-8 rounded px-2 text-[13px] tabular-nums outline-none transition-colors",
              "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
              on ? "bg-primary font-medium text-primary-foreground shadow-sm" : "text-bp-muted hover:text-bp-card-foreground",
            )}
            data-testid={`${testId}-${o.value}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const TOTAL_BUFFER = "__total__";

function EditPanel({
  settings,
  title,
  accounts,
  cashflowCounted,
  adjustments,
  onChange,
  onClose,
}: {
  settings: FinancialSummarySettings;
  title: string;
  /** Every Xero bank account, once the cash figures have loaded. */
  accounts: BankAccount[] | null;
  /** Ids Cashflow settings count (what "Same as Cashflow" means right now). */
  cashflowCounted: string[] | null;
  /** Open cash adjustments (0161). */
  adjustments: FinancialSummaryFigures["cash"]["adjustments"];
  onChange: (next: EditDraft) => void;
  onClose: () => void;
}) {
  const { draft, change, flush } = useLiveEdit({ s: settings, title }, onChange);
  const d = draft.s;
  const set = (patch: Partial<FinancialSummarySettings>) => change({ ...draft, s: { ...d, ...patch } });
  const [bufferText, setBufferText] = useState(String(settings.bufferCents / 100));
  const canCashflow = usePermission("business.cashflow", "view");
  const onCount = FS_SECTIONS.filter((k) => d.sections[k]).length;

  const row = (label: string, hint: string, control: ReactNode, testId?: string) => (
    <div className="flex items-center justify-between gap-4 py-2" data-testid={testId}>
      <div className="min-w-0">
        <div className="text-[14px] text-bp-card-foreground">{label}</div>
        {hint && <div className="text-[12px] text-bp-muted">{hint}</div>}
      </div>
      {control}
    </div>
  );
  const heading = (t: string) => <div className="pt-4 text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">{t}</div>;
  const setBuffer = (text: string) => {
    setBufferText(text);
    const n = Number(text.replace(/[$,\s]/g, ""));
    if (Number.isFinite(n) && n >= 0) set({ bufferCents: Math.round(n * 100) });
  };
  const extrasHint = (base: string) => (!canCashflow ? "needs the Cashflow permission" : base);
  const SECTION_HINTS: Record<FsSection, string> = {
    cash: "bank balances and operating cash",
    forecast: "weekly closing cash",
    comingIn: "what you're owed, oldest first",
    goingOut: "bills due this week and next",
    pnl: "this month and FY to date, ex GST",
  };

  // Accounts LISTED: every one (null) or this widget's own ticks.
  const listAll = d.accountIds == null;
  const listed = new Set(listAll ? accounts?.map((a) => a.id) ?? [] : d.accountIds!);
  const toggleListed = (id: string, on: boolean) => {
    const next = new Set(listed);
    if (on) next.add(id);
    else next.delete(id);
    const everyOne = accounts != null && accounts.every((a) => next.has(a.id));
    set({ accountIds: everyOne ? null : Array.from(next) });
  };

  // Cash position = the operating accounts. Company-wide (Cashflow
  // settings), so the KPIs, Cashflow page and every Financial Summary agree.
  const canEditOperating = usePermission("business.cashflow", "edit");
  const [operating, setOperating] = useState<Set<string>>(
    () => new Set(cashflowCounted && cashflowCounted.length ? cashflowCounted : accounts?.map((a) => a.id) ?? []),
  );
  useEffect(() => {
    if (cashflowCounted && cashflowCounted.length) setOperating(new Set(cashflowCounted));
    else if (accounts) setOperating(new Set(accounts.map((a) => a.id)));
  }, [cashflowCounted?.join(","), accounts?.length]);
  const [savingOps, setSavingOps] = useState(false);
  const toggleOperating = async (id: string, on: boolean) => {
    const next = new Set(operating);
    if (on) next.add(id);
    else next.delete(id);
    if (next.size === 0) return; // never zero accounts
    const prev = operating;
    setOperating(next);
    setSavingOps(true);
    try {
      const everyOne = accounts != null && accounts.every((a) => next.has(a.id));
      await apiRequest("/api/cashflow/settings", "PATCH", { bankAccountIds: everyOne ? null : Array.from(next) });
      await queryClient.invalidateQueries({
        predicate: (q) => {
          const k = String(q.queryKey[0] ?? "");
          return k.startsWith("/api/business/financial-summary") || k.startsWith("/api/kpis/cash-xero") || k.startsWith("/api/cashflow");
        },
      });
    } catch {
      setOperating(prev);
    } finally {
      setSavingOps(false);
    }
  };

  return (
    <div className="px-5 pb-4 pt-4" data-testid="fs-edit">
      <div className="flex items-center justify-between">
        <div className="text-[15px] font-semibold text-bp-card-foreground">Edit {draft.title || "Financial Summary"}</div>
        <button
          type="button"
          onClick={() => { flush(); onClose(); }}
          className="rounded p-1 text-bp-muted hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Close"
          data-testid="fs-edit-close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {row(
        "Name",
        "add the widget again to show other sections",
        <Input
          value={draft.title}
          onChange={(e) => change({ ...draft, title: e.target.value })}
          placeholder="Financial Summary"
          maxLength={60}
          className="h-9 w-[170px]"
          data-testid="fs-edit-title"
        />,
      )}

      {heading("Sections")}
      {FS_SECTIONS.map((k) => {
        const last = d.sections[k] && onCount === 1;
        return (
          <div key={k}>
            {row(
              FS_SECTION_LABELS[k],
              last ? "at least one section stays on" : SECTION_HINTS[k],
              <Switch
                checked={d.sections[k]}
                disabled={last}
                onCheckedChange={(v) => set({ sections: { ...d.sections, [k]: v } })}
                data-testid={`fs-edit-section-${k}`}
              />,
            )}
          </div>
        );
      })}

      {d.sections.cash && (
        <>
          {heading("Cash in bank")}
          {row(
            "Show as",
            "",
            <Segmented
              value={d.cashView}
              options={FS_CASH_VIEWS.map((v) => ({ value: v, label: FS_CASH_VIEW_LABELS[v] }))}
              onChange={(v) => set({ cashView: v })}
              label="Cash display"
              testId="fs-edit-cashview"
            />,
          )}
          <div className="py-2" data-testid="fs-edit-accounts">
            <div className="text-[14px] text-bp-card-foreground">Accounts shown</div>
            <div className="text-[12px] text-bp-muted">tick the accounts to list; the totals are the rows at the bottom</div>
            {accounts == null ? (
              <div className="pt-2 text-[12px] text-bp-muted">Loading accounts from Xero…</div>
            ) : (
              <div className="mt-2 space-y-0.5 rounded-md border border-bp-border p-1.5">
                {accounts.map((a) => (
                  <label
                    key={a.id}
                    className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[13px] hover:bg-bp-subtle"
                    data-testid={`fs-edit-account-${a.id}`}
                  >
                    <Checkbox
                      checked={listed.has(a.id)}
                      disabled={listed.has(a.id) && listed.size === 1 && !d.showCashPosition}
                      onCheckedChange={(v) => toggleListed(a.id, v === true)}
                    />
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    <span className="tabular-nums text-bp-muted">{moneyK(a.balanceCents)}</span>
                  </label>
                ))}
                <label
                  className="flex cursor-pointer items-center gap-2 rounded border-t border-bp-border px-1.5 pb-1 pt-1.5 text-[13px] font-medium hover:bg-bp-subtle"
                  data-testid="fs-edit-show-cash-position"
                >
                  <Checkbox checked={d.showCashPosition} onCheckedChange={(v) => set({ showCashPosition: v === true })} />
                  <span className="min-w-0 flex-1">Operating cash</span>
                  <span className="text-[11px] font-normal text-bp-muted">total of the operating accounts</span>
                </label>
                <label
                  className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[13px] font-medium hover:bg-bp-subtle"
                  data-testid="fs-edit-show-all-total"
                >
                  <Checkbox checked={d.showAllTotal} onCheckedChange={(v) => set({ showAllTotal: v === true })} />
                  <span className="min-w-0 flex-1">All accounts</span>
                  <span className="text-[11px] font-normal text-bp-muted">every bank account added up</span>
                </label>
              </div>
            )}
            {d.cashView === "total" && (
              <div className="pt-1.5 text-[11px] text-bp-muted">“Show as Total” shows operating cash (and All accounts if ticked); pick List, Tiles or Bars to see each account.</div>
            )}
          </div>
          <div className="py-2" data-testid="fs-edit-operating">
            <div className="text-[14px] text-bp-card-foreground">Operating accounts</div>
            <div className="text-[12px] text-bp-muted">
              added up as operating cash — for the whole company (KPIs, Cashflow and every Financial Summary).
              Short names, purposes and hidden accounts are on{" "}
              <Link href="/business/accounting" className="text-primary underline-offset-2 hover:underline" data-testid="fs-edit-open-accounting">
                Business → Accounting
              </Link>
              .
            </div>
            {accounts != null && (
              <div className={cn("mt-2 space-y-0.5 rounded-md border border-bp-border p-1.5", savingOps && "opacity-70")}>
                {accounts.map((a) => (
                  <label
                    key={a.id}
                    className={cn(
                      "flex items-center gap-2 rounded px-1.5 py-1 text-[13px]",
                      canEditOperating ? "cursor-pointer hover:bg-bp-subtle" : "opacity-60",
                    )}
                    data-testid={`fs-edit-operating-${a.id}`}
                  >
                    <Checkbox
                      checked={operating.has(a.id)}
                      disabled={!canEditOperating || savingOps || (operating.has(a.id) && operating.size === 1)}
                      onCheckedChange={(v) => void toggleOperating(a.id, v === true)}
                    />
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    <span className="tabular-nums text-bp-muted">{moneyK(a.balanceCents)}</span>
                  </label>
                ))}
                {!canEditOperating && (
                  <div className="px-1.5 pt-1 text-[11px] text-bp-muted">Changing these needs the Cashflow edit permission.</div>
                )}
              </div>
            )}
          </div>
          {accounts != null && accounts.length > 0 && (
            <AdjustmentsEditor accounts={accounts} adjustments={adjustments} canEdit={canEditOperating} />
          )}
        </>
      )}

      {(d.sections.cash || d.sections.forecast) && (
        <>
          {heading("Safety buffer")}
          {row(
            "Amount",
            "dashed line and the low-cash warning",
            <div className="relative w-[120px] shrink-0">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-bp-muted">$</span>
              <Input
                value={bufferText}
                onChange={(e) => setBuffer(e.target.value)}
                inputMode="decimal"
                className="h-9 pl-6 text-right tabular-nums"
                data-testid="fs-edit-buffer"
              />
            </div>,
          )}
          {row(
            "Measured against",
            d.bufferAccountId ? "Cash in bank checks this account; the forecast uses operating cash" : "every counted account added up",
            <Select
              value={d.bufferAccountId && accounts?.some((a) => a.id === d.bufferAccountId) ? d.bufferAccountId : TOTAL_BUFFER}
              onValueChange={(v) => v && set({ bufferAccountId: v === TOTAL_BUFFER ? null : v })}
            >
              <SelectTrigger className="h-9 w-[170px]" data-testid="fs-edit-buffer-account">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TOTAL_BUFFER}>Operating cash</SelectItem>
                {(accounts ?? []).map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>,
          )}
        </>
      )}

      {d.sections.forecast && (
        <>
          {heading("Forecast")}
          {row(
            "Horizon",
            "weeks of cash forecast",
            <Segmented
              value={d.weeks}
              options={FS_HORIZONS.map((w) => ({ value: w, label: String(w) }))}
              onChange={(w) => set({ weeks: w as FsHorizon })}
              label="Forecast horizon"
              testId="fs-edit-weeks"
            />,
          )}
          {row(
            "Claims scheduled, not yet invoiced",
            extrasHint("from claim schedule due dates"),
            <Switch
              checked={d.claims && canCashflow}
              disabled={!canCashflow}
              onCheckedChange={(v) => set({ claims: v })}
              data-testid="fs-edit-claims"
            />,
          )}
          {row(
            "Recurring overheads",
            extrasHint("recurring expenses from Cashflow (fed by Overheads)"),
            <Switch
              checked={d.overheads && canCashflow}
              disabled={!canCashflow}
              onCheckedChange={(v) => set({ overheads: v })}
              data-testid="fs-edit-overheads"
            />,
          )}
        </>
      )}

      <div className="pt-4">
        <button
          type="button"
          className="text-[13px] text-bp-muted hover:text-bp-card-foreground hover:underline focus:outline-none focus-visible:underline"
          onClick={() => {
            change({ ...draft, s: { ...DEFAULT_FS_SETTINGS, sections: { ...ALL_FS_SECTIONS_ON } } });
            setBufferText(String(DEFAULT_FS_SETTINGS.bufferCents / 100));
          }}
          data-testid="fs-edit-reset"
        >
          Reset to default
        </button>
      </div>
    </div>
  );
}

/** Popover under the ⋮ menu (desktop) or bottom sheet (phone). */
/** Edit → Cash adjustments: money spoken for but not moved yet. */
export function AdjustmentsEditor({
  accounts,
  adjustments,
  canEdit,
  bare = false,
}: {
  accounts: BankAccount[];
  adjustments: FinancialSummaryFigures["cash"]["adjustments"];
  canEdit: boolean;
  /** No heading of its own (Business → Accounting gives it one). */
  bare?: boolean;
}) {
  const { busy, add, done, remove } = useAdjustmentActions();
  const [accountId, setAccountId] = useState("");
  const [dir, setDir] = useState<"out" | "in">("out");
  const [amountText, setAmountText] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const amount = Math.round(Number(amountText.replace(/[$,\s]/g, "")) * 100);
  const valid = !!accountId && Number.isFinite(amount) && amount > 0;
  const submit = async () => {
    if (!valid) return;
    setError(null);
    try {
      await add(accountId, dir === "out" ? -amount : amount, note);
      setAmountText("");
      setNote("");
    } catch {
      setError("Couldn't save — try again");
    }
  };
  return (
    <div className={bare ? undefined : "py-2"} data-testid="fs-edit-adjustments">
      {!bare && (
        <>
          <div className="text-[14px] text-bp-card-foreground">Cash adjustments</div>
          <div className="text-[12px] text-bp-muted">
            money spoken for but not moved yet, e.g. a transfer to the home loan offset. Operating cash counts the adjusted
            balance; press Transferred once it's gone through so it isn't taken off twice.
          </div>
        </>
      )}
      {adjustments.length > 0 && (
        <div className="mt-2 space-y-1 rounded-md border border-bp-border p-1.5">
          {adjustments.map((a) => (
            <div key={a.id} className="flex items-center gap-2 px-1.5 py-1 text-[13px]" data-testid={`fs-edit-adjustment-${a.id}`}>
              <div className="min-w-0 flex-1">
                <div className="truncate">
                  <span className={cn("tabular-nums", a.amountCents < 0 ? "text-status-danger" : "text-status-success")}>
                    {signedMoney(a.amountCents)}
                  </span>{" "}
                  {a.accountName}
                </div>
                <div className="truncate text-[11px] text-bp-muted">
                  {a.note ? `${a.note} · ` : ""}added {dayMonth(a.createdAt.slice(0, 10))}
                </div>
              </div>
              {canEdit && (
                <>
                  <Button size="sm" variant="outline" className="h-7 px-2 text-[12px]" disabled={busy} onClick={() => void done(a.id)} data-testid={`fs-edit-adjustment-done-${a.id}`}>
                    Transferred
                  </Button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void remove(a.id)}
                    className="rounded p-1 text-bp-muted hover:bg-bp-subtle hover:text-destructive disabled:opacity-50"
                    aria-label="Delete adjustment"
                    data-testid={`fs-edit-adjustment-delete-${a.id}`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {canEdit ? (
        <div className="mt-2 space-y-2 rounded-md border border-dashed border-bp-border p-2" data-testid="fs-edit-adjustment-new">
          <div className="flex gap-2">
            <Select value={accountId} onValueChange={(v) => v && setAccountId(v)}>
              <SelectTrigger className="h-9 min-w-0 flex-1" data-testid="fs-edit-adjustment-account">
                <SelectValue placeholder="Account" />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Segmented
              value={dir}
              options={[
                { value: "out", label: "Out" },
                { value: "in", label: "In" },
              ]}
              onChange={(v) => setDir(v)}
              label="Money out of or into the account"
              testId="fs-edit-adjustment-dir"
            />
          </div>
          <div className="flex gap-2">
            <div className="relative w-[130px] shrink-0">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-bp-muted">$</span>
              <Input
                value={amountText}
                onChange={(e) => setAmountText(e.target.value)}
                inputMode="decimal"
                placeholder="100,000"
                className="h-9 pl-6 text-right tabular-nums"
                data-testid="fs-edit-adjustment-amount"
              />
            </div>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note, e.g. to home loan offset"
              maxLength={200}
              className="h-9 min-w-0 flex-1"
              data-testid="fs-edit-adjustment-note"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-status-danger">{error}</span>
            <Button size="sm" className="h-8" disabled={!valid || busy} onClick={() => void submit()} data-testid="fs-edit-adjustment-add">
              Add adjustment
            </Button>
          </div>
        </div>
      ) : (
        <div className="pt-1.5 text-[11px] text-bp-muted">Adding adjustments needs the Cashflow edit permission.</div>
      )}
    </div>
  );
}

function EditSurface({
  open,
  onClose,
  panel,
  phone,
}: {
  open: boolean;
  onClose: () => void;
  panel: Omit<Parameters<typeof EditPanel>[0], "onClose">;
  phone: boolean;
}) {
  if (phone) {
    return (
      <Drawer open={open} onOpenChange={(o) => !o && onClose()}>
        <DrawerContent className="max-h-[88vh]" data-testid="fs-edit-sheet">
          <DrawerTitle className="sr-only">Edit Financial Summary</DrawerTitle>
          <DrawerDescription className="sr-only">Changes apply straight away</DrawerDescription>
          <div className="overflow-y-auto">
            {open && <EditPanel {...panel} onClose={onClose} />}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <Popover open={open} onOpenChange={(o) => !o && onClose()}>
      {/* Sits under the header's ⋮ button, top-right of the widget. */}
      <PopoverAnchor asChild>
        <span className="pointer-events-none absolute right-3 top-0 h-px w-px" aria-hidden />
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={4}
        collisionPadding={12}
        className="max-h-[min(640px,var(--radix-popover-content-available-height))] w-[400px] overflow-y-auto p-0"
        // The ⋮ menu hands focus back to its button as it closes; that
        // mustn't count as "clicked away".
        onFocusOutside={(e) => e.preventDefault()}
        // Opened from a mouse menu: don't jump focus (and the page) to the
        // close button. Tab still moves into the popover.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        data-testid="fs-edit-popover"
      >
        <EditPanel {...panel} onClose={onClose} />
      </PopoverContent>
    </Popover>
  );
}

function saveSettings(
  widget: Widget,
  onUpdate: (w: Widget) => void,
  patch: { fs?: FinancialSummarySettings; folded?: boolean; title?: string },
) {
  const { title, ...config } = patch;
  onUpdate({ ...widget, ...(title != null ? { title } : {}), config: { ...(widget.config || {}), ...config } });
}

/** Everything (sections included) goes in this widget's config. */
function useSaveFsSettings(widget: Widget, onUpdate: ((w: Widget) => void) | undefined) {
  return (next: FinancialSummarySettings, title?: string) => {
    if (onUpdate) saveSettings(widget, onUpdate, { fs: next, ...(title != null ? { title } : {}) });
  };
}

// ── Menu (⋮) and folded row — drawn by BusinessOverview ──────────────────────

export function BusinessFinancialsMenuItems({
  widget,
  onUpdate,
  onOpenEdit,
  dashboardViewId,
}: {
  widget: Widget;
  onUpdate: (w: Widget) => void;
  onOpenEdit: () => void;
  dashboardViewId?: string;
}) {
  const { q, refresh } = useFinancialSummary(widget, dashboardViewId);
  const [, navigate] = useLocation();
  const fetchedAt = q.data?.status === "ok" ? q.data.fetchedAt : null;
  const nextReadAt = q.data?.status === "ok" ? q.data.nextReadAt ?? null : null;
  return (
    <>
      <DropdownMenuItem onClick={onOpenEdit} data-testid="fs-menu-edit">
        <SlidersHorizontal className="mr-2 h-3.5 w-3.5" />
        Edit…
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => void refresh()} data-testid="fs-menu-refresh">
        <RefreshCw className="mr-2 h-3.5 w-3.5" />
        Refresh from Xero
        {fetchedAt && <span className="ml-auto pl-4 text-[11px] text-bp-muted">{clock(fetchedAt)}</span>}
      </DropdownMenuItem>
      {nextReadAt && (
        <div className="px-2 pb-1 pl-[30px] text-[11px] text-bp-muted" data-testid="fs-menu-next-read">
          Next Xero read {clock(nextReadAt)}
        </div>
      )}
      <DropdownMenuItem onClick={() => saveSettings(widget, onUpdate, { folded: true })} data-testid="fs-menu-fold">
        <ChevronDown className="mr-2 h-3.5 w-3.5" />
        Fold to one line
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigate(CASHFLOW_HREF)}>
        <ArrowRight className="mr-2 h-3.5 w-3.5" />
        Open Cashflow
      </DropdownMenuItem>
    </>
  );
}

/** "› Financial Summary · Cash $182k · owed $96k · lowest week $38k" — only the sections that are on. */
export function FinancialSummaryFoldedRow({
  widget,
  onUpdate,
  onRemove,
  dashboardViewId,
}: {
  widget: Widget;
  onUpdate: (w: Widget) => void;
  onRemove?: () => void;
  dashboardViewId?: string;
}) {
  const { canSee, q, settings } = useFinancialSummary(widget, dashboardViewId);
  if (!canSee) return null;
  const d = q.data;
  const unfold = () => saveSettings(widget, onUpdate, { folded: false });
  let summary: ReactNode = <span className="text-bp-muted">Loading…</span>;
  if (d?.status === "not_connected") summary = <span className="text-bp-muted">Connect Xero to see your cash</span>;
  else if (d?.status === "error" || q.isError) summary = <span className="text-bp-muted">Couldn't read Xero</span>;
  else if (d?.status === "ok") {
    const f = d.figures;
    const on = (k: FsSection) => settings.sections[k] && f.sections[k];
    const low = f.forecast.lowest.closeCents;
    const below = low < f.bufferCents;
    const parts: ReactNode[] = [];
    if (on("cash"))
      parts.push(<span key="cash"><span className="text-bp-muted">Cash</span> <span className="tabular-nums">{moneyK(f.cash.totalCents)}</span></span>);
    if (on("comingIn"))
      parts.push(<span key="in"><span className="text-bp-muted">owed</span> <span className="tabular-nums">{moneyK(f.comingIn.owedCents)}</span></span>);
    if (on("goingOut"))
      parts.push(<span key="out"><span className="text-bp-muted">bills this week</span> <span className="tabular-nums">{moneyK(f.goingOut.thisWeekCents)}</span></span>);
    if (on("forecast"))
      parts.push(
        <span key="low" className={cn(below && "text-status-danger")}>
          {below && <AlertTriangle className="mr-1 inline h-3.5 w-3.5 -translate-y-px" />}
          lowest week <span className="tabular-nums">{moneyK(low)}</span>
        </span>,
      );
    if (on("pnl") && f.pnl)
      parts.push(
        <span key="pnl">
          <span className="text-bp-muted">net this month</span> <span className="tabular-nums">{moneyK(f.pnl.thisMonth.netProfitCents)}</span>
          <span className="text-bp-muted"> · FY</span> <span className="tabular-nums">{moneyK(f.pnl.fy.netProfitCents)}</span>
        </span>,
      );
    summary = parts.length ? (
      parts.map((p, i) => (
        <span key={i}>
          {i > 0 && <span className="text-bp-muted"> · </span>}
          {p}
        </span>
      ))
    ) : (
      <span className="text-bp-muted">Loading…</span>
    );
  }
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={unfold}
      onKeyDown={(e) => e.key === "Enter" && unfold()}
      className="group flex h-10 cursor-pointer items-center gap-2 rounded-lg px-3 text-[13px] hover:bg-bp-subtle"
      data-testid="fs-folded"
    >
      <ChevronRight className="h-3.5 w-3.5 text-bp-muted" />
      <span className="font-medium text-bp-card-foreground">{widget.title || "Financial Summary"}</span>
      <span className="text-bp-muted">·</span>
      <span className="min-w-0 truncate text-bp-card-foreground">{summary}</span>
      <span className="ml-auto hidden text-[12px] text-bp-muted group-hover:inline">Click to expand</span>
      {onRemove && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
            <Button variant="ghost" size="icon" className="h-6 w-6 opacity-0 group-hover:opacity-100">
              <MoreVertical className="h-3.5 w-3.5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={unfold}>
              <ChevronDown className="mr-2 h-3.5 w-3.5" />
              Expand
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onRemove} className="text-destructive">
              <X className="mr-2 h-3.5 w-3.5" />
              Remove from dashboard
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

// ── The widget ──────────────────────────────────────────────────────────────

export default function BusinessFinancialsWidget({ widget, onUpdate, isConfiguring, onCloseConfig, dashboardViewId }: WidgetProps) {
  const { canSee, settings, q, refresh, refreshing } = useFinancialSummary(widget, dashboardViewId);
  const isMobile = useIsMobile();
  const [ref, width] = useWidth();
  const saveFs = useSaveFsSettings(widget, onUpdate);
  const cash = q.data?.status === "ok" && q.data.figures.sections.cash ? q.data.figures.cash : null;

  const edit = (
    <EditSurface
      open={!!isConfiguring}
      onClose={() => onCloseConfig?.()}
      panel={{
        settings,
        title: widget.title || "Financial Summary",
        // Bank accounts come with the cash read; until Cash or Forecast is
        // on (and loaded) the picker says it's loading.
        // Hidden accounts (Business → Accounting) stay out of the picker.
        accounts:
          q.data?.status === "ok" && q.data.figures.cash.allAccounts.length
            ? q.data.figures.cash.allAccounts.filter((a) => !a.hidden)
            : cash
            ? []
            : null,
        cashflowCounted: q.data?.status === "ok" ? q.data.figures.cash.cashflowAccountIds : null,
        adjustments: q.data?.status === "ok" ? q.data.figures.cash.adjustments : [],
        onChange: (next) => saveFs(next.s, next.title.trim() || "Financial Summary"),
      }}
      phone={isMobile}
    />
  );

  // Without the financial permission there is nothing to show (the server
  // refuses the figures too); BusinessOverview doesn't place the widget.
  if (!canSee || (q.error as any)?.message === "forbidden") return null;

  const layout = (s: Omit<Shown, "cashView">) =>
    isMobile ? (
      <PhoneLayout sections={settings.sections} s={{ ...s, cashView: settings.cashView }} />
    ) : (
      <DesktopLayout sections={settings.sections} s={{ ...s, cashView: settings.cashView }} width={width} />
    );

  let body: ReactNode;
  const d = q.data;
  if (!d && (q.isLoading || q.isPending)) body = layout({ f: null, fetchedAt: "", stale: false });
  else if (q.isError || !d) body = <ErrorState message="Couldn't load the summary" onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  else if (d.status === "not_connected") body = <NotConnected />;
  else if (d.status === "error") body = <ErrorState message={d.error} onRetry={() => void refresh()} retrying={refreshing} />;
  else {
    const old = Date.now() - new Date(d.fetchedAt).getTime() > STALE_AFTER_MS;
    const stale = d.stale || old;
    body = (
      <div className="space-y-4">
        {stale && <StaleBanner fetchedAt={d.fetchedAt} error={d.error} onRefresh={() => void refresh()} refreshing={refreshing} />}
        <div className={cn(d.stale && "opacity-60")}>
          {layout({ f: { ...d.figures, cash: { ...d.figures.cash, showCashPosition: settings.showCashPosition, showAllTotal: settings.showAllTotal } }, fetchedAt: d.fetchedAt, stale })}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="relative px-5 pb-5 pt-1"
      data-testid="financial-summary"
      data-layout={isMobile ? "phone" : width > 0 && width < COMPACT_BELOW ? "compact" : "columns"}
    >
      {body}
      {edit}
    </div>
  );
}
