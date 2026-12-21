/**
 * The schedule as a list: phases with their items under them. One box per row,
 * and it ticks the item done; pressing the row opens it. Selecting several
 * rows (the row menu, or ⌘-click) turns the boxes into selection boxes until
 * the selection is cleared.
 *
 * Desktop rows drag to reorder, and held over a phase they go inside it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "wouter";
import { CheckSquare, ChevronDown, ChevronRight, Copy, FileText, GripVertical, ListPlus, MoreHorizontal, PanelRight, Receipt, Trash2 } from "lucide-react";
import type { ScheduleItem } from "@shared/schema";
import type { DayCalendar } from "@shared/scheduleTemplateDates";
import { ActivityNotesPopover } from "@/components/ActivityNotesPopover";
import { invoiceLinkText, useScheduleInvoiceLinks } from "@/components/schedule/ScheduleInvoiceBadge";
import { useSchedulePOs } from "@/components/schedule/ScheduleLinks";
import { DoneBox, ScheduleStatusPill, TradeAvatar } from "@/components/schedule/scheduleBits";
import { templateDayRange } from "@/components/schedule/TemplateDayInput";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { isItemDone, scheduleRange, scheduleStatusLook, type ScheduleStatusOption } from "@/lib/scheduleLook";
import { cn } from "@/lib/utils";

export interface MoradaScheduleListProps {
  items: ScheduleItem[];
  projectId?: string;
  noteCounts?: Record<string, number>;
  statuses: ScheduleStatusOption[];
  inHouseStatus?: string | null;
  workingDaysOf: (item: ScheduleItem) => number;
  openItemId: string | null;
  onEditItem: (item: ScheduleItem) => void;
  onStatusChange?: (itemId: string, newStatus: string) => void;
  onCompletionToggle?: (item: ScheduleItem, done: boolean) => void;
  selectedItems: Set<string>;
  /** The boxes pick rows instead of ticking them done. */
  selecting: boolean;
  onSelectionChange?: (selectedIds: Set<string>) => void;
  onNestItem?: (itemId: string, newParentId: string | null) => void;
  onReorderItem?: (itemId: string, afterItemId: string | null, newParentId: string | null) => void;
  onDuplicateItem?: (item: ScheduleItem) => void;
  onDeleteItem?: (itemId: string) => void;
  onAddSubItem?: (item: ScheduleItem) => void;
  collapseAll: { collapsed: boolean; key: number };
  locked?: boolean;
  isTemplate?: boolean;
  /** A template's working week, for "Day N" labels. */
  templateCalendar?: DayCalendar;
}

function Grip({ onMouseDown, className }: { onMouseDown: (e: React.MouseEvent) => void; className?: string }) {
  return (
    <span onMouseDown={onMouseDown} onClick={(e) => e.stopPropagation()} className={cn("invisible flex-shrink-0 cursor-grab active:cursor-grabbing group-hover:visible", className)} data-testid="drag-handle">
      <GripVertical className="h-3 w-3 text-muted-foreground" />
    </span>
  );
}

interface FlatRow {
  id: string;
  parentId: string | null;
  isParent: boolean;
  depth: number;
}

export function MoradaScheduleList({
  items, projectId, noteCounts = {}, statuses, inHouseStatus, workingDaysOf, openItemId,
  onEditItem, onStatusChange, onCompletionToggle, selectedItems, selecting, onSelectionChange,
  onNestItem, onReorderItem, onDuplicateItem, onDeleteItem, onAddSubItem,
  collapseAll, locked = false, isTemplate = false, templateCalendar,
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

  const [draggingItemId, setDraggingItemId] = useState<string | null>(null);
  const [indicatorLine, setIndicatorLine] = useState<{ top: number; left: number; width: number } | null>(null);

  const rowRefsMap = useRef<Map<string, HTMLElement>>(new Map());
  const ghostElRef = useRef<HTMLDivElement | null>(null);
  const dragStartedRef = useRef(false);
  const startMouseYRef = useRef(0);
  const startMouseXRef = useRef(0);
  const currentMouseYRef = useRef(0);
  const activeListenersRef = useRef<{ move: (e: MouseEvent) => void; up: () => void } | null>(null);

  const dropTargetIdRef = useRef<string | null>(null);
  const dropPositionRef = useRef<'above' | 'below'>('below');
  const nestTargetIdRef = useRef<string | null>(null);
  const nestHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingNestIdRef = useRef<string | null>(null);
  const [nestHighlightId, setNestHighlightId] = useState<string | null>(null);
  const [nestBlockedId, setNestBlockedId] = useState<string | null>(null);
  const nestIsBlockedRef = useRef(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const getDescendantIds = useCallback((rootId: string): Set<string> => {
    const descendants = new Set<string>();
    const queue = [rootId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const it of itemsRef.current) {
        if (it.parentItemId === current && !descendants.has(it.id)) {
          descendants.add(it.id);
          queue.push(it.id);
        }
      }
    }
    return descendants;
  }, []);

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

  const parentItemsList = items
    .filter(item => !item.parentItemId)
    .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

  const subtasksByParent: Record<string, ScheduleItem[]> = items.reduce((acc, item) => {
    if (item.parentItemId) {
      if (!acc[item.parentItemId]) acc[item.parentItemId] = [];
      acc[item.parentItemId].push(item);
    }
    return acc;
  }, {} as Record<string, ScheduleItem[]>);

  for (const key of Object.keys(subtasksByParent)) {
    subtasksByParent[key].sort((a, b) => {
      const aDate = a.startDate ? new Date(a.startDate as string).getTime() : Infinity;
      const bDate = b.startDate ? new Date(b.startDate as string).getTime() : Infinity;
      if (aDate !== bDate) return aDate - bDate;
      return (a.sortOrder || 0) - (b.sortOrder || 0);
    });
  }

  const buildFlatRows = useCallback((): FlatRow[] => {
    const rows: FlatRow[] = [];
    const add = (item: ScheduleItem, parentId: string | null, depth: number) => {
      const children = subtasksByParent[item.id] || [];
      rows.push({ id: item.id, parentId, isParent: children.length > 0, depth });
      if (!collapsedItems.has(item.id)) for (const child of children) add(child, item.id, depth + 1);
    };
    for (const parent of parentItemsList) add(parent, null, 0);
    return rows;
  }, [parentItemsList, subtasksByParent, collapsedItems]);

  const findDropTarget = useCallback((mouseY: number, draggingId: string): { targetId: string | null; position: 'above' | 'below'; nestInto: string | null } => {
    const flatRows = buildFlatRows();
    const draggingItem = items.find(i => i.id === draggingId);
    let closest: { id: string; dist: number; position: 'above' | 'below' } | null = null;
    let nestCandidate: string | null = null;

    const draggingParentId = draggingItem?.parentItemId || null;
    let isOutsideParentGroup = false;

    if (draggingParentId) {
      const parentEl = rowRefsMap.current.get(draggingParentId);
      if (parentEl) {
        const parentRect = parentEl.getBoundingClientRect();
        const groupChildren = flatRows.filter(r => r.parentId === draggingParentId && r.id !== draggingId);
        const lastChild = groupChildren[groupChildren.length - 1];
        const lastChildEl = lastChild ? rowRefsMap.current.get(lastChild.id) : null;
        const groupBottom = lastChildEl ? lastChildEl.getBoundingClientRect().bottom : parentRect.bottom;
        isOutsideParentGroup = mouseY <= parentRect.top || mouseY >= groupBottom;
      }
    }

    for (const row of flatRows) {
      if (row.id === draggingId) continue;
      const el = rowRefsMap.current.get(row.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;

      if (!row.parentId && row.id !== draggingId && !isOutsideParentGroup) {
        const nestZoneTop = rect.top + rect.height * 0.25;
        const nestZoneBottom = rect.top + rect.height * 0.75;
        const alreadyChild = draggingItem?.parentItemId === row.id;
        const isOverThisRow = mouseY >= rect.top && mouseY <= rect.bottom;
        if (isOverThisRow && mouseY >= nestZoneTop && mouseY <= nestZoneBottom && !alreadyChild) {
          nestCandidate = row.id;
        }
      }

      const position: 'above' | 'below' = mouseY < midY ? 'above' : 'below';
      const dist = Math.abs(mouseY - midY);

      if (!closest || dist < closest.dist) {
        closest = { id: row.id, dist, position };
      }
    }

    if (nestCandidate) {
      return { targetId: closest?.id || null, position: closest?.position || 'below', nestInto: nestCandidate };
    }

    return closest ? { targetId: closest.id, position: closest.position, nestInto: null } : { targetId: null, position: 'below', nestInto: null };
  }, [buildFlatRows, items]);

  const computeReorderParams = useCallback((draggingId: string, targetId: string, position: 'above' | 'below'): { afterItemId: string | null; newParentId: string | null } | null => {
    const draggingItem = items.find(i => i.id === draggingId);
    if (!draggingItem) return null;

    const flatRows = buildFlatRows();
    const targetRow = flatRows.find(r => r.id === targetId);
    if (!targetRow) return null;

    const targetItem = items.find(i => i.id === targetId);
    if (!targetItem) return null;

    const draggingParentId = draggingItem.parentItemId || null;

    if (draggingParentId) {
      const parentEl = rowRefsMap.current.get(draggingParentId);
      if (!parentEl) return null;
      const parentRect = parentEl.getBoundingClientRect();

      const siblings = flatRows.filter(r => r.parentId === draggingParentId && r.id !== draggingId);
      const lastSibling = siblings[siblings.length - 1];
      const lastSiblingEl = lastSibling ? rowRefsMap.current.get(lastSibling.id) : null;
      const groupBottom = lastSiblingEl ? lastSiblingEl.getBoundingClientRect().bottom : parentRect.bottom;

      const mouseY = currentMouseYRef.current;

      const isAboveParent = mouseY <= parentRect.top;
      const isBelowGroup = mouseY >= groupBottom;

      if (isAboveParent || isBelowGroup) {
        if (isAboveParent) {
          const targetIdx = flatRows.findIndex(r => r.id === targetId);
          const prevTopLevel = [...parentItemsList].reverse().find(p => {
            const pIdx = flatRows.findIndex(r => r.id === p.id);
            return pIdx < targetIdx;
          });
          return { afterItemId: prevTopLevel?.id || null, newParentId: null };
        } else {
          return { afterItemId: draggingParentId, newParentId: null };
        }
      }

      if (targetRow.parentId === draggingParentId) {
        if (position === 'above') {
          const sibIdx = siblings.findIndex(s => s.id === targetId);
          const prevSib = sibIdx > 0 ? siblings[sibIdx - 1] : null;
          if (prevSib && prevSib.id === draggingId) return null;
          return { afterItemId: prevSib?.id || null, newParentId: draggingParentId };
        } else {
          if (targetId === draggingId) return null;
          return { afterItemId: targetId, newParentId: draggingParentId };
        }
      }

      return { afterItemId: draggingParentId, newParentId: null };
    }

    if (!draggingParentId) {
      let effectiveTargetId = targetId;
      let effectivePosition = position;

      if (targetRow.parentId) {
        effectiveTargetId = targetRow.parentId;
        const parentChildren = flatRows.filter(r => r.parentId === targetRow.parentId);
        const lastChild = parentChildren[parentChildren.length - 1];
        const targetIdx = flatRows.findIndex(r => r.id === targetId);
        const parentIdx = flatRows.findIndex(r => r.id === targetRow.parentId);

        if (targetIdx <= parentIdx || position === 'above') {
          effectivePosition = 'above';
        } else if (lastChild && targetId === lastChild.id && position === 'below') {
          effectivePosition = 'below';
        } else {
          effectivePosition = 'below';
        }
      }

      if (effectivePosition === 'above') {
        const idx = parentItemsList.findIndex(p => p.id === effectiveTargetId);
        const prevParent = idx > 0 ? parentItemsList[idx - 1] : null;
        if (prevParent && prevParent.id === draggingId) return null;
        return { afterItemId: prevParent?.id || null, newParentId: null };
      } else {
        if (effectiveTargetId === draggingId) return null;
        return { afterItemId: effectiveTargetId, newParentId: null };
      }
    }

    return null;
  }, [items, buildFlatRows, parentItemsList]);

  const createGhostElement = useCallback((rowEl: HTMLElement) => {
    const rect = rowEl.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.style.position = 'fixed';
    ghost.style.zIndex = '99999';
    ghost.style.pointerEvents = 'none';
    ghost.style.opacity = '0.7';
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    ghost.style.boxShadow = '0 10px 25px -5px rgba(0,0,0,0.15), 0 8px 10px -6px rgba(0,0,0,0.1)';
    ghost.style.borderRadius = '4px';
    ghost.style.overflow = 'hidden';
    ghost.style.background = 'hsl(var(--card))';
    ghost.style.border = '1px solid hsl(var(--primary))';
    ghost.style.transition = 'none';

    const clonedRow = rowEl.cloneNode(true) as HTMLElement;
    clonedRow.style.opacity = '1';
    ghost.appendChild(clonedRow);

    document.body.appendChild(ghost);
    return ghost;
  }, []);

  const removeGhostElement = useCallback(() => {
    if (ghostElRef.current) {
      document.body.removeChild(ghostElRef.current);
      ghostElRef.current = null;
    }
  }, []);

  const handleMouseDown = useCallback((e: React.MouseEvent, itemId: string) => {
    if (!onReorderItem && !onNestItem) return;
    e.preventDefault();
    e.stopPropagation();
    dragStartedRef.current = false;
    startMouseYRef.current = e.clientY;
    startMouseXRef.current = e.clientX;
    dropTargetIdRef.current = null;
    dropPositionRef.current = 'below';

    const onMouseMove = (moveEvent: MouseEvent) => {
      moveEvent.preventDefault();
      const deltaY = Math.abs(moveEvent.clientY - startMouseYRef.current);
      const deltaX = Math.abs(moveEvent.clientX - startMouseXRef.current);
      if (!dragStartedRef.current && deltaY < 4 && deltaX < 4) return;

      if (!dragStartedRef.current) {
        dragStartedRef.current = true;
        setDraggingItemId(itemId);

        const rowEl = rowRefsMap.current.get(itemId);
        if (rowEl) {
          ghostElRef.current = createGhostElement(rowEl);
          const rect = rowEl.getBoundingClientRect();
          ghostElRef.current.style.left = `${rect.left}px`;
          ghostElRef.current.style.top = `${moveEvent.clientY - rect.height / 2}px`;
        }
      }

      currentMouseYRef.current = moveEvent.clientY;

      if (ghostElRef.current) {
        const rowEl = rowRefsMap.current.get(itemId);
        if (rowEl) {
          const rect = rowEl.getBoundingClientRect();
          ghostElRef.current.style.left = `${rect.left}px`;
          ghostElRef.current.style.top = `${moveEvent.clientY - rect.height / 2}px`;
        }
      }

      const { targetId, position, nestInto } = findDropTarget(moveEvent.clientY, itemId);
      dropTargetIdRef.current = targetId;
      dropPositionRef.current = position;

      if (nestInto) {
        if (pendingNestIdRef.current !== nestInto) {
          if (nestHoldTimerRef.current) clearTimeout(nestHoldTimerRef.current);
          pendingNestIdRef.current = nestInto;
          nestTargetIdRef.current = null;
          setNestHighlightId(null);
          nestHoldTimerRef.current = setTimeout(() => {
            const descendants = getDescendantIds(itemId);
            if (nestInto === itemId || descendants.has(nestInto)) {
              // Invalid: would create a cycle — show red block state
              nestTargetIdRef.current = null;
              nestIsBlockedRef.current = true;
              dropTargetIdRef.current = null;
              setNestBlockedId(nestInto);
              setNestHighlightId(null);
            } else {
              nestTargetIdRef.current = nestInto;
              nestIsBlockedRef.current = false;
              setNestHighlightId(nestInto);
              setNestBlockedId(null);
            }
            setIndicatorLine(null);
          }, 750);
        }
        if (!nestTargetIdRef.current) {
          if (targetId) {
            const targetEl2 = rowRefsMap.current.get(targetId);
            if (targetEl2) {
              const rect2 = targetEl2.getBoundingClientRect();
              setIndicatorLine({
                top: position === 'above' ? rect2.top : rect2.bottom,
                left: rect2.left,
                width: rect2.width,
              });
            }
          }
        } else {
          setIndicatorLine(null);
        }
      } else if (targetId) {
        if (nestHoldTimerRef.current) { clearTimeout(nestHoldTimerRef.current); nestHoldTimerRef.current = null; }
        pendingNestIdRef.current = null;
        nestTargetIdRef.current = null;
        setNestHighlightId(null);
        // Clear any previous blocked-nest state so a normal reorder isn't suppressed
        setNestBlockedId(null);
        nestIsBlockedRef.current = false;
        const targetEl = rowRefsMap.current.get(targetId);
        if (targetEl) {
          const rect = targetEl.getBoundingClientRect();
          setIndicatorLine({
            top: position === 'above' ? rect.top : rect.bottom,
            left: rect.left,
            width: rect.width,
          });
        }
      } else {
        if (nestHoldTimerRef.current) { clearTimeout(nestHoldTimerRef.current); nestHoldTimerRef.current = null; }
        pendingNestIdRef.current = null;
        nestTargetIdRef.current = null;
        setIndicatorLine(null);
        setNestHighlightId(null);
      }
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      activeListenersRef.current = null;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      if (nestHoldTimerRef.current) { clearTimeout(nestHoldTimerRef.current); nestHoldTimerRef.current = null; }

      if (dragStartedRef.current) {
        if (nestTargetIdRef.current && onNestItem) {
          onNestItem(itemId, nestTargetIdRef.current);
        } else if (dropTargetIdRef.current && onReorderItem && !nestIsBlockedRef.current) {
          const params = computeReorderParams(itemId, dropTargetIdRef.current, dropPositionRef.current);
          if (params) {
            onReorderItem(itemId, params.afterItemId, params.newParentId);
          }
        }
      }

      removeGhostElement();
      setDraggingItemId(null);
      setIndicatorLine(null);
      setNestHighlightId(null);
      setNestBlockedId(null);
      nestIsBlockedRef.current = false;
      dropTargetIdRef.current = null;
      nestTargetIdRef.current = null;
      pendingNestIdRef.current = null;
      dragStartedRef.current = false;
    };

    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';
    activeListenersRef.current = { move: onMouseMove, up: onMouseUp };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  }, [onReorderItem, onNestItem, findDropTarget, computeReorderParams, createGhostElement, removeGhostElement]);

  useEffect(() => {
    return () => {
      if (activeListenersRef.current) {
        document.removeEventListener('mousemove', activeListenersRef.current.move);
        document.removeEventListener('mouseup', activeListenersRef.current.up);
        activeListenersRef.current = null;
      }
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      removeGhostElement();
    };
  }, [removeGhostElement]);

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

  const willUnparent = (() => {
    if (!draggingItemId || !dropTargetIdRef.current || nestHighlightId) return false;
    const draggingItem = items.find(i => i.id === draggingItemId);
    if (!draggingItem?.parentItemId) return false;
    const params = computeReorderParams(draggingItemId, dropTargetIdRef.current, dropPositionRef.current);
    return params?.newParentId === null;
  })();

  const rangeOf = (a: ScheduleItem["startDate"] | null, b: ScheduleItem["endDate"] | null) =>
    isTemplate && templateCalendar && a && b ? templateDayRange(a, b, templateCalendar) : scheduleRange(a, b);
  const draggable = !locked && !selecting && !isMobile && !!(onReorderItem || onNestItem);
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

  const statusFor = (item: ScheduleItem) => {
    const pill = <ScheduleStatusPill status={item.status} options={statuses} inHouseStatus={inHouseStatus} />;
    if (!onStatusChange || locked || !statuses.length) return pill;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
          <button type="button" className="inline-flex min-h-[22px] min-w-[28px] max-w-full items-center justify-center rounded" data-testid={`status-dropdown-${item.id}`}>{pill}</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="min-w-[140px]" onClick={(e) => e.stopPropagation()}>
          {statuses.map((o) => (
            <DropdownMenuItem key={o.key} onClick={() => o.key !== item.status && onStatusChange(item.id, o.key)} className="text-xs" data-testid={`status-option-${o.key}`}>
              <ScheduleStatusPill status={o.key} options={statuses} inHouseStatus={inHouseStatus} />
              {!scheduleStatusLook(o.key, statuses, inHouseStatus).label && <span className="ml-2">{o.name}</span>}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const linksFor = (item: ScheduleItem) => {
    if (isTemplate) return null;
    const claims = invoices.byItem.get(item.id) ?? [];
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
            <FileText className="h-2.5 w-2.5 flex-shrink-0" /><span className="truncate">{po.poNumber}</span>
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
        <DropdownMenuItem onClick={() => onEditItem(item)}><PanelRight className="mr-2 h-3.5 w-3.5" />Open</DropdownMenuItem>
        {onSelectionChange && <DropdownMenuItem onClick={() => toggleSelection(item.id)} data-testid={`menu-select-${item.id}`}><CheckSquare className="mr-2 h-3.5 w-3.5" />Select</DropdownMenuItem>}
        {onAddSubItem && depth < 2 && <DropdownMenuItem onClick={() => onAddSubItem(item)} disabled={locked}><ListPlus className="mr-2 h-3.5 w-3.5" />Add item inside</DropdownMenuItem>}
        {onDuplicateItem && <DropdownMenuItem onClick={() => onDuplicateItem(item)} disabled={locked}><Copy className="mr-2 h-3.5 w-3.5" />Duplicate</DropdownMenuItem>}
        {onDeleteItem && <DropdownMenuItem onClick={() => onDeleteItem(item.id)} disabled={locked} className="text-destructive"><Trash2 className="mr-2 h-3.5 w-3.5" />Delete</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const rowProps = (item: ScheduleItem) => ({
    ref: (el: HTMLDivElement | null) => { if (el) rowRefsMap.current.set(item.id, el); else rowRefsMap.current.delete(item.id); },
    onClick: (e: React.MouseEvent) => {
      if (selecting || e.metaKey || e.ctrlKey) toggleSelection(item.id);
      else onEditItem(item);
    },
    style: nestHighlightId === item.id
      ? { outline: "2px solid hsl(var(--primary))", outlineOffset: "-2px" }
      : nestBlockedId === item.id ? { outline: "2px solid hsl(var(--destructive))", outlineOffset: "-2px" } : undefined,
    "data-testid": `schedule-row-${item.id}`,
    "aria-selected": openItemId === item.id || undefined,
  });
  const picked = (item: ScheduleItem) => cn(
    (openItemId === item.id || selectedItems.has(item.id)) && "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]",
    draggingItemId === item.id && "opacity-30",
  );

  const phaseOf = (item: ScheduleItem) => {
    const kids = subtasksByParent[item.id] ?? [];
    const starts = kids.map((k) => k.startDate).filter(Boolean).map((d) => new Date(d).getTime());
    const ends = kids.map((k) => k.endDate).filter(Boolean).map((d) => new Date(d).getTime());
    return {
      count: kids.length,
      range: starts.length && ends.length ? rangeOf(new Date(Math.min(...starts)), new Date(Math.max(...ends))) : "",
      progress: kids.length ? Math.round(kids.reduce((n, k) => n + (isItemDone(k, statuses) ? 100 : k.progressPercent || 0), 0) / kids.length) : 0,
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

  const columns = "grid grid-cols-[34px_minmax(220px,1fr)_120px_185px_80px_185px_210px_56px] items-center";
  const head = "text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground";
  const hairline = "border-b border-[hsl(var(--sheet-border))]";

  const renderRow = ({ id, isParent, depth }: FlatRow) => {
    const item = byId.get(id);
    if (!item) return null;

    if (isParent && depth === 0) {
      const phase = phaseOf(item);
      return (
        <div key={id} {...rowProps(item)} className={cn("group flex h-[34px] cursor-pointer items-center gap-2 bg-[#FAF8F5] pl-2.5 pr-3.5 text-xs dark:bg-muted/30", hairline, picked(item))}>
          {selecting && boxFor(item, true)}
          {draggable && <Grip onMouseDown={(e) => handleMouseDown(e, id)} />}
          {chevron(item)}
          <span className="truncate font-medium uppercase tracking-[0.04em] text-[#4A4440] dark:text-foreground" data-testid="schedule-item-title">{item.name}</span>
          {!isMobile && <span className="flex-shrink-0 text-[11.5px] text-muted-foreground">{phase.count} item{phase.count === 1 ? "" : "s"}</span>}
          <div className="flex-1" />
          <span className="flex-shrink-0 text-[11.5px] text-foreground/80">{phase.range}</span>
          {isMobile ? <span className="flex-shrink-0 text-[11.5px] text-muted-foreground">· {phase.progress}%</span> : (
            <>
              <span className="h-1 w-[76px] flex-shrink-0 overflow-hidden rounded-full bg-[#E5E2DC] dark:bg-muted"><span className="block h-full rounded-full" style={{ width: `${phase.progress}%`, backgroundColor: phase.progress === 100 ? "#3B8160" : "#87749A" }} /></span>
              <span className="w-9 flex-shrink-0 text-right text-[11.5px] tabular-nums text-muted-foreground">{phase.progress}%</span>
              {menuFor(item, depth)}
            </>
          )}
        </div>
      );
    }

    const done = isItemDone(item, statuses);
    const name = (
      <span className={cn("truncate font-medium", done && "font-normal text-muted-foreground line-through")} data-testid="schedule-item-title">{item.name}</span>
    );
    const part = item.progressPercent > 0 && item.progressPercent < 100 && !done ? <span className="flex-shrink-0 text-[11px] text-muted-foreground">{item.progressPercent}%</span> : null;
    const dates = rangeOf(item.startDate, item.endDate) || "No dates";

    if (isMobile) {
      return (
        <div key={id} {...rowProps(item)} className={cn("flex cursor-pointer gap-2.5 px-3 py-2.5 active:bg-[hsl(var(--mdt-hover))]", hairline, picked(item))}>
          <span className="pt-0.5">{boxFor(item, isParent)}</span>
          <div className="min-w-0 flex-1" style={{ paddingLeft: Math.max(0, depth - 1) * 14 }}>
            <div className="flex items-center gap-1.5 text-[13px]">
              {isParent && chevron(item)}{name}{part}<div className="flex-1" />
              <ScheduleStatusPill status={item.status} options={statuses} inHouseStatus={inHouseStatus} className="flex-shrink-0" />
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
              <span className="flex-shrink-0">{dates} · {durationOf(item)}</span>
              <div className="flex-1" />
              {item.assignedToName && <><TradeAvatar name={item.assignedToName} size={18} /><span className="truncate">{item.assignedToName}</span></>}
            </div>
            <div className="mt-1.5 empty:hidden">{linksFor(item)}</div>
          </div>
        </div>
      );
    }

    return (
      <div key={id} {...rowProps(item)} className={cn("group h-[42px] cursor-pointer pl-3.5 pr-3 text-[12.5px] hover:bg-[hsl(var(--mdt-hover))]", columns, hairline, picked(item))}>
        <div className="relative flex items-center">
          {draggable && depth < 2 && <Grip className="absolute -left-3" onMouseDown={(e) => handleMouseDown(e, id)} />}
          {boxFor(item, false)}
        </div>
        <div className="flex min-w-0 items-center gap-1.5 pr-3" style={{ paddingLeft: Math.max(0, depth - 1) * 18 }}>
          {isParent && chevron(item)}
          {name}{part}
        </div>
        <div className="flex justify-center px-1">{statusFor(item)}</div>
        <div className="truncate pl-3 text-xs text-muted-foreground" data-testid="schedule-item-date-range">{dates}</div>
        <div className="text-xs text-muted-foreground">{durationOf(item)}</div>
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
      <div className="min-h-0 flex-1 overflow-auto [scrollbar-width:thin]">
        <div className="md:min-w-[1090px]">
          {!isMobile && (
            <div className={cn("sticky top-0 z-10 h-[30px] bg-[#FAF8F5] pl-3.5 pr-3 dark:bg-card", columns, hairline)}>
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
          {buildFlatRows().map(renderRow)}
        </div>
      </div>

      {draggingItemId && (nestHighlightId || nestBlockedId) && createPortal(
        (() => {
          const activeId = nestHighlightId || nestBlockedId;
          const isBlocked = !!nestBlockedId;
          const el = rowRefsMap.current.get(activeId!);
          if (!el) return null;
          const rect = el.getBoundingClientRect();
          return (
            <div
              style={{
                position: 'fixed',
                top: rect.bottom + 2,
                left: rect.left + 12,
                fontSize: '9px',
                color: isBlocked ? 'hsl(var(--destructive))' : 'hsl(var(--primary))',
                fontWeight: 600,
                whiteSpace: 'nowrap',
                zIndex: 99998,
                pointerEvents: 'none',
              }}
            >
              {isBlocked ? 'Cannot nest here — would create a cycle' : 'Drop to nest inside this item'}
            </div>
          );
        })(),
        document.body
      )}

      {draggingItemId && indicatorLine && createPortal(
        <div
          style={{
            position: 'fixed',
            top: indicatorLine.top - 1,
            left: indicatorLine.left,
            width: indicatorLine.width,
            height: '2px',
            backgroundColor: willUnparent ? '#f97316' : 'hsl(var(--primary))',
            zIndex: 99998,
            pointerEvents: 'none',
            boxShadow: willUnparent 
              ? '0 0 4px rgba(249, 115, 22, 0.5)' 
              : '0 0 4px rgba(168, 144, 212, 0.5)',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: -4,
              top: -3,
              width: 8,
              height: 8,
              borderRadius: '50%',
              backgroundColor: willUnparent ? '#f97316' : 'hsl(var(--primary))',
            }}
          />
          <div
            style={{
              position: 'absolute',
              right: -4,
              top: -3,
              width: 8,
              height: 8,
              borderRadius: '50%',
              backgroundColor: willUnparent ? '#f97316' : 'hsl(var(--primary))',
            }}
          />
          {willUnparent && (
            <div
              style={{
                position: 'absolute',
                left: 12,
                top: 6,
                fontSize: '9px',
                color: '#f97316',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              Will become top-level item
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
