import { useMemo, useState, useEffect, useRef } from "react";
import { useGstBasis, pickBasis } from "./gstBasis";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { GripVertical, Lock, RefreshCw, ChevronDown, AlertCircle, ArrowUp, ArrowDown, Minus } from "lucide-react";
import { LineChart, Line, ResponsiveContainer, YAxis } from "recharts";
import { Skeleton } from "@/components/ui/skeleton";
import { WidgetEmpty } from "@/components/ui/WidgetEmpty";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { WidgetProps } from "@/types/widgets";
import { usePermission, useBudgetAccess } from "@/hooks/use-permission";
import { cn } from "@/lib/utils";
import {
  KPI_DEFINITIONS,
  KPI_KEY_ORDER,
  DEFAULT_SELECTED_KPIS,
  ACCENT_VAR,
  formatKPIValue,
  type KPIKey,
  type KPIPeriod,
  type KPIDefinition,
} from "./kpiDefinitions";
import { getPeriodLabel } from "./kpiPeriod";
import { BusinessKPIsList, readTargets, targetSlot, type KpiTargets } from "./BusinessKPIsList";
import { Input } from "@/components/ui/input";

type CashBalanceType = "statement" | "xero";

interface CashAccount {
  id: string;
  name: string;
  statementBalance: number;
  xeroBalance: number;
}

interface CashKpiResponse {
  accounts?: CashAccount[];
  totalStatement?: number;
  totalXero?: number;
  error?: string;
}

interface CashConfig {
  accountIds: string[];
  balanceType: CashBalanceType;
}

function readCashConfig(config: Record<string, any>): CashConfig {
  const raw = (config?.cashXero ?? {}) as Partial<CashConfig>;
  const accountIds = Array.isArray(raw.accountIds)
    ? raw.accountIds.filter((s): s is string => typeof s === "string")
    : [];
  // Default is the reconciled Xero balance (Jed, 2026-10-23); the statement
  // balance is only used when a widget explicitly chose it.
  const balanceType: CashBalanceType =
    raw.balanceType === "statement" ? "statement" : "xero";
  return { accountIds, balanceType };
}

function useXeroStatus() {
  return useQuery<{ connected: boolean }>({
    queryKey: ["/api/xero/status"],
    staleTime: 60_000,
  });
}

function SortableKPIRow({
  kpiKey,
  checked,
  onToggle,
  xeroConnected,
  cashConfigSlot,
  targetSlot,
}: {
  kpiKey: KPIKey;
  checked: boolean;
  onToggle: (next: boolean) => void;
  xeroConnected: boolean;
  cashConfigSlot?: React.ReactNode;
  targetSlot?: React.ReactNode;
}) {
  const def = KPI_DEFINITIONS[kpiKey];
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: kpiKey,
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };
  const accentColor = `hsl(var(${ACCENT_VAR[def.accent]}))`;
  const xeroGated = !!def.requiresXero && !xeroConnected;
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "rounded-md border border-bp-border bg-bp-card",
        xeroGated && "opacity-70",
      )}
      data-testid={`kpi-edit-row-${kpiKey}`}
    >
      <div className="flex items-center gap-2 px-2 py-1.5">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab text-bp-muted hover-elevate rounded p-0.5"
          data-testid={`kpi-drag-${kpiKey}`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <Checkbox
          checked={checked}
          onCheckedChange={(v) => onToggle(!!v)}
          data-testid={`kpi-check-${kpiKey}`}
        />
        <span
          className="h-2.5 w-2.5 rounded-full shrink-0"
          style={{ backgroundColor: accentColor }}
          aria-hidden
        />
        <div className="flex-1 min-w-0 flex items-baseline gap-1.5">
          <span className="text-sm truncate">{def.label}</span>
          {def.labelDetail && (
            <span className="text-[10px] text-bp-muted uppercase tracking-wide shrink-0">
              {def.labelDetail}
            </span>
          )}
        </div>
        {xeroGated && (
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="inline-flex items-center gap-1 text-[10px] text-bp-amber">
              <AlertCircle className="h-2.5 w-2.5" />
              Requires Xero
            </span>
            <Link
              href="/settings?tab=integrations"
              className="text-[10px] underline text-bp-card-foreground hover:text-primary"
              data-testid={`kpi-connect-xero-${kpiKey}`}
            >
              Connect
            </Link>
          </div>
        )}
        {def.financialGated && !xeroGated && (
          <span className="inline-flex items-center gap-1 text-[10px] text-bp-amber shrink-0">
            <Lock className="h-2.5 w-2.5" />
            Financial
          </span>
        )}
        {targetSlot}
      </div>
      {cashConfigSlot}
    </div>
  );
}

function CashConfigPanel({
  cashConfig,
  onChange,
  xeroConnected,
}: {
  cashConfig: CashConfig;
  onChange: (next: CashConfig) => void;
  xeroConnected: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { data, isLoading, isError } = useQuery<CashKpiResponse>({
    queryKey: ["/api/kpis/cash-xero"],
    queryFn: async () => {
      const r = await fetch("/api/kpis/cash-xero", { credentials: "include" });
      if (!r.ok) {
        if (r.status === 503) return { error: "xero_unavailable" };
        throw new Error(`Failed (${r.status})`);
      }
      return r.json();
    },
    enabled: open && xeroConnected,
    staleTime: 60_000,
  });

  if (!xeroConnected) return null;

  const accounts = data?.accounts ?? [];
  const selected = new Set(cashConfig.accountIds);

  const toggleAccount = (id: string, on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    onChange({ ...cashConfig, accountIds: Array.from(next) });
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="w-full flex items-center justify-between gap-2 px-2 py-1.5 border-t border-bp-border text-[11px] text-bp-muted hover-elevate"
          data-testid="kpi-cash-config-toggle"
        >
          <span>Configure accounts &amp; balance type</span>
          <ChevronDown
            className={cn("h-3 w-3 transition-transform", open && "rotate-180")}
          />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="px-2 pb-2 pt-1 flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wide text-bp-muted">
              Bank accounts
            </span>
            {isLoading && <Skeleton className="h-12 w-full bg-bp-subtle" />}
            {isError && (
              <span className="text-[11px] text-bp-muted">
                Couldn't load accounts.
              </span>
            )}
            {!isLoading && !isError && data?.error === "xero_unavailable" && (
              <span className="text-[11px] text-bp-muted">Xero unavailable.</span>
            )}
            {!isLoading && !isError && accounts.length === 0 && !data?.error && (
              <span className="text-[11px] text-bp-muted">
                No bank accounts found in Xero.
              </span>
            )}
            <div className="flex flex-col gap-1">
              {accounts.map((a) => {
                const balance = cashConfig.balanceType === "xero"
                  ? a.xeroBalance
                  : a.statementBalance;
                return (
                  <label
                    key={a.id}
                    className="flex items-center gap-2 text-xs px-1.5 py-1 rounded hover-elevate"
                    data-testid={`kpi-cash-account-${a.id}`}
                  >
                    <Checkbox
                      checked={selected.has(a.id)}
                      onCheckedChange={(v) => toggleAccount(a.id, !!v)}
                    />
                    <span className="flex-1 truncate">{a.name}</span>
                    <span className="text-bp-muted tabular-nums">
                      {formatKPIValue(balance, "currency")}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[10px] uppercase tracking-wide text-bp-muted">
              Balance type
            </span>
            <RadioGroup
              value={cashConfig.balanceType}
              onValueChange={(v) =>
                onChange({ ...cashConfig, balanceType: v as CashBalanceType })
              }
              className="flex flex-col gap-1"
            >
              <label className="flex items-center gap-2 text-xs">
                <RadioGroupItem value="statement" data-testid="kpi-cash-radio-statement" />
                Statement balance
              </label>
              <label className="flex items-center gap-2 text-xs">
                <RadioGroupItem value="xero" data-testid="kpi-cash-radio-xero" />
                Xero balance
              </label>
            </RadioGroup>
            <p className="text-[10px] text-bp-muted leading-snug">
              Xero balance includes unreconciled transactions; statement balance
              matches the bank.
            </p>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

interface KPIResponse {
  value?: number | null;
  /** Money KPIs answer in both GST bases; the dashboard switch picks one. */
  valueEx?: number | null;
  valueInc?: number | null;
  previousValue?: number | null;
  trend?: Array<{ month: string; variance?: number; value?: number }>;
  totalStatement?: number | null;
  totalXero?: number | null;
  accounts?: CashAccount[];
  error?: string;
}

function KPITrendIndicator({
  current,
  previous,
  format,
  positiveIsGood = true,
}: {
  current: number | null | undefined;
  previous: number | null | undefined;
  format: "number" | "currency" | "percent";
  positiveIsGood?: boolean;
}) {
  if (current == null || previous == null || !Number.isFinite(current) || !Number.isFinite(previous)) {
    return null;
  }
  const delta = current - previous;
  if (Math.abs(delta) < 0.0001) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] text-bp-muted" data-testid="kpi-trend-flat">
        <Minus className="h-2.5 w-2.5" /> 0%
      </span>
    );
  }
  const up = delta > 0;
  const good = up === positiveIsGood;
  let pct: string;
  if (format === "percent") {
    pct = `${up ? "+" : ""}${delta.toFixed(1)}pp`;
  } else if (Math.abs(previous) < 0.0001) {
    pct = up ? "+∞" : "-∞";
  } else {
    const ratio = (delta / Math.abs(previous)) * 100;
    pct = `${ratio > 0 ? "+" : ""}${ratio.toFixed(1)}%`;
  }
  const Icon = up ? ArrowUp : ArrowDown;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 text-[10px] font-medium",
        good ? "text-bp-green" : "text-bp-coral",
      )}
      data-testid={up ? "kpi-trend-up" : "kpi-trend-down"}
    >
      <Icon className="h-2.5 w-2.5" /> {pct}
    </span>
  );
}

function KPISparkline({
  data,
  positiveIsGood = true,
}: {
  data: Array<{ value: number }>;
  positiveIsGood?: boolean;
}) {
  if (!data || data.length < 2) return null;
  const last = data[data.length - 1].value;
  const first = data[0].value;
  const trendingUp = last >= first;
  const good = trendingUp === positiveIsGood;
  const color = good ? "hsl(var(--bp-green))" : "hsl(var(--bp-coral))";
  return (
    <div className="h-6 w-full mt-1" data-testid="kpi-sparkline">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 1, right: 0, bottom: 1, left: 0 }}>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <Line
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function XeroUnavailableValue({ onRetry }: { onRetry: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-bp-muted font-normal">
      Xero unavailable
      <button
        type="button"
        onClick={onRetry}
        className="rounded p-0.5 hover-elevate text-bp-muted"
        aria-label="Retry"
        data-testid="kpi-xero-retry"
      >
        <RefreshCw className="h-3 w-3" />
      </button>
    </span>
  );
}

/** Optional target for one KPI, for the current period (List view's bar). */
function TargetInput({
  kpiKey,
  period,
  targets,
  onChange,
}: {
  kpiKey: KPIKey;
  period: KPIPeriod;
  targets: KpiTargets;
  onChange: (next: KpiTargets) => void;
}) {
  const def = KPI_DEFINITIONS[kpiKey];
  const slot = targetSlot(def, period);
  const current = targets[kpiKey]?.[slot];
  const unit = def.format === "currency" ? "$" : def.format === "percent" ? "%" : "#";
  const when = slot === "all" ? "" : slot === "month" ? " / month" : slot === "quarter" ? " / qtr" : " / FY";
  return (
    <label className="flex shrink-0 items-center gap-1 text-[10px] text-bp-muted" title={`Target${when}`}>
      Target{when}
      <span className="relative">
        <span className="pointer-events-none absolute left-1.5 top-1/2 -translate-y-1/2 text-[10px]">{unit}</span>
        <Input
          type="number"
          inputMode="decimal"
          min={0}
          value={current ?? ""}
          onChange={(e) => {
            const raw = e.target.value;
            const n = raw === "" ? undefined : Number(raw);
            const forKey = { ...(targets[kpiKey] ?? {}) };
            if (n === undefined || !Number.isFinite(n) || n <= 0) delete forKey[slot];
            else forKey[slot] = n;
            onChange({ ...targets, [kpiKey]: forKey });
          }}
          className="h-6 w-20 pl-4 pr-1 text-[11px]"
          data-testid={`kpi-target-${kpiKey}`}
        />
      </span>
    </label>
  );
}

function KPICell({
  def,
  period,
  hasFinancialAccess,
  xeroConnected,
  cashConfig,
  className,
}: {
  def: KPIDefinition;
  period: KPIPeriod;
  hasFinancialAccess: boolean;
  xeroConnected: boolean;
  cashConfig: CashConfig;
  className?: string;
}) {
  const gated = def.financialGated && !hasFinancialAccess;
  const xeroGated = !!def.requiresXero && !xeroConnected;
  const isCash = def.key === "cash_xero";

  const cashIdsParam = isCash && cashConfig.accountIds.length > 0
    ? cashConfig.accountIds.slice().sort().join(",")
    : "";
  const url = isCash
    ? `${def.endpoint}${cashIdsParam ? `?accountIds=${encodeURIComponent(cashIdsParam)}` : ""}`
    : def.periodFilter
    ? `${def.endpoint}?period=${period}`
    : def.endpoint;
  const queryKey = isCash
    ? [def.endpoint, cashIdsParam]
    : def.periodFilter
    ? [def.endpoint, period]
    : [def.endpoint];

  const query = useQuery<KPIResponse>({
    queryKey,
    queryFn: async () => {
      const r = await fetch(url, { credentials: "include" });
      if (!r.ok) {
        if (r.status === 503) {
          const body: unknown = await r.json().catch(() => null);
          if (
            body !== null &&
            typeof body === "object" &&
            "error" in body &&
            (body as { error?: unknown }).error === "xero_unavailable"
          ) {
            return { error: "xero_unavailable", value: null };
          }
        }
        throw new Error(`Failed to load (${r.status})`);
      }
      return r.json();
    },
    enabled: !gated && !xeroGated,
    retry: 1,
    staleTime: 60_000,
  });

  const { data, isLoading, isError, refetch } = query;
  const { basis } = useGstBasis();
  const kpiValue = pickBasis(basis, data?.valueEx, data?.valueInc, data?.value ?? null);

  const accentColor = `hsl(var(${ACCENT_VAR[def.accent]}))`;
  const xeroUnavailable = data?.error === "xero_unavailable" || xeroGated;

  // Cash-specific computed values.
  const cashAccounts = isCash ? data?.accounts ?? [] : [];
  const cashValue = isCash
    ? cashConfig.balanceType === "xero"
      ? data?.totalXero ?? null
      : data?.totalStatement ?? null
    : null;
  const cashUnreconciledTotal = isCash
    ? cashAccounts.reduce(
        (s, a) => s + Math.abs((a.xeroBalance ?? 0) - (a.statementBalance ?? 0)),
        0,
      )
    : 0;
  const cashHasUnreconciled = isCash && cashUnreconciledTotal > 0.005;

  const renderValue = () => {
    if (gated) return <span className="text-bp-muted">—</span>;
    if (xeroGated) {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs text-bp-muted font-normal">
          <Link
            href="/settings?tab=integrations"
            className="underline"
            data-testid={`kpi-cell-connect-${def.key}`}
          >
            Connect Xero
          </Link>
        </span>
      );
    }
    if (isLoading) return <Skeleton className="h-6 w-20 bg-bp-subtle" />;
    if (xeroUnavailable) {
      return <XeroUnavailableValue onRetry={() => refetch()} />;
    }
    if (isError) return <span className="text-bp-muted">—</span>;
    const v = isCash ? cashValue : kpiValue;
    return formatKPIValue(v, def.format);
  };

  // Trend / sparkline derivation
  const positiveIsGood =
    def.key !== "overdue_tasks" &&
    def.key !== "outstanding_buildpro" &&
    def.key !== "outstanding_xero" &&
    def.key !== "variations_pending";

  const trendPoints: Array<{ value: number }> = !gated && !xeroGated && data?.trend
    ? data.trend
        .map((t) => {
          const raw = t.value ?? t.variance;
          return typeof raw === "number" && Number.isFinite(raw) ? { value: raw } : null;
        })
        .filter((p): p is { value: number } => p !== null)
    : [];

  const currentVal = isCash ? cashValue : kpiValue;
  const previousVal =
    data?.previousValue ??
    (trendPoints.length >= 2 ? trendPoints[trendPoints.length - 2].value : null);

  // The tiles never showed this: no endpoint sent previousValue until the
  // List view needed it. Kept off so the tiles look exactly as before.
  const TILE_TREND = false;
  const showTrendIndicator =
    TILE_TREND &&
    !!def.periodFilter &&
    !gated &&
    !xeroGated &&
    !xeroUnavailable &&
    !isLoading &&
    !isError &&
    currentVal != null &&
    previousVal != null;

  const showSparkline =
    !!def.showTrend &&
    !gated &&
    !xeroGated &&
    !xeroUnavailable &&
    !isLoading &&
    trendPoints.length >= 2;

  return (
    <div
      className={cn("relative px-5 py-4 flex flex-col gap-1.5 min-h-[96px] bg-bp-card", className)}
      data-testid={`kpi-${def.key}`}
    >
      <div
        className="absolute left-0 top-0 bottom-0 w-[3px]"
        style={{ backgroundColor: accentColor }}
        aria-hidden
      />
      <div className="flex items-baseline justify-between gap-2 text-bp-muted">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
          <span className="text-[11px] font-medium uppercase tracking-wide text-bp-muted">
            {def.label}
          </span>
        </div>
        {gated && <Lock className="h-3 w-3 text-bp-amber shrink-0" />}
        {isCash && cashHasUnreconciled && !xeroUnavailable && !isLoading && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className="inline-flex items-center text-bp-amber cursor-help"
                data-testid="kpi-cash-unreconciled"
              >
                <AlertCircle className="h-3 w-3" />
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="text-xs">
              {formatKPIValue(cashUnreconciledTotal, "currency")} unreconciled
              between statement and Xero balances.
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2">
        <div
          className="text-[28px] font-semibold leading-none tracking-tight tabular-nums text-bp-card-foreground"
          data-testid={`kpi-value-${def.key}`}
        >
          {renderValue()}
        </div>
        {showTrendIndicator && (
          <KPITrendIndicator
            current={currentVal}
            previous={previousVal}
            format={def.format}
            positiveIsGood={positiveIsGood}
          />
        )}
      </div>
      {showSparkline && <KPISparkline data={trendPoints} positiveIsGood={positiveIsGood} />}
      {isCash && !xeroUnavailable && !isLoading && cashAccounts.length > 0 && (
        <div className="text-[11px] text-bp-muted mt-auto">
          {cashAccounts.length} {cashAccounts.length === 1 ? "account" : "accounts"} ·{" "}
          {cashConfig.balanceType === "xero" ? "Xero" : "Statement"}
        </div>
      )}
      {/* Period and source ("Morada" / "Xero") share the small line under the
          number, so the numbers line up across the row. */}
      {!isCash && !gated && !xeroGated && (def.periodFilter || def.labelDetail) && (
        <div className="text-[11px] text-bp-muted mt-auto">
          {[def.periodFilter ? getPeriodLabel(period) : null, def.labelDetail ? `From ${def.labelDetail}` : null]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
    </div>
  );
}

export default function BusinessKPIsWidget({ widget, onUpdate, isConfiguring, onCloseConfig }: WidgetProps) {
  // The same checks the KPI endpoints make. The tiles used to unlock on ANY
  // financial key (useFinancialPermission), so a role with, say, Budget
  // actuals but not Financial dashboard saw an unlocked tile that 403'd.
  const canFinancialDashboard = usePermission("dashboard.financial", "view");
  const budgetFull = useBudgetAccess() === "full";
  const canSee = (key: KPIKey) => (key === "avg_margin" ? budgetFull : canFinancialDashboard);
  const { data: xeroStatus } = useXeroStatus();
  const xeroConnected = !!xeroStatus?.connected;

  const config = widget.config || {};
  const period = (config.period as KPIPeriod) || "month";
  const cashConfig = useMemo(() => readCashConfig(config), [config]);
  const selectedKeys: KPIKey[] = useMemo(() => {
    const fromConfig = Array.isArray(config.selectedKpis) ? (config.selectedKpis as KPIKey[]) : null;
    const valid = (fromConfig || []).filter((k): k is KPIKey => k in KPI_DEFINITIONS);
    return valid.length > 0 ? valid : DEFAULT_SELECTED_KPIS;
  }, [config.selectedKpis]);

  const [editOpen, setEditOpen] = useState(false);
  const [editKeys, setEditKeys] = useState<KPIKey[]>(selectedKeys);
  const [editCashConfig, setEditCashConfig] = useState<CashConfig>(cashConfig);
  const view: "tiles" | "list" = config.view === "list" ? "list" : "tiles";
  const targets = useMemo(() => readTargets(config), [config]);
  const [editTargets, setEditTargets] = useState<KpiTargets>(targets);

  // Copy the saved settings into the editor ONCE, as it opens. This used to be
  // an effect on [editOpen, selectedKeys, cashConfig]; a widget with no saved
  // config rebuilds `config` (and so cashConfig) every render, so the effect
  // set state on every render and React aborted with "Maximum update depth
  // exceeded" — the page crashed and Edit KPIs never opened.
  const openEditor = () => {
    setEditKeys(selectedKeys);
    setEditCashConfig(cashConfig);
    setEditTargets(targets);
    setEditOpen(true);
  };

  // Unset = "auto": tiles share the width and the last row stretches, so 6
  // tiles never leave a half-empty row (the old default was a fixed 4).
  const columnsRaw = config.columns;
  const columns: "auto" | 1 | 2 | 3 | 4 = ([1, 2, 3, 4].includes(columnsRaw)
    ? columnsRaw
    : "auto") as "auto" | 1 | 2 | 3 | 4;

  useEffect(() => {
    if (isConfiguring) openEditor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConfiguring]);

  const handleEditOpenChange = (open: boolean) => {
    setEditOpen(open);
    if (!open && isConfiguring) {
      onCloseConfig?.();
    }
  };

  const saveSelection = () => {
    const ordered = editKeys.length > 0 ? editKeys : DEFAULT_SELECTED_KPIS;
    onUpdate?.({
      ...widget,
      config: {
        ...config,
        selectedKpis: ordered,
        cashXero: editCashConfig,
        kpiTargets: editTargets,
      },
    });
    handleEditOpenChange(false);
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const toggleKey = (key: KPIKey, checked: boolean) => {
    setEditKeys((prev) => {
      if (checked) {
        if (prev.includes(key)) return prev;
        return [...prev, key];
      }
      return prev.filter((k) => k !== key);
    });
  };

  const editorOrder: KPIKey[] = useMemo(() => {
    const remaining = KPI_KEY_ORDER.filter((k) => !editKeys.includes(k));
    return [...editKeys, ...remaining];
  }, [editKeys]);

  const gridColsClass: Record<2 | 3 | 4, string> = {
    2: "grid-cols-2",
    3: "grid-cols-3",
    4: "grid-cols-4",
  };
  const gridDividerClass: Record<2 | 3 | 4, string> = {
    2: "[&>*:not(:nth-child(2n+1))]:border-l [&>*]:border-bp-border",
    3: "[&>*:not(:nth-child(3n+1))]:border-l [&>*]:border-bp-border",
    4: "[&>*:not(:nth-child(4n+1))]:border-l [&>*]:border-bp-border",
  };
  const oneColScroll = columns === 1 && selectedKeys.length > 6;

  // Auto: as many tiles across as fit at ~170px each, then the same number on
  // every row (6 tiles → 6, 3+3 or 2+2+2 — never 5 + a lonely 1).
  const autoRef = useRef<HTMLDivElement>(null);
  const [autoWidth, setAutoWidth] = useState(0);
  useEffect(() => {
    const el = autoRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setAutoWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [columns]);
  const autoPerRow = (() => {
    const n = Math.max(1, selectedKeys.length);
    const fit = Math.max(1, Math.floor((autoWidth || 1200) / 170));
    const rows = Math.ceil(n / fit);
    return Math.ceil(n / rows);
  })();

  const renderCells = () =>
    selectedKeys.map((key) => {
      const def = KPI_DEFINITIONS[key];
      if (!def) return null;
      return (
        <KPICell
          key={key}
          def={def}
          period={period}
          hasFinancialAccess={canSee(key)}
          xeroConnected={xeroConnected}
          cashConfig={cashConfig}
        />
      );
    });

  return (
    <div className="flex h-full flex-col" data-testid="business-kpis-widget">
      {selectedKeys.length === 0 ? (
        <WidgetEmpty
          title="No KPIs selected"
          message="Open the menu and choose Edit KPIs to add metrics."
        />
      ) : view === "list" ? (
        <BusinessKPIsList
          keys={selectedKeys}
          period={period}
          canSee={canSee}
          xeroConnected={xeroConnected}
          cash={cashConfig}
          targets={targets}
          onEditKpis={onUpdate ? openEditor : undefined}
        />
      ) : columns === 1 ? (
        <div
          className={cn(
            "flex-1",
            oneColScroll && "max-h-[400px] overflow-y-auto",
          )}
        >
          <div className="flex flex-col [&>*:not(:last-child)]:border-b [&>*]:border-bp-border">
            {renderCells()}
          </div>
        </div>
      ) : columns === "auto" ? (
        <div className="flex-1" ref={autoRef}>
          <div
            className="grid content-start"
            style={{ gridTemplateColumns: `repeat(${autoPerRow}, minmax(0, 1fr))` }}
          >
            {selectedKeys.map((key, i) => {
              const def = KPI_DEFINITIONS[key];
              if (!def) return null;
              return (
                <KPICell
                  key={key}
                  def={def}
                  period={period}
                  hasFinancialAccess={canSee(key)}
                  xeroConnected={xeroConnected}
                  cashConfig={cashConfig}
                  className={cn(
                    "border-bp-border",
                    i % autoPerRow !== 0 && "border-l",
                    i >= autoPerRow && "border-t",
                  )}
                />
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex-1">
          <div
            className={cn(
              "grid content-start",
              gridColsClass[columns],
              gridDividerClass[columns],
            )}
          >
            {renderCells()}
          </div>
        </div>
      )}

      <Dialog open={editOpen} onOpenChange={handleEditOpenChange}>
        <DialogContent className="max-w-lg" data-testid="kpi-edit-dialog">
          <DialogHeader>
            <DialogTitle>Edit KPIs</DialogTitle>
            <p className="text-xs text-bp-muted">
              Tick and drag to choose the KPIs. Targets are optional and show as a bar in List
              view; money targets are compared with the figure as shown (ex or inc GST).
            </p>
          </DialogHeader>
          <ScrollArea className="max-h-[420px] pr-2">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={(e) => {
                const { active, over } = e;
                if (!over || active.id === over.id) return;
                const oldIndex = editorOrder.indexOf(active.id as KPIKey);
                const newIndex = editorOrder.indexOf(over.id as KPIKey);
                if (oldIndex < 0 || newIndex < 0) return;
                const reordered = arrayMove(editorOrder, oldIndex, newIndex);
                setEditKeys(reordered.filter((k) => editKeys.includes(k)));
              }}
            >
              <SortableContext items={editorOrder} strategy={verticalListSortingStrategy}>
                <div className="flex flex-col gap-1.5">
                  {editorOrder.map((key) => {
                    const isCashRow = key === "cash_xero";
                    const showCashConfig =
                      isCashRow && editKeys.includes("cash_xero") && xeroConnected;
                    return (
                      <SortableKPIRow
                        key={key}
                        kpiKey={key}
                        checked={editKeys.includes(key)}
                        onToggle={(v) => toggleKey(key, v)}
                        xeroConnected={xeroConnected}
                        targetSlot={
                          editKeys.includes(key) ? (
                            <TargetInput
                              kpiKey={key}
                              period={period}
                              targets={editTargets}
                              onChange={setEditTargets}
                            />
                          ) : null
                        }
                        cashConfigSlot={
                          showCashConfig ? (
                            <CashConfigPanel
                              cashConfig={editCashConfig}
                              onChange={setEditCashConfig}
                              xeroConnected={xeroConnected}
                            />
                          ) : null
                        }
                      />
                    );
                  })}
                </div>
              </SortableContext>
            </DndContext>
          </ScrollArea>
          <DialogFooter>
            <Button variant="outline" onClick={() => handleEditOpenChange(false)} data-testid="kpi-edit-cancel">
              Cancel
            </Button>
            <Button onClick={saveSelection} data-testid="kpi-edit-save">
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
