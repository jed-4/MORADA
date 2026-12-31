/**
 * The schedule as a list: phases with their items under them. One box per row,
 * and it ticks the item done. A click picks the row out; a double-click opens it
 * (on a phone, a tap does). Selecting several
 * rows (the row menu, or ⌘-click) turns the boxes into selection boxes until
 * the selection is cleared.
 *
 * Desktop rows drag by the grip: between rows to reorder, onto one to go inside it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { CheckSquare, ChevronDown, ChevronRight, Copy, FileText, ListPlus, MoreHorizontal, PanelRight, Receipt, Trash2 } from "lucide-react";
import type { ScheduleItem } from "@shared/schema";
import { buildNormalizedOrder, bySortOrder, resolveDisplayParents, type RowPlace } from "@shared/scheduleNesting";
import type { Variance } from "@shared/scheduleEngine";
import type { DayCalendar } from "@shared/scheduleTemplateDates";
import { ActivityNotesPopover } from "@/components/ActivityNotesPopover";
import { invoiceLinkText, useScheduleInvoiceLinks } from "@/components/schedule/ScheduleInvoiceBadge";
import { useSchedulePOs } from "@/components/schedule/ScheduleLinks";
import { DoneBox, ProgressRing, RowGrip, ScheduleStatusPill, StatusPicker, TradeAvatar, VariancePill } from "@/components/schedule/scheduleBits";
import { templateDayRange } from "@/components/schedule/TemplateDayInput";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRowDrag } from "@/hooks/use-row-drag";
import { isItemDone, scheduleRange, type ScheduleStatusOption } from "@/lib/scheduleLook";
import { cn } from "@/lib/utils";

export interface MoradaScheduleListProps {
  items: ScheduleItem[];
  /** The whole schedule, whatever is filtered out of `items`: a move is worked out against all of it. */
  allItems: ScheduleItem[];
  projectId?: string;
  noteCounts?: Record<string, number>;
  statuses: ScheduleStatusOption[];
  workingDaysOf: (item: ScheduleItem) => number;
  openItemId: string | null;
  /** The row last clicked, highlighted the same way as an open one. */
  pickedId: string | null;
  onPick: (id: string) => void;
  /** Each item against the baseline being compared with, while there is one. */
  variance?: Map<string, Variance> | null;
  onEditItem: (item: ScheduleItem) => void;
  onStatusChange?: (item: ScheduleItem, status: string) => void;
  onCompletionToggle?: (item: ScheduleItem, done: boolean) => void;
  selectedItems: Set<string>;
  /** The boxes pick rows instead of ticking them done. */
  selecting: boolean;
  onSelectionChange?: (selectedIds: Set<string>) => void;
  onMoveItem?: (itemId: string, place: RowPlace) => void;
  onDuplicateItem?: (item: ScheduleItem) => void;
  onDeleteItem?: (itemId: string) => void;
  onAddSubItem?: (item: ScheduleItem) => void;
  collapseAll: { collapsed: boolean; key: number };
  locked?: boolean;
  /** Claim chips among the linked records. */
  showInvoices?: boolean;
  isTemplate?: boolean;
  /** A template's working week, for "Day N" labels. */
  templateCalendar?: DayCalendar;
}

/** How far each level steps in. */
const INDENT = 20;

interface FlatRow {
  id: string;
  isParent: boolean;
  depth: number;
}

export function MoradaScheduleList({
  items, allItems, projectId, noteCounts = {}, statuses, workingDaysOf, openItemId, pickedId, onPick, variance,
  onEditItem, onStatusChange, onCompletionToggle, selectedItems, selecting, onSelectionChange,
  onMoveItem, onDuplicateItem, onDeleteItem, onAddSubItem,
  collapseAll, locked = false, showInvoices = true, isTemplate = false, templateCalendar,
}: MoradaScheduleListProps) {
  const isMobile = useIsMobile();
  const invoices = useScheduleInvoiceLinks(projectId);
  const purchaseOrders = useSchedulePOs(isTemplate ? undefined : projectId);
  const [collapsedItems, setCollapsedItems] = useState<Set<string>>(new Set());

  // On each press of Expand or Collapse all, not on every change to the items:
  // that reopened whatever had been folded away.
  const itemsNow = useRef(items);
  itemsNow.current = items;
  useEffect(() => {
    if (!collapseAll.key) return;
    setCollapsedItems(new Set(collapseAll.collapsed ? itemsNow.current.flatMap((i) => i.parentItemId ?? []) : []));
  }, [collapseAll]);

  const toggleSelection = (itemId: string, e?: React.MouseEvent) => {
    if (!onSelectionChange) return;
    e?.stopPropagation();
    const newSelection = new Set(Array.from(selectedItems));
    if (newSelection.has(itemId)) {
      newSelection.delete(itemId);
    } else {
      newSelection.add(itemId);
    }
    onSelectionChange(newSelection);
  };

  const toggleSelectAll = () => {
    if (!onSelectionChange) return;
    if (selectedItems.size === items.length) {
      onSelectionChange(new Set<string>());
    } else {
      onSelectionChange(new Set<string>(items.map(i => i.id)));
    }
  };

  // The Gantt orders its rows the same way: as placed, three levels at most.
  const { rows, kidsOf } = useMemo(() => {
    const sorted = [...items].sort(bySortOrder);
    const ids = sorted.map((i) => i.id);
    const parents = new Map(items.map((i) => [i.id, i.parentItemId]));
    const { displayParentOf, depthOf } = resolveDisplayParents(ids, parents);
    const kidsOf = new Map<string, ScheduleItem[]>();
    for (const i of sorted) {
      const parent = displayParentOf.get(i.id);
      if (parent) kidsOf.set(parent, [...(kidsOf.get(parent) ?? []), i]);
    }
    const rows: FlatRow[] = buildNormalizedOrder(ids, parents, collapsedItems)
      .map((id) => ({ id, isParent: kidsOf.has(id), depth: depthOf.get(id) ?? 0 }));
    return { rows, kidsOf };
  }, [items, collapsedItems]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const drag = useRowDrag({
    rows, items: allItems, scrollRef,
    indentOf: (depth) => 48 + depth * INDENT,
    onMove: (id, place) => {
      // Somewhere it can be seen having landed.
      if (place.parentId) setCollapsedItems((was) => new Set(Array.from(was).filter((c) => c !== place.parentId)));
      onMoveItem?.(id, place);
    },
  });

  const toggleCollapse = (itemId: string) => {
    setCollapsedItems(prev => {
      const newSet = new Set(prev);
      if (newSet.has(itemId)) {
        newSet.delete(itemId);
      } else {
        newSet.add(itemId);
      }
      return newSet;
    });
  };

  if (items.length === 0) {
    return (
      <div className="flex items-center justify-center h-64 text-sm text-muted-foreground">
        <p>No schedule items found</p>
      </div>
    );
  }

  const rangeOf = (a: ScheduleItem["startDate"] | null, b: ScheduleItem["endDate"] | null) =>
    isTemplate && templateCalendar && a && b ? templateDayRange(a, b, templateCalendar) : scheduleRange(a, b);
  const draggable = !locked && !selecting && !isMobile && !!onMoveItem;
  const byId = new Map(items.map((i) => [i.id, i]));

  const boxFor = (item: ScheduleItem, isPhase: boolean) => {
    if (selecting) {
      return (
        <Checkbox
          checked={selectedItems.has(item.id)}
          onCheckedChange={() => toggleSelection(item.id)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Select ${item.name}`}
          className="h-[15px] w-[15px]"
          data-testid={`checkbox-${item.id}`}
        />
      );
    }
    if (isPhase) return null;
    const done = isItemDone(item, statuses);
    return (
      <DoneBox
        done={done}
        onToggle={onCompletionToggle ? () => onCompletionToggle(item, !done) : undefined}
        disabled={!onCompletionToggle}
        label={done ? `${item.name}, done` : `Mark ${item.name} done`}
        testId={`completion-toggle-${item.id}`}
      />
    );
  };

  const statusFor = (item: ScheduleItem) => (onStatusChange
    ? <StatusPicker status={item.status} options={statuses} name={item.name} onPick={(status) => onStatusChange(item, status)} testId={`status-dropdown-${item.id}`} />
    : <ScheduleStatusPill status={item.status} options={statuses} />);

  const linksFor = (item: ScheduleItem) => {
    if (isTemplate) return null;
    const claims = showInvoices ? invoices.byItem.get(item.id) ?? [] : [];
    const orders = purchaseOrders.byItem.get(item.id) ?? [];
    if (!claims.length && !orders.length) return null;
    const chip = "inline-flex h-[18px] max-w-full items-center gap-1 rounded border px-1.5 text-[10.5px] hover:underline";
    return (
      <span className="flex min-w-0 flex-wrap gap-1">
        {claims.map((l) => (
          <Link key={l.invoiceId} href={`/projects/${invoices.projectId}/client-invoices/${l.invoiceId}`} onClick={(e) => e.stopPropagation()} className={cn(chip, "border-[#E2D9EB] bg-[#F5F2F8] text-[#5E4479] dark:border-primary/40 dark:bg-primary/20 dark:text-[#D5CAE0]")} data-testid={`badge-schedule-invoice-${l.invoiceId}`}>
            <Receipt className="h-2.5 w-2.5 flex-shrink-0" /><span className="truncate">{invoiceLinkText(l)}</span>
          </Link>
        ))}
        {orders.map((po) => (
          <Link key={po.id} href={`/projects/${invoices.projectId}/purchase-orders/${po.id}`} onClick={(e) => e.stopPropagation()} className={cn(chip, "border-[#E5E2DC] bg-[#FAF8F5] text-[#2C2825] dark:border-border dark:bg-muted/30 dark:text-foreground")} data-testid={`badge-schedule-po-${po.id}`}>
            <FileText className="h-2.5 w-2.5 flex-shrink-0" /><span className="whitespace-nowrap tabular-nums">{po.poNumber}</span>
          </Link>
        ))}
      </span>
    );
  };

  const durationOf = (item: ScheduleItem) => {
    const n = workingDaysOf(item);
    if ((item.type === "milestone" || item.type === "invoice") && n <= 1) return "Milestone";
    return n > 0 ? `${n}d` : "";
  };

  const menuFor = (item: ScheduleItem, depth: number) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <button type="button" aria-label={`More for ${item.name}`} className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground opacity-0 hover:bg-[hsl(var(--mdt-group))] focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100" data-testid={`button-actions-${item.id}`}>
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem onClick={() => onEditItem(item)}><PanelRight className="mr-2 h-3.5 w-3.5" />View</DropdownMenuItem>
        {onSelectionChange && <DropdownMenuItem onClick={() => toggleSelection(item.id)} data-testid={`menu-select-${item.id}`}><CheckSquare className="mr-2 h-3.5 w-3.5" />Select</DropdownMenuItem>}
        {onAddSubItem && depth < 2 && <DropdownMenuItem onClick={() => onAddSubItem(item)} disabled={locked}><ListPlus className="mr-2 h-3.5 w-3.5" />Add item inside</DropdownMenuItem>}
        {onDuplicateItem && <DropdownMenuItem onClick={() => onDuplicateItem(item)} disabled={locked}><Copy className="mr-2 h-3.5 w-3.5" />Duplicate</DropdownMenuItem>}
        {onDeleteItem && <DropdownMenuItem onClick={() => onDeleteItem(item.id)} disabled={locked} className="text-destructive"><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const rowProps = (item: ScheduleItem) => ({
    ref: (el: HTMLDivElement | null) => drag.registerRow(item.id, el),
    onClick: (e: React.MouseEvent) => {
      if (selecting || e.metaKey || e.ctrlKey) toggleSelection(item.id);
      else if (isMobile) onEditItem(item);
      else onPick(item.id);
    },
    onDoubleClick: (e: React.MouseEvent) => {
      if (!isMobile && !selecting && !(e.target as HTMLElement).closest("button, a, input")) onEditItem(item);
    },
    "data-testid": `schedule-row-${item.id}`,
    "aria-selected": openItemId === item.id || pickedId === item.id || undefined,
  });
  const picked = (item: ScheduleItem) => cn(
    (openItemId === item.id || (!isMobile && pickedId === item.id) || selectedItems.has(item.id)) && "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]",
    drag.draggingId === item.id && "opacity-30",
    drag.insideId === item.id && "bg-primary/10 ring-2 ring-inset ring-primary",
    drag.blockedId === item.id && "ring-2 ring-inset ring-destructive",
  );

  const openIcon = (item: ScheduleItem) => (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onEditItem(item); }}
      title="Open"
      aria-label={`Open ${item.name}`}
      className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
      data-testid={`button-open-${item.id}`}
    >
      <PanelRight className="h-3.5 w-3.5" />
    </button>
  );
  const varianceOf = (item: ScheduleItem) => {
    const v = variance?.get(item.id);
    return v ? <VariancePill variance={v} /> : null;
  };

  /** Everything inside a group that isn't itself a group: the work it's made of. */
  const workIn = (id: string): ScheduleItem[] => (kidsOf.get(id) ?? []).flatMap((k) => (kidsOf.has(k.id) ? workIn(k.id) : [k]));
  const groupOf = (item: ScheduleItem) => {
    const work = workIn(item.id);
    const starts = work.map((k) => k.startDate).filter(Boolean).map((d) => new Date(d).getTime());
    const ends = work.map((k) => k.endDate).filter(Boolean).map((d) => new Date(d).getTime());
    const span = starts.length && ends.length ? { startDate: new Date(Math.min(...starts)), endDate: new Date(Math.max(...ends)) } : null;
    return {
      count: work.length,
      span,
      range: span ? rangeOf(span.startDate, span.endDate) : "",
      ring: (
        <ProgressRing
          percent={work.length ? Math.round(work.reduce((n, k) => n + (isItemDone(k, statuses) ? 100 : k.progressPercent || 0), 0) / work.length) : 0}
          done={work.filter((k) => isItemDone(k, statuses)).length}
          total={work.length}
        />
      ),
    };
  };

  const chevron = (item: ScheduleItem) => (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); toggleCollapse(item.id); }}
      aria-label={collapsedItems.has(item.id) ? `Expand ${item.name}` : `Collapse ${item.name}`}
      aria-expanded={!collapsedItems.has(item.id)}
      className="flex h-5 w-5 flex-shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
      data-testid={`button-toggle-collapse-${item.id}`}
    >
      {collapsedItems.has(item.id) ? <ChevronRight className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
    </button>
  );

  const columns = "grid grid-cols-[34px_minmax(220px,1fr)_120px_170px_110px_180px_200px_56px] items-center";
  const head = "text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground";

  const renderRow = ({ id, isParent, depth }: FlatRow) => {
    const item = byId.get(id);
    if (!item) return null;

    if (isParent && depth === 0) {
      const phase = groupOf(item);
      return (
        <div key={id} {...rowProps(item)} className={cn("group relative flex h-[34px] cursor-pointer select-none items-center gap-2 bg-[#FAF8F5] pl-3.5 pr-3.5 text-xs hover:bg-[hsl(var(--mdt-hover))] dark:bg-muted/30", id !== rows[0].id && "border-t border-[#EFECE7] dark:border-border/50", picked(item))}>
          {selecting && boxFor(item, true)}
          {draggable && <RowGrip className="absolute left-0.5" onMouseDown={(e) => drag.startDrag(e, id)} testId={`drag-handle-${id}`} />}
          {chevron(item)}
          <span className="truncate font-medium uppercase tracking-[0.04em] text-[#4A4440] dark:text-foreground" data-testid="schedule-item-title">{item.name}</span>
          {!isMobile && <span className="flex-shrink-0 text-[11.5px] text-muted-foreground">{phase.count} item{phase.count === 1 ? "" : "s"}</span>}
          {!isMobile && openIcon(item)}
          <div className="flex-1" />
          {varianceOf(item)}
          <span className="flex-shrink-0 text-[11.5px] text-foreground/80">{phase.range}</span>
          {phase.ring}
          {!isMobile && menuFor(item, depth)}
        </div>
      );
    }

    const done = isItemDone(item, statuses);
    const name = (
      <span className={cn("truncate font-medium", done && "font-normal text-muted-foreground line-through")} data-testid="schedule-item-title">{item.name}</span>
    );
    const group = isParent ? groupOf(item) : null;
    // One with sub-items runs from the first of them to the last, as the Gantt draws it.
    const timed = group?.span ? { ...item, ...group.span } : item;
    const part = group ? group.ring : item.progressPercent > 0 && item.progressPercent < 100 && !done ? <span className="flex-shrink-0 text-[11px] text-muted-foreground">{item.progressPercent}%</span> : null;
    const dates = rangeOf(timed.startDate, timed.endDate) || "No dates";

    if (isMobile) {
      return (
        <div key={id} {...rowProps(item)} className={cn("flex cursor-pointer gap-2.5 px-3 py-2.5 active:bg-[hsl(var(--mdt-hover))]", picked(item))}>
          <span className="pt-0.5">{boxFor(item, isParent)}</span>
          <div className="min-w-0 flex-1" style={{ paddingLeft: depth * 12 }}>
            <div className="flex items-center gap-1.5 text-[13px]">
              {isParent && chevron(item)}{name}{part}<div className="flex-1" />
              <span className="flex-shrink-0">{statusFor(item)}</span>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span className="flex-shrink-0">{dates} · {durationOf(timed)}</span>
              {varianceOf(item)}
              <div className="flex-1" />
              {item.assignedToName && <><TradeAvatar name={item.assignedToName} size={18} /><span className="truncate">{item.assignedToName}</span></>}
            </div>
            <div className="mt-1.5 empty:hidden">{linksFor(item)}</div>
          </div>
        </div>
      );
    }

    return (
      <div key={id} {...rowProps(item)} className={cn("group h-[42px] cursor-pointer select-none pl-3.5 pr-3 text-[12.5px] hover:bg-[hsl(var(--mdt-hover))]", columns, picked(item))}>
        <div className="relative flex items-center">
          {draggable && <RowGrip className="absolute -left-3" onMouseDown={(e) => drag.startDrag(e, id)} testId={`drag-handle-${id}`} />}
          {boxFor(item, false)}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 pr-3" style={{ paddingLeft: depth * INDENT }}>
          {/* Hung to the left, so names line up by level. */}
          {isParent && <span className="-ml-[26px] flex flex-shrink-0">{chevron(item)}</span>}
          {name}{part}{openIcon(item)}
        </div>
        <div className="flex justify-center px-1">{statusFor(item)}</div>
        <div className="truncate pl-3 text-xs text-muted-foreground" data-testid="schedule-item-date-range">{dates}</div>
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">{durationOf(timed)}{varianceOf(item)}</div>
        <div className="flex min-w-0 items-center gap-2 pr-2 text-xs" data-testid="schedule-item-assignee">
          {item.assignedToName ? <><TradeAvatar name={item.assignedToName} /><span className="truncate">{item.assignedToName}</span></> : <span className="text-muted-foreground/70">—</span>}
        </div>
        <div className="min-w-0 pr-2">{linksFor(item) ?? <span className="text-xs text-muted-foreground/70">—</span>}</div>
        <div className="flex items-center justify-end" onClick={(e) => e.stopPropagation()}>
          <span className={cn(!noteCounts[id] && "opacity-0 focus-within:opacity-100 group-hover:opacity-100")}><ActivityNotesPopover scheduleItemId={id} noteCount={noteCounts[id] || 0} /></span>
          {menuFor(item, depth)}
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col" data-testid="schedule-list">
      <div className="min-h-0 flex-1 overflow-auto [scrollbar-width:thin]" ref={scrollRef}>
        <div className="md:min-w-[1090px]">
          {!isMobile && (
            <div className={cn("sticky top-0 z-10 h-[30px] bg-[#FAF8F5] pl-3.5 pr-3 dark:bg-card border-b border-[hsl(var(--sheet-border))]", columns)}>
              <div>
                {selecting && (
                  <Checkbox
                    checked={selectedItems.size === items.length ? true : selectedItems.size > 0 ? "indeterminate" : false}
                    onCheckedChange={toggleSelectAll}
                    aria-label="Select all"
                    className="h-[15px] w-[15px]"
                    data-testid="checkbox-select-all"
                  />
                )}
              </div>
              <div className={head}>Task / Phase</div>
              <div className={cn(head, "text-center")}>Status</div>
              <div className={cn(head, "pl-3")}>{isTemplate ? "Days" : "Dates"}</div>
              <div className={head}>Duration</div>
              <div className={head}>Trade / Assignee</div>
              <div className={head}>{isTemplate ? "" : "Linked"}</div>
              <div />
            </div>
          )}
          {rows.map(renderRow)}
        </div>
      </div>

      {drag.overlay}
    </div>
  );
}
