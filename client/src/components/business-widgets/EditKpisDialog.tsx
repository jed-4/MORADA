/**
 * Edit KPIs — Figma GNyHL1xZ3M92lmyg7iipPt "Edit KPIs dialog · v3" (17:841).
 *
 * Left: KPIs grouped Jobs / Money, drag to reorder within a
 * group, one row per KPI (Revenue and Outstanding carry a Morada / Xero source
 * switch instead of appearing twice), optional target per ticked row.
 * Right: View, Columns, Show, and a live preview that renders the real widget
 * body with the unsaved choices. Nothing is saved until Save; Cancel, the X,
 * Esc and (on a phone) swiping the sheet down all throw the draft away.
 */
import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type Modifier,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ChevronDown, GripVertical, Info, Lock, X } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from "@/components/ui/drawer";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import {
  ACCENT_VAR,
  DEFAULT_SELECTED_KPIS,
  KPI_DEFINITIONS,
  type KPIKey,
  type KPIPeriod,
} from "./kpiDefinitions";
import {
  KPI_GROUPS,
  MERGED,
  itemIdOf,
  keyFor,
  normalizeSelection,
  readKpiSettings,
  type KpiColumns,
  type KpiItemId,
  type KpiSettings,
  type KpiSource,
  type KpiTargets,
  type MergedKpiId,
  type PipelineStages,
  PIPELINE_STAGE_LABEL,
} from "./kpiSettings";
import { targetSlot } from "./BusinessKPIsList";
import { CashConfigPanel, KpiWidgetBody, type KpiAccess } from "./BusinessKPIsWidget";

const PERIOD_SUFFIX: Record<KPIPeriod, string> = { month: "/ month", quarter: "/ quarter", year: "/ FY" };
const MERGED_LABEL: Record<MergedKpiId, string> = { revenue: "Revenue", outstanding: "Outstanding" };

/** Rows only move up and down (no @dnd-kit/modifiers in the bundle). */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });

const isMerged = (item: KpiItemId): item is MergedKpiId => item in MERGED;

/** Ticked rows first, in their saved order, then the rest in default order. */
function initialOrder(keys: KPIKey[]): KpiItemId[][] {
  const tickedItems = keys.map(itemIdOf);
  return KPI_GROUPS.map((g) => [
    ...tickedItems.filter((id) => g.items.includes(id)),
    ...g.items.filter((id) => !tickedItems.includes(id)),
  ]);
}

// ---- Small controls ---------------------------------------------------------

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  size = "md",
  testId,
}: {
  value: T;
  options: { value: T; label: string; disabled?: boolean; title?: string }[];
  onChange: (v: T) => void;
  size?: "sm" | "md";
  testId?: string;
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-[7px] bg-bp-subtle p-0.5" role="radiogroup" data-testid={testId}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={o.disabled}
            title={o.title}
            onClick={(e) => {
              e.stopPropagation();
              onChange(o.value);
            }}
            className={cn(
              "whitespace-nowrap rounded-[5px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              size === "sm" ? "h-[22px] px-2 text-[11px]" : "h-[26px] px-3 text-[12px]",
              active
                ? "bg-bp-card font-semibold text-primary shadow-[0_1px_2px_rgba(35,38,45,0.08)]"
                : "text-bp-muted hover:text-bp-card-foreground",
            )}
            data-testid={testId ? `${testId}-${o.value}` : undefined}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

function FinancialTag() {
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-md bg-[hsl(var(--amber-light))] pl-1.5 pr-[7px] text-[11px] font-medium text-[hsl(36_66%_29%)] dark:text-bp-amber">
      <Lock className="h-[11px] w-[11px]" />
      Financial
    </span>
  );
}

function TargetField({
  item,
  kpiKey,
  period,
  targets,
  onChange,
}: {
  item: KpiItemId;
  kpiKey: KPIKey;
  period: KPIPeriod;
  targets: KpiTargets;
  onChange: (next: KpiTargets) => void;
}) {
  const def = KPI_DEFINITIONS[kpiKey];
  const slot = targetSlot(def, period);
  const current = targets[kpiKey]?.[slot];
  const prefix = def.format === "currency" ? "$" : def.format === "percent" ? "%" : "#";
  const suffix = def.periodFilter ? PERIOD_SUFFIX[period] : "";
  return (
    <label
      className="flex h-[30px] w-full items-center gap-1 rounded-[7px] border border-bp-border bg-bp-card px-2 text-[12px] focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-primary/15"
      onClick={(e) => e.stopPropagation()}
    >
      <span className="text-bp-muted">{prefix}</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        placeholder="Add target"
        aria-label={`${def.label} target${suffix ? ` ${suffix}` : ""}`}
        value={current ?? ""}
        onChange={(e) => {
          const raw = e.target.value;
          const n = raw === "" ? undefined : Number(raw);
          const forKey = { ...(targets[kpiKey] ?? {}) };
          if (n === undefined || !Number.isFinite(n) || n <= 0) delete forKey[slot];
          else forKey[slot] = n;
          onChange({ ...targets, [kpiKey]: forKey });
        }}
        className="h-full min-w-0 flex-1 bg-transparent font-medium text-bp-card-foreground outline-none placeholder:font-normal placeholder:text-bp-muted [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        data-testid={`kpi-target-${item}`}
      />
      {suffix && <span className="shrink-0 text-[11px] text-bp-muted">{suffix}</span>}
    </label>
  );
}

// ---- One KPI row --------------------------------------------------------------

interface RowProps {
  item: KpiItemId;
  ticked: boolean;
  source: KpiSource;
  access: KpiAccess;
  period: KPIPeriod;
  targets: KpiTargets;
  cash: KpiSettings["cash"];
  pipeline: PipelineStages;
  /** Job count: also showing the jobs' $ total. */
  showValue: boolean;
  compact: boolean;
  onToggle: (on: boolean) => void;
  onSource: (s: KpiSource) => void;
  onTargets: (t: KpiTargets) => void;
  onCash: (c: KpiSettings["cash"]) => void;
  onPipeline: (p: PipelineStages) => void;
  onShowValue: (on: boolean) => void;
}

/**
 * (i) next to a KPI name: what the figure is and where it comes from. Hover
 * on desktop; tap on a phone (Radix tooltips ignore touch, so a click opens
 * it too). Follows the Morada / Xero switch because `kpiKey` is the concrete key.
 */
function KpiInfo({ kpiKey, label }: { kpiKey: KPIKey; label: string }) {
  const [open, setOpen] = useState(false);
  const def = KPI_DEFINITIONS[kpiKey];
  return (
    <Tooltip open={open} onOpenChange={setOpen} delayDuration={150}>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="-m-1 flex shrink-0 items-center justify-center rounded p-1 text-bp-muted/70 hover:text-bp-card-foreground focus-visible:text-bp-card-foreground"
          aria-label={`How ${label} is worked out`}
          data-testid={`kpi-info-${kpiKey}`}
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="bottom"
        align="start"
        collisionPadding={12}
        className="max-w-[300px] space-y-1.5 px-3 py-2.5 text-[12px] leading-snug"
        data-testid={`kpi-info-content-${kpiKey}`}
      >
        <p className="font-semibold">
          {def.label}
          {def.labelDetail ? <span className="font-normal text-muted-foreground"> · {def.labelDetail}</span> : null}
        </p>
        <p>{def.source}</p>
        <p className="text-muted-foreground">
          {def.periodFilter
            ? "Follows the period: month or quarter to date, or financial year to date. The comparison is the same time last year: last FY to today's date, or the same month or quarter last year up to the same day."
            : "Always as of today; the period doesn't change it."}
        </p>
      </TooltipContent>
    </Tooltip>
  );
}

function KpiRow(props: RowProps) {
  const { item, ticked, source, access, period, targets, cash, pipeline, showValue, compact } = props;
  const key = keyFor(item, source);
  const def = KPI_DEFINITIONS[key];
  const locked = !access.canSee(key);
  const needsXero = !!def.requiresXero && !access.xeroConnected;
  const label = isMerged(item) ? MERGED_LABEL[item] : def.label;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item,
  });

  const sourceCell = isMerged(item) ? (
    <div className="flex items-center gap-1.5">
      <Segmented
        size="sm"
        value={source}
        onChange={props.onSource}
        options={[
          { value: "morada", label: "Morada" },
          {
            value: "xero",
            label: "Xero",
            disabled: !access.xeroConnected,
            title: access.xeroConnected ? undefined : "Connect Xero to use it as the source",
          },
        ]}
        testId={`kpi-source-${item}`}
      />
      {!access.xeroConnected && (
        <Link
          href="/settings?tab=integrations"
          className="text-[11px] font-semibold text-primary hover:underline"
          data-testid={`kpi-connect-xero-${item}`}
        >
          Connect
        </Link>
      )}
    </div>
  ) : def.jobStage ? (
    <Segmented
      size="sm"
      value={showValue && access.canSeeMoney ? "value" : "count"}
      onChange={(v) => props.onShowValue(v === "value")}
      options={[
        { value: "count", label: "Count" },
        {
          value: "value",
          label: "Count + $",
          disabled: !access.canSeeMoney,
          title: access.canSeeMoney ? "Also show the jobs' total value" : "Needs the financial dashboard permission",
        },
      ]}
      testId={`kpi-jobvalue-${item}`}
    />
  ) : item === "pipeline_value" ? (
    <Segmented
      size="sm"
      value={pipeline}
      onChange={props.onPipeline}
      options={(["lead", "pre_construction", "both"] as const).map((v) => ({ value: v, label: PIPELINE_STAGE_LABEL[v] }))}
      testId="kpi-pipeline-stages"
    />
  ) : item === "cash_xero" && !needsXero ? (
    <Segmented
      size="sm"
      value={cash.showAccounts ? "accounts" : "total"}
      onChange={(v) => props.onCash({ ...cash, showAccounts: v === "accounts" })}
      options={[
        { value: "total", label: "Total" },
        { value: "accounts", label: "+ Accounts", title: "Also list each bank account's balance" },
      ]}
      testId="kpi-cash-show-accounts"
    />
  ) : needsXero ? (
    <span className="inline-flex h-5 items-center gap-1 rounded-md bg-bp-subtle px-[7px] text-[11px]">
      <span className="text-bp-muted">Requires Xero ·</span>
      <Link href="/settings?tab=integrations" className="font-semibold text-primary hover:underline">
        Connect
      </Link>
    </span>
  ) : (
    <span className="text-[12px] text-bp-muted">{def.requiresXero ? "Xero" : "Morada"}</span>
  );

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "group/kpirow relative border-b border-bp-border bg-bp-card",
        isDragging && "z-10 shadow-md",
      )}
      data-testid={`kpi-edit-row-${item}`}
    >
      <div
        className={cn(
          "grid min-h-[36px] items-center gap-x-2.5 px-1 py-1",
          compact
            ? "grid-cols-[14px_16px_minmax(0,1fr)]"
            : "grid-cols-[14px_16px_minmax(0,1fr)_150px_150px]",
        )}
      >
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          className="flex h-5 w-3.5 cursor-grab touch-none items-center justify-center rounded text-bp-muted opacity-100 transition-opacity active:cursor-grabbing md:opacity-0 md:group-hover/kpirow:opacity-100 md:focus-visible:opacity-100"
          aria-label={`Reorder ${label}`}
          data-testid={`kpi-drag-${item}`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        <Checkbox
          checked={ticked && !locked}
          disabled={locked}
          onCheckedChange={(v) => props.onToggle(!!v)}
          aria-label={`Show ${label}`}
          data-testid={`kpi-check-${item}`}
        />
        <div className={cn("flex min-w-0 items-center gap-2", locked && "opacity-50")}>
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: `hsl(var(${ACCENT_VAR[def.accent]}))` }}
            aria-hidden
          />
          <span
            className={cn("truncate text-[13px] font-medium", ticked ? "text-bp-card-foreground" : "text-bp-muted")}
          >
            {label}
          </span>
          <KpiInfo kpiKey={key} label={label} />
          {def.financialGated && <FinancialTag />}
        </div>
        {!compact && (
          <>
            <div className={cn(locked && "opacity-50")}>{sourceCell}</div>
            <div>
              {ticked && !locked ? (
                <TargetField item={item} kpiKey={key} period={period} targets={targets} onChange={props.onTargets} />
              ) : null}
            </div>
          </>
        )}
      </div>
      {compact && !locked && (isMerged(item) || ticked || needsXero) && (
        // Phone: source and target sit on a second line under the name.
        <div className="flex items-center gap-2 pb-2 pl-[46px] pr-1">
          {(isMerged(item) || needsXero || item === "pipeline_value" || item === "cash_xero" || def.jobStage) && sourceCell}
          {ticked && (
            <div className="min-w-0 flex-1">
              <TargetField item={item} kpiKey={key} period={period} targets={targets} onChange={props.onTargets} />
            </div>
          )}
        </div>
      )}
      {item === "cash_xero" && ticked && access.xeroConnected && (
        <div className="pb-1 pl-[46px]">
          <CashConfigPanel cashConfig={cash} onChange={props.onCash} xeroConnected={access.xeroConnected} />
        </div>
      )}
    </div>
  );
}

// ---- Dialog ---------------------------------------------------------------------

export function EditKpisDialog({
  widgetTitle,
  viewName,
  config,
  access,
  onCancel,
  onSave,
}: {
  widgetTitle?: string;
  viewName?: string;
  config: Record<string, any>;
  access: KpiAccess;
  onCancel: () => void;
  onSave: (next: KpiSettings) => void;
}) {
  const isPhone = useIsMobile();
  // Everything below is a draft, seeded once from the saved config.
  const [initial] = useState(() => ({
    settings: readKpiSettings(config),
    dropped: normalizeSelection(config.selectedKpis).droppedXero,
  }));
  const base = initial.settings;
  const [order, setOrder] = useState<KpiItemId[][]>(() => initialOrder(base.keys));
  const [ticked, setTicked] = useState<Set<KpiItemId>>(() => new Set(base.keys.map(itemIdOf)));
  const [sources, setSources] = useState(base.sources);
  const [targets, setTargets] = useState<KpiTargets>(base.targets);
  const [view, setView] = useState(base.view);
  const [columns, setColumns] = useState<KpiColumns>(base.columns);
  const [showChange, setShowChange] = useState(base.showChange);
  const [showTarget, setShowTarget] = useState(base.showTarget);
  const [cash, setCash] = useState(base.cash);
  const [pipeline, setPipeline] = useState<PipelineStages>(base.pipeline);
  const [jobValues, setJobValues] = useState<KPIKey[]>(base.jobValues);
  const [displayOpen, setDisplayOpen] = useState(false);

  const sourceFor = (item: KpiItemId): KpiSource => (isMerged(item) ? sources[item] : "morada");

  const draft: KpiSettings = useMemo(() => {
    const keys = order.flatMap((items) =>
      items.filter((id) => ticked.has(id) && access.canSee(keyFor(id, sourceFor(id)))).map((id) => keyFor(id, sourceFor(id))),
    );
    return { ...base, keys, sources, targets, view, columns, showChange, showTarget, cash, pipeline, jobValues };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, ticked, sources, targets, view, columns, showChange, showTarget, cash, pipeline, jobValues]);

  const total = KPI_GROUPS.reduce((n, g) => n + g.items.length, 0);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const onDragEnd = (g: number) => (e: DragEndEvent) => {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setOrder((prev) => {
      const list = prev[g];
      const from = list.indexOf(active.id as KpiItemId);
      const to = list.indexOf(over.id as KpiItemId);
      if (from < 0 || to < 0) return prev;
      const next = prev.slice();
      next[g] = arrayMove(list, from, to);
      return next;
    });
  };

  const setSource = (item: MergedKpiId, s: KpiSource) => {
    if (sources[item] === s) return;
    // The target follows the KPI, not the source.
    const fromKey = MERGED[item][sources[item]];
    const toKey = MERGED[item][s];
    setTargets((prev) => {
      if (!prev[fromKey]) return prev;
      const next = { ...prev, [toKey]: prev[fromKey] };
      delete next[fromKey];
      return next;
    });
    setSources((prev) => ({ ...prev, [item]: s }));
  };

  const reset = () => {
    setOrder(initialOrder(DEFAULT_SELECTED_KPIS));
    setTicked(new Set(DEFAULT_SELECTED_KPIS.map(itemIdOf)));
    setSources({ revenue: "morada", outstanding: "morada" });
    setView("tiles");
    setColumns("auto");
    setShowChange(true);
    setShowTarget(true);
    setPipeline("both");
    setJobValues([]);
  };

  const subtitle = [widgetTitle || "Business KPIs", viewName].filter(Boolean).join(" · ");

  // ---- pieces shared by the dialog and the sheet ----

  const list = (
    <div data-testid="kpi-edit-list">
      <div
        className={cn(
          "grid h-7 items-center gap-x-2.5 pl-1 text-[11px] font-medium text-bp-muted",
          isPhone ? "grid-cols-[minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_150px_150px]",
        )}
      >
        <span data-testid="kpi-edit-count">
          {draft.keys.length} of {total} shown · drag to reorder
        </span>
        {!isPhone && <span>Source</span>}
        {!isPhone && <span>Target</span>}
      </div>
      {KPI_GROUPS.map((g, gi) => (
        <section key={g.title} data-testid={`kpi-edit-group-${gi}`}>
          <h4 className="pb-1 pl-1 pt-3.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-bp-muted">{g.title}</h4>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[verticalOnly]}
            onDragEnd={onDragEnd(gi)}
          >
            <SortableContext items={order[gi]} strategy={verticalListSortingStrategy}>
              <div>
                {order[gi].map((item) => (
                  <KpiRow
                    key={item}
                    item={item}
                    ticked={ticked.has(item)}
                    source={sourceFor(item)}
                    access={access}
                    period={base.period}
                    targets={targets}
                    cash={cash}
                    pipeline={pipeline}
                    onPipeline={setPipeline}
                    showValue={jobValues.includes(item as KPIKey)}
                    onShowValue={(on) =>
                      setJobValues((prev) =>
                        on ? [...prev.filter((k) => k !== item), item as KPIKey] : prev.filter((k) => k !== item),
                      )
                    }
                    compact={isPhone}
                    onToggle={(on) =>
                      setTicked((prev) => {
                        const next = new Set(prev);
                        if (on) next.add(item);
                        else next.delete(item);
                        return next;
                      })
                    }
                    onSource={(s) => isMerged(item) && setSource(item, s)}
                    onTargets={setTargets}
                    onCash={setCash}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </section>
      ))}
      {initial.dropped.length > 0 && (
        <p className="pt-3 text-[11px] text-bp-muted" data-testid="kpi-edit-merged-note">
          {initial.dropped.map((id) => MERGED_LABEL[id]).join(" and ")} had both Morada and Xero ticked; Morada is kept. Switch
          the source if you'd rather see Xero.
        </p>
      )}
    </div>
  );

  const display = (
    <div className="flex flex-col gap-2.5" data-testid="kpi-edit-display">
      <span className="text-[12px] font-semibold text-bp-muted">View</span>
      <Segmented
        value={view}
        onChange={setView}
        options={[
          { value: "tiles", label: "Tiles" },
          { value: "list", label: "List" },
        ]}
        testId="kpi-edit-view"
      />
      {view === "tiles" && (
        <>
          <span className="pt-2 text-[12px] font-semibold text-bp-muted">Columns</span>
          <Segmented<KpiColumns>
            value={columns}
            onChange={setColumns}
            options={[
              { value: "auto", label: "Auto" },
              { value: 1, label: "1" },
              { value: 2, label: "2" },
              { value: 3, label: "3" },
              { value: 4, label: "4" },
            ]}
            testId="kpi-edit-columns"
          />
        </>
      )}
      <span className="pt-2 text-[12px] font-semibold text-bp-muted">Show</span>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-bp-card-foreground">
        <label className="flex items-center gap-2">
          <Checkbox checked={showChange} onCheckedChange={(v) => setShowChange(!!v)} data-testid="kpi-edit-show-change" />
          Change
        </label>
        <label className="flex items-center gap-2">
          <Checkbox checked={showTarget} onCheckedChange={(v) => setShowTarget(!!v)} data-testid="kpi-edit-show-target" />
          Target bar
        </label>
      </div>
      <div className="flex items-baseline gap-1.5 pt-2">
        <span className="text-[12px] font-semibold text-bp-muted">Live preview</span>
        <span className="text-[11px] text-bp-muted/80">updates as you edit</span>
      </div>
      <div
        className="pointer-events-none max-h-[420px] overflow-hidden rounded-[10px] border border-bp-border bg-bp-card select-none"
        aria-hidden
        data-testid="kpi-edit-preview"
      >
        <div className="px-4 pb-1 pt-3 text-[13px] font-semibold text-bp-card-foreground">{widgetTitle || "Business KPIs"}</div>
        <KpiWidgetBody settings={draft} access={access} preview />
      </div>
    </div>
  );

  const footer = (
    <div className="flex items-center gap-2.5 border-t border-bp-border bg-[hsl(var(--sidebar))] px-6 py-3">
      <button
        type="button"
        onClick={reset}
        className="text-[13px] font-medium text-bp-muted hover:text-bp-card-foreground"
        data-testid="kpi-edit-reset"
      >
        Reset to default
      </button>
      <div className="flex-1" />
      <Button variant="outline" size="sm" onClick={onCancel} data-testid="kpi-edit-cancel">
        Cancel
      </Button>
      <Button size="sm" onClick={() => onSave(draft)} data-testid="kpi-edit-save">
        Save
      </Button>
    </div>
  );

  if (isPhone) {
    return (
      <Drawer open onOpenChange={(o) => !o && onCancel()}>
        <DrawerContent className="h-[96dvh] max-h-[96dvh] rounded-t-[16px] p-0" data-testid="kpi-edit-dialog">
          <div className="flex items-center px-4 pb-3 pt-2">
            <div className="min-w-0">
              <DrawerTitle className="text-[18px] font-semibold text-bp-card-foreground">Edit KPIs</DrawerTitle>
              <DrawerDescription className="text-[12px] text-bp-muted">{subtitle}</DrawerDescription>
            </div>
            <div className="flex-1" />
            <button
              type="button"
              onClick={onCancel}
              className="flex h-7 w-7 items-center justify-center rounded-lg bg-bp-subtle text-bp-muted"
              aria-label="Close"
              data-testid="kpi-edit-close"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {/* data-vaul-no-drag: scrolling the list must not drag the sheet. */}
          <div className="min-h-0 flex-1 overflow-y-auto border-t border-bp-border px-4 pb-4" data-vaul-no-drag>
            {list}
            <Collapsible open={displayOpen} onOpenChange={setDisplayOpen} className="mt-4 border-t border-bp-border">
              <CollapsibleTrigger
                className="flex w-full items-center justify-between py-3 text-[13px] font-semibold text-bp-card-foreground"
                data-testid="kpi-edit-display-toggle"
              >
                Display
                <ChevronDown className={cn("h-4 w-4 text-bp-muted transition-transform", displayOpen && "rotate-180")} />
              </CollapsibleTrigger>
              <CollapsibleContent>{display}</CollapsibleContent>
            </Collapsible>
          </div>
          {footer}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onCancel()}>
      <DialogContent
        hideCloseButton
        className="flex max-h-[90vh] w-[95vw] max-w-[1240px] flex-col gap-0 overflow-hidden rounded-2xl p-0"
        data-testid="kpi-edit-dialog"
      >
        <div className="flex items-center border-b border-bp-border px-6 pb-4 pt-[22px]">
          <div className="min-w-0">
            <DialogTitle className="text-[18px] font-semibold leading-tight text-bp-card-foreground">Edit KPIs</DialogTitle>
            <DialogDescription className="mt-0.5 text-[12px] text-bp-muted">{subtitle}</DialogDescription>
          </div>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onCancel}
            className="flex h-7 w-7 items-center justify-center rounded-lg bg-bp-subtle text-bp-muted hover:text-bp-card-foreground"
            aria-label="Close"
            data-testid="kpi-edit-close"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(520px,600px)_minmax(0,1fr)] gap-10 overflow-hidden px-6">
          <div className="min-h-0 overflow-y-auto pb-5 pt-3">{list}</div>
          <div className="min-h-0 overflow-y-auto pb-5 pt-4">{display}</div>
        </div>
        {footer}
      </DialogContent>
    </Dialog>
  );
}
