/**
 * Business KPIs — List view (Figma GNyHL1xZ3M92lmyg7iipPt, frames 22:353,
 * 26:353, 25:965, 25:764). One row per selected KPI, grouped, with this
 * period, the same time last year, a change chip and an optional target bar.
 *
 * Reads the same /api/kpis/* endpoints as the tiles, so the figures match.
 * Every endpoint is asked with ?period= so the comparison follows M/Q/FY.
 * The comparison is like for like (shared/businessPeriod.ts
 * sameTimeLastYearRange): this FY to date vs last FY to the same date, this
 * month vs the same month last year cut off at the same day. Endpoints that
 * only know "now" send no previousValue, and the row shows "—" rather than
 * inventing one.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowRight, Lock } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useGstBasis, pickBasis } from "./gstBasis";
import {
  ACCENT_VAR,
  formatKPIValue,
  type KPIKey,
  type KPIPeriod,
  type KPIDefinition,
} from "./kpiDefinitions";
import { formatDateSpan, fullPeriodWord, lastYearColumnLabel } from "./kpiPeriod";
import { KPI_GROUPS, groupOf, kpiDefFor, type KpiTargets, type PipelineStages } from "./kpiSettings";

export interface KpiListCashConfig {
  accountIds: string[];
  balanceType: "statement" | "xero";
  /** Also list each bank account's balance under the total. */
  showAccounts?: boolean;
}

/** Saved in the widget's config as `kpiTargets`. "all" = KPIs that don't follow the period. */
export type KpiTargetPeriod = KPIPeriod | "all";
export type { KpiTargets };

/** Which slot a KPI's target lives in for this period. */
export function targetSlot(def: KPIDefinition, period: KPIPeriod): KpiTargetPeriod {
  return def.periodFilter ? period : "all";
}

export function readTargets(config: Record<string, any> | undefined): KpiTargets {
  const raw = config?.kpiTargets;
  return raw && typeof raw === "object" ? (raw as KpiTargets) : {};
}

// ---- Rules ---------------------------------------------------------------

/** Up is bad for these; every other KPI, up is good. */
export const UP_IS_BAD = new Set<KPIKey>([
  "outstanding_buildpro",
  "outstanding_xero",
]);

/** Where the row's "→" goes. None = no page for it in Morada. */
const KPI_HREF: Partial<Record<KPIKey, string>> = {
  leads: "/business/projects",
  in_construction: "/business/projects",
  pre_construction: "/business/projects",
  pipeline_value: "/business/projects",
  revenue_buildpro: "/client-invoices",
  outstanding_buildpro: "/client-invoices",
  variations_approved: "/variations",
};

const PERIOD_WORDS: Record<KPIPeriod, { now: string; short: string }> = {
  month: { now: "This month", short: "Month" },
  quarter: { now: "This quarter", short: "Quarter" },
  year: { now: "This FY", short: "FY" },
};

/**
 * The last-year figure's tooltip: "1 Jul – 8 Dec 2025 · Full year $1.25M".
 * Null when the endpoint sent no dates (an older server).
 */
export function lastYearTooltip(
  period: KPIPeriod,
  def: KPIDefinition,
  d: Pick<KpiResponse, "previousFrom" | "previousTo">,
  full: number | null,
): string | null {
  const span = d.previousFrom && d.previousTo ? formatDateSpan(d.previousFrom, d.previousTo) : null;
  if (!span) return null;
  return full != null && Number.isFinite(full)
    ? `${span} · ${fullPeriodWord(period)} ${formatKPIValue(full, def.format)}`
    : span;
}

// ---- Data ----------------------------------------------------------------

export interface KpiResponse {
  value?: number | null;
  valueEx?: number | null;
  valueInc?: number | null;
  previousValue?: number | null;
  previousValueEx?: number | null;
  previousValueInc?: number | null;
  /** Last year's whole matching period (FY, quarter or month). */
  previousFullValueEx?: number | null;
  previousFullValueInc?: number | null;
  /** The like-for-like window, local YYYY-MM-DD. */
  previousFrom?: string;
  previousTo?: string;
  totalStatement?: number | null;
  totalXero?: number | null;
  /** Cash: the chosen bank accounts. */
  accounts?: { id: string; name: string; statementBalance: number; xeroBalance: number }[];
  /** Job-count KPIs: the jobs' total value (only for financial viewers). */
  totalEx?: number | null;
  totalInc?: number | null;
  /** false = no source data at all, so a 0 isn't a real zero. */
  hasSource?: boolean;
  error?: string;
}

type RowState =
  | { kind: "loading" }
  | { kind: "locked" }
  | { kind: "connect_xero" }
  | { kind: "xero_down" }
  | { kind: "error"; retry: () => void }
  | { kind: "no_data"; hint: string; href?: string }
  | {
      kind: "ok";
      current: number;
      previous: number | null;
      /** "1 Jul – 8 Dec 2025 · Full year $1.25M" */
      previousTip: string | null;
      total: number | null;
      /** Cash: each bank account's balance (the chosen balance type). */
      accounts: { id: string; name: string; balance: number }[];
    };

function useKpiRow(
  def: KPIDefinition,
  period: KPIPeriod,
  canSee: boolean,
  xeroConnected: boolean,
  cash: KpiListCashConfig,
): RowState {
  const { basis } = useGstBasis();
  const locked = def.financialGated && !canSee;
  const needsXero = !!def.requiresXero && !xeroConnected;
  const isCash = def.key === "cash_xero";
  const ids = isCash ? cash.accountIds.slice().sort().join(",") : "";
  const url = isCash
    ? `${def.endpoint}${ids ? `?accountIds=${encodeURIComponent(ids)}` : ""}`
    : `${def.endpoint}?period=${period}`;

  const q = useQuery<KpiResponse>({
    queryKey: ["kpi-list", def.endpoint, isCash ? ids : period],
    queryFn: async () => {
      const r = await fetch(url, { credentials: "include" });
      if (r.status === 503) {
        const body = await r.json().catch(() => null);
        if (body?.error === "xero_unavailable") return { error: "xero_unavailable" };
      }
      if (!r.ok) throw new Error(`Failed to load (${r.status})`);
      return r.json();
    },
    enabled: !locked && !needsXero,
    retry: 1,
    staleTime: 60_000,
  });

  if (locked) return { kind: "locked" };
  if (needsXero) return { kind: "connect_xero" };
  if (q.isLoading) return { kind: "loading" };
  if (q.isError) return { kind: "error", retry: () => q.refetch() };
  const d = q.data ?? {};
  if (d.error === "xero_unavailable") return { kind: "xero_down" };

  const current = isCash
    ? cash.balanceType === "xero"
      ? d.totalXero ?? null
      : d.totalStatement ?? null
    : pickBasis(basis, d.valueEx, d.valueInc, d.value ?? null);
  const previous = isCash ? null : pickBasis(basis, d.previousValueEx, d.previousValueInc, d.previousValue ?? null);

  if (current == null || !Number.isFinite(current)) {
    return { kind: "no_data", hint: "No data yet" };
  }
  // The endpoint says there's nothing behind a zero (e.g. no invoice ever issued).
  if (d.hasSource === false && current === 0) {
    return { kind: "no_data", hint: "No data yet" };
  }
  // A pipeline of $0 means the leads carry no budgets, not that it's worth nothing.
  if (def.key === "pipeline_value" && current === 0) {
    return { kind: "no_data", hint: "Add deal values", href: "/business/projects" };
  }
  const total = pickBasis(basis, d.totalEx, d.totalInc, null);
  return {
    kind: "ok",
    current,
    previous: previous != null && Number.isFinite(previous) ? previous : null,
    previousTip: isCash
      ? null
      : lastYearTooltip(period, def, d, pickBasis(basis, d.previousFullValueEx, d.previousFullValueInc, null)),
    total: total != null && Number.isFinite(total) ? total : null,
    accounts: isCash
      ? (d.accounts ?? []).map((a) => ({
          id: a.id,
          name: a.name,
          balance: Number(cash.balanceType === "xero" ? a.xeroBalance : a.statementBalance) || 0,
        }))
      : [],
  };
}

// ---- Layout --------------------------------------------------------------

type Density = "wide" | "normal" | "compact";

// Fixed right-hand columns, so values and chips line up down the list; the
// name takes what's left and truncates on one line.
const W = { count: "40px", value: "84px", last: "84px", change: "76px", target: "128px", arrow: "16px" };

/**
 * Breakpoints on the LIST's own width (a ResizeObserver on the widget body),
 * never the window. A third of the dashboard (≈ 3 of 8 columns) is Compact,
 * half is Normal, two-thirds and up is Wide. A target column needs more room.
 */
const MIN_NORMAL = 460;
const MIN_WIDE = { target: 820, none: 640 };

interface Layout {
  density: Density;
  /** Whether the "% of target" column is shown. */
  showTarget: boolean;
  /** CSS grid-template-columns for the header and every row. */
  cols: string;
}

function colsFor(density: Density, showTarget: boolean, showChange: boolean, hasCount: boolean): string {
  const t = showTarget ? ` ${W.target}` : "";
  // Change off: no change column (or compact arrow), so names get the room.
  const c = showChange ? ` ${W.change}` : "";
  // Job rows showing "Count + $": the count gets its own small column
  // before the value, and the value column carries the $ total.
  const name = `minmax(0,1fr)${hasCount ? ` ${W.count}` : ""}`;
  if (density === "wide") return `${name} ${W.value} ${W.last}${c}${t}`;
  if (density === "normal") return `${name} ${W.value}${c}${t}`;
  return `${name} ${W.value}${showChange ? ` ${W.arrow}` : ""}`;
}

function useLayout(
  hasTargets: boolean,
  preferNormal = false,
  showChange = true,
  hasCount = false,
): [React.RefObject<HTMLDivElement>, Layout] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const isPhone = useIsMobile();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  let density: Density =
    width === 0 || width >= MIN_WIDE[hasTargets ? "target" : "none"] ? "wide" : width >= MIN_NORMAL ? "normal" : "compact";
  // A phone gets Normal at full width (Figma 25:764), never Wide; when the
  // web shell leaves it too narrow for Normal's columns, Compact.
  if (isPhone && density === "wide") density = "normal";
  // The Edit KPIs preview pane is narrow; it shows Normal so the change
  // chips and target bars being edited stay visible.
  if (preferNormal && density === "compact" && width >= 330) density = "normal";
  if (isPhone && width > 0 && width < 330) density = "compact";
  // The target column needs ~480px beside the name; a narrow preview pane
  // drops it rather than squeeze the names out.
  const showTarget =
    hasTargets && density !== "compact" && (density === "wide" || width >= 600 || (preferNormal && width >= 480));
  return [ref, { density, showTarget, cols: colsFor(density, showTarget, showChange, hasCount) }];
}

// ---- Pieces --------------------------------------------------------------

function Dot({ def }: { def: KPIDefinition }) {
  return (
    <span
      className="h-1.5 w-1.5 shrink-0 rounded-full"
      style={{ backgroundColor: `hsl(var(${ACCENT_VAR[def.accent]}))` }}
      aria-hidden
    />
  );
}

export interface Change {
  dir: "up" | "down" | "flat";
  good: boolean;
  text: string;
}

export function changeFor(def: KPIDefinition, current: number, previous: number): Change {
  const diff = current - previous;
  const dir: Change["dir"] = Math.abs(diff) < 1e-9 ? "flat" : diff > 0 ? "up" : "down";
  const good = dir === "flat" ? true : UP_IS_BAD.has(def.key) ? dir === "down" : dir === "up";
  let text: string;
  if (def.format === "number") {
    text = String(Math.abs(Math.round(diff)));
  } else if (def.format === "percent") {
    text = `${Math.abs(diff).toFixed(1)} pts`;
  } else if (previous === 0) {
    // No base to take a % of: say the dollar change instead of "∞%".
    text = formatKPIValue(Math.abs(diff), "currency");
  } else {
    const pct = Math.abs(diff / previous) * 100;
    text = `${pct >= 10 ? Math.round(pct) : pct.toFixed(1)}%`;
  }
  return { dir, good, text };
}

export function ChangeChip({ change }: { change: Change }) {
  // No change: nothing, rather than a "0" chip competing with real moves.
  if (change.dir === "flat") return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none tabular-nums",
        change.good ? "bg-status-success/10 text-status-success" : "bg-status-danger/10 text-status-danger",
      )}
      data-good={change.good}
    >
      <span className="text-[8px] leading-none">{change.dir === "up" ? "▲" : "▼"}</span>
      {change.text}
    </span>
  );
}

export function TargetCell({
  def,
  current,
  target,
}: {
  def: KPIDefinition;
  current: number;
  target: number | undefined;
}) {
  if (!target || target <= 0) return null;
  const pct = (current / target) * 100;
  const bad = UP_IS_BAD.has(def.key) && pct > 100;
  const fill = bad ? "hsl(var(--status-danger-fg))" : `hsl(var(${ACCENT_VAR[def.accent]}))`;
  return (
    <div className="flex min-w-0 items-center gap-2" title={`Target ${formatKPIValue(target, def.format === "percent" ? "number" : def.format)}`}>
      <div className="h-1 min-w-[32px] flex-1 overflow-hidden rounded-full bg-bp-border">
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: fill }} />
      </div>
      <span className={cn("w-10 shrink-0 text-right text-[12px] tabular-nums", bad ? "text-status-danger" : "text-bp-muted")}>
        {bad ? "over" : `${Math.round(pct)}%`}
      </span>
    </div>
  );
}

/** Morada / Xero versions of the same KPI. */
const SIBLING: Partial<Record<KPIKey, KPIKey>> = {
  revenue_buildpro: "revenue_xero",
  revenue_xero: "revenue_buildpro",
  outstanding_buildpro: "outstanding_xero",
  outstanding_xero: "outstanding_buildpro",
};

/** "Revenue · Morada" only when the Xero version is in the list too. A KPI
 *  with a sourceTag always shows it instead (beside the label, quieter). */
function listLabel(def: KPIDefinition, keys: KPIKey[]): string {
  if (def.sourceTag) return def.label;
  const sib = SIBLING[def.key];
  return def.labelDetail && sib && keys.includes(sib) ? `${def.label} · ${def.labelDetail}` : def.label;
}

function Row({
  def,
  label,
  period,
  canSee,
  xeroConnected,
  cash,
  target,
  density,
  showTarget,
  showChange,
  showValue,
  hasCount,
  cols,
}: {
  def: KPIDefinition;
  label: string;
  period: KPIPeriod;
  canSee: boolean;
  xeroConnected: boolean;
  cash: KpiListCashConfig;
  target: number | undefined;
  density: Density;
  showTarget: boolean;
  showChange: boolean;
  /** Job count: also show the jobs' $ total beside it. */
  showValue: boolean;
  /** The list has a count column (some row shows "Count + $"). */
  hasCount: boolean;
  cols: string;
}) {
  const [, navigate] = useLocation();
  const state = useKpiRow(def, period, canSee, xeroConnected, cash);
  const href = KPI_HREF[def.key];
  const clickable = !!href && state.kind !== "loading";
  const compact = density === "compact";
  const rowClass = "group/row relative grid h-[34px] items-center gap-x-3 px-2";
  const muted = <span className="text-[13px] font-normal text-bp-muted">—</span>;

  if (state.kind === "loading") {
    return (
      <div className={rowClass} style={{ gridTemplateColumns: cols }} data-testid={`kpi-list-row-${def.key}`} aria-busy>
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-bp-border" />
          <Skeleton className="h-3 w-28 bg-bp-subtle" />
        </div>
        <Skeleton className="ml-auto h-3.5 w-12 bg-bp-subtle" />
        {density === "wide" && <Skeleton className="ml-auto h-3 w-10 bg-bp-subtle" />}
        {!compact && showChange && <Skeleton className="h-4 w-10 rounded bg-bp-subtle" />}
        {showTarget && <Skeleton className="h-1 w-full bg-bp-subtle" />}
      </div>
    );
  }

  // Why there's no figure: said in muted text on the same line, never as $0.
  let note: React.ReactNode = null;
  const linkCls = "truncate text-[12px] text-primary hover:underline";
  switch (state.kind) {
    case "locked":
      note = (
        <span className="inline-flex items-center gap-1 truncate text-[12px] text-bp-muted">
          <Lock className="h-3 w-3 shrink-0" /> No access
        </span>
      );
      break;
    case "connect_xero":
    case "xero_down":
      note = (
        <Link
          href="/settings?tab=integrations"
          onClick={(e) => e.stopPropagation()}
          className={linkCls}
          data-testid={`kpi-list-connect-${def.key}`}
        >
          {state.kind === "xero_down" ? "Reconnect Xero" : "Connect Xero"}
        </Link>
      );
      break;
    case "error":
      note = (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            state.retry();
          }}
          className={linkCls}
        >
          {compact ? "Retry" : "Couldn't load · Retry"}
        </button>
      );
      break;
    case "no_data":
      note = state.href ? (
        <Link href={state.href} onClick={(e) => e.stopPropagation()} className={linkCls}>
          {state.hint}
        </Link>
      ) : (
        <span className="truncate text-[12px] text-bp-muted">{state.hint}</span>
      );
      break;
  }

  const ok = state.kind === "ok" ? state : null;
  // "Count + $": the $ total is the big figure, the count sits in its column.
  const withTotal = !!ok && showValue && ok.total != null;
  const first = hasCount ? 3 : 2; // the value column's grid position
  const change = showChange && ok && ok.previous != null ? changeFor(def, ok.current, ok.previous) : null;
  // Cash with "Total + accounts": one quiet line per bank account under it.
  const accountRows = ok && cash.showAccounts ? ok.accounts : [];

  return (
    <>
    <div
      role={clickable ? "link" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? () => navigate(href!) : undefined}
      onKeyDown={clickable ? (e) => e.key === "Enter" && navigate(href!) : undefined}
      className={cn(rowClass, clickable && "cursor-pointer hover:bg-bp-subtle")}
      style={{ gridTemplateColumns: cols }}
      data-testid={`kpi-list-row-${def.key}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Dot def={def} />
        <span className="truncate text-[14px] text-bp-card-foreground" title={def.sourceTag ? `${label} · ${def.sourceTag}` : label}>
          {label}
          {def.sourceTag && (
            <span className="text-[11.5px] text-bp-muted" data-testid={`kpi-source-tag-${def.key}`}> · {def.sourceTag}</span>
          )}
        </span>
      </div>

      {ok ? (
        <>
          {hasCount && (
            <span className="text-right text-[13px] tabular-nums text-bp-muted" data-testid={`kpi-list-count-${def.key}`}>
              {withTotal ? ok.current.toLocaleString() : null}
            </span>
          )}
          <span
            className="truncate text-right text-[15px] font-semibold tabular-nums text-bp-card-foreground"
            data-testid={`kpi-list-value-${def.key}`}
          >
            {withTotal ? formatKPIValue(ok.total, "currency") : formatKPIValue(ok.current, def.format)}
          </span>
          {density === "wide" && (
            ok.previous != null && ok.previousTip ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    className="cursor-help truncate text-right text-[13px] tabular-nums text-bp-muted"
                    data-testid={`kpi-list-prev-${def.key}`}
                  >
                    {formatKPIValue(ok.previous, def.format)}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" className="text-xs" data-testid={`kpi-list-prev-tip-${def.key}`}>
                  {ok.previousTip}
                </TooltipContent>
              </Tooltip>
            ) : (
              <span className="truncate text-right text-[13px] tabular-nums text-bp-muted" data-testid={`kpi-list-prev-${def.key}`}>
                {ok.previous != null ? formatKPIValue(ok.previous, def.format) : "—"}
              </span>
            )
          )}
          {!showChange ? null : compact ? (
            <span
              className={cn(
                "text-center text-[9px] leading-none",
                change?.good ? "text-status-success" : "text-status-danger",
              )}
              data-testid={`kpi-list-change-${def.key}`}
              aria-label={change && change.dir !== "flat" ? (change.good ? "better" : "worse") : undefined}
            >
              {change && change.dir !== "flat" ? (change.dir === "up" ? "▲" : "▼") : null}
            </span>
          ) : (
            <span className="flex min-w-0 justify-end" data-testid={`kpi-list-change-${def.key}`}>
              {change ? <ChangeChip change={change} /> : <span className="text-[12px] text-bp-muted">—</span>}
            </span>
          )}
          {showTarget && (
            <div className="min-w-0">
              <TargetCell def={def} current={ok.current} target={target} />
            </div>
          )}
        </>
      ) : compact || cols.trim().split(/\s+/).length <= first ? (
        // Compact (or only name + value): the reason takes the value column(s).
        <span className="flex min-w-0 justify-end" style={{ gridColumn: `${first - (hasCount ? 1 : 0)} / -1` }} data-testid={`kpi-list-value-${def.key}`}>
          {note}
        </span>
      ) : (
        <>
          {hasCount && <span />}
          <span className="text-right" data-testid={`kpi-list-value-${def.key}`}>
            {muted}
          </span>
          <span className="flex min-w-0 justify-end" style={{ gridColumn: `${first + 1} / -1` }}>
            {note}
          </span>
        </>
      )}

      {clickable && !compact && (
        <ArrowRight className="pointer-events-none absolute -right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-bp-muted opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100" />
      )}
    </div>
    {accountRows.map((a) => (
      <div
        key={a.id}
        className="grid h-[28px] items-center gap-x-3 px-2"
        style={{ gridTemplateColumns: cols }}
        data-testid={`kpi-list-account-${a.id}`}
      >
        <span className="truncate pl-3.5 text-[13px] text-bp-muted" title={a.name}>
          {a.name}
        </span>
        {hasCount && <span />}
        <span className="truncate text-right text-[13px] tabular-nums text-bp-card-foreground">
          {formatKPIValue(a.balance, "currency")}
        </span>
      </div>
    ))}
    </>
  );
}

// ---- The list ------------------------------------------------------------

export function BusinessKPIsList({
  keys,
  period,
  canSee,
  xeroConnected,
  cash,
  pipeline = "both",
  jobValues = [],
  canSeeMoney = false,
  targets,
  onEditKpis,
  showChange = true,
  showTarget: showTargetSetting = true,
  preview = false,
}: {
  keys: KPIKey[];
  period: KPIPeriod;
  canSee: (key: KPIKey) => boolean;
  xeroConnected: boolean;
  cash: KpiListCashConfig;
  pipeline?: PipelineStages;
  jobValues?: KPIKey[];
  /** Financial dashboard permission: job rows can carry a $ total. */
  canSeeMoney?: boolean;
  targets: KpiTargets;
  onEditKpis?: () => void;
  showChange?: boolean;
  showTarget?: boolean;
  /** Rendering inside the Edit KPIs preview (narrow pane, not clickable). */
  preview?: boolean;
}) {
  const words = PERIOD_WORDS[period];
  const defs = keys.map((k) => kpiDefFor(k, pipeline)).filter(Boolean);
  const targetFor = (def: KPIDefinition) => targets[def.key]?.[targetSlot(def, period)];
  // The target column only appears once someone has set a target.
  const hasTargets = showTargetSetting && defs.some((d) => (targetFor(d) ?? 0) > 0);
  // A count column only when a shown job row will actually get a $ total.
  const hasCount = canSeeMoney && defs.some((d) => d.jobStage && jobValues.includes(d.key));
  const [ref, { density, showTarget, cols }] = useLayout(hasTargets, preview, showChange, hasCount);

  // Rows keep the Edit KPIs order inside each group.
  const groups = KPI_GROUPS.map((g, i) => ({
    title: g.title,
    defs: defs.filter((d) => groupOf(d.key) === i),
  })).filter((g) => g.defs.length > 0);
  const ungrouped = defs.filter((d) => groupOf(d.key) >= KPI_GROUPS.length);
  if (ungrouped.length) groups.push({ title: "Other", defs: ungrouped });

  const sources = Array.from(new Set(defs.map((d) => (d.requiresXero ? "Xero" : "Morada"))));

  return (
    <div ref={ref} className="flex flex-col px-4 pb-2 pt-1" data-testid="kpi-list" data-density={density}>
      {density !== "compact" && (
        <div
          className="grid h-7 items-center gap-x-3 border-b border-bp-border px-2 text-[11px] text-bp-muted"
          style={{ gridTemplateColumns: cols }}
        >
          <span>KPI</span>
          {hasCount && <span className="text-right">Jobs</span>}
          <span className="text-right">{words.now}</span>
          {density === "wide" && <span className="whitespace-nowrap text-right">{lastYearColumnLabel(period)}</span>}
          {showChange && <span className="text-right">Change</span>}
          {showTarget && <span className="text-right">% of target</span>}
        </div>
      )}

      <div>
        {groups.map((g, i) => (
          <section
            key={g.title}
            className={i === 0 ? (density === "compact" ? "pt-1" : "pt-3") : "pt-4"}
            data-testid={`kpi-list-group-${g.title.toLowerCase().replace(/\s+/g, "-")}`}
          >
            <h4 className="mb-1.5 px-2 text-[11px] font-medium uppercase leading-none tracking-[0.06em] text-bp-muted">
              {g.title}
            </h4>
            <div className="[&>*:not(:last-child)]:border-b [&>*]:border-bp-border/70">
              {g.defs.map((def) => (
                <Row
                  key={def.key}
                  def={def}
                  label={listLabel(def, keys)}
                  period={period}
                  canSee={canSee(def.key)}
                  xeroConnected={xeroConnected}
                  cash={cash}
                  target={targetFor(def)}
                  density={density}
                  showTarget={showTarget}
                  showChange={showChange}
                  showValue={jobValues.includes(def.key)}
                  hasCount={hasCount}
                  cols={cols}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="mt-2 flex items-center justify-between gap-3 border-t border-bp-border px-2 pt-2 text-[11px] text-bp-muted">
        <span className="truncate" data-testid="kpi-list-source">
          {words.now} · {sources.join(" + ")}
        </span>
        {onEditKpis && (
          <button
            type="button"
            onClick={onEditKpis}
            className="shrink-0 text-primary hover:underline"
            data-testid="kpi-list-edit"
          >
            Edit KPIs →
          </button>
        )}
      </div>
    </div>
  );
}
