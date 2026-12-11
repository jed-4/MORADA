/**
 * Leads (Business → Overview) — Figma "Morada UI Review", section 43:353.
 *
 * Figures strip: New leads (period) · Quotes out (count + $) · Pipeline $
 * (the SAME figure as the Pipeline Value KPI) · Win rate = won ÷ (won + lost)
 * over leads from the last 12 months. Then one line per open lead, last
 * contact oldest first; last contact turns amber after 7 days, red after 14.
 *
 * Data: GET /api/business/leads. Every $ needs dashboard.financial and is
 * left out of the response without it. Lead source / last contact / won-lost
 * are set from the "Lead details" chip on the lead's page (migration 0156).
 */
import { type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowRight, CalendarRange, ChevronDown, Rows3 } from "lucide-react";
import type { WidgetProps, Widget } from "@/types/widgets";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { lastContactTone, type LeadRow, type LeadsPeriod, type LeadsResponse } from "@shared/dashboardJobs";
import { useGstBasis } from "./gstBasis";
import { agoShort, moneyK, useWidth } from "./activeProjectsShared";
import { FoldedShell } from "./BusinessActiveProjectsWidget";

const PERIOD_LABEL: Record<LeadsPeriod, string> = { month: "this month", quarter: "this quarter", year: "last 12 months" };
const ROW_OPTIONS = [5, 8, 12] as const;

export interface LeadsSettings {
  period: LeadsPeriod;
  rows: number;
}
export function readLeadsSettings(widget: Widget): LeadsSettings {
  const raw = (widget.config?.leads ?? {}) as Partial<LeadsSettings>;
  return {
    period: raw.period === "quarter" || raw.period === "year" ? raw.period : "month",
    rows: ROW_OPTIONS.includes(raw.rows as (typeof ROW_OPTIONS)[number]) ? (raw.rows as number) : 5,
  };
}
function saveLeads(widget: Widget, onUpdate: (w: Widget) => void, patch: { leads?: LeadsSettings; folded?: boolean }) {
  onUpdate({ ...widget, config: { ...(widget.config || {}), ...patch } });
}

export function useLeads(period: LeadsPeriod) {
  return useQuery<LeadsResponse>({ queryKey: [`/api/business/leads?period=${period}`] });
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function Figure({ label, value, sub, testId }: { label: string; value: ReactNode; sub?: ReactNode; testId: string }) {
  return (
    <div className="min-w-0" data-testid={testId}>
      <div className="text-[11px] text-bp-muted">{label}</div>
      <div className="text-[20px] font-semibold leading-7 tabular-nums text-bp-card-foreground">{value}</div>
      {sub != null && <div className="truncate text-[11px] tabular-nums text-bp-muted">{sub}</div>}
    </div>
  );
}

function LastContact({ iso }: { iso: string | null }) {
  const tone = lastContactTone(iso);
  if (tone === "never") return <span className="text-bp-muted">—</span>;
  return (
    <span
      className={cn("tabular-nums", tone === "ok" && "text-bp-muted")}
      style={tone === "amber" ? { color: "#B7791F" } : tone === "red" ? { color: "hsl(var(--destructive))" } : undefined}
      data-tone={tone}
      title={new Date(iso!).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}
    >
      {agoShort(iso!)}
    </span>
  );
}

function LeadValue({ row }: { row: LeadRow }) {
  const { basis } = useGstBasis();
  if (row.value === undefined) return null;
  if (row.value === null) return <span className="text-bp-muted">—</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="tabular-nums text-bp-card-foreground">{moneyK(basis === "inc" ? row.value.incGstCents : row.value.exGstCents)}</span>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {row.value.sourceLabel} · {basis === "inc" ? "inc" : "ex"} GST
      </TooltipContent>
    </Tooltip>
  );
}

function Skeletons() {
  return (
    <div data-testid="leads-skeleton">
      <div className="grid grid-cols-4 gap-4 pb-3">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="space-y-1.5">
            <Skeleton className="h-2.5 w-16" />
            <Skeleton className="h-5 w-12" />
          </div>
        ))}
      </div>
      <div className="space-y-2.5 pt-1">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-3 flex-1" />
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Menu + folded ───────────────────────────────────────────────────────────

export function LeadsMenuItems({ widget, onUpdate }: { widget: Widget; onUpdate: (w: Widget) => void }) {
  const s = readLeadsSettings(widget);
  return (
    <>
      <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">
        <CalendarRange className="mr-1.5 inline h-3 w-3 -translate-y-px" />
        New leads in
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup value={s.period} onValueChange={(v) => saveLeads(widget, onUpdate, { leads: { ...s, period: v as LeadsPeriod } })}>
        <DropdownMenuRadioItem value="month">This month</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="quarter">This quarter</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="year">Last 12 months</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">
        <Rows3 className="mr-1.5 inline h-3 w-3 -translate-y-px" />
        Rows
      </DropdownMenuLabel>
      <DropdownMenuRadioGroup value={String(s.rows)} onValueChange={(v) => saveLeads(widget, onUpdate, { leads: { ...s, rows: Number(v) } })}>
        {ROW_OPTIONS.map((n) => (
          <DropdownMenuRadioItem key={n} value={String(n)}>
            {n}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={() => saveLeads(widget, onUpdate, { folded: true })} data-testid="leads-menu-fold">
        <ChevronDown className="mr-2 h-3.5 w-3.5" />
        Fold to one line
      </DropdownMenuItem>
    </>
  );
}

/** "› Leads · 4 new · 3 quotes out · $1.2M pipeline" */
export function LeadsFoldedRow({ widget, onUpdate, onRemove }: { widget: Widget; onUpdate: (w: Widget) => void; onRemove?: () => void }) {
  const s = readLeadsSettings(widget);
  const q = useLeads(s.period);
  const { basis } = useGstBasis();
  let summary: ReactNode = <Skeleton className="inline-block h-3 w-40 align-middle" />;
  if (q.isError) summary = <span className="text-bp-muted">Couldn't load leads</span>;
  else if (q.data) {
    const d = q.data;
    summary = (
      <span className="tabular-nums">
        {d.newLeads} new <span className="text-bp-muted">·</span> {d.quotesOut.count} quote{d.quotesOut.count === 1 ? "" : "s"} out
        {d.pipeline && (
          <>
            {" "}
            <span className="text-bp-muted">·</span> {moneyK(basis === "inc" ? d.pipeline.incGstCents : d.pipeline.exGstCents)} pipeline
          </>
        )}
      </span>
    );
  }
  return (
    <FoldedShell
      title={widget.title || "Leads"}
      summary={summary}
      onUnfold={() => saveLeads(widget, onUpdate, { folded: false })}
      onRemove={onRemove}
      testId="leads-folded"
    />
  );
}

// ── The widget ──────────────────────────────────────────────────────────────

const COMPACT_BELOW = 560;

export default function BusinessLeadsWidget({ widget }: WidgetProps) {
  const s = readLeadsSettings(widget);
  const q = useLeads(s.period);
  const { basis } = useGstBasis();
  const isMobile = useIsMobile();
  const [ref, width] = useWidth();
  const [, navigate] = useLocation();
  const compact = isMobile || (width > 0 && width < COMPACT_BELOW);
  const pick = (p: { exGstCents?: number; incGstCents?: number } | undefined) =>
    p && p.exGstCents != null && p.incGstCents != null ? (basis === "inc" ? p.incGstCents : p.exGstCents) : null;

  let body: ReactNode;
  if (q.isError) {
    body = (
      <div className="flex h-24 flex-col items-center justify-center gap-2 text-[13px] text-bp-muted">
        Couldn't load leads
        <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
          Retry
        </Button>
      </div>
    );
  } else if (!q.data) {
    body = <Skeletons />;
  } else {
    const d = q.data;
    const quotes$ = pick(d.quotesOut);
    const rows = d.leads.slice(0, s.rows);
    body = (
      <>
        <div className={cn("grid gap-4 pb-3", compact ? "grid-cols-2" : "grid-cols-4")} data-testid="leads-figures">
          <Figure label="New leads" value={d.newLeads} sub={PERIOD_LABEL[d.period]} testId="leads-new" />
          <Figure
            label="Quotes out"
            value={d.quotesOut.count}
            sub={quotes$ != null ? `${moneyK(quotes$)} quoted` : "sent, not yet accepted"}
            testId="leads-quotes"
          />
          {d.canMoney && d.pipeline && (
            <Figure label="Pipeline" value={moneyK(pick(d.pipeline) ?? 0)} sub="leads + pre-con" testId="leads-pipeline" />
          )}
          <Figure
            label="Win rate"
            value={d.winRate.rate == null ? "—" : `${d.winRate.rate}%`}
            sub={d.winRate.rate == null ? "no decided leads yet" : `${d.winRate.won} won · ${d.winRate.lost} lost · 12 mo`}
            testId="leads-winrate"
          />
        </div>

        {rows.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-bp-muted" data-testid="leads-empty">
            No open leads
          </div>
        ) : (
          <div data-testid="leads-list">
            {!compact && (
              <div className="grid grid-cols-[minmax(0,1fr)_64px_110px_90px_80px] gap-3 border-b border-bp-border pb-1 text-[11px] text-bp-muted">
                <span>Lead</span>
                <span className="text-right">{d.canMoney ? "Value" : ""}</span>
                <span>Stage</span>
                <span>Source</span>
                <span className="text-right">Last contact</span>
              </div>
            )}
            {rows.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => navigate(`/projects/${r.id}`)}
                className={cn(
                  "grid w-full items-center gap-3 rounded px-0 py-1.5 text-left text-[13px] hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  compact ? "grid-cols-[minmax(0,1fr)_auto_auto]" : "grid-cols-[minmax(0,1fr)_64px_110px_90px_80px]",
                )}
                data-testid={`lead-row-${r.id}`}
              >
                <span className="min-w-0 truncate">
                  <span className="text-bp-card-foreground">{r.name}</span>
                  {r.clientName && !compact && <span className="ml-1.5 text-[12px] text-bp-muted">{r.clientName}</span>}
                </span>
                <span className="text-right">
                  <LeadValue row={r} />
                </span>
                {compact ? (
                  <span className="w-16 text-right text-[12px]">
                    <LastContact iso={r.lastContactAt} />
                  </span>
                ) : (
                  <>
                    <span className="truncate text-[12px] text-bp-muted">{r.stageName ?? "—"}</span>
                    <span className="truncate text-[12px] text-bp-muted">{r.source ?? "—"}</span>
                    <span className="text-right text-[12px]">
                      <LastContact iso={r.lastContactAt} />
                    </span>
                  </>
                )}
              </button>
            ))}
          </div>
        )}
        <div className="mt-2 flex items-center justify-between text-[11px] text-bp-muted">
          <span className="tabular-nums">
            {d.openCount} open · {rows.length} shown · last contact oldest first
          </span>
          <button
            type="button"
            onClick={() => navigate("/business/projects")}
            className="inline-flex items-center gap-1 hover:text-bp-card-foreground hover:underline"
            data-testid="leads-view-all"
          >
            View all <ArrowRight className="h-3 w-3" />
          </button>
        </div>
      </>
    );
  }

  return (
    <div ref={ref} className="px-4 pb-3 pt-1" data-testid="leads-widget" data-layout={compact ? "compact" : "normal"}>
      {body}
    </div>
  );
}
