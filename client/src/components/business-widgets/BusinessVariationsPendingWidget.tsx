/**
 * Variations Pending (Business → Overview) — Figma "Morada UI Review" 101:353.
 *
 * Open variations waiting on a price (Pricing) or a client signature (Sent),
 * one quiet list. Sent turns amber after 10 days. Hover a row for Open, plus
 * Chase on sent ones (opens the variation's own Send email; nothing is sent
 * from here).
 *
 * Dollars come only with the financial permission, and that's decided on the
 * server (/api/business/variations-pending): without it the response carries
 * counts and statuses and no $ field, and the widget says values are hidden.
 *
 * Settings (statuses, sort, max rows) are per user per dashboard.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { ArrowRight } from "lucide-react";
import type { Widget, WidgetChromeProps, WidgetProps } from "@/types/widgets";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import {
  VARIATION_SENT_AMBER_DAYS,
  type PendingVariation,
  type VariationsPendingResponse,
  type VariationWidgetStatus,
} from "@shared/dashboardVariations";
import { useGstBasis } from "./gstBasis";
import { FoldedShell } from "./BusinessActiveProjectsWidget";
import {
  EditHeading,
  EditRow,
  EditSurface,
  EditSwitch,
  EmptyState,
  FilterPills,
  ResetLink,
  RowSkeletons,
  Segmented,
  StandardMenuItems,
  dayMonth,
  dollars,
  dollarsK,
  saveFolded,
  useLiveDraft,
  useWidgetPrefs,
  useWidgetWidth,
} from "./widgetKit";

// ── Settings ────────────────────────────────────────────────────────────────

const MAX_ROWS = [5, 8, 12] as const;
type MaxRows = (typeof MAX_ROWS)[number];

export interface VpSettings {
  statuses: Record<VariationWidgetStatus, boolean>;
  sort: "oldest" | "value";
  maxRows: MaxRows;
}

export const DEFAULT_VP: VpSettings = { statuses: { pricing: true, sent: true, draft: false }, sort: "oldest", maxRows: 5 };

export function readVp(raw: unknown): VpSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const st = r.statuses && typeof r.statuses === "object" ? r.statuses : {};
  const statuses = {
    pricing: typeof st.pricing === "boolean" ? st.pricing : DEFAULT_VP.statuses.pricing,
    sent: typeof st.sent === "boolean" ? st.sent : DEFAULT_VP.statuses.sent,
    draft: typeof st.draft === "boolean" ? st.draft : DEFAULT_VP.statuses.draft,
  };
  if (!statuses.pricing && !statuses.sent && !statuses.draft) statuses.sent = true;
  return {
    statuses,
    sort: r.sort === "value" ? "value" : "oldest",
    maxRows: MAX_ROWS.includes(r.maxRows) ? r.maxRows : DEFAULT_VP.maxRows,
  };
}

const vpKey = (s: VpSettings) => [`/api/business/variations-pending${s.statuses.draft ? "?draft=1" : ""}`] as const;

function useVariations(widget: Widget, viewId?: string) {
  const { prefs, save, loaded } = useWidgetPrefs(widget, viewId, readVp);
  const q = useQuery<VariationsPendingResponse>({ queryKey: vpKey(prefs), enabled: loaded, staleTime: 60_000 });
  return { prefs, save, q };
}

type Pill = "all" | "pricing" | "sent";

function shown(data: VariationsPendingResponse, s: VpSettings, pill: Pill, basis: "ex" | "inc"): PendingVariation[] {
  const rows = data.variations.filter((v) => s.statuses[v.status] && (pill === "all" || v.status === pill));
  if (s.sort === "value" && data.canMoney) {
    const k = basis === "ex" ? "amountEx" : "amountInc";
    return rows.slice().sort((a, b) => (b[k] ?? 0) - (a[k] ?? 0));
  }
  return rows; // server sends oldest first
}

const amountOf = (v: PendingVariation, basis: "ex" | "inc") => (basis === "ex" ? v.amountEx : v.amountInc);

/** "5 open · $34.2k" ($ only with the financial permission). */
function summaryOf(data: VariationsPendingResponse, s: VpSettings, basis: "ex" | "inc") {
  const rows = data.variations.filter((v) => s.statuses[v.status]);
  const total = data.canMoney ? rows.reduce((t, v) => t + (amountOf(v, basis) ?? 0), 0) : null;
  return { count: rows.length, total };
}

// ── Pieces ──────────────────────────────────────────────────────────────────

function StatusChip({ v }: { v: PendingVariation }) {
  if (v.status === "pricing")
    return <span className="inline-flex h-5 items-center rounded-full border border-bp-border px-2 text-[11px] text-muted-foreground">Pricing</span>;
  if (v.status === "draft")
    return <span className="inline-flex h-5 items-center rounded-full bg-bp-subtle px-2 text-[11px] text-bp-muted">Draft</span>;
  const late = v.days >= VARIATION_SENT_AMBER_DAYS;
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center whitespace-nowrap rounded-full px-2 text-[11px] tabular-nums",
        late ? "bg-amber-light text-status-warning" : "bg-primary/10 text-primary",
      )}
      data-testid={`vp-chip-${v.id}`}
    >
      Sent · {v.days}d
    </span>
  );
}

function Value({ v, basis }: { v: PendingVariation; basis: "ex" | "inc" }) {
  const a = amountOf(v, basis);
  if (a == null) return null;
  return (
    <span className="tabular-nums text-bp-card-foreground" title={basis === "ex" ? "Ex GST" : "Inc GST"}>
      {dollars(a)}
    </span>
  );
}

const openHref = (v: PendingVariation) => `/projects/${v.projectId}/variations/${v.id}`;

function Actions({ v, onNav }: { v: PendingVariation; onNav: (href: string) => void }) {
  return (
    <span className="flex items-center justify-end gap-1">
      <Button size="sm" className="h-6 px-2.5 text-[12px]" onClick={(e) => { e.stopPropagation(); onNav(openHref(v)); }} data-testid={`vp-open-${v.id}`}>
        Open
      </Button>
      {v.status === "sent" && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              size="sm"
              variant="outline"
              className="h-6 px-2.5 text-[12px]"
              onClick={(e) => { e.stopPropagation(); onNav(`${openHref(v)}?chase=1`); }}
              data-testid={`vp-chase-${v.id}`}
            >
              Chase
            </Button>
          </TooltipTrigger>
          <TooltipContent className="text-xs">Opens the send email for this variation</TooltipContent>
        </Tooltip>
      )}
    </span>
  );
}

function Footer({ left, onAll, short }: { left: ReactNode; onAll: () => void; short?: boolean }) {
  return (
    <div className="flex items-center justify-between pt-2 text-[11px] text-bp-muted">
      <span>{left}</span>
      <button type="button" onClick={onAll} className="flex items-center gap-1 text-[12px] text-primary hover:underline" data-testid="vp-all">
        {short ? "All" : "All variations"} <ArrowRight className="h-3 w-3" />
      </button>
    </div>
  );
}

// ── Layouts ─────────────────────────────────────────────────────────────────

function TableRows({ rows, wide, canMoney, basis, onNav }: { rows: PendingVariation[]; wide: boolean; canMoney: boolean; basis: "ex" | "inc"; onNav: (h: string) => void }) {
  // Wide: code · variation · project · status · date · value · actions.
  // Normal: code · variation · project · status · value (hover swaps value for actions).
  const cols = wide
    ? `76px minmax(0,2.2fr) minmax(0,1.4fr) 86px 92px ${canMoney ? "84px" : "0px"} 112px`
    : `76px minmax(0,2fr) minmax(0,1.3fr) 86px ${canMoney ? "112px" : "72px"}`;
  return (
    <div data-testid="vp-table">
      {wide && (
        <div className="grid h-7 items-center gap-3 px-1.5 text-[10.5px] uppercase tracking-[0.06em] text-bp-muted" style={{ gridTemplateColumns: cols }}>
          <span>Code</span><span>Variation</span><span>Project</span><span>Status</span><span>Date</span><span className="text-right">{canMoney ? "Value" : ""}</span><span />
        </div>
      )}
      <div className="divide-y divide-bp-border">
        {rows.map((v) => (
          <div
            key={v.id}
            role="button"
            tabIndex={0}
            onClick={() => onNav(openHref(v))}
            onKeyDown={(e) => e.key === "Enter" && onNav(openHref(v))}
            className="group grid h-[34px] cursor-pointer items-center gap-3 rounded px-1.5 text-[13px] hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ gridTemplateColumns: cols }}
            data-testid={`vp-row-${v.id}`}
          >
            <span className="truncate text-[12px] tabular-nums text-bp-muted">{v.ref}</span>
            <span className="truncate text-bp-card-foreground">{v.title}</span>
            <span className="truncate text-[12px] text-muted-foreground">{v.projectName}</span>
            <span><StatusChip v={v} /></span>
            {wide ? (
              <>
                <span className="truncate text-[12px] text-bp-muted">
                  {v.status === "sent" && v.sentAt ? `Sent ${dayMonth(v.sentAt)}` : `Raised ${dayMonth(v.raisedAt)}`}
                </span>
                <span className="text-right">{canMoney && <Value v={v} basis={basis} />}</span>
                <span className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                  <Actions v={v} onNav={onNav} />
                </span>
              </>
            ) : (
              <span className="relative text-right">
                <span className="group-hover:invisible">{canMoney && <Value v={v} basis={basis} />}</span>
                <span className="absolute inset-y-0 right-0 hidden items-center group-hover:flex">
                  <Actions v={v} onNav={onNav} />
                </span>
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Compact (one-third) and phone: two lines per row. */
function StackRows({ rows, canMoney, basis, onNav, phone }: { rows: PendingVariation[]; canMoney: boolean; basis: "ex" | "inc"; onNav: (h: string) => void; phone?: boolean }) {
  return (
    <div className="divide-y divide-bp-border" data-testid="vp-stack">
      {rows.map((v) => (
        <button
          key={v.id}
          type="button"
          onClick={() => onNav(openHref(v))}
          className="flex w-full items-center gap-3 rounded px-1 py-2 text-left hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid={`vp-row-${v.id}`}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] text-bp-card-foreground">{phone ? v.title : `${v.ref} · ${v.title}`}</span>
            <span className="block truncate text-[11px] text-bp-muted">{phone ? `${v.ref} · ${v.projectName}` : v.projectName}</span>
          </span>
          {phone ? (
            <span className="flex shrink-0 flex-col items-end gap-1">
              {canMoney && <span className="text-[13px]"><Value v={v} basis={basis} /></span>}
              <StatusChip v={v} />
            </span>
          ) : (
            <>
              <StatusChip v={v} />
              {canMoney && <span className="w-[60px] shrink-0 text-right text-[13px]"><Value v={v} basis={basis} /></span>}
            </>
          )}
        </button>
      ))}
    </div>
  );
}

function Loading({ wide }: { wide: boolean }) {
  return (
    <div data-testid="vp-skeleton">
      <div className="mb-2 flex items-center gap-2">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-5 w-10 rounded-full" />
        <Skeleton className="h-5 w-14 rounded-full" />
        <Skeleton className="h-5 w-12 rounded-full" />
      </div>
      <RowSkeletons rows={wide ? 5 : 5} testId="vp-skeleton-rows" />
    </div>
  );
}

// ── Edit ────────────────────────────────────────────────────────────────────

function EditPanel({ prefs, onChange }: { prefs: VpSettings; onChange: (s: VpSettings) => void }) {
  const { draft, change } = useLiveDraft(prefs, onChange);
  const onCount = (["pricing", "sent", "draft"] as const).filter((k) => draft.statuses[k]).length;
  const toggle = (k: VariationWidgetStatus, v: boolean) => {
    if (!v && onCount === 1) return;
    change({ ...draft, statuses: { ...draft.statuses, [k]: v } });
  };
  const STATUS_ROWS: { k: VariationWidgetStatus; label: string; hint: string }[] = [
    { k: "pricing", label: "Pricing", hint: "being priced, not yet sent" },
    { k: "sent", label: "Sent", hint: "waiting on client sign-off" },
    { k: "draft", label: "Draft", hint: "not yet started" },
  ];
  return (
    <div data-testid="vp-edit">
      <EditHeading>Statuses to include</EditHeading>
      {STATUS_ROWS.map((r) => (
        <EditRow key={r.k} label={r.label} hint={r.hint}>
          <EditSwitch checked={draft.statuses[r.k]} onChange={(v) => toggle(r.k, v)} testId={`vp-edit-status-${r.k}`} />
        </EditRow>
      ))}
      <EditHeading>Order</EditHeading>
      <EditRow label="Sort by">
        <Segmented
          value={draft.sort}
          options={[{ value: "oldest", label: "Oldest" }, { value: "value", label: "Highest value" }]}
          onChange={(v) => change({ ...draft, sort: v })}
          label="Sort by"
          testId="vp-edit-sort"
        />
      </EditRow>
      <EditRow label="Max rows">
        <Segmented
          value={draft.maxRows}
          options={MAX_ROWS.map((n) => ({ value: n, label: String(n) }))}
          onChange={(v) => change({ ...draft, maxRows: v as MaxRows })}
          label="Max rows"
          testId="vp-edit-rows"
        />
      </EditRow>
      <ResetLink onClick={() => change(DEFAULT_VP)} testId="vp-edit-reset" />
    </div>
  );
}

// ── Menu + folded ───────────────────────────────────────────────────────────

export function VariationsPendingMenuItems({ widget, onUpdate, onOpenEdit }: WidgetChromeProps & { onOpenEdit: () => void }) {
  return <StandardMenuItems onOpenEdit={onOpenEdit} onFold={() => saveFolded(widget, onUpdate, true)} />;
}

export function VariationsPendingFoldedRow({ widget, onUpdate, onRemove, dashboardViewId }: WidgetChromeProps & { onRemove?: () => void }) {
  const { prefs, q } = useVariations(widget, dashboardViewId);
  const { basis } = useGstBasis();
  const s = q.data ? summaryOf(q.data, prefs, basis) : null;
  return (
    <FoldedShell
      title={widget.title || "Variations Pending"}
      summary={
        s ? (
          <span className="tabular-nums" data-testid="vp-folded-summary">
            {s.count} open{s.total != null && <span className="text-muted-foreground"> · {dollarsK(s.total)}</span>}
          </span>
        ) : (
          <span className="text-bp-muted">Loading…</span>
        )
      }
      onUnfold={() => saveFolded(widget, onUpdate, false)}
      onRemove={onRemove}
      testId="vp-folded"
    />
  );
}

// ── The widget ──────────────────────────────────────────────────────────────

export default function BusinessVariationsPendingWidget({ widget, isConfiguring, onCloseConfig, dashboardViewId }: WidgetProps) {
  const { prefs, save, q } = useVariations(widget, dashboardViewId);
  const { basis } = useGstBasis();
  const isMobile = useIsMobile();
  const [ref, , mode] = useWidgetWidth();
  const [pill, setPill] = useState<Pill>("all");
  const [, navigate] = useLocation();
  const data = q.data;

  const edit = (
    <EditSurface open={!!isConfiguring} onClose={() => onCloseConfig?.()} phone={isMobile} title="Edit Variations Pending" testId="vp-edit">
      <EditPanel prefs={prefs} onChange={save} />
    </EditSurface>
  );

  let body: ReactNode;
  if (!data) {
    body = q.isError ? <div className="py-6 text-center text-[13px] text-muted-foreground">Couldn't load variations</div> : <Loading wide={mode === "wide"} />;
  } else {
    const inScope = data.variations.filter((v) => prefs.statuses[v.status]);
    const sum = summaryOf(data, prefs, basis);
    if (inScope.length === 0) {
      body = <EmptyState title="No variations waiting" body="Variations show here while they are being priced or waiting on client sign-off." testId="vp-empty" />;
    } else {
      const rows = shown(data, prefs, pill, basis);
      const limit = mode === "compact" && !isMobile ? Math.min(4, prefs.maxRows) : prefs.maxRows;
      const visible = rows.slice(0, limit);
      const more = rows.length - visible.length;
      const pricingN = inScope.filter((v) => v.status === "pricing").length;
      const sentN = inScope.filter((v) => v.status === "sent").length;
      const pills = (
        <FilterPills
          value={pill}
          onChange={setPill}
          options={[
            { value: "all" as Pill, label: "All", count: inScope.length },
            ...(prefs.statuses.pricing ? [{ value: "pricing" as Pill, label: "Pricing", count: pricingN }] : []),
            ...(prefs.statuses.sent ? [{ value: "sent" as Pill, label: "Sent", count: sentN }] : []),
          ]}
          testId="vp-pill"
        />
      );
      const header = (
        <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[13px] tabular-nums text-muted-foreground" data-testid="vp-summary">
            {sum.count} open{sum.total != null && ` · ${dollarsK(sum.total)}`}
            {sum.total != null && <span className="text-[11px] text-bp-muted"> {basis} GST</span>}
          </span>
          {mode !== "compact" || isMobile ? pills : null}
          {!data.canMoney && (
            <span className="ml-auto rounded bg-bp-subtle px-1.5 py-0.5 text-[11px] text-bp-muted" data-testid="vp-no-money">
              No financial access
            </span>
          )}
        </div>
      );
      const footLeft = !data.canMoney
        ? "Values hidden — your role can see counts and statuses only"
        : mode === "wide"
        ? (() => {
            const k = basis === "ex" ? "Ex" : "Inc";
            const t = data.totals!;
            return `Oldest first · Sent ${VARIATION_SENT_AMBER_DAYS}d+ shows amber · Pricing ${dollarsK((t as any)[`pricing${k}`])} · Sent ${dollarsK((t as any)[`sent${k}`])}`;
          })()
        : more > 0
        ? `+${more} more`
        : `${rows.length} open`;
      body = (
        <>
          {header}
          {isMobile ? (
            <StackRows rows={visible} canMoney={data.canMoney} basis={basis} onNav={navigate} phone />
          ) : mode === "compact" ? (
            <StackRows rows={visible} canMoney={data.canMoney} basis={basis} onNav={navigate} />
          ) : (
            <TableRows rows={visible} wide={mode === "wide"} canMoney={data.canMoney} basis={basis} onNav={navigate} />
          )}
          {visible.length === 0 && <div className="py-4 text-center text-[12px] text-bp-muted">None in this filter</div>}
          <Footer left={isMobile ? "Tap to open" : footLeft} onAll={() => navigate("/variations")} short={mode === "compact"} />
        </>
      );
    }
  }

  return (
    <div ref={ref} className="relative px-4 pb-3 pt-0.5" data-testid="variations-pending" data-mode={isMobile ? "phone" : mode}>
      {body}
      {edit}
    </div>
  );
}
