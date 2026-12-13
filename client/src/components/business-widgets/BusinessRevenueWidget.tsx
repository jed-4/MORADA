import { useQuery } from "@tanstack/react-query";
import { usePermission } from "@/hooks/use-permission";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import type { WidgetProps } from "@/types/widgets";
import type { Widget } from "@/types/widgets";
import { WidgetSkeleton, WidgetEmpty, WidgetError } from "@/components/ui/widget-states";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import type { WidgetChromeProps } from "@/types/widgets";
import { useGstBasis, pickBasis, type GstBasis } from "./gstBasis";

type RevenueRange = "6m" | "12m" | "ytd";

/** Dollars. `invoiced`/`collected` are ex GST; the Ex/Inc pairs feed the GST switch. */
interface TrendFigures {
  invoiced: number;
  collected: number;
  invoicedEx?: number;
  invoicedInc?: number;
  collectedEx?: number;
  collectedInc?: number;
  /** Xero's P&L income (only with ?xero=1). */
  xeroEx?: number;
  xeroInc?: number;
}

interface RevenueTrendsResponse {
  data: Array<{ month: string } & TrendFigures>;
  totals: TrendFigures;
  xeroStatus?: "ok" | "not_connected" | "unavailable" | null;
}

function forBasis(f: TrendFigures, basis: GstBasis): { invoiced: number; collected: number; xero: number } {
  return {
    invoiced: pickBasis(basis, f.invoicedEx, f.invoicedInc, f.invoiced) ?? 0,
    collected: pickBasis(basis, f.collectedEx, f.collectedInc, f.collected) ?? 0,
    xero: pickBasis(basis, f.xeroEx, f.xeroInc, f.xeroEx) ?? 0,
  };
}

/**
 * Where the figures come from. Morada: client invoices issued in Morada and
 * payments received. Xero: every income line on Xero's P&L. Both: Morada's
 * invoiced next to Xero's income, with the gap — a big gap can mean an
 * invoice that never reached Xero.
 */
type RevenueSource = "morada" | "xero" | "both";
const SOURCE_OPTIONS: Array<{ value: RevenueSource; label: string }> = [
  { value: "morada", label: "Morada" },
  { value: "xero", label: "Xero" },
  { value: "both", label: "Morada and Xero" },
];

function readSource(widget: Widget): RevenueSource {
  const s = (widget.config as any)?.source;
  return s === "xero" || s === "both" ? s : "morada";
}

export function BusinessRevenueMenuItems({ widget, onUpdate }: WidgetChromeProps) {
  const source = readSource(widget);
  return (
    <>
      <DropdownMenuLabel className="text-[10px] uppercase text-bp-muted">Show figures from</DropdownMenuLabel>
      {SOURCE_OPTIONS.map((o) => (
        <DropdownMenuItem
          key={o.value}
          onClick={() => onUpdate({ ...widget, config: { ...(widget.config || {}), source: o.value } })}
          data-testid={`revenue-source-${o.value}`}
        >
          <Check className={cn("h-3.5 w-3.5 mr-2", source === o.value ? "opacity-100" : "opacity-0")} />
          {o.label}
        </DropdownMenuItem>
      ))}
      <DropdownMenuSeparator />
    </>
  );
}

const RANGE_OPTIONS: Array<{ value: RevenueRange; label: string }> = [
  { value: "6m", label: "6M" },
  { value: "12m", label: "12M" },
  { value: "ytd", label: "YTD" },
];

function readRange(widget: Widget): RevenueRange {
  const r = (widget.config as any)?.range;
  return r === "12m" || r === "ytd" ? r : "6m";
}

function formatCurrency(value: number): string {
  if (!Number.isFinite(value)) return "$0";
  if (Math.abs(value) >= 1_000_000) return `$${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `$${(value / 1_000).toFixed(0)}K`;
  return `$${Math.round(value).toLocaleString()}`;
}

function formatCurrencyFull(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  return `$${value.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

interface PeriodTabsProps {
  widget: Widget;
  onUpdate: (updates: Partial<Widget>) => void;
}

export function BusinessRevenuePeriodTabs({ widget, onUpdate }: PeriodTabsProps) {
  const range = readRange(widget);
  return (
    <div className="flex items-center gap-3" data-testid="revenue-range-tabs">
      {RANGE_OPTIONS.map((opt) => {
        const active = opt.value === range;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onUpdate({ config: { ...(widget.config || {}), range: opt.value } } as Partial<Widget>)}
            className={cn(
              "text-[11px] font-medium pb-0.5 transition-colors",
              active
                ? "text-bp-teal border-b-2 border-bp-teal"
                : "text-bp-muted border-b-2 border-transparent hover:text-bp-card-foreground",
            )}
            data-testid={`button-revenue-range-${opt.value}`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: { month: string; invoiced: number; collected: number; xero: number } }>;
  source: RevenueSource;
}

function CustomTooltip({ active, payload, source }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div className="bg-bp-card border border-bp-border rounded-md shadow-sm p-2 text-[11px]">
      <p className="font-semibold text-bp-card-foreground mb-1">{row.month}</p>
      {source !== "xero" && <p className="text-bp-teal">Invoiced (Morada): {formatCurrencyFull(row.invoiced)}</p>}
      {source === "morada" && <p className="text-bp-green">Collected: {formatCurrencyFull(row.collected)}</p>}
      {source !== "morada" && <p className="text-bp-purple">Income (Xero): {formatCurrencyFull(row.xero)}</p>}
      {source === "both" && (
        <p className="text-bp-muted">Gap: {formatCurrencyFull(row.xero - row.invoiced)}</p>
      )}
    </div>
  );
}

function Stat({ label, value, className, testId }: { label: string; value: string; className: string; testId?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] uppercase tracking-wide text-bp-muted truncate">{label}</p>
      <p className={cn("text-[22px] font-bold leading-tight", className)} data-testid={testId}>
        {value}
      </p>
    </div>
  );
}

export default function BusinessRevenueWidget({ widget }: WidgetProps) {
  const range = readRange(widget);
  const source = readSource(widget);
  const { basis } = useGstBasis();
  // Same gate as the endpoint: without it the request only 403s behind the
  // card's lock overlay.
  const canViewFinancial = usePermission("dashboard.financial", "view");
  const { data, isLoading, isError, refetch } = useQuery<RevenueTrendsResponse>({
    enabled: canViewFinancial,
    // The default fetcher joins key parts with "/", so a separate `range` part
    // requested /revenue-trends/6m and 404'd. The server reads ?range=.
    queryKey: [`/api/business/revenue-trends?range=${range}${source === "morada" ? "" : "&xero=1"}`],
  });

  if (isLoading) return <WidgetSkeleton />;
  if (isError) return <WidgetError onRetry={() => refetch()} message="Couldn't load revenue trends." />;
  const xeroOk = source === "morada" || data?.xeroStatus === "ok";
  if (source === "xero" && !xeroOk) {
    return (
      <WidgetEmpty
        message={data?.xeroStatus === "not_connected" ? "Xero isn't connected" : "Couldn't read Xero — try again shortly"}
      />
    );
  }
  const totals = forBasis(data?.totals || { invoiced: 0, collected: 0 }, basis);
  const rows = (data?.data ?? []).map((r) => ({ month: r.month, ...forBasis(r, basis) }));
  // The server always sends every month bucket, zeros included, so test for
  // money rather than rows — the old length check never showed this.
  const has = (r: { invoiced: number; collected: number; xero: number }) =>
    source === "xero" ? r.xero !== 0 : source === "both" ? r.invoiced !== 0 || r.xero !== 0 : r.invoiced !== 0 || r.collected !== 0;
  if (!rows.some(has)) {
    return <WidgetEmpty message={source === "xero" ? "No income in Xero in this period" : "No invoices or payments in this period"} />;
  }
  const gap = totals.xero - totals.invoiced;

  return (
    <div className="flex flex-col h-full" data-testid="widget-revenue-trends">
      {/* Summary stats row */}
      <div className="flex items-center gap-5 px-5 py-3">
        {source !== "xero" && (
          <Stat label={source === "both" ? "Invoiced · Morada" : "Invoiced"} value={formatCurrency(totals.invoiced)} className="text-bp-teal" />
        )}
        {source === "morada" && (
          <>
            <div className="w-px self-stretch bg-bp-border" />
            <Stat label="Collected" value={formatCurrency(totals.collected)} className="text-bp-green" />
          </>
        )}
        {source !== "morada" && (
          <>
            {source === "both" && <div className="w-px self-stretch bg-bp-border" />}
            <Stat
              label={source === "both" ? "Income · Xero" : "Income · Xero P&L"}
              value={xeroOk ? formatCurrency(totals.xero) : "—"}
              className="text-bp-purple"
              testId="revenue-xero-total"
            />
          </>
        )}
        {source === "both" && xeroOk && (
          <>
            <div className="w-px self-stretch bg-bp-border" />
            <Stat
              label="Gap"
              value={`${gap > 0 ? "+" : gap < 0 ? "−" : ""}${formatCurrency(Math.abs(gap))}`}
              className="text-bp-card-foreground"
              testId="revenue-gap"
            />
          </>
        )}
      </div>
      {source === "both" && (
        <p className="-mt-1 px-5 pb-1 text-[11px] text-bp-muted" data-testid="revenue-both-note">
          {xeroOk
            ? "Xero counts all income on its P&L (incl. invoices raised only in Xero, less credit notes). A big gap can mean a Morada invoice that never reached Xero."
            : data?.xeroStatus === "not_connected"
            ? "Xero isn't connected, so only Morada is shown."
            : "Couldn't read Xero just now, so only Morada is shown."}
        </p>
      )}

      {/* Chart */}
      <div className="flex-1 px-2 pb-4 min-h-[140px]">
        <ResponsiveContainer width="100%" height="100%" minHeight={140}>
          <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id="bp-revenue-invoiced" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--bp-teal))" stopOpacity={0.25} />
                <stop offset="100%" stopColor="hsl(var(--bp-teal))" stopOpacity={0.05} />
              </linearGradient>
              <linearGradient id="bp-revenue-collected" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--bp-green))" stopOpacity={0.25} />
                <stop offset="100%" stopColor="hsl(var(--bp-green))" stopOpacity={0.05} />
              </linearGradient>
              <linearGradient id="bp-revenue-xero" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--bp-purple))" stopOpacity={0.2} />
                <stop offset="100%" stopColor="hsl(var(--bp-purple))" stopOpacity={0.03} />
              </linearGradient>
            </defs>
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="hsl(var(--bp-border))"
              vertical={false}
            />
            <XAxis
              dataKey="month"
              axisLine={false}
              tickLine={false}
              tick={{ fontSize: 10, fill: "hsl(var(--bp-muted))" }}
            />
            <YAxis hide />
            <Tooltip
              content={<CustomTooltip source={source} />}
              cursor={{ stroke: "hsl(var(--bp-border))", strokeWidth: 1 }}
            />
            {source !== "xero" && (
              <Area
                type="monotone"
                dataKey="invoiced"
                stroke="hsl(var(--bp-teal))"
                strokeWidth={2}
                fill="url(#bp-revenue-invoiced)"
                activeDot={{ r: 4, fill: "hsl(var(--bp-teal))" }}
              />
            )}
            {source === "morada" && (
              <Area
                type="monotone"
                dataKey="collected"
                stroke="hsl(var(--bp-green))"
                strokeWidth={2}
                fill="url(#bp-revenue-collected)"
                activeDot={{ r: 4, fill: "hsl(var(--bp-green))" }}
              />
            )}
            {source !== "morada" && xeroOk && (
              <Area
                type="monotone"
                dataKey="xero"
                stroke="hsl(var(--bp-purple))"
                strokeWidth={2}
                strokeDasharray={source === "both" ? "5 3" : undefined}
                fill="url(#bp-revenue-xero)"
                activeDot={{ r: 4, fill: "hsl(var(--bp-purple))" }}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
