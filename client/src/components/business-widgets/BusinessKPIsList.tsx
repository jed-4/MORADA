/**
 * Business KPIs — List view (Figma GNyHL1xZ3M92lmyg7iipPt, frames 22:353,
 * 26:353, 25:965, 25:764). One row per selected KPI, grouped, with this
 * period, last period, a change chip and an optional target bar.
 *
 * Reads the same /api/kpis/* endpoints as the tiles, so the figures match.
 * Every endpoint is asked with ?period= so the comparison follows M/Q/FY;
 * endpoints that only know "now" ignore it and send no previousValue, and
 * the row shows "—" for last period rather than inventing one.
 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "wouter";
import { ArrowRight, Lock } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { useGstBasis, pickBasis } from "./gstBasis";
import {
  KPI_DEFINITIONS,
  ACCENT_VAR,
  formatKPIValue,
  type KPIKey,
  type KPIPeriod,
  type KPIDefinition,
} from "./kpiDefinitions";

export interface KpiListCashConfig {
  accountIds: string[];
  balanceType: "statement" | "xero";
}

/** Saved in the widget's config as `kpiTargets`. "all" = KPIs that don't follow the period. */
export type KpiTargetPeriod = KPIPeriod | "all";
export type KpiTargets = Partial<Record<KPIKey, Partial<Record<KpiTargetPeriod, number>>>>;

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
const UP_IS_BAD = new Set<KPIKey>([
  "outstanding_buildpro",
  "outstanding_xero",
  "overdue_tasks",
  "variations_pending",
]);

const GROUPS: { title: string; keys: KPIKey[] }[] = [
  { title: "Jobs", keys: ["in_construction", "pre_construction", "pipeline_value"] },
  {
    title: "Money",
    keys: [
      "revenue_buildpro",
      "revenue_xero",
      "outstanding_buildpro",
      "outstanding_xero",
      "cash_xero",
      "variations_approved",
      "avg_margin",
    ],
  },
  { title: "Needs attention", keys: ["overdue_tasks", "variations_pending"] },
];

/** Where the row's "→" goes. None = no page for it in Morada. */
const KPI_HREF: Partial<Record<KPIKey, string>> = {
  in_construction: "/business/projects",
  pre_construction: "/business/projects",
  pipeline_value: "/business/projects",
  revenue_buildpro: "/client-invoices",
  outstanding_buildpro: "/client-invoices",
  variations_approved: "/variations",
  variations_pending: "/variations",
  overdue_tasks: "/tasks",
};

const PERIOD_WORDS: Record<KPIPeriod, { now: string; last: string; short: string }> = {
  month: { now: "This month", last: "Last month", short: "Month" },
  quarter: { now: "This quarter", last: "Last quarter", short: "Quarter" },
  year: { now: "This FY", last: "Last FY", short: "FY" },
};

// ---- Data ----------------------------------------------------------------

interface KpiResponse {
  value?: number | null;
  valueEx?: number | null;
  valueInc?: number | null;
  previousValue?: number | null;
  previousValueEx?: number | null;
  previousValueInc?: number | null;
  totalStatement?: number | null;
  totalXero?: number | null;
  error?: string;
}

type RowState =
  | { kind: "loading" }
  | { kind: "locked" }
  | { kind: "connect_xero" }
  | { kind: "xero_down" }
  | { kind: "error"; retry: () => void }
  | { kind: "no_data"; hint: string; href?: string }
  | { kind: "ok"; current: number; previous: number | null };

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
  // A pipeline of $0 means the leads carry no budgets, not that it's worth nothing.
  if (def.key === "pipeline_value" && current === 0) {
    return { kind: "no_data", hint: "Add deal values", href: "/business/projects" };
  }
  return { kind: "ok", current, previous: previous != null && Number.isFinite(previous) ? previous : null };
}

// ---- Layout --------------------------------------------------------------

type Density = "wide" | "normal" | "compact";

// Widths at which every column fits with the name still whole (name ≥ 160px).
const MIN_WIDE = { target: 720, none: 580 };
const MIN_NORMAL = { target: 490, none: 390 };

interface Layout {
  density: Density;
  /** Whether the "% of target" column fits. */
  showTarget: boolean;
  /** Tailwind grid-cols class for the header and every row. */
  cols: string;
}

function useLayout(hasTargets: boolean): [React.RefObject<HTMLDivElement>, Layout] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const isPhone = useIsMobile();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  if (isPhone) {
    // A phone gets Normal at full width (Figma 25:764). The web shell can
    // leave a phone ~230px, so when Normal's fixed columns don't fit, the
    // columns shrink to their content and the target bar drops out, rather
    // than clipping the figures.
    if (hasTargets && width >= MIN_NORMAL.target) return [ref, { density: "normal", showTarget: true, cols: COLS.normal }];
    if (width === 0 || width >= MIN_NORMAL.none) return [ref, { density: "normal", showTarget: false, cols: COLS_NO_TARGET.normal }];
    return [ref, { density: "normal", showTarget: false, cols: PHONE_NARROW_COLS }];
  }
  const k = hasTargets ? "target" : "none";
  const density: Density = width === 0 || width >= MIN_WIDE[k] ? "wide" : width >= MIN_NORMAL[k] ? "normal" : "compact";
  return [ref, { density, showTarget: hasTargets, cols: (hasTargets ? COLS : COLS_NO_TARGET)[density] }];
}

// Column widths per density; the name column takes the rest.
const COLS: Record<Density, string> = {
  wide: "grid-cols-[minmax(160px,1fr)_96px_96px_80px_minmax(110px,180px)]",
  normal: "grid-cols-[minmax(160px,1fr)_88px_76px_minmax(90px,130px)]",
  compact: "grid-cols-[minmax(0,1fr)_auto]",
};
const COLS_NO_TARGET: Record<Density, string> = {
  wide: "grid-cols-[minmax(160px,1fr)_104px_104px_88px]",
  normal: "grid-cols-[minmax(160px,1fr)_96px_80px]",
  compact: "grid-cols-[minmax(0,1fr)_auto]",
};
// A phone narrower than Normal's fixed columns: the change chip sits under
// the value so the name keeps the room.
const PHONE_NARROW_COLS = "grid-cols-[minmax(0,1fr)_auto]";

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

interface Change {
  dir: "up" | "down" | "flat";
  good: boolean;
  text: string;
}

function changeFor(def: KPIDefinition, current: number, previous: number): Change {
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

function ChangeChip({ change }: { change: Change }) {
  if (change.dir === "flat") {
    return <span className="rounded px-1.5 py-0.5 text-[11px] font-medium text-bp-muted bg-bp-subtle">0</span>;
  }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
        change.good ? "bg-status-success/10 text-status-success" : "bg-status-danger/10 text-status-danger",
      )}
      data-good={change.good}
    >
      <span className="text-[8px] leading-none">{change.dir === "up" ? "▲" : "▼"}</span>
      {change.text}
    </span>
  );
}

function TargetCell({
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

function Row({
  def,
  period,
  canSee,
  xeroConnected,
  cash,
  target,
  density,
  showTarget,
  cols,
}: {
  def: KPIDefinition;
  period: KPIPeriod;
  canSee: boolean;
  xeroConnected: boolean;
  cash: KpiListCashConfig;
  target: number | undefined;
  density: Density;
  showTarget: boolean;
  cols: string;
}) {
  const [, navigate] = useLocation();
  const state = useKpiRow(def, period, canSee, xeroConnected, cash);
  const href = KPI_HREF[def.key];
  const label = def.labelDetail ? `${def.label} · ${def.labelDetail}` : def.label;
  const clickable = !!href && state.kind !== "loading";
  const stacked = cols === PHONE_NARROW_COLS;

  if (state.kind === "loading") {
    return (
      <div className={cn("grid items-center gap-3 px-2 py-3", cols)} data-testid={`kpi-list-row-${def.key}`} aria-busy>
        <div className="flex items-center gap-2">
          <span className="h-1.5 w-1.5 rounded-full bg-bp-border" />
          <Skeleton className="h-3 w-28 bg-bp-subtle" />
        </div>
        <Skeleton className="ml-auto h-3.5 w-12 bg-bp-subtle" />
        {density !== "compact" && !stacked && (
          <>
            {density === "wide" && <Skeleton className="ml-auto h-3 w-10 bg-bp-subtle" />}
            <Skeleton className="ml-2 h-4 w-10 rounded bg-bp-subtle" />
            {showTarget && <Skeleton className="h-1 w-full bg-bp-subtle" />}
          </>
        )}
      </div>
    );
  }

  // Value cell, and the reason when there's no number to show.
  let value: React.ReactNode;
  let note: React.ReactNode = null;
  switch (state.kind) {
    case "ok":
      value = formatKPIValue(state.current, def.format);
      break;
    case "locked":
      value = <span className="text-bp-muted">—</span>;
      note = (
        <span className="inline-flex items-center gap-1 text-[12px] text-bp-muted">
          <Lock className="h-3 w-3" /> No access
        </span>
      );
      break;
    case "connect_xero":
    case "xero_down":
      value = <span className="text-bp-muted">—</span>;
      note = (
        <Link
          href="/settings?tab=integrations"
          onClick={(e) => e.stopPropagation()}
          className="text-[12px] text-primary hover:underline"
          data-testid={`kpi-list-connect-${def.key}`}
        >
          {state.kind === "xero_down" ? "Reconnect Xero" : "Connect Xero"}
        </Link>
      );
      break;
    case "error":
      value = <span className="text-bp-muted">—</span>;
      note = (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            state.retry();
          }}
          className="text-[12px] text-primary hover:underline"
        >
          Couldn't load · Retry
        </button>
      );
      break;
    case "no_data":
      value = <span className="text-[13px] font-normal text-bp-muted">No data yet</span>;
      note = state.href ? (
        <Link
          href={state.href}
          onClick={(e) => e.stopPropagation()}
          className="text-[12px] text-primary hover:underline"
        >
          {state.hint} →
        </Link>
      ) : null;
      break;
  }

  const ok = state.kind === "ok" ? state : null;
  const change = ok && ok.previous != null ? changeFor(def, ok.current, ok.previous) : null;
  const dash = <span className="text-[12px] text-bp-muted">—</span>;

  return (
    <div
      role={clickable ? "link" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onClick={clickable ? () => navigate(href!) : undefined}
      onKeyDown={clickable ? (e) => e.key === "Enter" && navigate(href!) : undefined}
      className={cn(
        "group/row relative grid items-center gap-3 px-2 py-3",
        cols,
        clickable && "cursor-pointer hover:bg-bp-subtle",
      )}
      data-testid={`kpi-list-row-${def.key}`}
    >
      <div className="flex min-w-0 items-center gap-2">
        <Dot def={def} />
        {/* Narrow phones wrap the name onto two lines instead of eliding it. */}
        <span
          className={cn("text-[14px] text-bp-card-foreground", stacked ? "line-clamp-2 leading-snug" : "truncate")}
          title={label}
        >
          {label}
        </span>
      </div>

      <div
        className={cn(
          "flex justify-end whitespace-nowrap text-right",
          stacked ? "flex-col items-end gap-1" : "items-center gap-1.5",
        )}
      >
        <span className="text-[15px] font-semibold tabular-nums text-bp-card-foreground" data-testid={`kpi-list-value-${def.key}`}>
          {value}
        </span>
        {stacked && ok && change && (
          <span data-testid={`kpi-list-change-${def.key}`}>
            <ChangeChip change={change} />
          </span>
        )}
        {density === "compact" && change && change.dir !== "flat" && (
          <span className={cn("text-[9px]", change.good ? "text-status-success" : "text-status-danger")} aria-label={change.good ? "better" : "worse"}>
            {change.dir === "up" ? "▲" : "▼"}
          </span>
        )}
      </div>

      {density === "wide" && (
        <div className="whitespace-nowrap text-right text-[13px] tabular-nums text-bp-muted" data-testid={`kpi-list-prev-${def.key}`}>
          {ok ? (ok.previous != null ? formatKPIValue(ok.previous, def.format) : dash) : null}
        </div>
      )}

      {density !== "compact" && !stacked && (
        <div className="flex justify-start pl-2" data-testid={`kpi-list-change-${def.key}`}>
          {ok ? change ? <ChangeChip change={change} /> : dash : null}
        </div>
      )}

      {density !== "compact" && showTarget && (
        <div className="min-w-0">{ok ? <TargetCell def={def} current={ok.current} target={target} /> : null}</div>
      )}

      {/* The reason a figure is missing sits under the name, never as a $0. */}
      {note && <div className="col-span-full -mt-1.5 pl-3.5">{note}</div>}

      {clickable && density !== "compact" && (
        <ArrowRight className="pointer-events-none absolute -right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-bp-muted opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100" />
      )}
    </div>
  );
}

// ---- The list ------------------------------------------------------------

export function BusinessKPIsList({
  keys,
  period,
  canSee,
  xeroConnected,
  cash,
  targets,
  onEditKpis,
}: {
  keys: KPIKey[];
  period: KPIPeriod;
  canSee: (key: KPIKey) => boolean;
  xeroConnected: boolean;
  cash: KpiListCashConfig;
  targets: KpiTargets;
  onEditKpis?: () => void;
}) {
  const words = PERIOD_WORDS[period];
  const defs = keys.map((k) => KPI_DEFINITIONS[k]).filter(Boolean);
  const targetFor = (def: KPIDefinition) => targets[def.key]?.[targetSlot(def, period)];
  // The target column only appears once someone has set a target.
  const hasTargets = defs.some((d) => (targetFor(d) ?? 0) > 0);
  const [ref, { density, showTarget, cols }] = useLayout(hasTargets);

  // Rows keep the Edit KPIs order inside each group.
  const groups = GROUPS.map((g) => ({
    title: g.title,
    defs: defs.filter((d) => g.keys.includes(d.key)),
  })).filter((g) => g.defs.length > 0);
  const ungrouped = defs.filter((d) => !GROUPS.some((g) => g.keys.includes(d.key)));
  if (ungrouped.length) groups.push({ title: "Other", defs: ungrouped });

  const sources = Array.from(new Set(defs.map((d) => (d.requiresXero ? "Xero" : "Morada"))));

  return (
    <div ref={ref} className="flex h-full flex-col px-4 pb-3 pt-1" data-testid="kpi-list" data-density={density}>
      {density !== "compact" && (
        <div className={cn("grid items-end gap-3 border-b border-bp-border px-2 pb-2 text-[11px] text-bp-muted", cols)}>
          <span>KPI</span>
          <span className="text-right">{words.now}</span>
          {density === "wide" && <span className="text-right">{words.last}</span>}
          {cols !== PHONE_NARROW_COLS && <span className="pl-2">Change</span>}
          {showTarget && <span className="text-right">% of target</span>}
        </div>
      )}

      <div className="flex-1">
        {groups.map((g) => (
          <section key={g.title} className="pt-3" data-testid={`kpi-list-group-${g.title.toLowerCase().replace(/\s+/g, "-")}`}>
            <h4 className="px-2 pb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-bp-muted">{g.title}</h4>
            <div className="[&>*:not(:last-child)]:border-b [&>*]:border-bp-border/70">
              {g.defs.map((def) => (
                <Row
                  key={def.key}
                  def={def}
                  period={period}
                  canSee={canSee(def.key)}
                  xeroConnected={xeroConnected}
                  cash={cash}
                  target={targetFor(def)}
                  density={density}
                  showTarget={showTarget}
                  cols={cols}
                />
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 border-t border-bp-border px-2 pt-2.5 text-[11px] text-bp-muted">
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
