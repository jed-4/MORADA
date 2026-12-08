import { useMemo, useState, useEffect, useRef } from "react";
import { useGstBasis, pickBasis } from "./gstBasis";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Lock, RefreshCw, ChevronDown, AlertCircle } from "lucide-react";
import { LineChart, Line, ResponsiveContainer, YAxis } from "recharts";
import { Skeleton } from "@/components/ui/skeleton";
import { WidgetEmpty } from "@/components/ui/WidgetEmpty";
import type { WidgetProps } from "@/types/widgets";
import { usePermission } from "@/hooks/use-permission";
import { cn } from "@/lib/utils";
import {
  KPI_DEFINITIONS,
  ACCENT_VAR,
  formatKPIValue,
  type KPIKey,
  type KPIPeriod,
  type KPIDefinition,
} from "./kpiDefinitions";
import { getPeriodLabel } from "./kpiPeriod";
import { BusinessKPIsList, ChangeChip, TargetCell, changeFor, lastYearTooltip, targetSlot } from "./BusinessKPIsList";
import { kpiDefFor, readKpiSettings, writeKpiSettings, type KpiSettings } from "./kpiSettings";
import { EditKpisDialog } from "./EditKpisDialog";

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
  /** Also list each bank account's balance under the total. */
  showAccounts?: boolean;
}

function useXeroStatus() {
  return useQuery<{ connected: boolean }>({
    queryKey: ["/api/xero/status"],
    staleTime: 60_000,
  });
}

export function CashConfigPanel({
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
  previousValueEx?: number | null;
  previousValueInc?: number | null;
  previousFullValueEx?: number | null;
  previousFullValueInc?: number | null;
  previousFrom?: string;
  previousTo?: string;
  trend?: Array<{ month: string; variance?: number; value?: number }>;
  totalStatement?: number | null;
  totalXero?: number | null;
  accounts?: CashAccount[];
  /** Job-count KPIs: the jobs' total value (only for financial viewers). */
  totalEx?: number | null;
  totalInc?: number | null;
  error?: string;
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

function KPICell({
  def,
  period,
  hasFinancialAccess,
  xeroConnected,
  cashConfig,
  showChange,
  showValue = false,
  target,
  className,
}: {
  def: KPIDefinition;
  period: KPIPeriod;
  hasFinancialAccess: boolean;
  xeroConnected: boolean;
  cashConfig: CashConfig;
  /** Change chip against the same time last year (Edit KPIs → Show: Change). */
  showChange: boolean;
  /** Job count: also show the jobs' $ total beside it. */
  showValue?: boolean;
  /** Target for this period, when Show: Target bar is on; else undefined. */
  target: number | undefined;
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
    : // Always send the period, the same as the List view; snapshot KPIs ignore it.
      `${def.endpoint}?period=${period}`;
  const queryKey = isCash ? [def.endpoint, cashIdsParam] : [def.endpoint, period];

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
  const positiveIsGood = def.key !== "outstanding_buildpro" && def.key !== "outstanding_xero";

  const trendPoints: Array<{ value: number }> = !gated && !xeroGated && data?.trend
    ? data.trend
        .map((t) => {
          const raw = t.value ?? t.variance;
          return typeof raw === "number" && Number.isFinite(raw) ? { value: raw } : null;
        })
        .filter((p): p is { value: number } => p !== null)
    : [];

  const currentVal = isCash ? cashValue : kpiValue;
  const jobsTotal = pickBasis(basis, data?.totalEx, data?.totalInc, null);
  // "Count + $": the $ total is the big figure, the job count sits beside it.
  const withTotal = showValue && !isLoading && !isError && jobsTotal != null;
  const previousVal = pickBasis(basis, data?.previousValueEx, data?.previousValueInc, data?.previousValue ?? null);
  // Same chip and rules as the List view; only KPIs with history send a
  // previousValue, so snapshot tiles never get one.
  const ready = !gated && !xeroGated && !xeroUnavailable && !isLoading && !isError && currentVal != null;
  const change =
    showChange && ready && previousVal != null && Number.isFinite(previousVal)
      ? changeFor(def, currentVal!, previousVal)
      : null;
  // Hover the chip: what it's compared with, like for like.
  const changeTip =
    change && data
      ? [
          `vs ${formatKPIValue(previousVal!, def.format)}`,
          lastYearTooltip(period, def, data, pickBasis(basis, data.previousFullValueEx, data.previousFullValueInc, null)),
        ]
          .filter(Boolean)
          .join(" · ")
      : null;
  const showTargetBar = ready && !!target && target > 0;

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
          {withTotal ? formatKPIValue(jobsTotal, "currency") : renderValue()}
          {withTotal && (
            <span className="ml-2 text-[13px] font-normal tracking-normal text-bp-muted" data-testid={`kpi-count-${def.key}`}>
              {kpiValue} {kpiValue === 1 ? "job" : "jobs"}
            </span>
          )}
        </div>
        {change && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="cursor-help" data-testid={`kpi-change-${def.key}`}>
                <ChangeChip change={change} />
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" className="text-xs" data-testid={`kpi-change-tip-${def.key}`}>
              {changeTip}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
      {showTargetBar && <TargetCell def={def} current={currentVal!} target={target} />}
      {showSparkline && <KPISparkline data={trendPoints} positiveIsGood={positiveIsGood} />}
      {isCash && cashConfig.showAccounts && !xeroUnavailable && !isLoading && cashAccounts.length > 0 && (
        <ul className="mt-1 space-y-0.5" data-testid="kpi-cash-accounts">
          {cashAccounts.map((a) => (
            <li key={a.id} className="flex items-baseline justify-between gap-2 text-[12px]">
              <span className="truncate text-bp-muted" title={a.name}>
                {a.name}
              </span>
              <span className="shrink-0 tabular-nums text-bp-card-foreground">
                {formatKPIValue(cashConfig.balanceType === "xero" ? a.xeroBalance : a.statementBalance, "currency")}
              </span>
            </li>
          ))}
        </ul>
      )}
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

/** Permissions and connections the widget body needs. */
export interface KpiAccess {
  canSee: (key: KPIKey) => boolean;
  /** Financial dashboard: dollar figures such as a job count's total. */
  canSeeMoney: boolean;
  xeroConnected: boolean;
}

export function useKpiAccess(): KpiAccess {
  // The same checks the KPI endpoints make. The tiles used to unlock on ANY
  // financial key (useFinancialPermission), so a role with, say, Budget
  // actuals but not Financial dashboard saw an unlocked tile that 403'd.
  const canFinancialDashboard = usePermission("dashboard.financial", "view");
  const { data: xeroStatus } = useXeroStatus();
  return {
    // Ungated KPIs (job counts) are for everyone; was every key behind the
    // financial permission, so Edit KPIs greyed out the job counts too.
    canSee: (key: KPIKey) => !KPI_DEFINITIONS[key]?.financialGated || canFinancialDashboard,
    canSeeMoney: canFinancialDashboard,
    xeroConnected: !!xeroStatus?.connected,
  };
}

/**
 * The widget's content for a set of settings: the saved ones on the
 * dashboard, the unsaved ones in the Edit KPIs preview.
 */
export function KpiWidgetBody({
  settings,
  access,
  onEditKpis,
  preview = false,
}: {
  settings: KpiSettings;
  access: KpiAccess;
  onEditKpis?: () => void;
  preview?: boolean;
}) {
  const { keys, period, view, columns, cash, pipeline, jobValues, showChange, showTarget, targets } = settings;
  const { canSee, xeroConnected } = access;
  const targetFor = (key: KPIKey) =>
    showTarget ? targets[key]?.[targetSlot(KPI_DEFINITIONS[key], period)] : undefined;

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
  }, [columns, view]);

  if (keys.length === 0) {
    return <WidgetEmpty title="No KPIs selected" message="Open the menu and choose Edit KPIs to add metrics." />;
  }

  if (view === "list") {
    return (
      <BusinessKPIsList
        keys={keys}
        period={period}
        canSee={canSee}
        xeroConnected={xeroConnected}
        cash={cash}
        pipeline={pipeline}
        jobValues={jobValues}
        canSeeMoney={access.canSeeMoney}
        targets={targets}
        showChange={showChange}
        showTarget={showTarget}
        preview={preview}
        onEditKpis={onEditKpis}
      />
    );
  }

  const perRow =
    columns === "auto"
      ? (() => {
          const n = Math.max(1, keys.length);
          const fit = Math.max(1, Math.floor((autoWidth || 1200) / 170));
          const rows = Math.ceil(n / fit);
          return Math.ceil(n / rows);
        })()
      : columns;
  const oneColScroll = columns === 1 && keys.length > 6 && !preview;

  return (
    <div className={cn("flex-1", oneColScroll && "max-h-[400px] overflow-y-auto")} ref={autoRef}>
      <div className="grid content-start" style={{ gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))` }}>
        {keys.map((key, i) => {
          const def = kpiDefFor(key, pipeline);
          if (!def) return null;
          return (
            <KPICell
              key={key}
              def={def}
              period={period}
              hasFinancialAccess={canSee(key)}
              xeroConnected={xeroConnected}
              cashConfig={cash}
              showChange={showChange}
              showValue={jobValues.includes(key)}
              target={targetFor(key)}
              className={cn("border-bp-border", i % perRow !== 0 && "border-l", i >= perRow && "border-t")}
            />
          );
        })}
      </div>
    </div>
  );
}

export default function BusinessKPIsWidget({ widget, onUpdate, isConfiguring, onCloseConfig }: WidgetProps) {
  const access = useKpiAccess();
  const config = widget.config || {};
  // Normalised on every read: old widgets with both Revenue versions ticked
  // show one (Morada) until the next Save writes the merged selection.
  const settings = useMemo(() => readKpiSettings(config), [config]);
  const [editOpen, setEditOpen] = useState(false);

  useEffect(() => {
    if (isConfiguring) setEditOpen(true);
  }, [isConfiguring]);

  const close = () => {
    setEditOpen(false);
    if (isConfiguring) onCloseConfig?.();
  };

  return (
    <div className="flex h-full flex-col" data-testid="business-kpis-widget">
      <KpiWidgetBody settings={settings} access={access} onEditKpis={onUpdate ? () => setEditOpen(true) : undefined} />
      {editOpen && (
        <EditKpisDialog
          widgetTitle={widget.title}
          config={config}
          access={access}
          onCancel={close}
          onSave={(next) => {
            onUpdate?.({ ...widget, config: writeKpiSettings(config, next) });
            close();
          }}
        />
      )}
    </div>
  );
}
