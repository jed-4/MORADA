/**
 * Financial Summary (Business → Overview) — Figma "Morada UI Review",
 * section 87:353. Cash in the bank against a safety buffer, a weekly cash
 * forecast, who owes us, bills going out, and this month's P&L.
 *
 * Every figure comes from ONE endpoint, /api/business/financial-summary/xero,
 * which reads Xero read-only and caches it for 15 minutes (maths in
 * shared/financialSummary.ts). No figure is ever shown as a made-up $0:
 * loading is grey shapes, no Xero is a "Connect Xero" row, and a failed
 * refresh keeps the last good figures greyed with Retry.
 *
 * Sizes follow the widget's own width (not the window): Wide (3 columns +
 * footer), Normal, Compact; phones get their own stack. Folded (one line) is
 * saved in the widget's config and drawn by BusinessOverview.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePermission } from "@/hooks/use-permission";
import { cn } from "@/lib/utils";
import {
  DEFAULT_FS_SETTINGS,
  FS_HORIZONS,
  readFsSettings,
  type FinancialSummaryFigures,
  type FinancialSummaryResponse,
  type FinancialSummarySettings,
  type FsHorizon,
} from "@shared/financialSummary";

const STALE_AFTER_MS = 15 * 60 * 1000;
const CASHFLOW_HREF = "/business/cashflow";
const CONNECT_XERO_HREF = "/settings?tab=integrations";

// ── Formatting ──────────────────────────────────────────────────────────────

/** "$182,460" */
function money(cents: number): string {
  const sign = cents < 0 ? "−" : "";
  return `${sign}$${Math.round(Math.abs(cents) / 100).toLocaleString("en-AU")}`;
}

/** "$950", "$96.3k", "$196k", "$1.25M" */
function moneyK(cents: number): string {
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
  return new Date(iso).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" }).replace(" ", "").toLowerCase();
}
function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ── Data ────────────────────────────────────────────────────────────────────

export function readFsConfig(widget: Widget): { settings: FinancialSummarySettings; folded: boolean } {
  return { settings: readFsSettings(widget.config?.fs), folded: widget.config?.folded === true };
}

function summaryUrl(s: FinancialSummarySettings, refresh = false): string {
  const q = new URLSearchParams({
    weeks: String(s.weeks),
    buffer: String(s.bufferCents),
    claims: s.claims ? "1" : "0",
    overheads: s.overheads ? "1" : "0",
    pnl: s.pnl ? "1" : "0",
  });
  if (refresh) q.set("refresh", "1");
  return `/api/business/financial-summary/xero?${q}`;
}

const summaryKey = (s: FinancialSummarySettings) => ["/api/business/financial-summary/xero", s] as const;

async function fetchSummary(url: string): Promise<FinancialSummaryResponse> {
  const r = await fetch(url, { credentials: "include" });
  if (r.status === 403) throw new Error("forbidden");
  const body = await r.json().catch(() => null);
  if (!r.ok && !body?.status) throw new Error(`Failed to load (${r.status})`);
  return body as FinancialSummaryResponse;
}

/** The summary, plus a Refresh that asks the server to re-read Xero. */
export function useFinancialSummary(widget: Widget) {
  const canSee = usePermission("dashboard.financial", "view");
  const { settings } = readFsConfig(widget);
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: summaryKey(settings),
    queryFn: () => fetchSummary(summaryUrl(settings)),
    enabled: canSee,
    staleTime: 5 * 60 * 1000,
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

function CashBlock({ f, fetchedAt, stale }: { f: FinancialSummaryFigures; fetchedAt: string; stale: boolean }) {
  const { totalCents, accounts, lastMondayCents, lastMonday } = f.cash;
  const delta = lastMondayCents == null ? null : totalCents - lastMondayCents;
  const gap = totalCents - f.bufferCents;
  const scale = Math.max(totalCents, f.bufferCents, 1) * 1.05;
  const fill = Math.max(0, Math.min(1, totalCents / scale));
  const marker = Math.max(0, Math.min(1, f.bufferCents / scale));
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="fs-cash">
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
              <div className="pt-1 text-[11px] opacity-70">Xero bank balances · accounts chosen under Cashflow settings</div>
            </div>
          }
        >
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-status-success-bg px-2 py-0.5 text-[11px] text-status-success">
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            Xero · {plural(accounts.length, "account")}
          </span>
        </Src>
      </div>
      <Src tip={`Xero · total of ${plural(accounts.length, "bank account")} as at ${clock(fetchedAt)}`} className="self-start">
        <span className="text-[34px] font-semibold leading-none tracking-tight tabular-nums text-bp-card-foreground" data-testid="fs-cash-total">
          {money(totalCents)}
        </span>
      </Src>
      {delta != null && (
        <Src tip={`Xero · closing balance on Mon ${dayMonth(lastMonday)} was ${money(lastMondayCents!)}`} className="self-start">
          <span className={cn("text-[12px] tabular-nums", delta >= 0 ? "text-status-success" : "text-status-danger")}>
            {delta >= 0 ? "↑" : "↓"} {moneyK(Math.abs(delta))} vs last Monday
          </span>
        </Src>
      )}
      <div className="mt-1 space-y-1.5">
        <div className="flex items-baseline justify-between gap-2 whitespace-nowrap text-[12px]">
          <span className="text-bp-muted">
            Safety buffer <span className="tabular-nums text-bp-card-foreground">{money(f.bufferCents)}</span>
          </span>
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
      <div className="mt-auto flex items-center gap-1.5 pt-2 text-[11px] text-bp-muted">
        <span className={cn("h-1.5 w-1.5 rounded-full", stale ? "bg-bp-amber" : "bg-status-success")} />
        as at {clock(fetchedAt)} · Xero{stale && <span className="text-status-warning"> · stale</span>}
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
                <div className="pointer-events-none absolute bottom-full z-20 mb-1 w-[150px] rounded-md bg-bp-card-foreground px-3 py-2 text-[12px] text-white shadow-lg">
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

function Footer({ f }: { f: FinancialSummaryFigures }) {
  const p = f.pnl;
  const gp = p && p.revenueCents ? (p.grossProfitCents / p.revenueCents) * 100 : null;
  const item = (label: string, value: ReactNode, tip: string, cls?: string) => (
    <Src tip={tip} className="flex items-baseline gap-1.5">
      <span className="text-bp-muted">{label}</span>
      <span className={cn("tabular-nums text-bp-card-foreground", cls)}>{value}</span>
    </Src>
  );
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-bp-border pt-3 text-[12px]" data-testid="fs-footer">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <span className="text-bp-muted">This month</span>
        {p ? (
          <>
            {item("Revenue", money(p.revenueCents), "Xero Profit & Loss · income this month, ex GST")}
            {item("Gross profit", money(p.grossProfitCents), "Xero Profit & Loss · income less cost of sales, ex GST")}
            {gp != null && item("GP", `${gp.toFixed(1)}%`, "Gross profit ÷ revenue")}
            {item("Net", money(p.netProfitCents), "Xero Profit & Loss · gross profit less overheads, ex GST", p.netProfitCents >= 0 ? "text-status-success" : "text-status-danger")}
          </>
        ) : (
          <span className="text-bp-muted">P&L unavailable from Xero</span>
        )}
      </div>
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

function LoadingState() {
  return (
    <div className="grid grid-cols-1 gap-8 md:grid-cols-[1fr_1.6fr_1fr]" data-testid="fs-loading">
      <div className="space-y-3">
        <div className="text-[13px] text-bp-muted">Cash in bank</div>
        <Skeleton className="h-9 w-40 bg-bp-subtle" />
        <Skeleton className="h-3 w-28 bg-bp-subtle" />
        <Skeleton className="mt-4 h-1.5 w-full bg-bp-subtle" />
        <div className="pt-6 text-[11px] text-bp-muted">• Reading Xero…</div>
      </div>
      <div className="space-y-3">
        <div className="text-[13px] font-medium text-bp-card-foreground">Cash forecast</div>
        <Skeleton className="h-3 w-48 bg-bp-subtle" />
        <div className="flex h-32 items-end gap-3">
          {[60, 75, 50, 30, 40, 52].map((h, i) => (
            <Skeleton key={i} className="flex-1 rounded-b-none bg-bp-subtle" style={{ height: `${h}%` }} />
          ))}
        </div>
      </div>
      <div className="space-y-3">
        <div className="text-[13px] font-medium text-bp-card-foreground">Coming in</div>
        <Skeleton className="h-6 w-24 bg-bp-subtle" />
        <Skeleton className="h-1.5 w-full bg-bp-subtle" />
        <div className="pt-2 text-[13px] font-medium text-bp-card-foreground">Going out</div>
        <Skeleton className="h-6 w-32 bg-bp-subtle" />
      </div>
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

type Density = "wide" | "normal" | "compact";
const MIN_NORMAL = 760;
const MIN_WIDE = 1040;

function useDensity(): [React.RefObject<HTMLDivElement>, Density] {
  const ref = useRef<HTMLDivElement>(null);
  const [density, setDensity] = useState<Density>("normal");
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width;
      setDensity(w >= MIN_WIDE ? "wide" : w >= MIN_NORMAL ? "normal" : "compact");
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, density];
}

function NextTwoWeeks({ f }: { f: FinancialSummaryFigures }) {
  const [a, b] = f.forecast.weeks;
  const inC = (a?.inCents ?? 0) + (b?.inCents ?? 0);
  const outC = (a?.outCents ?? 0) + (b?.outCents ?? 0);
  const net = inC - outC;
  const low = f.forecast.weeks[f.forecast.lowest.index];
  const below = low && f.forecast.lowest.closeCents < f.bufferCents;
  return (
    <div className="space-y-2 border-t border-bp-border pt-3" data-testid="fs-next-two-weeks">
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

function PhoneLayout({ f, fetchedAt, stale }: { f: FinancialSummaryFigures; fetchedAt: string; stale: boolean }) {
  const card = "flex items-center justify-between rounded-xl border border-bp-border px-4 py-3";
  return (
    <div className="space-y-5" data-testid="fs-phone">
      <CashBlock f={f} fetchedAt={fetchedAt} stale={stale} />
      <ForecastBlock f={f} chartHeight={120} scroll fullLegend={false} title={`${f.forecast.weeks.length}-week cash forecast`} />
      <Link href={CASHFLOW_HREF} className={card}>
        <div>
          <div className="text-[12px] text-bp-muted">Coming in</div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[20px] font-semibold tabular-nums">{moneyK(f.comingIn.owedCents)}</span>
            <span className="text-[12px] text-bp-muted">owed · {moneyK(f.comingIn.dueThisWeekCents)} due this week</span>
          </div>
        </div>
        <ChevronRight className="h-4 w-4 text-bp-muted" />
      </Link>
      <Link href={CASHFLOW_HREF} className={card}>
        <div>
          <div className="text-[12px] text-bp-muted">Going out</div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-[20px] font-semibold tabular-nums">{moneyK(f.goingOut.thisWeekCents)}</span>
            <span className="text-[12px] text-bp-muted">due this week · {moneyK(f.goingOut.nextWeekCents)} next</span>
          </div>
        </div>
        <ChevronRight className="h-4 w-4 text-bp-muted" />
      </Link>
    </div>
  );
}

// ── Edit ────────────────────────────────────────────────────────────────────

function EditDialog({
  open,
  onClose,
  settings,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  settings: FinancialSummarySettings;
  onSave: (s: FinancialSummarySettings) => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [bufferText, setBufferText] = useState(String(settings.bufferCents / 100));
  useEffect(() => {
    if (open) {
      setDraft(settings);
      setBufferText(String(settings.bufferCents / 100));
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const canCashflow = usePermission("business.cashflow", "view");
  const row = (label: string, hint: string, control: ReactNode, testId?: string) => (
    <div className="flex items-center justify-between gap-4 py-2" data-testid={testId}>
      <div>
        <div className="text-[14px] text-bp-card-foreground">{label}</div>
        <div className="text-[12px] text-bp-muted">{hint}</div>
      </div>
      {control}
    </div>
  );
  const section = (t: string) => <div className="pt-3 text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">{t}</div>;
  const setBuffer = (text: string) => {
    setBufferText(text);
    const n = Number(text.replace(/[$,\s]/g, ""));
    if (Number.isFinite(n) && n >= 0) setDraft((d) => ({ ...d, bufferCents: Math.round(n * 100) }));
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[420px]" data-testid="fs-edit">
        <DialogHeader>
          <DialogTitle>Edit Financial Summary</DialogTitle>
          <DialogDescription>Applies to this widget on the dashboard</DialogDescription>
        </DialogHeader>
        <div>
          {section("Forecast")}
          {row(
            "Horizon",
            "weeks of cash forecast",
            <div className="inline-flex rounded-md bg-bp-subtle p-0.5">
              {FS_HORIZONS.map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setDraft((d) => ({ ...d, weeks: w as FsHorizon }))}
                  className={cn(
                    "h-7 w-8 rounded text-[13px] tabular-nums",
                    draft.weeks === w ? "bg-bp-card font-medium text-primary shadow-sm" : "text-bp-muted",
                  )}
                  data-testid={`fs-edit-weeks-${w}`}
                >
                  {w}
                </button>
              ))}
            </div>,
          )}
          {row(
            "Safety buffer",
            "dashed line and the low-week warning",
            <div className="relative w-[120px]">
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
          {section("Include in the forecast")}
          {row(
            "Claims scheduled, not yet invoiced",
            canCashflow ? "from claim schedule due dates" : "needs the Cashflow permission",
            <Switch checked={draft.claims && canCashflow} disabled={!canCashflow} onCheckedChange={(v) => setDraft((d) => ({ ...d, claims: v }))} data-testid="fs-edit-claims" />,
          )}
          {row(
            "Recurring overheads",
            canCashflow ? "recurring expenses from Cashflow (fed by Overheads)" : "needs the Cashflow permission",
            <Switch checked={draft.overheads && canCashflow} disabled={!canCashflow} onCheckedChange={(v) => setDraft((d) => ({ ...d, overheads: v }))} data-testid="fs-edit-overheads" />,
          )}
          {section("Display")}
          {row(
            "P&L footer",
            "this month from Xero, ex GST",
            <Switch checked={draft.pnl} onCheckedChange={(v) => setDraft((d) => ({ ...d, pnl: v }))} data-testid="fs-edit-pnl" />,
          )}
        </div>
        <div className="flex items-center justify-between pt-2">
          <button type="button" className="text-[13px] text-bp-muted hover:underline" onClick={() => { setDraft(DEFAULT_FS_SETTINGS); setBufferText(String(DEFAULT_FS_SETTINGS.bufferCents / 100)); }}>
            Reset to default
          </button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={() => { onSave(draft); onClose(); }} data-testid="fs-edit-save">Save</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function saveSettings(widget: Widget, onUpdate: (w: Widget) => void, patch: { fs?: FinancialSummarySettings; folded?: boolean }) {
  onUpdate({ ...widget, config: { ...(widget.config || {}), ...patch } });
}

// ── Menu (⋮) and folded row — drawn by BusinessOverview ──────────────────────

export function BusinessFinancialsMenuItems({
  widget,
  onUpdate,
  onOpenEdit,
}: {
  widget: Widget;
  onUpdate: (w: Widget) => void;
  onOpenEdit: () => void;
}) {
  const { q, refresh } = useFinancialSummary(widget);
  const [, navigate] = useLocation();
  const fetchedAt = q.data?.status === "ok" ? q.data.fetchedAt : null;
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

/** "› Financial Summary · Cash $182k · owed $96k · lowest week $38k" */
export function FinancialSummaryFoldedRow({
  widget,
  onUpdate,
  onRemove,
}: {
  widget: Widget;
  onUpdate: (w: Widget) => void;
  onRemove?: () => void;
}) {
  const { canSee, q } = useFinancialSummary(widget);
  if (!canSee) return null;
  const d = q.data;
  const unfold = () => saveSettings(widget, onUpdate, { folded: false });
  let summary: ReactNode = <span className="text-bp-muted">Loading…</span>;
  if (d?.status === "not_connected") summary = <span className="text-bp-muted">Connect Xero to see your cash</span>;
  else if (d?.status === "error" || q.isError) summary = <span className="text-bp-muted">Couldn't read Xero</span>;
  else if (d?.status === "ok") {
    const f = d.figures;
    const low = f.forecast.lowest.closeCents;
    const below = low < f.bufferCents;
    summary = (
      <>
        <span className="text-bp-muted">Cash</span> <span className="tabular-nums">{moneyK(f.cash.totalCents)}</span>
        <span className="text-bp-muted"> · owed</span> <span className="tabular-nums">{moneyK(f.comingIn.owedCents)}</span>
        <span className="text-bp-muted"> · </span>
        <span className={cn(below && "text-status-danger")}>
          {below && <AlertTriangle className="mr-1 inline h-3.5 w-3.5 -translate-y-px" />}
          lowest week <span className="tabular-nums">{moneyK(low)}</span>
        </span>
      </>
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
      <span className="font-medium text-bp-card-foreground">Financial Summary</span>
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

export default function BusinessFinancialsWidget({ widget, onUpdate, isConfiguring, onCloseConfig }: WidgetProps) {
  const { canSee, settings, q, refresh, refreshing } = useFinancialSummary(widget);
  const isMobile = useIsMobile();
  const [ref, density] = useDensity();

  const edit = (
    <EditDialog
      open={!!isConfiguring}
      onClose={() => onCloseConfig?.()}
      settings={settings}
      onSave={(fs) => onUpdate && saveSettings(widget, onUpdate, { fs })}
    />
  );

  // Without the financial permission there is nothing to show (the server
  // refuses the figures too); BusinessOverview doesn't place the widget.
  if (!canSee || (q.error as any)?.message === "forbidden") return null;

  let body: ReactNode;
  const d = q.data;
  if (q.isLoading) body = <LoadingState />;
  else if (q.isError || !d) body = <ErrorState message="Couldn't load the summary" onRetry={() => void q.refetch()} retrying={q.isFetching} />;
  else if (d.status === "not_connected") body = <NotConnected />;
  else if (d.status === "error") body = <ErrorState message={d.error} onRetry={() => void refresh()} retrying={refreshing} />;
  else {
    const f = d.figures;
    const old = Date.now() - new Date(d.fetchedAt).getTime() > STALE_AFTER_MS;
    const stale = d.stale || old;
    const banner = stale ? <StaleBanner fetchedAt={d.fetchedAt} error={d.error} onRefresh={() => void refresh()} refreshing={refreshing} /> : null;
    const dim = d.stale ? "opacity-60" : "";
    if (isMobile) {
      body = (
        <div className="space-y-3">
          {banner}
          <div className={dim}><PhoneLayout f={f} fetchedAt={d.fetchedAt} stale={stale} /></div>
        </div>
      );
    } else if (density === "compact") {
      body = (
        <div className="space-y-3">
          {banner}
          <div className={cn("space-y-4", dim)}>
            <CashBlock f={f} fetchedAt={d.fetchedAt} stale={stale} />
            <NextTwoWeeks f={f} />
          </div>
        </div>
      );
    } else if (density === "normal") {
      body = (
        <div className="space-y-3">
          {banner}
          <div className={cn("grid grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,0.85fr)] gap-7", dim)}>
            <CashBlock f={f} fetchedAt={d.fetchedAt} stale={stale} />
            <ForecastBlock f={f} chartHeight={120} fullLegend={false} />
            <div className="flex flex-col gap-5">
              <ComingIn f={f} full={false} />
              <GoingOut f={f} full={false} />
            </div>
          </div>
        </div>
      );
    } else {
      body = (
        <div className="space-y-4">
          {banner}
          <div className={cn("grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,0.95fr)_minmax(0,0.95fr)] gap-10", dim)}>
            <CashBlock f={f} fetchedAt={d.fetchedAt} stale={stale} />
            <ForecastBlock f={f} />
            <ComingIn f={f} full />
            <GoingOut f={f} full />
          </div>
          {settings.pnl && <div className={dim}><Footer f={f} /></div>}
        </div>
      );
    }
  }

  return (
    <div ref={ref} className="px-5 pb-5 pt-1" data-testid="financial-summary" data-density={isMobile ? "phone" : density}>
      {body}
      {edit}
    </div>
  );
}
