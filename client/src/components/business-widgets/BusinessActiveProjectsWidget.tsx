/**
 * Active Projects (Business → Overview) — Figma "Morada UI Review", 78:353.
 *
 * A short, full-width mini board of every active job (Pre-construction +
 * Construction, not archived — the same rule as the In Construction and
 * Pre-Construction KPIs), one column per project status (Field Settings →
 * Project Status, the same list as the Projects board). Each column
 * scrolls on its own inside a fixed-height widget; the widget never grows.
 * Narrow widths fall back to a one-line-per-job list; phones swipe between
 * stage columns.
 *
 * Data: GET /api/business/active-projects. Job values use the same rule as
 * Pipeline Value; money (values, sources, column totals, claimed %) is only
 * in the response for users with dashboard.financial.
 *
 * No dragging cards between columns: a status change can trigger
 * workflows, so it's done on the project. Click a card to open the job.
 *
 * Settings (view, group by, Pre-construction, card fields) live in the widget's
 * config — per dashboard view, like every other widget. Folded is drawn by
 * BusinessOverview (ActiveProjectsFoldedRow).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Kanban,
  List as ListIcon,
  MoreVertical,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { WidgetProps, Widget } from "@/types/widgets";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import type { ActiveProjectsResponse, BoardJob, BoardStage } from "@shared/dashboardJobs";
import type { AttentionResponse } from "./attention";
import { useGstBasis } from "./gstBasis";
import { moneyK, useWidth } from "./activeProjectsShared";

// ── Settings ────────────────────────────────────────────────────────────────

export type ApField = "value" | "progress" | "client" | "stageChip" | "overdue";
export const AP_FIELD_LABELS: Record<ApField, string> = {
  value: "Job value",
  progress: "Progress",
  client: "Client",
  stageChip: "Status chip",
  overdue: "Overdue tasks",
};
const AP_FIELD_HINTS: Record<ApField, string> = {
  value: "compact $ · source on hover",
  progress: "claimed to date ÷ job value, ex GST",
  client: "muted, under the name",
  stageChip: "hidden when grouping by status",
  overdue: "optional · off by default",
};
// "Next milestone" is left out on purpose: there's no data for it yet.

export interface ApSettings {
  view: "board" | "list";
  /** fit = squeeze every column in; scroll = roomy columns, scroll across inside the widget. */
  columns: "fit" | "scroll";
  groupBy: "stage" | "phase";
  showPrecon: boolean;
  fields: { key: ApField; on: boolean }[];
}

export const DEFAULT_AP_SETTINGS: ApSettings = {
  view: "board",
  columns: "fit",
  groupBy: "stage",
  showPrecon: true,
  fields: [
    { key: "value", on: true },
    { key: "progress", on: true },
    { key: "client", on: false },
    { key: "stageChip", on: false },
    { key: "overdue", on: false },
  ],
};

export function readApSettings(widget: Widget): ApSettings {
  const raw = (widget.config?.ap ?? {}) as Partial<ApSettings>;
  const known = new Set<ApField>(DEFAULT_AP_SETTINGS.fields.map((f) => f.key));
  const saved = Array.isArray(raw.fields) ? raw.fields.filter((f) => f && known.has(f.key)) : [];
  // Keep the saved order; append any field added since it was saved.
  const fields = [
    ...saved.map((f) => ({ key: f.key, on: !!f.on })),
    ...DEFAULT_AP_SETTINGS.fields.filter((d) => !saved.some((f) => f.key === d.key)),
  ];
  return {
    view: raw.view === "list" ? "list" : "board",
    columns: raw.columns === "scroll" ? "scroll" : "fit",
    groupBy: raw.groupBy === "phase" ? "phase" : "stage",
    showPrecon: raw.showPrecon !== false,
    fields,
  };
}

function saveAp(widget: Widget, onUpdate: (w: Widget) => void, patch: { ap?: ApSettings; folded?: boolean }) {
  onUpdate({ ...widget, config: { ...(widget.config || {}), ...patch } });
}

// ── Data ────────────────────────────────────────────────────────────────────

export function useActiveProjects() {
  return useQuery<ActiveProjectsResponse>({ queryKey: ["/api/business/active-projects"] });
}

interface Column {
  id: string;
  title: string;
  color: string | null;
  jobs: BoardJob[];
}

const NO_STAGE = "__none__";

function buildColumns(data: ActiveProjectsResponse, s: ApSettings): Column[] {
  const precon = data.jobs.filter((j) => j.phase === "pre_construction");
  const building = data.jobs.filter((j) => j.phase === "construction");
  if (s.groupBy === "phase") {
    return [
      ...(s.showPrecon ? [{ id: "precon", title: "Pre-construction", color: null, jobs: precon }] : []),
      { id: "construction", title: "Construction", color: null, jobs: building },
    ];
  }
  // One column per project status (Field Settings → Project Status), in
  // order. A job whose status isn't a column gets "No status" at the start
  // of its phase.
  const cols: Column[] = [];
  const phaseCols = (phase: BoardJob["phase"], jobs: BoardJob[]) => {
    const none = jobs.filter((j) => !j.stage);
    if (none.length > 0) {
      cols.push({ id: `${NO_STAGE}${phase}`, title: phase === "pre_construction" ? "Pre-con · no status" : "No status", color: null, jobs: none });
    }
    for (const st of data.stages.filter((x) => x.phase === phase)) {
      cols.push({ id: st.key, title: st.name, color: st.color, jobs: jobs.filter((j) => j.stage === st.key) });
    }
  };
  if (s.showPrecon) phaseCols("pre_construction", precon);
  phaseCols("construction", building);
  return cols;
}

function stageOf(job: BoardJob, stages: BoardStage[]): BoardStage | undefined {
  return job.stage ? stages.find((s) => s.key === job.stage) : undefined;
}

function stageName(job: BoardJob, stages: BoardStage[]): string {
  return stageOf(job, stages)?.name ?? (job.phase === "pre_construction" ? "Pre-construction" : "No status");
}

function stageColor(job: BoardJob, stages: BoardStage[]): string {
  return stageOf(job, stages)?.color ?? "hsl(var(--muted-foreground))";
}

// ── Small pieces ────────────────────────────────────────────────────────────

function Value({ job }: { job: BoardJob }) {
  const { basis } = useGstBasis();
  if (job.value === undefined) return null; // no permission: nothing was sent
  if (job.value === null) return <span className="tabular-nums text-bp-muted">—</span>;
  const cents = basis === "inc" ? job.value.incGstCents : job.value.exGstCents;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="shrink-0 tabular-nums text-bp-card-foreground" data-testid="ap-card-value">
          {moneyK(cents)}
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" className="text-xs">
        {job.value.sourceLabel} · {basis === "inc" ? "inc" : "ex"} GST
      </TooltipContent>
    </Tooltip>
  );
}

function ProgressBar({ job, wide = false }: { job: BoardJob; wide?: boolean }) {
  if (job.claimedPercent === undefined) return null;
  const pct = job.claimedPercent;
  return (
    <div className={cn("flex items-center gap-1.5", wide ? "w-[120px]" : "w-full")} data-testid="ap-card-progress">
      <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-bp-border">
        {pct != null && (
          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} />
        )}
      </div>
      <span className="w-8 shrink-0 text-right text-[11px] tabular-nums text-bp-muted">{pct == null ? "—" : `${pct}%`}</span>
    </div>
  );
}

function StageChip({ job, stages }: { job: BoardJob; stages: BoardStage[] }) {
  return (
    <span className="inline-flex max-w-[120px] items-center gap-1 truncate rounded px-1.5 py-px text-[11px] text-bp-muted ring-1 ring-inset ring-bp-border">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: stageColor(job, stages) }} />
      <span className="truncate">{stageName(job, stages)}</span>
    </span>
  );
}

function OverdueChip({ n }: { n: number }) {
  if (!n) return null;
  return <span className="shrink-0 rounded px-1 text-[11px] tabular-nums text-destructive">{n} overdue</span>;
}

/** Field order + visibility, minus fields that don't apply here. */
function shownFields(s: ApSettings, canMoney: boolean, inStageColumns: boolean): ApField[] {
  return s.fields
    .filter((f) => f.on)
    .map((f) => f.key)
    .filter((k) => (k === "value" || k === "progress" ? canMoney : true))
    .filter((k) => !(k === "stageChip" && inStageColumns));
}

// ── Card (board) ────────────────────────────────────────────────────────────

function Card({
  job,
  fields,
  stages,
  overdue,
  onOpen,
}: {
  job: BoardJob;
  fields: ApField[];
  stages: BoardStage[];
  overdue: number;
  onOpen: () => void;
}) {
  const has = (k: ApField) => fields.includes(k);
  // Under-the-name line: whichever of these come first in the field order.
  const subline = fields.filter((k) => k === "progress" || k === "client" || k === "stageChip" || k === "overdue");
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full rounded-md border border-bp-border bg-card px-2 py-1.5 text-left transition-colors hover:border-bp-muted/40 hover:bg-bp-subtle/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      data-testid={`ap-card-${job.id}`}
      title={job.name}
    >
      <div className="flex min-w-0 items-center gap-2 text-[12.5px] leading-[18px]">
        <span className="min-w-0 flex-1 truncate font-medium text-bp-card-foreground">{job.name}</span>
        {has("value") && <Value job={job} />}
      </div>
      {subline.length > 0 && (
        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
          {subline.map((k) =>
            k === "progress" ? (
              <div key={k} className="min-w-0 flex-1">
                <ProgressBar job={job} />
              </div>
            ) : k === "client" ? (
              job.clientName ? (
                <span key={k} className="min-w-0 truncate text-[11px] text-bp-muted">
                  {job.clientName}
                </span>
              ) : null
            ) : k === "stageChip" ? (
              <StageChip key={k} job={job} stages={stages} />
            ) : (
              <OverdueChip key={k} n={overdue} />
            ),
          )}
        </div>
      )}
    </button>
  );
}

// ── Column (board) ──────────────────────────────────────────────────────────

const BOARD_HEIGHT = 276;
const HEADER_H = 34;
const EMPTY_LANE_W = 64;
/** Column width when the board scrolls across. */
const SCROLL_COL_W = 220;
/** Narrowest a column gets in Fit all before the board scrolls instead. */
const FIT_COL_MIN = 110;
/** Empty-stage lane width in Fit all (narrower, so more stages fit). */
const FIT_EMPTY_LANE_W = 52;

function ColumnBody({ children, testId }: { children: ReactNode; testId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const check = () => {
    const el = ref.current;
    if (!el) return;
    setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
  };
  useEffect(() => {
    check();
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  });
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={ref}
        onScroll={check}
        // overscroll-contain: wheel/trackpad scrolling inside a column doesn't
        // move the page until the column reaches its end.
        className="ap-col-scroll h-full space-y-1.5 overflow-y-auto overscroll-contain px-1.5 pb-2"
        data-testid={testId}
      >
        {children}
      </div>
      {more && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-8 rounded-b-md"
          style={{ background: "linear-gradient(to bottom, transparent, hsl(var(--bp-subtle)))" }}
          data-testid={`${testId}-fade`}
        />
      )}
    </div>
  );
}

function ColumnHeader({ col, canMoney }: { col: Column; canMoney: boolean }) {
  const { basis } = useGstBasis();
  // No job in the column has a value → no total at all (never "$0").
  const valued = col.jobs.filter((j) => j.value);
  const total =
    canMoney && valued.length > 0
      ? valued.reduce((s, j) => s + (basis === "inc" ? j.value!.incGstCents : j.value!.exGstCents), 0)
      : null;
  return (
    <div className="flex min-w-0 items-baseline gap-1 px-2" style={{ height: HEADER_H, paddingTop: 10 }}>
      <span className="truncate text-[12px] font-semibold text-bp-card-foreground">{col.title}</span>
      <span className="shrink-0 text-[11px] tabular-nums text-bp-muted">· {col.jobs.length}</span>
      {total != null && (
        <span className="shrink-0 truncate text-[11px] tabular-nums text-bp-muted">· {moneyK(total)}</span>
      )}
    </div>
  );
}

function EmptyLane({ col, width = EMPTY_LANE_W }: { col: Column; width?: number }) {
  return (
    <div
      className="flex shrink-0 flex-col items-center rounded-md bg-bp-subtle"
      style={{ width, height: BOARD_HEIGHT }}
      data-testid={`ap-col-${col.id}`}
    >
      <div className="w-full truncate px-1 pt-2.5 text-center text-[11px] font-medium text-bp-muted" title={col.title}>
        {col.title}
      </div>
      <div className="mt-2 text-[18px] font-light tabular-nums text-bp-muted">0</div>
    </div>
  );
}

function Board({
  data,
  s,
  overdueOf,
}: {
  data: ActiveProjectsResponse;
  s: ApSettings;
  overdueOf: (id: string) => number;
}) {
  const [, navigate] = useLocation();
  const cols = buildColumns(data, s);
  const fields = shownFields(s, data.canMoney, s.groupBy === "stage");
  const scroll = s.columns === "scroll";
  return (
    <div
      // Both modes can scroll across if they must: Scroll by design, Fit only
      // when even squeezed columns can't fit (it never drops to the List
      // until the widget is genuinely narrow — see LIST_BELOW).
      className="ap-x-scroll flex gap-2 overflow-x-auto overscroll-x-contain"
      style={{ height: BOARD_HEIGHT }}
      data-testid="ap-board"
      data-columns={s.columns}
    >
      {cols.map((col) =>
        col.jobs.length === 0 && s.groupBy === "stage" ? (
          <EmptyLane key={col.id} col={col} width={scroll ? EMPTY_LANE_W : FIT_EMPTY_LANE_W} />
        ) : (
          <div
            key={col.id}
            className={cn(
              "flex flex-col rounded-md bg-bp-subtle",
              // Scroll: every column keeps a readable width and the board
              // scrolls across. Fit: columns share whatever width there is.
              "min-w-0",
            )}
            // Scroll: never narrower than SCROLL_COL_W, but grow to fill the
            // row when there are only a few columns. Fit: share the width
            // evenly, down to FIT_COL_MIN.
            style={{
              height: BOARD_HEIGHT,
              flex: scroll ? `1 0 ${SCROLL_COL_W}px` : `1 1 0px`,
              minWidth: scroll ? undefined : FIT_COL_MIN,
            }}
            data-testid={`ap-col-${col.id}`}
          >
            <ColumnHeader col={col} canMoney={data.canMoney} />
            <ColumnBody testId={`ap-col-body-${col.id}`}>
              {col.jobs.map((j) => (
                <Card
                  key={j.id}
                  job={j}
                  fields={fields}
                  stages={data.stages}
                  overdue={overdueOf(j.id)}
                  onOpen={() => navigate(`/projects/${j.id}`)}
                />
              ))}
            </ColumnBody>
          </div>
        ),
      )}
    </div>
  );
}

function BoardSkeleton({ cols = 8 }: { cols?: number }) {
  return (
    <div className="flex gap-2" style={{ height: BOARD_HEIGHT }} data-testid="ap-skeleton">
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i} className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-md bg-bp-subtle p-1.5">
          <Skeleton className="mb-1 mt-1 h-3 w-16" />
          {Array.from({ length: i % 3 === 0 ? 1 : i % 3 === 1 ? 3 : 2 }).map((__, k) => (
            <Skeleton key={k} className="h-10 w-full rounded-md" />
          ))}
        </div>
      ))}
    </div>
  );
}

// ── List (fallback) ─────────────────────────────────────────────────────────

const LIST_HEIGHT = 276;
/** List columns, left to right after the job name. */
const LIST_ORDER: ApField[] = ["client", "overdue", "stageChip", "progress", "value"];

function ListView({
  data,
  s,
  overdueOf,
}: {
  data: ActiveProjectsResponse;
  s: ApSettings;
  overdueOf: (id: string) => number;
}) {
  const [, navigate] = useLocation();
  // The list always shows the stage chip (it has no columns to say it).
  const fields = shownFields({ ...s, fields: s.fields.map((f) => (f.key === "stageChip" ? { ...f, on: true } : f)) }, data.canMoney, false);
  const jobs = (s.showPrecon ? data.jobs : data.jobs.filter((j) => j.phase === "construction")).slice();
  return (
    <div className="overflow-y-auto overscroll-contain ap-col-scroll" style={{ maxHeight: LIST_HEIGHT }} data-testid="ap-list">
      {jobs.map((j) => (
        <button
          key={j.id}
          type="button"
          onClick={() => navigate(`/projects/${j.id}`)}
          className="flex h-8 w-full items-center gap-2 rounded px-1.5 text-left text-[13px] hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid={`ap-row-${j.id}`}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: stageColor(j, data.stages) }} />
          <span className="min-w-0 flex-1 truncate text-bp-card-foreground">{j.name}</span>
          {/* Fixed left-to-right order (Jed, 12-10): … · stage chip
              (right-aligned) · completion bar · value on the far right.
              Every cell has a FIXED width so each sits in a straight column
              from row to row. Ticks in Edit still say which ones show. */}
          {LIST_ORDER.filter((k) => fields.includes(k)).map((k) =>
            k === "stageChip" ? (
              <span key={k} className="flex w-[128px] shrink-0 justify-end">
                <StageChip job={j} stages={data.stages} />
              </span>
            ) : k === "value" ? (
              <span key={k} className="w-16 shrink-0 text-right">
                <Value job={j} />
              </span>
            ) : k === "progress" ? (
              <span key={k} className="w-[150px] shrink-0">
                <ProgressBar job={j} />
              </span>
            ) : k === "client" ? (
              <span key={k} className="w-[120px] shrink-0 truncate text-[12px] text-bp-muted">
                {j.clientName ?? ""}
              </span>
            ) : (
              <span key={k} className="w-[72px] shrink-0 text-right">
                <OverdueChip n={overdueOf(j.id)} />
              </span>
            ),
          )}
        </button>
      ))}
      {jobs.length === 0 && <div className="py-6 text-center text-[13px] text-bp-muted">No active jobs</div>}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2 py-1" data-testid="ap-skeleton">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-3 flex-1" />
          <Skeleton className="h-3 w-12" />
          <Skeleton className="h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

// ── Phone: swipe between stage columns ─────────────────────────────────────

function PhoneBoard({
  data,
  s,
  overdueOf,
}: {
  data: ActiveProjectsResponse;
  s: ApSettings;
  overdueOf: (id: string) => number;
}) {
  const [, navigate] = useLocation();
  const cols = buildColumns(data, s);
  const fields = shownFields(s, data.canMoney, s.groupBy === "stage");
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const go = (i: number) => {
    const el = track.current;
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
  };
  return (
    <div data-testid="ap-phone">
      <div className="-mx-1 mb-2 flex gap-1 overflow-x-auto px-1 pb-1">
        {cols.map((c, i) => (
          <button
            key={c.id}
            type="button"
            onClick={() => go(i)}
            className={cn(
              "shrink-0 rounded-full px-2.5 py-1 text-[12px] tabular-nums",
              i === at ? "bg-primary/10 font-medium text-primary" : "text-bp-muted",
            )}
            data-testid={`ap-pill-${c.id}`}
          >
            {c.title} {c.jobs.length}
          </button>
        ))}
      </div>
      <div
        ref={track}
        onScroll={(e) => {
          const el = e.currentTarget;
          setAt(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
        }}
        className="flex snap-x snap-mandatory overflow-x-auto"
        style={{ scrollbarWidth: "none" }}
      >
        {cols.map((col) => (
          <div key={col.id} className="w-full shrink-0 snap-start px-0.5">
            <div className="flex flex-col rounded-md bg-bp-subtle" style={{ height: BOARD_HEIGHT }}>
              <ColumnHeader col={col} canMoney={data.canMoney} />
              <ColumnBody testId={`ap-phone-col-${col.id}`}>
                {col.jobs.length === 0 && <div className="py-6 text-center text-[12px] text-bp-muted">No jobs at this status</div>}
                {col.jobs.map((j) => (
                  <Card
                    key={j.id}
                    job={j}
                    fields={fields}
                    stages={data.stages}
                    overdue={overdueOf(j.id)}
                    onOpen={() => navigate(`/projects/${j.id}`)}
                  />
                ))}
              </ColumnBody>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 text-[11px] text-bp-muted">
        {cols[at]?.title ?? ""} · {at + 1} of {cols.length} · swipe for the next status
      </div>
    </div>
  );
}

// ── Edit (⋮ → Edit) ─────────────────────────────────────────────────────────

const SAVE_AFTER_MS = 400;

function SortableField({
  f,
  onToggle,
  disabledHint,
}: {
  f: { key: ApField; on: boolean };
  onToggle: (on: boolean) => void;
  disabledHint?: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: f.key });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      className="flex items-center gap-2 rounded py-1.5 hover:bg-bp-subtle"
      data-testid={`ap-edit-field-${f.key}`}
    >
      <button
        type="button"
        className="cursor-grab touch-none rounded p-0.5 text-bp-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Drag to reorder ${AP_FIELD_LABELS[f.key]}`}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>
      <Checkbox checked={f.on} onCheckedChange={(v) => onToggle(v === true)} id={`ap-f-${f.key}`} />
      <label htmlFor={`ap-f-${f.key}`} className="flex-1 cursor-pointer text-[14px] text-bp-card-foreground">
        {AP_FIELD_LABELS[f.key]}
      </label>
      <span className="text-[12px] text-bp-muted">{disabledHint ?? AP_FIELD_HINTS[f.key]}</span>
    </div>
  );
}

function Segmented<T extends string>({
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
    <div className="inline-flex rounded-md bg-bp-subtle p-0.5" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-7 rounded px-3 text-[13px] outline-none transition-colors",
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

function EditPanel({
  settings,
  onChange,
  onClose,
  canMoney,
}: {
  settings: ApSettings;
  onChange: (next: ApSettings) => void;
  onClose: () => void;
  canMoney: boolean;
}) {
  const [draft, setDraft] = useState(settings);
  const timer = useRef<number | null>(null);
  const pending = useRef<ApSettings | null>(null);
  const persist = useRef(onChange);
  persist.current = onChange;
  const flush = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
    if (pending.current) persist.current(pending.current);
    pending.current = null;
  };
  const change = (next: ApSettings) => {
    setDraft(next);
    pending.current = next;
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, SAVE_AFTER_MS);
  };
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = draft.fields.findIndex((f) => f.key === e.active.id);
    const to = draft.fields.findIndex((f) => f.key === e.over!.id);
    change({ ...draft, fields: arrayMove(draft.fields, from, to) });
  };

  const row = (label: string, hint: string, control: ReactNode) => (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <div className="text-[14px] text-bp-card-foreground">{label}</div>
        <div className="text-[12px] text-bp-muted">{hint}</div>
      </div>
      {control}
    </div>
  );
  const heading = (t: string, right?: string) => (
    <div className="flex items-baseline justify-between pt-3">
      <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">{t}</span>
      {right && <span className="text-[11px] text-bp-muted">{right}</span>}
    </div>
  );
  const onCount = draft.fields.filter((f) => f.on).length;

  return (
    <div className="px-5 pb-4 pt-4" data-testid="ap-edit">
      <div className="flex items-center justify-between">
        <div className="text-[15px] font-semibold text-bp-card-foreground">Edit Active Projects</div>
        <button
          type="button"
          onClick={() => {
            flush();
            onClose();
          }}
          className="rounded p-1 text-bp-muted hover:bg-bp-subtle focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label="Close"
          data-testid="ap-edit-close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {heading("View")}
      {row(
        "View",
        "narrow widgets always use the list",
        <Segmented
          value={draft.view}
          label="View"
          testId="ap-edit-view"
          options={[
            { value: "list", label: "List" },
            { value: "board", label: "Board" },
          ]}
          onChange={(v) => change({ ...draft, view: v })}
        />,
      )}
      {row(
        "Columns",
        draft.columns === "fit" ? "squeeze every stage in" : "roomy columns · scroll across",
        <Segmented
          value={draft.columns}
          label="Columns"
          testId="ap-edit-columns"
          options={[
            { value: "fit", label: "Fit all" },
            { value: "scroll", label: "Scroll" },
          ]}
          onChange={(v) => change({ ...draft, columns: v })}
        />,
      )}
      {row(
        "Group by",
        "board columns",
        <Segmented
          value={draft.groupBy}
          label="Group by"
          testId="ap-edit-group"
          options={[
            { value: "phase", label: "Phase" },
            { value: "stage", label: "Status" },
          ]}
          onChange={(v) => change({ ...draft, groupBy: v })}
        />,
      )}
      {row(
        "Pre-construction",
        "show Pre-construction jobs (their statuses as columns)",
        <Switch checked={draft.showPrecon} onCheckedChange={(v) => change({ ...draft, showPrecon: v })} data-testid="ap-edit-precon" />,
      )}

      {heading("Card fields", `${onCount + 1} of ${draft.fields.length + 1} · drag to reorder`)}
      <div className="flex items-center gap-2 py-1.5 pl-6">
        <Checkbox checked disabled />
        <span className="flex-1 text-[14px] text-bp-card-foreground">Job name</span>
        <span className="text-[12px] text-bp-muted">always on</span>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={draft.fields.map((f) => f.key)} strategy={verticalListSortingStrategy}>
          {draft.fields.map((f) => (
            <SortableField
              key={f.key}
              f={f}
              disabledHint={!canMoney && (f.key === "value" || f.key === "progress") ? "needs the financial permission" : undefined}
              onToggle={(on) => change({ ...draft, fields: draft.fields.map((x) => (x.key === f.key ? { ...x, on } : x)) })}
            />
          ))}
        </SortableContext>
      </DndContext>

      <div className="pt-3">
        <button
          type="button"
          className="text-[13px] text-bp-muted hover:text-bp-card-foreground hover:underline focus:outline-none focus-visible:underline"
          onClick={() => change(DEFAULT_AP_SETTINGS)}
          data-testid="ap-edit-reset"
        >
          Reset to default
        </button>
      </div>
    </div>
  );
}

function EditSurface({
  open,
  onClose,
  settings,
  onChange,
  phone,
  canMoney,
}: {
  open: boolean;
  onClose: () => void;
  settings: ApSettings;
  onChange: (next: ApSettings) => void;
  phone: boolean;
  canMoney: boolean;
}) {
  if (phone) {
    return (
      <Drawer open={open} onOpenChange={(o) => !o && onClose()}>
        <DrawerContent className="max-h-[88vh]" data-testid="ap-edit-sheet">
          <DrawerTitle className="sr-only">Edit Active Projects</DrawerTitle>
          <DrawerDescription className="sr-only">Changes apply straight away</DrawerDescription>
          <div className="overflow-y-auto">
            {open && <EditPanel settings={settings} onChange={onChange} onClose={onClose} canMoney={canMoney} />}
          </div>
        </DrawerContent>
      </Drawer>
    );
  }
  return (
    <Popover open={open} onOpenChange={(o) => !o && onClose()}>
      <PopoverAnchor asChild>
        <span className="pointer-events-none absolute right-3 top-0 h-px w-px" aria-hidden />
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={4}
        collisionPadding={12}
        className="max-h-[min(640px,var(--radix-popover-content-available-height))] w-[420px] overflow-y-auto p-0"
        onFocusOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
        }}
        data-testid="ap-edit-popover"
      >
        <EditPanel settings={settings} onChange={onChange} onClose={onClose} canMoney={canMoney} />
      </PopoverContent>
    </Popover>
  );
}

// ── Menu (⋮) and folded row — drawn by BusinessOverview ──────────────────────

export function ActiveProjectsMenuItems({
  widget,
  onUpdate,
  onOpenEdit,
}: {
  widget: Widget;
  onUpdate: (w: Widget) => void;
  onOpenEdit: () => void;
}) {
  const s = readApSettings(widget);
  return (
    <>
      <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">View</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={s.view} onValueChange={(v) => saveAp(widget, onUpdate, { ap: { ...s, view: v as ApSettings["view"] } })}>
        <DropdownMenuRadioItem value="board" data-testid="ap-menu-view-board">
          <Kanban className="mr-2 h-3.5 w-3.5" />
          Board
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="list" data-testid="ap-menu-view-list">
          <ListIcon className="mr-2 h-3.5 w-3.5" />
          List
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">Columns</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={s.columns}
        onValueChange={(v) => saveAp(widget, onUpdate, { ap: { ...s, columns: v as ApSettings["columns"] } })}
      >
        <DropdownMenuRadioItem value="fit" data-testid="ap-menu-columns-fit">
          Fit all
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="scroll" data-testid="ap-menu-columns-scroll">
          Scroll across
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuLabel className="text-[11px] font-medium uppercase tracking-[0.06em] text-bp-muted">Group by</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={s.groupBy}
        onValueChange={(v) => saveAp(widget, onUpdate, { ap: { ...s, groupBy: v as ApSettings["groupBy"] } })}
      >
        <DropdownMenuRadioItem value="stage" data-testid="ap-menu-group-stage">
          Status
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="phase" data-testid="ap-menu-group-phase">
          Phase
        </DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={onOpenEdit} data-testid="ap-menu-edit">
        <SlidersHorizontal className="mr-2 h-3.5 w-3.5" />
        Edit…
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => saveAp(widget, onUpdate, { folded: true })} data-testid="ap-menu-fold">
        <ChevronDown className="mr-2 h-3.5 w-3.5" />
        Fold to one line
      </DropdownMenuItem>
    </>
  );
}

/** "› Active Projects · 9 building · 7 pre-con" */
export function ActiveProjectsFoldedRow({
  widget,
  onUpdate,
  onRemove,
}: {
  widget: Widget;
  onUpdate: (w: Widget) => void;
  onRemove?: () => void;
}) {
  const q = useActiveProjects();
  const unfold = () => saveAp(widget, onUpdate, { folded: false });
  let summary: ReactNode = <Skeleton className="inline-block h-3 w-40 align-middle" />;
  if (q.isError) summary = <span className="text-bp-muted">Couldn't load jobs</span>;
  else if (q.data) {
    const building = q.data.jobs.filter((j) => j.phase === "construction").length;
    const precon = q.data.jobs.length - building;
    summary = (
      <span className="tabular-nums">
        {building} building <span className="text-bp-muted">·</span> {precon} pre-con
      </span>
    );
  }
  return (
    <FoldedShell title={widget.title || "Active Projects"} summary={summary} onUnfold={unfold} onRemove={onRemove} testId="ap-folded" />
  );
}

export function FoldedShell({
  title,
  summary,
  onUnfold,
  onRemove,
  testId,
}: {
  title: string;
  summary: ReactNode;
  onUnfold: () => void;
  onRemove?: () => void;
  testId: string;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onUnfold}
      onKeyDown={(e) => e.key === "Enter" && onUnfold()}
      className="group flex h-10 cursor-pointer items-center gap-2 rounded-lg px-3 text-[13px] hover:bg-bp-subtle"
      data-testid={testId}
    >
      <ChevronRight className="h-3.5 w-3.5 text-bp-muted" />
      <span className="font-medium text-bp-card-foreground">{title}</span>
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
            <DropdownMenuItem onClick={onUnfold}>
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

/** Below this the board can't fit its columns; it falls back to the list. */
const LIST_BELOW = 480;

export default function BusinessActiveProjectsWidget({ widget, onUpdate, isConfiguring, onCloseConfig }: WidgetProps) {
  const s = readApSettings(widget);
  const q = useActiveProjects();
  const isMobile = useIsMobile();
  const [ref, width] = useWidth();
  const [, navigate] = useLocation();
  const overdueOn = s.fields.some((f) => f.key === "overdue" && f.on);
  // Only fetched when the optional Overdue field is on.
  const attention = useQuery<AttentionResponse>({ queryKey: ["/api/business/attention"], enabled: overdueOn });
  const overdueMap = new Map((attention.data?.projects ?? []).map((p) => [p.projectId, p.overdue]));
  const overdueOf = (id: string) => (overdueOn ? overdueMap.get(id) ?? 0 : 0);

  // Board stays a board down to about a third of the dashboard; below that
  // it's the List whatever the setting (phones have their own swipe board).
  const narrow = width > 0 && width < LIST_BELOW;
  const mode: "phone" | "list" | "board" = isMobile ? (s.view === "list" ? "list" : "phone") : s.view === "list" || narrow ? "list" : "board";

  let body: ReactNode;
  if (q.isError) {
    body = (
      <div className="flex h-24 flex-col items-center justify-center gap-2 text-[13px] text-bp-muted">
        Couldn't load active jobs
        <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
          Retry
        </Button>
      </div>
    );
  } else if (!q.data) {
    body = mode === "list" ? <ListSkeleton /> : <BoardSkeleton cols={mode === "phone" ? 1 : 8} />;
  } else if (mode === "phone") {
    body = <PhoneBoard data={q.data} s={s} overdueOf={overdueOf} />;
  } else if (mode === "list") {
    body = <ListView data={q.data} s={s} overdueOf={overdueOf} />;
  } else {
    body = <Board data={q.data} s={s} overdueOf={overdueOf} />;
  }

  const total = q.data?.jobs.length ?? 0;
  const building = q.data?.jobs.filter((j) => j.phase === "construction").length ?? 0;

  return (
    <div ref={ref} className="relative px-4 pb-3 pt-1" data-testid="active-projects" data-layout={mode}>
      {body}
      <div className="mt-2 flex items-center justify-between text-[11px] text-bp-muted">
        <span className="tabular-nums">
          {q.data ? (
            <>
              {total} active · {building} building · {total - building} pre-con
              {mode === "list" && narrow && s.view === "board" && " · widen the widget for the board"}
            </>
          ) : (
            " "
          )}
        </span>
        <button
          type="button"
          onClick={() => navigate("/business/projects")}
          className="inline-flex items-center gap-1 hover:text-bp-card-foreground hover:underline"
          data-testid="ap-all-projects"
        >
          All projects <ArrowRight className="h-3 w-3" />
        </button>
      </div>
      <EditSurface
        open={!!isConfiguring}
        onClose={() => onCloseConfig?.()}
        settings={s}
        onChange={(next) => onUpdate && saveAp(widget, onUpdate, { ap: next })}
        phone={isMobile}
        canMoney={!!q.data?.canMoney}
      />
    </div>
  );
}
