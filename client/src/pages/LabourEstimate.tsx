import React, { useState, useCallback, useMemo, useRef, useEffect } from "react";
import { useParams, useLocation } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/estimates/TableSkeleton";
import { EmptyState } from "@/components/EmptyState";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ArrowLeft,
  Plus,
  Trash2,
  CheckCircle2,
  Circle,
  MinusCircle,
  GripVertical,
  LayoutTemplate,
  MoreVertical,
  Copy,
  CopyPlus,
  FolderInput,
  Columns3,
  HardHat,
  Lock as LockIcon,
  Settings2,
  ChevronRight,
} from "lucide-react";
import { CategoryRequiredChip, CategoryStatusChip } from "@/components/estimates/CategoryChips";
import { COMPUTED_COL, InlineText } from "@/components/estimates/InlineCells";
import { labourCategoryRequired, labourCategoryStatus, labourJobTotal } from "@shared/detailCategory";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsMobile } from "@/hooks/use-mobile";
import { ToastAction } from "@/components/ui/toast";
import { usePermission } from "@/hooks/use-permission";
import { LabourLayoutDialog } from "@/components/estimates/LabourLayoutDialog";
import { defaultLabourLayout, labourStatusLabel, nextLabourStatus, parseLabourLayout, type LabourCustomColumn, type LabourLayout } from "@shared/labourLayout";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { LabourEstimate, LabourEstimateCategory, LabourEstimateTask, Project } from "@shared/schema";
import { parseLabourPaste, describeRoles, MAX_PASTE_ROWS } from "@/lib/parseLabourPaste";
import { useResizableColumns, ColResizeHandle } from "@/components/useResizableColumns";
import { usePageTitle } from "@/hooks/usePageTitle";
import { BulkSelectionBar, selectAllState } from "@/components/estimates/BulkSelectionBar";
import { labourRowCounts, labourRowTotal, labourHours, labourStatusOf, formatHours, LABOUR_STATUS_LABEL } from "@shared/labourRules";
import { cn } from "@/lib/utils";


const STATUS_CYCLE: Record<string, string> = {
  not_required: "not_complete",
  not_complete: "complete",
  complete: "not_required",
};

type CategoryWithHours = LabourEstimateCategory & { totalHours: number };

/** Rail status dots (Figma Labour v4): grey / amber / green. */
const STATUS_DOT: Record<string, string> = {
  not_required: "bg-[#C9C4BD] dark:bg-[#55514C]",
  not_complete: "bg-[#D5B772]",
  complete: "bg-[#5FA67F]",
};

export const labourEstimateKey = (projectId: string) => ["/api/projects", projectId, "labour-estimate"] as const;
/** Read-only (every estimate locked/approved/contract/archived) + the company's Labour layout; filled by the bundle. */
const labourMetaKey = (projectId: string) => ["/api/projects", projectId, "labour-estimate", "meta"] as const;

/**
 * Everything the Labour tab opens on in ONE round trip (estimate, categories
 * with hours, and the first category's tasks). The categories and tasks land
 * in the same cache entries their own queries use, so those queries start
 * with data instead of waiting on the request before them.
 */
async function fetchLabourBundle(projectId: string): Promise<LabourEstimate | null> {
  const b = await fetchJson<{
    estimate: LabourEstimate | null;
    categories: CategoryWithHours[];
    selectedTasks: { categoryId: string; tasks: LabourEstimateTask[] } | null;
    tasksByCategory?: Record<string, LabourEstimateTask[]>;
    readOnly?: boolean;
    readOnlyReason?: "locked" | "archived" | null;
    layout?: unknown;
  }>(`/api/projects/${projectId}/labour-estimate?include=categories,selectedTasks,allTasks,layout`);
  queryClient.setQueryData(labourMetaKey(projectId), { readOnly: !!b.readOnly, readOnlyReason: b.readOnlyReason ?? null, layout: parseLabourLayout(b.layout) });
  if (b.estimate) {
    queryClient.setQueryData(["/api/labour-estimates", b.estimate.id, "categories"], b.categories);
    // Every category's rows, so moving between categories doesn't wait either.
    for (const [catId, rows] of Object.entries(b.tasksByCategory ?? {})) {
      queryClient.setQueryData(["/api/labour-estimate-categories", catId, "tasks"], rows);
    }
    if (b.selectedTasks) {
      queryClient.setQueryData(["/api/labour-estimate-categories", b.selectedTasks.categoryId, "tasks"], b.selectedTasks.tasks);
    }
  }
  return b.estimate ?? null;
}

/** Warm the Labour tab (hover on its tab, or when the browser is idle). */
export function prefetchLabour(projectId: string) {
  if (!projectId) return;
  if (queryClient.getQueryData(labourEstimateKey(projectId)) !== undefined) return;
  void queryClient.prefetchQuery({ queryKey: labourEstimateKey(projectId), queryFn: () => fetchLabourBundle(projectId) });
}

/** GET JSON, throwing on a non-2xx so the query errors instead of handing the
 *  sheet an error object as if it were rows. */
async function fetchJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) throw new Error(`${r.status}: ${r.statusText}`);
  return r.json();
}

// ─── Sortable category sidebar row ───────────────────────────────────────────

function SortableCategoryItem({
  cat,
  isSelected,
  onSelect,
  onDelete,
  onStatusCycle,
  onCopyToTemplate,
  readOnly = false,
  statusLabel,
}: {
  cat: CategoryWithHours;
  isSelected: boolean;
  onSelect: () => void;
  onDelete: () => void;
  onStatusCycle: () => void;
  onCopyToTemplate: () => void;
  readOnly?: boolean;
  statusLabel: (key: string) => string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: cat.id, disabled: readOnly });
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 };
  const isNotRequired = !labourCategoryRequired(cat);
  const dot = isNotRequired ? "not_required" : labourCategoryStatus(cat.status);

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group/cat flex items-start rounded-md transition-colors min-h-[32px]",
        isSelected ? "bg-[#EFEAF3] dark:bg-[#2E2A33]" : "hover:bg-[#F2EFEA] dark:hover:bg-[#2A2724]",
      )}
      data-testid={`labour-category-${cat.id}`}
    >
      {/* Drag handle */}
      <div
        {...attributes}
        {...listeners}
        className={cn("flex-shrink-0 flex items-center justify-center w-4 h-8 text-muted-foreground/40 transition-opacity", readOnly ? "invisible" : "cursor-grab active:cursor-grabbing hover:text-muted-foreground/70 opacity-0 group-hover/cat:opacity-100 focus-visible:opacity-100")}
      >
        <GripVertical className="w-3 h-3" />
      </div>

      {/* Status dot — click to cycle (Not required → Not complete → Complete). */}
      <div
        role="button"
        tabIndex={0}
        onClick={e => { e.stopPropagation(); if (!readOnly && !isNotRequired) onStatusCycle(); }}
        onKeyDown={e => { if (!readOnly && !isNotRequired && (e.key === 'Enter' || e.key === ' ')) { e.stopPropagation(); onStatusCycle(); } }}
        aria-disabled={readOnly || isNotRequired}
        className={cn("flex-shrink-0 mr-2 mt-[6px] flex h-5 w-4 items-center justify-center", !readOnly && !isNotRequired && "cursor-pointer")}
        title={readOnly || isNotRequired ? statusLabel(dot) : `${statusLabel(dot)} — click to change`}
        data-testid={`labour-status-${cat.id}`}
        data-status={dot}
      >
        <span className={cn("h-2 w-2 rounded-full", STATUS_DOT[dot])} />
      </div>

      {/* Name — click to select */}
      <div
        role="button"
        tabIndex={0}
        onClick={onSelect}
        onKeyDown={e => { if (e.key === 'Enter') onSelect(); }}
        className="flex-1 min-w-0 py-[7px] pr-1 cursor-pointer"
        title={cat.name}
      >
        <span className={cn("text-[13px] leading-snug line-clamp-2 break-words", isNotRequired && "text-[#898680]")}>
          {cat.name}
        </span>
      </div>

      {/* Hours (rows that count only) */}
      <span className={cn("flex-shrink-0 pr-1 pt-[9px] text-[11px] tabular-nums text-[#898680]", !readOnly && "group-hover/cat:hidden")}>
        {cat.totalHours > 0 ? formatHours(cat.totalHours) : ""}
      </span>

      {/* 3-dot menu */}
      {!readOnly && <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            onClick={e => e.stopPropagation()}
            className="flex-shrink-0 w-6 h-8 hidden group-hover/cat:flex data-[state=open]:flex items-center justify-center text-muted-foreground mr-1"
          >
            <MoreVertical className="w-3 h-3" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onClick={e => { e.stopPropagation(); onCopyToTemplate(); }}>
            <Copy className="w-3.5 h-3.5 mr-2" />
            Copy to Template
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={e => { e.stopPropagation(); onDelete(); }} className="text-destructive focus:text-destructive">
            <Trash2 className="w-3.5 h-3.5 mr-2" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>
  );
}

// ─── Sortable task row (project tasks and template tasks share this) ──────────

type TaskLike = {
  id: string;
  description: string;
  subHeading?: string | null;
  numMen: number;
  hoursPerMan: number;
  totalHours: number;
  customFields?: unknown;
};

function SortableTaskRow({
  task,
  editingCell,
  editValue,
  suppressBlurRef,
  setEditValue,
  startEdit,
  commitEdit,
  navigateCell,
  setEditingCell,
  onDelete,
  onCopyToTemplate,
  onDuplicate,
  moveTargets,
  onMove,
  isTemplate,
  cols,
  gridTemplate,
  selection,
  readOnly = false,
  customCols = [],
  onCustomChange,
  onInsertBelow,
}: {
  task: TaskLike;
  editingCell: { taskId: string; field: string } | null;
  editValue: string;
  suppressBlurRef: React.MutableRefObject<boolean>;
  setEditValue: (v: string) => void;
  startEdit: (taskId: string, field: string, val: string | number | null) => void;
  commitEdit: (task: TaskLike, field: 'description' | 'numMen' | 'hoursPerMan') => void;
  navigateCell: (taskId: string, field: 'description' | 'numMen' | 'hoursPerMan', dir: 'next' | 'prev' | 'down') => void;
  setEditingCell: (v: null) => void;
  onDelete: () => void;
  onCopyToTemplate?: () => void;
  /** Copy this task directly below itself. */
  onDuplicate?: () => void;
  /** Other categories this task can move to (same estimate). */
  moveTargets?: { id: string; name: string }[];
  onMove?: (categoryId: string) => void;
  isTemplate?: boolean;
  cols: { key: string }[];
  gridTemplate: string;
  /** Bulk-select box (project mode). Absent = no select column. */
  selection?: { checked: boolean; anySelected: boolean; onClick: (e: React.MouseEvent) => void };
  readOnly?: boolean;
  customCols?: LabourCustomColumn[];
  onCustomChange?: (columnId: string, value: unknown) => void;
  /** r8b: open a blank row directly under this one (hover + or Cmd/Ctrl+Enter). */
  onInsertBelow?: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: readOnly });
  // A row with no item, men or hours (a 0-hour template prompt) adds nothing
  // to the totals, so it's drawn muted.
  const counts = !!isTemplate || !!task.subHeading || labourRowCounts(task);
  const dndStyle = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.4 : 1 };

  const handleKeyDown = (field: 'description' | 'numMen' | 'hoursPerMan') => (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === 'Escape') { setEditingCell(null); return; }
    // r8b: Cmd/Ctrl+Enter saves this cell and opens a blank row underneath.
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onInsertBelow) {
      e.preventDefault();
      e.stopPropagation();
      suppressBlurRef.current = true;
      commitEdit(task, field);
      setEditingCell(null);
      onInsertBelow();
      setTimeout(() => { suppressBlurRef.current = false; }, 0);
      return;
    }
    // Description is multi-line: Shift+Enter (or Alt+Enter, Google Sheets'
    // key) adds a line; plain Enter saves and moves down.
    if (e.key === 'Enter' && field === 'description' && (e.shiftKey || e.altKey)) {
      if (!e.shiftKey) {
        e.preventDefault();
        const el = e.currentTarget;
        const at = el.selectionStart ?? editValue.length;
        const end = el.selectionEnd ?? at;
        setEditValue(editValue.slice(0, at) + '\n' + editValue.slice(end));
        requestAnimationFrame(() => el.setSelectionRange(at + 1, at + 1));
      }
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      suppressBlurRef.current = true;
      commitEdit(task, field);
      navigateCell(task.id, field, 'down');
      setTimeout(() => { suppressBlurRef.current = false; }, 0);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      suppressBlurRef.current = true;
      commitEdit(task, field);
      navigateCell(task.id, field, e.shiftKey ? 'prev' : 'next');
      setTimeout(() => { suppressBlurRef.current = false; }, 0);
    }
  };

  const handleBlur = (field: 'description' | 'numMen' | 'hoursPerMan') => () => {
    if (suppressBlurRef.current) return;
    commitEdit(task, field);
  };

  // Cells are rendered BY KEY so the column order can change. Listing them
  // positionally in JSX — which is how this grid used to work, and how the
  // allowance tables still do — means the headers move but the data does not.
  const editingHere = (f: string) => editingCell?.taskId === task.id && editingCell.field === f;
  // r8 C1: the cell gets the ring while it's edited; nothing inside moves.
  const RING = "shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]";
  const renderCell = (key: string) => {
    switch (key) {
      case "description":
        return (
    <div
      className={cn("self-stretch px-2 py-[7px]", !readOnly && "cursor-text", editingHere('description') && RING)}
      onClick={() => { if (!readOnly && !editingHere('description')) startEdit(task.id, 'description', task.description); }}
    >
      {editingHere('description') ? (
        // Grows with its text so a multi-line description is all visible
        // while you edit it. Cursor goes to the end, not select-all — select-
        // all meant the first click to place the cursor wiped the selection.
        <textarea
          autoFocus
          rows={1}
          value={editValue}
          onChange={e => setEditValue(e.target.value)}
          onFocus={e => { const n = e.target.value.length; e.target.setSelectionRange(n, n); }}
          onBlur={handleBlur('description')}
          onKeyDown={handleKeyDown('description')}
          ref={el => { if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; } }}
          onInput={e => { const el = e.currentTarget; el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; }}
          className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-sm leading-5 outline-none focus:outline-none focus:ring-0"
          aria-label="Item"
          data-labour-add-item="true"
          data-testid={`textarea-labour-description-${task.id}`}
        />
      ) : (
        <span
          className="block whitespace-pre-line text-sm leading-5 line-clamp-2"
          title={task.description || undefined}
          data-testid={`labour-description-${task.id}`}
        >
          {task.description || <span className="text-[#898680]">Item name…</span>}
        </span>
      )}
    </div>
        );
      case "numMen":
        return (
    // r8 C4: a plain number; the same ring when edited (right aligned, select-all).
    <div
      className={cn("self-stretch flex items-center justify-end px-2", !readOnly && !task.subHeading && "cursor-text", editingHere('numMen') && RING)}
      onClick={() => { if (!readOnly && !task.subHeading && !editingHere('numMen')) startEdit(task.id, 'numMen', task.numMen); }}
    >
      {task.subHeading ? <span /> : editingHere('numMen') ? (
        <input
          autoFocus
          inputMode="decimal"
          value={editValue}
          onChange={e => setEditValue(e.target.value)}
          onFocus={e => e.target.select()}
          onBlur={handleBlur('numMen')}
          onKeyDown={handleKeyDown('numMen')}
          className="block w-full min-w-0 border-0 bg-transparent p-0 text-right text-sm leading-5 tabular-nums outline-none focus:outline-none focus:ring-0"
          aria-label="numMen"
          data-testid={`input-labour-numMen-${task.id}`}
        />
      ) : (
        <span className="text-sm leading-5 tabular-nums" data-testid={`labour-numMen-${task.id}`}>
          {task.numMen}
        </span>
      )}
    </div>
        );
      case "hoursPerMan":
        return (
    // r8 C4: a plain number; the same ring when edited (right aligned, select-all).
    <div
      className={cn("self-stretch flex items-center justify-end px-2", !readOnly && !task.subHeading && "cursor-text", editingHere('hoursPerMan') && RING)}
      onClick={() => { if (!readOnly && !task.subHeading && !editingHere('hoursPerMan')) startEdit(task.id, 'hoursPerMan', task.hoursPerMan); }}
    >
      {task.subHeading ? <span /> : editingHere('hoursPerMan') ? (
        <input
          autoFocus
          inputMode="decimal"
          value={editValue}
          onChange={e => setEditValue(e.target.value)}
          onFocus={e => e.target.select()}
          onBlur={handleBlur('hoursPerMan')}
          onKeyDown={handleKeyDown('hoursPerMan')}
          className="block w-full min-w-0 border-0 bg-transparent p-0 text-right text-sm leading-5 tabular-nums outline-none focus:outline-none focus:ring-0"
          aria-label="hoursPerMan"
          data-testid={`input-labour-hoursPerMan-${task.id}`}
        />
      ) : (
        <span className="text-sm leading-5 tabular-nums" data-testid={`labour-hoursPerMan-${task.id}`}>
          {task.hoursPerMan}
        </span>
      )}
    </div>
        );
      case "totalHours":
        return (
    // Computed, so tinted (men × hours; blank until the row counts).
    // r8 C5: computed — plain text on the tinted column, no box.
    <div className={cn("self-stretch flex items-center justify-end px-2", COMPUTED_COL)}>
      <span className={cn("text-sm tabular-nums", !counts && "text-[#A39E98]")}>
        {task.subHeading ? "" : isTemplate ? `${task.hoursPerMan}h` : counts ? formatHours(labourRowTotal(task)) : "–"}
      </span>
    </div>
        );
      default: {
        const custom = key.startsWith("custom:") ? customCols.find(c => `custom:${c.id}` === key) : undefined;
        if (!custom || task.subHeading) return <span />;
        return (
          <LabourCustomCell
            column={custom}
            value={((task.customFields ?? {}) as Record<string, unknown>)[custom.id]}
            readOnly={readOnly || !onCustomChange}
            onSave={v => onCustomChange?.(custom.id, v)}
            testId={`labour-custom-${custom.id}-${task.id}`}
          />
        );
      }
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={{ ...dndStyle, gridTemplateColumns: `24px ${gridTemplate}` } as React.CSSProperties}
      className={cn(
        "grid items-stretch border-b border-[#EFECE7] dark:border-[#2E2B28] group/row min-h-[36px]",
        selection?.checked ? "bg-primary/[0.07]" : task.subHeading ? "font-medium" : "",
        // r8 C2: the row being edited gets a faint tint; the others stay as they are.
        !selection?.checked && editingCell?.taskId === task.id && "bg-[#F6F3EE] dark:bg-[#24221F]",
        !counts && "text-[#A39E98] [&_span]:text-[#A39E98]",
      )}
      data-testid={`labour-row-${task.id}`}
      data-counts={counts ? "true" : "false"}
    >
      {/* r8 C3: a 24px gutter for the grip and the select box, on hover / focus / selection. */}
      <div className="flex items-start justify-end pt-[10px]" data-testid={`labour-gutter-${task.id}`}>
        <div
          {...attributes}
          {...listeners}
          className={cn("flex h-4 w-2.5 items-center justify-center text-[#898680] transition-opacity", readOnly ? "invisible" : "cursor-grab active:cursor-grabbing hover:text-[#6B6561] dark:text-[#A39E98] dark:hover:text-[#D9D4CE] opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100")}
        >
          <GripVertical className="w-3.5 h-3.5" strokeWidth={2.25} />
        </div>
        {selection && (
          <Checkbox
            checked={selection.checked}
            onClick={selection.onClick}
            className={cn("h-3.5 w-3.5 rounded-[3px] transition-opacity", selection.anySelected ? "" : "opacity-0 group-hover/row:opacity-70 group-focus-within/row:opacity-70 focus-visible:opacity-100")}
            aria-label={`Select ${task.description || "task"}`}
            title="Select (Shift+click for a range)"
            data-testid={`labour-select-${task.id}`}
          />
        )}
      </div>

      {cols.map(c => <React.Fragment key={c.key}>{renderCell(c.key)}</React.Fragment>)}
      {/* 3-dot menu */}
      {readOnly ? <div /> : <div className="flex items-center justify-end gap-0.5 pr-1 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 transition-opacity">
        {onInsertBelow && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={onInsertBelow}
                className="h-5 w-5 flex items-center justify-center rounded text-[#6B6561] hover:text-[#87749A] dark:text-[#A39E98] dark:hover:text-[#B7A6CA]"
                aria-label="Insert row below"
                data-testid={`labour-insert-below-${task.id}`}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">Insert row below</TooltipContent>
          </Tooltip>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="h-5 w-5 flex items-center justify-center text-muted-foreground rounded">
              <MoreVertical className="w-3 h-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {onDuplicate && (
              <DropdownMenuItem onClick={onDuplicate} data-testid={`menu-duplicate-task-${task.id}`}>
                <CopyPlus className="w-3.5 h-3.5 mr-2" />
                Duplicate
              </DropdownMenuItem>
            )}
            {onMove && moveTargets && moveTargets.length > 0 && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger data-testid={`menu-move-task-${task.id}`}>
                  <FolderInput className="w-3.5 h-3.5 mr-2" />
                  Move to category
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-72 overflow-y-auto w-56">
                  {moveTargets.map(t => (
                    <DropdownMenuItem key={t.id} onClick={() => onMove(t.id)} className="truncate">
                      {t.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {(onDuplicate || onMove) && <DropdownMenuSeparator />}
            {!isTemplate && onCopyToTemplate && (
              <DropdownMenuItem onClick={onCopyToTemplate}>
                <Copy className="w-3.5 h-3.5 mr-2" />
                Copy to Template
              </DropdownMenuItem>
            )}
            {!isTemplate && onCopyToTemplate && <DropdownMenuSeparator />}
            <DropdownMenuItem onClick={onDelete} className="text-destructive focus:text-destructive">
              <Trash2 className="w-3.5 h-3.5 mr-2" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>}
    </div>
  );
}

/** A custom Labour column's cell (B7): text, number or tick box, saved into the task's customFields. */
function LabourCustomCell({ column, value, readOnly, onSave, testId }: {
  column: LabourCustomColumn;
  value: unknown;
  readOnly: boolean;
  onSave: (v: unknown) => void;
  testId: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  if (column.type === "checkbox") {
    return (
      <div className="flex justify-center">
        <Checkbox checked={value === true} disabled={readOnly} onCheckedChange={v => onSave(v === true)} aria-label={column.label} data-testid={testId} />
      </div>
    );
  }
  const shown = value == null || value === "" ? "" : String(value);
  if (editing && !readOnly) {
    const commit = () => {
      setEditing(false);
      const t = draft.trim();
      const next = column.type === "number" ? (t === "" ? null : Number(t)) : (t || null);
      if (column.type === "number" && next !== null && !Number.isFinite(next as number)) return;
      if ((next ?? "") !== (value ?? "")) onSave(next);
    };
    // r8b C: edit in place like every other cell — no boxed input, the cell
    // gets the 1.5px plum ring and the text doesn't move.
    return (
      <div className="self-stretch flex items-center px-2 shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]">
        <input
          autoFocus
          value={draft}
          inputMode={column.type === "number" ? "decimal" : undefined}
          onFocus={e => e.currentTarget.select()}
          onChange={e => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEditing(false); }}
          className={cn("block w-full min-w-0 border-0 bg-transparent p-0 text-sm leading-5 outline-none focus:outline-none focus:ring-0", column.type === "number" && "text-center tabular-nums")}
          aria-label={column.label}
          data-testid={testId}
        />
      </div>
    );
  }
  return (
    <div className="self-stretch flex items-center px-2 min-w-0">
      <span
        className={cn("block w-full truncate text-sm leading-5", column.type === "number" && "text-center tabular-nums", !readOnly && "cursor-text")}
        title={shown || undefined}
        onClick={() => { if (!readOnly) { setDraft(shown); setEditing(true); } }}
        data-testid={`${testId}-view`}
      >
        {shown || (readOnly ? "" : <span className="text-muted-foreground/50">–</span>)}
      </span>
    </div>
  );
}

// ─── Main panel ───────────────────────────────────────────────────────────────

/**
 * Rows added optimistically carry this id prefix until the server answers with
 * a real one. Nothing may be PATCHed against such an id — the row does not
 * exist yet — so edits on it are dropped rather than 500ing.
 */
const PENDING_PREFIX = "pending-";

/**
 * The movable columns. The drag handle (20px) and the actions menu (32px) sit
 * outside this list — they are structural, not data, and pinning them keeps the
 * grip on the left and the menu on the right whatever else is reordered.
 *
 * Description is the flex column, so the table still reaches the right edge
 * after the others are resized.
 */
const LABOUR_COLUMNS = [
  // Items takes most of the sheet at 1440 (Figma Labour v4).
  { key: "description", defaultWidth: 560, flex: true },
  { key: "numMen", defaultWidth: 96 },
  { key: "hoursPerMan", defaultWidth: 96 },
  { key: "totalHours", defaultWidth: 104 },
];

const LABOUR_COLUMN_LABELS: Record<string, string> = {
  description: "Items",
  numMen: "No. men",
  hoursPerMan: "Hours",
  totalHours: "Total",
};

/**
 * Showing and hiding columns, the last of the three estimate grids to get it.
 *
 * Description is not in here on purpose. It is the flexible column that soaks
 * up the leftover width and it is the only thing identifying the row — hiding
 * it would leave a sheet of numbers against nothing, the same reason Item
 * cannot be hidden on the Details grid.
 */
const LABOUR_HIDEABLE = ["numMen", "hoursPerMan", "totalHours"] as const;
const LABOUR_VISIBILITY_KEY = "labour-column-visibility";

function readLabourVisibility(): Record<string, boolean> {
  const merged: Record<string, boolean> = {};
  for (const c of LABOUR_COLUMNS) merged[c.key] = true;
  try {
    const raw = localStorage.getItem(LABOUR_VISIBILITY_KEY);
    if (!raw) return merged;
    const saved = JSON.parse(raw) as Record<string, boolean>;
    for (const key of LABOUR_HIDEABLE) {
      if (typeof saved[key] === "boolean") merged[key] = saved[key];
    }
  } catch {
    // A private window, or something else wrote nonsense there. Defaults.
  }
  return merged;
}

export function LabourEstimatePanel({ projectId, currentEstimateReadOnly = false }: {
  projectId: string;
  /** r8 E1: the open estimate is locked/archived but another revision isn't — Labour stays editable, with a note. */
  currentEstimateReadOnly?: boolean;
}) {
  const { toast } = useToast();
  const mode = 'project' as const;
  const [selectedCatId, setSelectedCatId] = useState<string | null>(null);
  const [editingCell, setEditingCell] = useState<{ taskId: string; field: string } | null>(null);
  const [editValue, setEditValue] = useState("");
  const [newRowDesc, setNewRowDesc] = useState("");
  /** r8b: the row a blank "insert below" draft sits under (null = none open). */
  const [insertAfterId, setInsertAfterId] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);
  const suppressBlurRef = useRef(false);
  const taskListRef = useRef<HTMLDivElement>(null);
  // ── Import a named labour template into this job ──────────────────────────
  // Details already had this; labour only had a per-category "Apply to Project"
  // that pulled one category out of the unnamed list. This brings a whole
  // template across, so a new job can be set up from templates end to end.
  const [importOpen, setImportOpen] = useState(false);
  const [importSetId, setImportSetId] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");

  const { data: labourTemplateSets = [] } = useQuery<any[]>({
    queryKey: ["/api/labour-template-sets"],
    enabled: importOpen,
  });

  const importTemplateMutation = useMutation({
    mutationFn: ({ setId, replaceExisting }: { setId: string; replaceExisting: boolean }) =>
      apiRequest(`/api/labour-estimates/${estimate!.id}/apply-template/${setId}`, "POST", { replaceExisting }),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"] });
      setImportOpen(false);
      setImportSetId(null);
      toast({
        title: "Template imported",
        description: `${res?.tasks ?? 0} task${res?.tasks === 1 ? "" : "s"} across ${res?.categories ?? 0} new categor${res?.categories === 1 ? "y" : "ies"}.`,
      });
    },
    onError: () => toast({ title: "Failed to import template", variant: "destructive" }),
  });

  // Read-only (every estimate on the job locked/approved/contract/archived — C1) and
  // the company's Labour layout (B7). Both come with the bundle; never fetched alone.
  const { data: labourMeta } = useQuery<{ readOnly: boolean; readOnlyReason?: "locked" | "archived" | null; layout: LabourLayout }>({
    queryKey: labourMetaKey(projectId),
    queryFn: async () => ({ readOnly: false, readOnlyReason: null, layout: defaultLabourLayout() }),
    enabled: false,
    staleTime: Infinity,
  });
  const labourReadOnly = !!labourMeta?.readOnly;
  const labourReadOnlyReason = labourMeta?.readOnlyReason ?? (labourReadOnly ? "locked" : null);
  const lockedTip = labourReadOnlyReason === "archived" ? "Estimate is archived" : "Estimate is locked";
  const [notRequiredOpen, setNotRequiredOpen] = useState(false);
  const labourLayout = useMemo(() => labourMeta?.layout ?? defaultLabourLayout(), [labourMeta]);
  const canManageTemplates = usePermission("estimates.templates.manage", "edit");
  const [layoutDialogOpen, setLayoutDialogOpen] = useState(false);
  const statusLabel = useCallback((k: string) => labourStatusLabel(labourLayout, k), [labourLayout]);
  const colLabel = (key: string) =>
    key === "description" ? labourLayout.labels.items
    : key === "numMen" ? labourLayout.labels.men
    : key === "hoursPerMan" ? labourLayout.labels.hours
    : key === "totalHours" ? labourLayout.labels.total
    : labourLayout.custom.find(c => `custom:${c.id}` === key)?.label ?? "";

  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>(readLabourVisibility);

  const toggleLabourColumn = useCallback((key: string) => {
    setColumnVisibility(prev => {
      const next = { ...prev, [key]: prev[key] === false };
      try { localStorage.setItem(LABOUR_VISIBILITY_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  // Filtered before the hook sees them, the way the template grid does it, so a
  // hidden column takes no track in the grid and its cells are never rendered.
  const labourHeaderScrollRef = useRef<HTMLDivElement>(null);
  const taskCols = useResizableColumns(
    "labour-tasks",
    useMemo(
      () => [
        ...LABOUR_COLUMNS.filter(c => columnVisibility[c.key] !== false),
        ...labourLayout.custom.map(c => ({ key: `custom:${c.id}`, defaultWidth: c.type === "checkbox" ? 80 : 128 })),
      ],
      [columnVisibility, labourLayout],
    ),
    52, // r8b: the hover + (insert row below) sits beside the ⋮ menu
    { reorderable: true },
  );

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // One trip: the estimate plus its categories and first category's tasks.
  // Never creates anything — a project with no labour gets "Set up labour".
  const { data: estimate, isLoading: estimateLoading, isError: estimateError, refetch: refetchEstimate } = useQuery<LabourEstimate | null>({
    queryKey: labourEstimateKey(projectId),
    queryFn: () => fetchLabourBundle(projectId),
    enabled: !!projectId,
  });

  const setUpLabourMutation = useMutation({
    mutationFn: () => apiRequest(`/api/projects/${projectId}/labour-estimate`, "POST", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: labourEstimateKey(projectId) }),
    onError: () => toast({ title: "Couldn't set up labour", variant: "destructive" }),
  });

  // Sub-heading rows are hidden unless you ask for them (off by default).
  const [showSubHeadings, setShowSubHeadings] = useState<boolean>(() => {
    try { return localStorage.getItem("labour-show-subheadings") === "1"; } catch { return false; }
  });
  const toggleSubHeadings = useCallback(() => {
    setShowSubHeadings(prev => {
      try { localStorage.setItem("labour-show-subheadings", prev ? "0" : "1"); } catch { /* ignore */ }
      return !prev;
    });
  }, []);

  const { data: categories = [], isError: categoriesError, refetch: refetchCategories } = useQuery<CategoryWithHours[]>({
    queryKey: ["/api/labour-estimates", estimate?.id, "categories"],
    queryFn: () => fetchJson<CategoryWithHours[]>(`/api/labour-estimates/${estimate!.id}/categories`),
    enabled: !!estimate?.id,
  });

  const selectedCat = categories.find(c => c.id === selectedCatId) ?? categories.find(c => labourCategoryRequired(c)) ?? categories[0] ?? null;
  const effectiveCatId = selectedCat?.id ?? null;
  /** r8 B3: a Not required category opens greyed and read-only until it's marked required. */
  const catOff = !!selectedCat && !labourCategoryRequired(selectedCat);
  const rowReadOnly = labourReadOnly || catOff;
  const requiredCats = useMemo(() => categories.filter(c => labourCategoryRequired(c)), [categories]);
  const notRequiredCats = useMemo(() => categories.filter(c => !labourCategoryRequired(c)), [categories]);
  useEffect(() => { if (catOff) setNotRequiredOpen(true); }, [catOff]);

  const { data: tasks = [], isLoading: tasksLoading, isError: tasksError, refetch: refetchTasks } = useQuery<LabourEstimateTask[]>({
    queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"],
    queryFn: () => fetchJson<LabourEstimateTask[]>(`/api/labour-estimate-categories/${effectiveCatId}/tasks`),
    enabled: !!effectiveCatId && mode === 'project',
  });

  const { data: templateTasks = [] } = useQuery<TaskLike[]>({
    queryKey: ["/api/labour-task-templates", selectedCat?.name],
    queryFn: () => fetch(`/api/labour-task-templates?categoryName=${encodeURIComponent(selectedCat!.name)}`, { credentials: "include" }).then(r => r.json()),
    enabled: !!selectedCat?.name && mode === 'template',
  });

  const activeTasks = (mode === 'template' ? templateTasks : tasks)
    .filter(t => showSubHeadings || !t.subHeading);

  // ── Mutations ──────────────────────────────────────────────────────────────

  const updateCategoryMutation = useMutation({
    mutationFn: ({ catId, data }: { catId: string; data: Partial<CategoryWithHours> }) =>
      apiRequest(`/api/labour-estimates/${estimate!.id}/categories/${catId}`, "PATCH", data),
    onMutate: async ({ catId, data }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
      const prev = queryClient.getQueryData<CategoryWithHours[]>(["/api/labour-estimates", estimate?.id, "categories"]);
      queryClient.setQueryData<CategoryWithHours[]>(["/api/labour-estimates", estimate?.id, "categories"], old =>
        old?.map(c => c.id === catId ? { ...c, ...data } : c) ?? []
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      queryClient.setQueryData(["/api/labour-estimates", estimate?.id, "categories"], ctx?.prev);
      toast({ title: "Couldn't save that change", description: "It's been put back. Check your connection and try again.", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] }),
  });

  const addCategoryMutation = useMutation({
    mutationFn: (name: string) => apiRequest(`/api/labour-estimates/${estimate!.id}/categories`, "POST", { name }),
    onSuccess: (newCat: CategoryWithHours) => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
      setSelectedCatId(newCat.id);
    },
    onError: () => toast({ title: "Failed to add category", variant: "destructive" }),
  });

  const deleteCategoryMutation = useMutation({
    mutationFn: (catId: string) => apiRequest(`/api/labour-estimate-categories/${catId}`, "DELETE"),
    onMutate: async (catId) => {
      await queryClient.cancelQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
      const prev = queryClient.getQueryData<CategoryWithHours[]>(["/api/labour-estimates", estimate?.id, "categories"]);
      queryClient.setQueryData<CategoryWithHours[]>(["/api/labour-estimates", estimate?.id, "categories"], old =>
        old?.filter(c => c.id !== catId) ?? []
      );
      if (selectedCatId === catId) setSelectedCatId(null);
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      queryClient.setQueryData(["/api/labour-estimates", estimate?.id, "categories"], ctx?.prev);
      toast({ title: "Couldn't save that change", description: "It's been put back. Check your connection and try again.", variant: "destructive" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] }),
  });

  const reorderCategoriesMutation = useMutation({
    mutationFn: (updates: { id: string; sortOrder: number }[]) =>
      apiRequest(`/api/labour-estimates/${estimate!.id}/categories/reorder`, "PATCH", { updates }),
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
      toast({ title: "Couldn't save the new order", variant: "destructive" });
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: ({ taskId, data }: { taskId: string; data: Partial<LabourEstimateTask> }) =>
      apiRequest(`/api/labour-estimate-tasks/${taskId}`, "PATCH", data),
    onMutate: async ({ taskId, data }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"] });
      const prev = queryClient.getQueryData<LabourEstimateTask[]>(["/api/labour-estimate-categories", effectiveCatId, "tasks"]);
      queryClient.setQueryData<LabourEstimateTask[]>(["/api/labour-estimate-categories", effectiveCatId, "tasks"], old =>
        old?.map(t => t.id === taskId ? { ...t, ...data } : t) ?? []
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      queryClient.setQueryData(["/api/labour-estimate-categories", effectiveCatId, "tasks"], ctx?.prev);
      toast({ title: "Couldn't save that change", description: "It's been put back. Check your connection and try again.", variant: "destructive" });
    },
    onSettled: () => {
      // Only refresh category totals, not tasks — avoids reordering
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
    },
  });

  const addTaskMutation = useMutation({
    mutationFn: (data: { description: string; sortOrder?: number }) =>
      apiRequest(`/api/labour-estimate-categories/${effectiveCatId}/tasks`, "POST", data),
    // Show the row straight away. The database is in us-east-1 and this is used
    // from AU, so POST-then-refetch is two round trips — the row took about
    // three seconds to appear, which felt like the Enter key had missed.
    onMutate: (data) => {
      const key = ["/api/labour-estimate-categories", effectiveCatId, "tasks"];
      // Paint FIRST, then cancel. Awaiting cancelQueries here made the row wait
      // on whatever refetch was already in flight — measured at ~900ms when
      // adding rows one after another, versus ~95ms once the write goes first.
      const prev = queryClient.getQueryData<LabourEstimateTask[]>(key);
      const optimistic = {
        id: `${PENDING_PREFIX}${crypto.randomUUID()}`,
        categoryId: effectiveCatId,
        description: data.description,
        subHeading: null,
        numMen: 1,
        hoursPerMan: 0,
        totalHours: 0,
        sortOrder: data.sortOrder ?? (prev?.length ?? 0),
      } as unknown as LabourEstimateTask;
      queryClient.setQueryData<LabourEstimateTask[]>(key, [...(prev ?? []), optimistic]);
      queryClient.cancelQueries({ queryKey: key });
      return { prev, key };
    },
    onError: (_e, _v, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(ctx.key, ctx.prev);
      toast({ title: "Failed to add task", variant: "destructive" });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
    },
  });

  /**
   * r8b: insert typed (or pasted) rows directly under a row. Two requests
   * whatever the count — one bulk insert, then ONE batched reorder — never a
   * request per row. The rows show in place straight away.
   */
  const insertBelowMutation = useMutation({
    mutationFn: async ({ anchorId, names }: { anchorId: string; names: string[]; pendingIds: string[] }) => {
      const key = ["/api/labour-estimate-categories", effectiveCatId, "tasks"];
      const created = await apiRequest(`/api/labour-estimate-categories/${effectiveCatId}/tasks/bulk`, "POST", {
        rows: names.map(description => ({ description, numMen: 1, hoursPerMan: 0 })),
      }) as LabourEstimateTask[];
      const current = (queryClient.getQueryData<LabourEstimateTask[]>(key) ?? [])
        .filter(t => !String(t.id).startsWith(PENDING_PREFIX));
      const at = current.findIndex(t => t.id === anchorId);
      const order = at < 0 ? [...current, ...created] : [...current.slice(0, at + 1), ...created, ...current.slice(at + 1)];
      await apiRequest(`/api/labour-estimate-categories/${effectiveCatId}/tasks/reorder`, "PATCH", {
        updates: order.map((t, i) => ({ id: t.id, sortOrder: i })),
      });
      return order.map((t, i) => ({ ...t, sortOrder: i }));
    },
    onMutate: ({ anchorId, names, pendingIds }) => {
      const key = ["/api/labour-estimate-categories", effectiveCatId, "tasks"];
      const prev = queryClient.getQueryData<LabourEstimateTask[]>(key);
      const optimistic = names.map((description, i) => ({
        id: pendingIds[i], categoryId: effectiveCatId, description, subHeading: null,
        numMen: 1, hoursPerMan: 0, totalHours: 0, sortOrder: 0,
      })) as unknown as LabourEstimateTask[];
      const list = prev ?? [];
      const at = list.findIndex(t => t.id === anchorId);
      queryClient.setQueryData<LabourEstimateTask[]>(key, at < 0 ? [...list, ...optimistic] : [...list.slice(0, at + 1), ...optimistic, ...list.slice(at + 1)]);
      queryClient.cancelQueries({ queryKey: key });
      return { prev, key };
    },
    onSuccess: (order, _v, ctx: any) => {
      if (ctx?.key) queryClient.setQueryData(ctx.key, order);
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
    },
    onError: (_e, _v, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(ctx.key, ctx.prev);
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"] });
      toast({ title: "Couldn't insert the row", variant: "destructive" });
    },
  });
  const insertBelow = (anchorId: string, names: string[]) => {
    const clean = names.map(n => n.trim()).filter(Boolean);
    setInsertAfterId(null);
    if (!clean.length || rowReadOnly) return; // r8 D6: blanks are never saved
    insertBelowMutation.mutate({ anchorId, names: clean, pendingIds: clean.map(() => `${PENDING_PREFIX}${crypto.randomUUID()}`) });
  };

  const pasteTasksMutation = useMutation({
    mutationFn: (rows: { description: string; numMen: number; hoursPerMan: number }[]) =>
      apiRequest(`/api/labour-estimate-categories/${effectiveCatId}/tasks/bulk`, "POST", { rows }),

    // Draw the pasted rows straight away, exactly as adding one row does. The
    // insert itself was never the slow part — it was POST, then invalidate,
    // then refetch tasks AND categories: three round trips to us-east-1 before
    // anything appeared, which read as a three-second hang after the toast had
    // already said it worked.
    onMutate: (rows) => {
      const key = ["/api/labour-estimate-categories", effectiveCatId, "tasks"];
      const prev = queryClient.getQueryData<LabourEstimateTask[]>(key);
      const base = prev?.length ?? 0;
      const optimistic = rows.map((r, i) => ({
        id: `${PENDING_PREFIX}${crypto.randomUUID()}`,
        categoryId: effectiveCatId,
        description: r.description,
        subHeading: null,
        numMen: r.numMen,
        hoursPerMan: r.hoursPerMan,
        totalHours: r.numMen * r.hoursPerMan,
        sortOrder: base + i,
      })) as unknown as LabourEstimateTask[];
      queryClient.setQueryData<LabourEstimateTask[]>(key, [...(prev ?? []), ...optimistic]);
      queryClient.cancelQueries({ queryKey: key });
      return { prev, key, pendingIds: new Set(optimistic.map(o => o.id)) };
    },

    // The POST already returns the created rows, so swap them in rather than
    // asking for them again. That removes the second round trip entirely.
    onSuccess: (created: any, _rows, ctx: any) => {
      if (Array.isArray(created) && ctx?.key) {
        queryClient.setQueryData<LabourEstimateTask[]>(ctx.key, old =>
          [...(old ?? []).filter(t => !ctx.pendingIds.has(t.id)), ...created],
        );
      } else {
        queryClient.invalidateQueries({ queryKey: ctx?.key });
      }
      // The category hours tally is off to the side; let it catch up in the
      // background rather than holding the rows back.
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
    },

    onError: (_e, _v, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(ctx.key, ctx.prev);
      toast({ title: "Failed to paste tasks", variant: "destructive" });
    },
  });

  const deleteTaskMutation = useMutation({
    mutationFn: (taskId: string) => apiRequest(`/api/labour-estimate-tasks/${taskId}`, "DELETE"),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
    },
    onError: () => toast({ title: "Couldn't delete that task", variant: "destructive" }),
  });

  // Row menu: Duplicate (copy lands directly below) and Move to category.
  const refreshTasks = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories"] });
    queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
  };
  const duplicateTaskMutation = useMutation({
    mutationFn: (taskId: string) => apiRequest(`/api/labour-estimate-tasks/${taskId}/duplicate`, "POST", {}),
    onSuccess: refreshTasks,
    onError: () => toast({ title: "Couldn't duplicate that task", variant: "destructive" }),
  });
  const moveTaskMutation = useMutation({
    mutationFn: ({ taskId, categoryId }: { taskId: string; categoryId: string }) =>
      apiRequest(`/api/labour-estimate-tasks/${taskId}/move`, "POST", { categoryId }),
    onSuccess: (_r, v) => {
      refreshTasks();
      const name = categories.find(c => c.id === v.categoryId)?.name;
      toast({ title: name ? `Moved to ${name}` : "Task moved" });
    },
    onError: () => toast({ title: "Couldn't move that task", variant: "destructive" }),
  });
  const moveTargets = useMemo(
    () => categories.filter(c => c.id !== effectiveCatId).map(c => ({ id: c.id, name: c.name })),
    [categories, effectiveCatId],
  );

  // ── Bulk selection (project mode) ─────────────────────────────────────────
  // Belongs to the open category: switching category clears it.
  const selectable = mode === 'project' && !rowReadOnly;
  const lead = 24; // r8 C3: the gutter (grip + select box), px
  const [selectedTasks, setSelectedTasks] = useState<Set<string>>(() => new Set());
  const lastTaskIdx = useRef<number | null>(null);
  /** Result of the last bulk edit, shown in the bar until the selection changes. */
  const [bulkNote, setBulkNote] = useState<string | null>(null);
  useEffect(() => { setBulkNote(null); }, [selectedTasks]);
  useEffect(() => { setSelectedTasks(new Set()); lastTaskIdx.current = null; }, [effectiveCatId]);
  const visibleTaskIds = useMemo(() => (selectable ? tasks.map(t => t.id) : []), [selectable, tasks]);
  const selectedTaskList = useMemo(() => tasks.filter(t => selectedTasks.has(t.id)), [tasks, selectedTasks]);
  const clearTaskSelection = useCallback(() => { setSelectedTasks(new Set()); lastTaskIdx.current = null; }, []);
  const onTaskSelectClick = (e: React.MouseEvent, idx: number) => {
    e.preventDefault(); // we own the checked state, not Radix
    e.stopPropagation();
    const id = visibleTaskIds[idx];
    setSelectedTasks(prev => {
      const next = new Set(prev);
      const from = lastTaskIdx.current;
      if (e.shiftKey && from !== null && from !== idx) {
        const [a, b] = from < idx ? [from, idx] : [idx, from];
        for (let i = a; i <= b; i++) next.add(visibleTaskIds[i]);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastTaskIdx.current = idx;
  };
  const toggleSelectAllTasks = () => {
    const state = selectAllState(selectedTasks, visibleTaskIds);
    setSelectedTasks(state === true ? new Set() : new Set(visibleTaskIds));
  };

  type BulkTaskBody = {
    action: "update" | "delete" | "move" | "duplicate";
    ids: string[];
    changes?: { numMen?: number; hoursPerMan?: number };
    categoryId?: string;
    /** Toast text only — not sent. */
    label?: string;
  };
  const tasksKey = ["/api/labour-estimate-categories", effectiveCatId, "tasks"];
  const bulkTaskMutation = useMutation({
    mutationFn: ({ label: _l, ...body }: BulkTaskBody) =>
      apiRequest(`/api/labour-estimate-categories/${effectiveCatId}/tasks/bulk-action`, "POST", body) as Promise<{ count: number }>,
    onMutate: async (body) => {
      if (body.action !== "update" || !body.changes) return {};
      await queryClient.cancelQueries({ queryKey: tasksKey });
      const prev = queryClient.getQueryData<LabourEstimateTask[]>(tasksKey);
      const ids = new Set(body.ids);
      queryClient.setQueryData<LabourEstimateTask[]>(tasksKey, old => old?.map(t => {
        if (!ids.has(t.id)) return t;
        const next = { ...t, ...body.changes };
        return { ...next, totalHours: (next.numMen ?? 1) * (next.hoursPerMan ?? 0) };
      }) ?? []);
      return { prev };
    },
    onSuccess: (res, body) => {
      const n = res?.count ?? body.ids.length;
      const what = `${n} task${n === 1 ? "" : "s"}`;
      if (body.action === "delete") toast({ title: `Deleted ${what}` });
      else if (body.action === "duplicate") toast({ title: `Duplicated ${what}`, description: "The copies are at the bottom of this category." });
      else if (body.action === "move") toast({ title: `Moved ${what} to ${body.label ?? "another category"}` });
      else setBulkNote(body.label ?? `Updated ${what}`);
      if (body.action !== "update") clearTaskSelection();
    },
    onError: (_e, _b, ctx: any) => {
      if (ctx?.prev) queryClient.setQueryData(tasksKey, ctx.prev);
      toast({ title: "Couldn't update the selected tasks", description: "Nothing was changed. Try again.", variant: "destructive" });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories"] });
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
    },
  });

  const reorderTasksMutation = useMutation({
    mutationFn: (updates: { id: string; sortOrder: number }[]) =>
      apiRequest(`/api/labour-estimate-categories/${effectiveCatId}/tasks/reorder`, "PATCH", { updates }),
    onError: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"] });
      toast({ title: "Couldn't save the new order", variant: "destructive" });
    },
  });

  /**
   * Paste a block of rows straight out of a spreadsheet.
   *
   * The listener is on `document` rather than the grid, because after clicking
   * about the page focus is usually on <body> and a container-scoped handler
   * would simply never fire — which reads as "paste is broken".
   *
   * That breadth needs three guards:
   *  - an editable target keeps its own paste. Typing into a cell and pasting a
   *    task name must stay a normal paste, not create rows.
   *  - the panel must be ON SCREEN. EstimateDetail renders every tab at once and
   *    hides the inactive ones with `hidden`, so this component is mounted while
   *    you are on the Estimate tab; without the offsetParent check, pasting over
   *    there would silently append labour tasks. offsetParent is null under
   *    display:none.
   *  - the payload must contain a tab or a newline, i.e. actually be a block.
   *    Otherwise an incidental Cmd+V of one word becomes a task.
   */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!effectiveCatId || rowReadOnly) return;

      // The "Add item" box is where people naturally click before pasting, so a
      // block dropped there must become rows, not one very long task name.
      // Every OTHER text field keeps its own paste: mid-edit in a cell, a paste
      // is a paste.
      const el = e.target as HTMLElement | null;
      const editable = el?.closest?.('input, textarea, select, [contenteditable="true"]');
      if (editable && !(editable as HTMLElement).dataset?.labourAddItem) return;
      if (!taskListRef.current || taskListRef.current.offsetParent === null) return;

      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text.includes("\t") && !text.includes("\n")) return;

      const parsed = parseLabourPaste(text);
      if (parsed.rows.length === 0) return;

      e.preventDefault();

      if (parsed.rows.length > MAX_PASTE_ROWS) {
        toast({
          title: "That paste is too big",
          description: `${parsed.rows.length} rows — the limit is ${MAX_PASTE_ROWS}. Paste it in a few goes.`,
          variant: "destructive",
        });
        return;
      }

      // Say what was dropped. A quietly discarded header row or a fourth column
      // that did not come across is the kind of thing you only notice later.
      setNewRowDesc("");   // in case the block was pasted into the add box

      const notes: string[] = [];
      // Column order is inferred per paste, so say which layout was read. If it
      // guessed wrong this is the line that makes it obvious immediately.
      const layout = describeRoles(parsed.roles);
      if (layout) notes.push(`read as ${layout}`);
      if (parsed.skippedHeader) notes.push("header row skipped");
      if (parsed.skippedBlank) notes.push(`${parsed.skippedBlank} row(s) had no description`);
      if (parsed.extraColumns > 0) {
        notes.push(`${parsed.extraColumns} extra column(s) ignored — Total Hrs is calculated`);
      }

      pasteTasksMutation.mutate(parsed.rows, {
        onSuccess: () =>
          toast({
            title: `Added ${parsed.rows.length} task${parsed.rows.length === 1 ? "" : "s"} to ${selectedCat?.name ?? "the category"}`,
            description: notes.length ? notes.join(" · ") : undefined,
          }),
      });
    };

    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [effectiveCatId, rowReadOnly, selectedCat?.name, pasteTasksMutation, toast]);

  const applyTemplateMutation = useMutation({
    mutationFn: () => apiRequest(`/api/labour-estimate-categories/${effectiveCatId}/apply-template`, "POST", { labourEstimateId: estimate!.id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimate-categories", effectiveCatId, "tasks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/labour-estimates", estimate?.id, "categories"] });
      // No setMode here: this panel is project-only (`mode` is a const), so the
      // call had no binding and threw before the toast ever ran.
      toast({ title: "Template applied" });
    },
    onError: () => toast({ title: "No template tasks for this category", variant: "destructive" }),
  });

  // Template mutations
  const addTemplateMutation = useMutation({
    mutationFn: (data: { description: string; categoryName: string; sortOrder?: number }) =>
      apiRequest(`/api/labour-task-templates`, "POST", data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates", selectedCat?.name] }),
  });

  const updateTemplateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<TaskLike> }) =>
      apiRequest(`/api/labour-task-templates/${id}`, "PATCH", data),
    onMutate: async ({ id, data }) => {
      await queryClient.cancelQueries({ queryKey: ["/api/labour-task-templates", selectedCat?.name] });
      const prev = queryClient.getQueryData<TaskLike[]>(["/api/labour-task-templates", selectedCat?.name]);
      queryClient.setQueryData<TaskLike[]>(["/api/labour-task-templates", selectedCat?.name], old =>
        old?.map(t => t.id === id ? { ...t, ...data } : t) ?? []
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => queryClient.setQueryData(["/api/labour-task-templates", selectedCat?.name], ctx?.prev),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates", selectedCat?.name] }),
  });

  const deleteTemplateMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/labour-task-templates/${id}`, "DELETE"),
    onMutate: async (id) => {
      const prev = queryClient.getQueryData<TaskLike[]>(["/api/labour-task-templates", selectedCat?.name]);
      queryClient.setQueryData<TaskLike[]>(["/api/labour-task-templates", selectedCat?.name], old =>
        old?.filter(t => t.id !== id) ?? []
      );
      return { prev };
    },
    onError: (_e, _v, ctx) => queryClient.setQueryData(["/api/labour-task-templates", selectedCat?.name], ctx?.prev),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates", selectedCat?.name] }),
  });

  const reorderTemplatesMutation = useMutation({
    mutationFn: (updates: { id: string; sortOrder: number }[]) =>
      apiRequest(`/api/labour-task-templates/reorder`, "PATCH", { updates }),
    onError: () => queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates", selectedCat?.name] }),
  });

  const copyTaskToTemplateMutation = useMutation({
    mutationFn: (task: TaskLike) =>
      apiRequest(`/api/labour-task-templates`, "POST", {
        categoryName: selectedCat?.name ?? "",
        description: task.description,
        numMen: task.numMen,
        hoursPerMan: task.hoursPerMan,
        sortOrder: templateTasks.length,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates", selectedCat?.name] });
      toast({ title: "Task copied to template" });
    },
    onError: () => toast({ title: "Failed to copy to template", variant: "destructive" }),
  });

  const copyCategoryToTemplateMutation = useMutation({
    mutationFn: (cat: CategoryWithHours) =>
      apiRequest(`/api/labour-estimate-categories/${cat.id}/copy-to-template`, "POST", { categoryName: cat.name }),
    onSuccess: (_, cat) => {
      queryClient.invalidateQueries({ queryKey: ["/api/labour-task-templates", cat.name] });
      toast({ title: `"${cat.name}" tasks copied to template` });
    },
    onError: () => toast({ title: "Failed to copy category to template", variant: "destructive" }),
  });

  // ── Cell editing ───────────────────────────────────────────────────────────

  const startEdit = (taskId: string, field: string, val: string | number | null) => {
    if (rowReadOnly) return;
    setEditingCell({ taskId, field });
    setEditValue(String(val ?? ""));
  };

  const commitEdit = useCallback((task: TaskLike, field: 'description' | 'numMen' | 'hoursPerMan') => {
    if (!editingCell || editingCell.taskId !== task.id || editingCell.field !== field) return;
    setEditingCell(null);
    // Optimistic row: the server has not given it an id yet, so there is
    // nothing to PATCH. The refetch a moment later brings the real row in.
    if (task.id.startsWith(PENDING_PREFIX)) return;
    // Tabbing across a row used to save every cell it passed through, each
    // one refetching the category totals. Unchanged → nothing to send.
    if (field === 'description') {
      if (editValue === (task.description ?? '')) return;
      // r8 D6: a cleared name is never saved — the old one stays and the toast offers Delete.
      if (!editValue.trim()) {
        if ((task.description ?? '').trim()) {
          toast({
            title: "Delete this item?",
            description: `"${task.description}" was kept. Delete it if you meant to.`,
            action: <ToastAction altText="Delete item" onClick={() => deleteTaskMutation.mutate(task.id)} data-testid="labour-delete-blank">Delete</ToastAction>,
          });
        }
        return;
      }
    } else {
      const trimmed = editValue.trim();
      const parsed = trimmed === '' ? NaN : Number(trimmed);
      // Men and hours can't be negative or words. Blank, "abc" or "-2" used
      // to save as 0 or a negative total; now the old value stays.
      if (!Number.isFinite(parsed) || parsed < 0) {
        toast({ title: field === 'numMen' ? "No. men must be 0 or more" : "Hrs / man must be 0 or more", description: "The previous value was kept." });
        return;
      }
      const current = field === 'numMen' ? (task as LabourEstimateTask).numMen : task.hoursPerMan;
      if (parsed === Number(current)) return;
    }
    if (mode === 'template') {
      const data: Partial<TaskLike> = {};
      if (field === 'description') data.description = editValue;
      else if (field === 'numMen') data.numMen = parseFloat(editValue) || 0;
      else data.hoursPerMan = parseFloat(editValue) || 0;
      updateTemplateMutation.mutate({ id: task.id, data });
    } else {
      if (field === 'numMen' || field === 'hoursPerMan') {
        const parsed = parseFloat(editValue) || 0;
        const numMen = field === 'numMen' ? parsed : (task as LabourEstimateTask).numMen;
        const hoursPerMan = field === 'hoursPerMan' ? parsed : task.hoursPerMan;
        const totalHours = numMen * hoursPerMan;
        updateTaskMutation.mutate({ taskId: task.id, data: { [field]: parsed, totalHours } });
      } else {
        updateTaskMutation.mutate({ taskId: task.id, data: { description: editValue } });
      }
    }
  }, [editingCell, editValue, mode, updateTaskMutation, updateTemplateMutation, deleteTaskMutation, toast]);

  const FIELD_ORDER = ['description', 'numMen', 'hoursPerMan'] as const;
  type EditField = typeof FIELD_ORDER[number];

  const getFieldValue = (t: TaskLike, f: EditField): string | number => {
    if (f === 'description') return t.description;
    if (f === 'numMen') return t.numMen;
    return t.hoursPerMan;
  };

  const navigateCell = useCallback((currentTaskId: string, currentField: EditField, dir: 'next' | 'prev' | 'down') => {
    const all = activeTasks;
    const taskIdx = all.findIndex(t => t.id === currentTaskId);
    const fieldIdx = FIELD_ORDER.indexOf(currentField);
    let nextTaskIdx = taskIdx;
    let nextFieldIdx = fieldIdx;

    if (dir === 'next') {
      if (fieldIdx < FIELD_ORDER.length - 1) {
        nextFieldIdx = fieldIdx + 1;
        while (nextTaskIdx < all.length && all[nextTaskIdx]?.subHeading && nextFieldIdx > 0) {
          nextTaskIdx++; nextFieldIdx = 0;
        }
      } else {
        nextTaskIdx = taskIdx + 1; nextFieldIdx = 0;
      }
    } else if (dir === 'prev') {
      if (fieldIdx > 0) {
        nextFieldIdx = fieldIdx - 1;
        while (nextTaskIdx >= 0 && all[nextTaskIdx]?.subHeading && nextFieldIdx > 0) nextFieldIdx = 0;
      } else {
        nextTaskIdx = taskIdx - 1; nextFieldIdx = FIELD_ORDER.length - 1;
        while (nextTaskIdx >= 0 && all[nextTaskIdx]?.subHeading && nextFieldIdx > 0) nextFieldIdx = 0;
      }
    } else {
      // r8 D1: Enter goes down one row and back to the Items cell, spreadsheet style.
      nextTaskIdx = taskIdx + 1;
      nextFieldIdx = 0;
    }

    // r8 D4: Enter / Tab past the last row lands in the ghost row.
    if (nextTaskIdx >= all.length && dir !== 'prev') {
      requestAnimationFrame(() => taskListRef.current?.querySelector<HTMLElement>('[data-testid="labour-ghost-input"]')?.focus());
      return;
    }
    if (nextTaskIdx < 0 || nextTaskIdx >= all.length) return;
    const nextTask = all[nextTaskIdx];
    startEdit(nextTask.id, FIELD_ORDER[nextFieldIdx], getFieldValue(nextTask, FIELD_ORDER[nextFieldIdx]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTasks]);

  // ── DnD handlers ──────────────────────────────────────────────────────────

  const handleCategoryDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const reordered = arrayMove(categories, categories.findIndex(c => c.id === active.id), categories.findIndex(c => c.id === over.id));
    queryClient.setQueryData<CategoryWithHours[]>(["/api/labour-estimates", estimate?.id, "categories"], reordered);
    reorderCategoriesMutation.mutate(reordered.map((c, i) => ({ id: c.id, sortOrder: i })));
  };

  const handleTaskDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const reordered = arrayMove(tasks, tasks.findIndex(t => t.id === active.id), tasks.findIndex(t => t.id === over.id));
    queryClient.setQueryData<LabourEstimateTask[]>(["/api/labour-estimate-categories", effectiveCatId, "tasks"], reordered);
    reorderTasksMutation.mutate(reordered.map((t, i) => ({ id: t.id, sortOrder: i })));
  };

  const handleTemplateDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const reordered = arrayMove(templateTasks, templateTasks.findIndex(t => t.id === active.id), templateTasks.findIndex(t => t.id === over.id));
    queryClient.setQueryData<TaskLike[]>(["/api/labour-task-templates", selectedCat?.name], reordered);
    reorderTemplatesMutation.mutate(reordered.map((t, i) => ({ id: t.id, sortOrder: i })));
  };

  // ── Add row ────────────────────────────────────────────────────────────────

  const addRow = (text?: string) => {
    if (!selectedCat || rowReadOnly) return;
    const desc = (text ?? newRowDesc).trim();
    // r8 D6: blank rows are never saved.
    if (!desc) return;
    if (mode === 'template') {
      addTemplateMutation.mutate({ description: desc, categoryName: selectedCat.name, sortOrder: templateTasks.length });
    } else {
      addTaskMutation.mutate({ description: desc, sortOrder: tasks.length });
    }
    setNewRowDesc("");
  };

  const submitNewCategory = () => {
    const name = newCatName.trim();
    if (!name) { setAddingCategory(false); return; }
    addCategoryMutation.mutate(name);
    setNewCatName("");
    setAddingCategory(false);
  };

  // ── Derived ────────────────────────────────────────────────────────────────

  const totalHours = labourHours(tasks);

  if (estimateLoading) {
    return (
      <TableSkeleton rows={6} testId="labour-estimate-skeleton" />
    );
  }

  if (estimateError || categoriesError) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-2 text-sm" data-testid="labour-load-error">
        <span className="text-muted-foreground">Couldn't load the labour estimate.</span>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { refetchEstimate(); refetchCategories(); }}>
          Try again
        </Button>
      </div>
    );
  }

  if (!estimate) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-card text-center" data-testid="labour-empty">
        <HardHat className="h-6 w-6 text-[#A39E98]" />
        <div className="text-sm font-medium">No labour estimate yet</div>
        <p className="max-w-xs text-xs text-muted-foreground">
          Set up labour from your company's Default labour template. It's shared across all revisions of this project.
        </p>
        {labourReadOnly ? (
          // r8 E1: every non-archived estimate on the job is locked — nothing to set up from here.
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="mt-1 inline-flex">
                <Button size="sm" className="h-8 text-xs pointer-events-none" disabled data-testid="button-set-up-labour">Set up labour</Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="bottom" data-testid="set-up-labour-tooltip">{lockedTip}</TooltipContent>
          </Tooltip>
        ) : (
          <Button size="sm" className="mt-1 h-8 text-xs" onClick={() => setUpLabourMutation.mutate()}
            disabled={setUpLabourMutation.isPending} data-testid="button-set-up-labour">
            {setUpLabourMutation.isPending ? "Setting up…" : "Set up labour"}
          </Button>
        )}
      </div>
    );
  }

  // Hours for the whole job: every category that's still needed. (The footer
  // only ever showed the selected category.)
  // r8 B4: Not required categories are left out of the Job total.
  const { hours: jobTotalHours, notRequired: notRequiredCount } = labourJobTotal(categories);
  const setCategoryRequired = (cat: CategoryWithHours, required: boolean) => {
    if (labourReadOnly) return;
    updateCategoryMutation.mutate({
      catId: cat.id,
      data: required
        ? { isRequired: true, ...(cat.status === 'not_required' ? { status: 'not_complete' } : {}) }
        : { isRequired: false },
    });
    toast({ title: required ? `${cat.name} is back in the job total` : `${cat.name} marked not required` });
  };
  const toggleCategoryStatus = (cat: CategoryWithHours) => {
    if (labourReadOnly || !labourCategoryRequired(cat)) return;
    updateCategoryMutation.mutate({ catId: cat.id, data: { status: labourCategoryStatus(cat.status) === 'complete' ? 'not_complete' : 'complete' } });
  };

  // Name of cat to confirm deletion
  const catToDeleteName = categories.find(c => c.id === confirmDeleteCatId)?.name;

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {labourReadOnly && (
        <div className="flex flex-shrink-0 items-center gap-1.5 border-b border-[#EFECE7] px-5 py-1.5 text-[12px] text-[#898680] dark:border-[#36332F]" data-testid="labour-locked-line">
          <LockIcon className="h-3 w-3" />
          {labourReadOnlyReason === "archived"
            ? "Archived · read-only"
            : "Locked — every estimate on this job is locked, approved or archived. Unlock one to edit Labour."}
        </div>
      )}
      <LabourLayoutDialog
        open={layoutDialogOpen}
        onOpenChange={setLayoutDialogOpen}
        layout={labourLayout}
        onSaved={l => queryClient.setQueryData<{ readOnly: boolean; readOnlyReason?: "locked" | "archived" | null; layout: LabourLayout }>(labourMetaKey(projectId), { readOnly: labourReadOnly, readOnlyReason: labourReadOnlyReason, layout: l })}
      />

      {/* Delete category confirmation */}
      {/* Import a labour template */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent data-testid="dialog-import-labour-template">
          <DialogHeader>
            <DialogTitle>Import a Labour template</DialogTitle>
            <DialogDescription>
              Brings the template's categories and tasks into this job.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-1">
            {labourTemplateSets.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No Labour templates yet. Build one under Estimate Templates → Labour Hours.
              </p>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label className="text-xs">Template</Label>
                  <div className="max-h-48 overflow-y-auto border border-border rounded-md divide-y divide-border/40">
                    {labourTemplateSets.map((set: any) => (
                      <button
                        key={set.id}
                        onClick={() => setImportSetId(set.id)}
                        className={`w-full text-left px-3 py-2 text-sm hover-elevate ${importSetId === set.id ? 'bg-primary/10 font-medium' : ''}`}
                        data-testid={`import-labour-option-${set.id}`}
                      >
                        {set.name}
                      </button>
                    ))}
                  </div>
                </div>

                <RadioGroup value={importMode} onValueChange={(v) => setImportMode(v as "merge" | "replace")}>
                  <div className="flex items-start gap-2">
                    <RadioGroupItem value="merge" id="labour-merge" className="mt-0.5" />
                    <div>
                      <Label htmlFor="labour-merge" className="text-sm cursor-pointer font-medium">Merge</Label>
                      <p className="text-xs text-muted-foreground">
                        Keep what is here. Tasks are appended, and a category that already exists is added to rather than duplicated.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <RadioGroupItem value="replace" id="labour-replace" className="mt-0.5" />
                    <div>
                      <Label htmlFor="labour-replace" className="text-sm cursor-pointer font-medium">Replace everything</Label>
                      <p className="text-xs text-muted-foreground">
                        Deletes every category and task in this job's labour estimate first. Cannot be undone.
                      </p>
                    </div>
                  </div>
                </RadioGroup>
              </>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setImportOpen(false)}>Cancel</Button>
            <Button
              size="sm"
              disabled={!importSetId || importTemplateMutation.isPending}
              onClick={() => importSetId && importTemplateMutation.mutate({ setId: importSetId, replaceExisting: importMode === "replace" })}
              data-testid="button-confirm-import-labour"
            >
              {importMode === "replace" ? "Replace and import" : "Import"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!confirmDeleteCatId} onOpenChange={open => !open && setConfirmDeleteCatId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Category</AlertDialogTitle>
            <AlertDialogDescription>
              Delete "<strong>{catToDeleteName}</strong>" and all its tasks? This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => { if (confirmDeleteCatId) deleteCategoryMutation.mutate(confirmDeleteCatId); setConfirmDeleteCatId(null); }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete task confirmation */}
      <AlertDialog open={!!confirmDeleteTaskId} onOpenChange={open => !open && setConfirmDeleteTaskId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {mode === 'template' ? 'Template Item' : 'Task'}</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this {mode === 'template' ? 'template item' : 'task'}? This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (confirmDeleteTaskId) {
                  if (mode === 'template') deleteTemplateMutation.mutate(confirmDeleteTaskId);
                  else deleteTaskMutation.mutate(confirmDeleteTaskId);
                }
                setConfirmDeleteTaskId(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Main layout — sidebar + task area */}
      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* Left sidebar — categories */}
        <div className="w-[232px] flex-shrink-0 border-r border-[#EFECE7] dark:border-[#36332F] flex flex-col bg-[#FBF9F6] dark:bg-[#1F1D1B]">
          {/* Sidebar header */}
          <div className="h-9 flex items-center justify-between pl-4 pr-1 flex-shrink-0">
            <span className="text-[11px] font-medium text-[#898680]">Categories</span>
            {!labourReadOnly && <div className="flex items-center">
              <Button
                size="icon"
                variant="ghost"
                onClick={() => setImportOpen(true)}
                title="Import a labour template"
                data-testid="button-import-labour-template"
              >
                <LayoutTemplate className="w-3.5 h-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => { setAddingCategory(true); setNewCatName(""); }}
                title="Add category"
              >
                <Plus className="w-3.5 h-3.5" />
              </Button>
            </div>}
          </div>

          {/* New category input */}
          {addingCategory && mode === 'project' && (
            <div className="flex items-center gap-1 px-2 py-1.5 border-b border-border/30 flex-shrink-0">
              <Input
                autoFocus
                placeholder="Category name…"
                value={newCatName}
                onChange={e => setNewCatName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') submitNewCategory();
                  if (e.key === 'Escape') { setAddingCategory(false); setNewCatName(""); }
                }}
                onBlur={submitNewCategory}
                className="h-6 text-xs flex-1 focus-visible:ring-0 border-primary"
              />
            </div>
          )}

          {/* Category list */}
          <div className="flex-1 overflow-y-auto px-2 pb-2">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleCategoryDragEnd}>
              <SortableContext items={requiredCats.map(c => c.id)} strategy={verticalListSortingStrategy}>
                {requiredCats.map(cat => (
                  <SortableCategoryItem
                    key={cat.id}
                    cat={cat}
                    isSelected={selectedCat?.id === cat.id}
                    onSelect={() => setSelectedCatId(cat.id)}
                    onDelete={() => setConfirmDeleteCatId(cat.id)}
                    onCopyToTemplate={() => copyCategoryToTemplateMutation.mutate(cat)}
                    readOnly={labourReadOnly}
                    statusLabel={statusLabel}
                    onStatusCycle={() => toggleCategoryStatus(cat)}
                  />
                ))}
              </SortableContext>
              {/* r8 B2: Not required categories leave the list, into a collapsed section. */}
              {notRequiredCats.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => setNotRequiredOpen(o => !o)}
                    className="mt-3 flex w-full items-center gap-1 px-2 pb-1 text-[11px] font-medium uppercase tracking-wide text-[#898680] hover:text-[#6B6561]"
                    aria-expanded={notRequiredOpen}
                    data-testid="labour-not-required-toggle"
                  >
                    <ChevronRight className={cn("h-3 w-3 transition-transform", notRequiredOpen && "rotate-90")} />
                    <span className="flex-1 text-left">Not required · {notRequiredCats.length}</span>
                  </button>
                  {notRequiredOpen && (
                    <SortableContext items={notRequiredCats.map(c => c.id)} strategy={verticalListSortingStrategy}>
                      <div className="px-2 pb-1 text-[11px] leading-snug text-[#A39E98]">Left out of the job total. Click to review or mark Required.</div>
                      {notRequiredCats.map(cat => (
                        <SortableCategoryItem
                          key={cat.id}
                          cat={cat}
                          isSelected={selectedCat?.id === cat.id}
                          onSelect={() => setSelectedCatId(cat.id)}
                          onDelete={() => setConfirmDeleteCatId(cat.id)}
                          onCopyToTemplate={() => copyCategoryToTemplateMutation.mutate(cat)}
                          readOnly={labourReadOnly}
                          statusLabel={statusLabel}
                          onStatusCycle={() => undefined}
                        />
                      ))}
                    </SortableContext>
                  )}
                </>
              )}
            </DndContext>
          </div>

          {/* Job total + status counts */}
          {mode === 'project' && (
            <div className="border-t border-[#EFECE7] dark:border-[#36332F] px-4 py-2.5 space-y-1.5 flex-shrink-0">
              <div className="flex items-baseline justify-between text-[13px]" data-testid="text-labour-job-total">
                <span className="text-[#6B6561] dark:text-muted-foreground">Job total</span>
                <span className="font-semibold tabular-nums">{formatHours(jobTotalHours)} hrs</span>
              </div>
              {notRequiredCount > 0 && (
                <div className="space-y-0.5" data-testid="text-labour-total-footnote">
                  <div className="text-[11px] tabular-nums text-[#6B6561] dark:text-[#A39E98]">
                    {formatHours(jobTotalHours)} hrs · {notRequiredCount} not required
                  </div>
                  <div className="text-[11px] leading-snug text-[#A39E98]">Not required categories are left out of the total.</div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right panel — tasks */}
        <div className="flex-1 flex flex-col min-w-0">

          {/* Category header */}
          {selectedCat && (
            <div className="flex items-center justify-between px-5 pt-3 pb-2 bg-card flex-shrink-0 gap-2">
              <div className="flex items-baseline gap-3 min-w-0">
                <span className={cn("text-[15px] font-semibold truncate", catOff && "text-[#898680]")} data-testid="labour-category-title">{selectedCat.name}</span>
                {mode === 'project' && (
                  <span className={cn("text-xs tabular-nums text-[#898680]", catOff && "line-through decoration-[#C9C4BD]")} data-testid="labour-category-total">{formatHours(totalHours)} hrs</span>
                )}
                {mode === 'project' && catOff && (
                  // r8b: say plainly that these hours aren't in the job total.
                  <span className="rounded-full bg-[#F1EEE9] px-1.5 py-px text-[11px] text-[#898680] dark:bg-[#2E2B28] dark:text-[#A39E98]" data-testid="labour-not-counted">not counted</span>
                )}
                {mode === 'project' && catOff && !labourReadOnly && (
                  <button type="button" className="text-[12px] text-primary underline-offset-2 hover:underline" onClick={() => setCategoryRequired(selectedCat, true)} data-testid="labour-mark-required-link">
                    Mark required
                  </button>
                )}
                {mode === 'project' && (currentEstimateReadOnly && !labourReadOnly ? (
                  // r8 E1: this revision is locked but another isn't — Labour is shared, so say where edits land.
                  <span className="text-[11px] text-[#9A7B2F] dark:text-[#D5B772] truncate" data-testid="labour-all-revisions-note">Edits apply to all revisions</span>
                ) : (
                  <span className="text-[11px] text-[#A39E98] truncate" data-testid="labour-shared-note">Shared across all revisions of this project</span>
                ))}
                {mode === 'template' && (
                  <span className="text-data text-muted-foreground border border-border/50 rounded px-1.5 py-0.5">Template</span>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                {mode === 'template' && (
                  <button
                    onClick={() => applyTemplateMutation.mutate()}
                    disabled={applyTemplateMutation.isPending || templateTasks.length === 0}
                    className="flex items-center gap-1.5 text-xs border rounded-md px-2 h-6 hover-elevate active-elevate-2 disabled:opacity-40"
                    title="Apply this template to the project category"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Apply to Project</span>
                  </button>
                )}
                {mode === 'project' && !catOff && (
                  <CategoryStatusChip
                    complete={labourCategoryStatus(selectedCat.status) === 'complete'}
                    label={statusLabel(labourCategoryStatus(selectedCat.status))}
                    onClick={() => toggleCategoryStatus(selectedCat)}
                    disabled={labourReadOnly}
                    title={labourReadOnly ? lockedTip : "Click to change"}
                    testId="labour-category-status"
                  />
                )}
                {mode === 'project' && (
                  <CategoryRequiredChip
                    required={!catOff}
                    onChange={r => setCategoryRequired(selectedCat, r)}
                    readOnly={labourReadOnly}
                    readOnlyReason={labourReadOnly ? lockedTip : undefined}
                    testId="labour-category-required"
                  />
                )}
                <label className="flex items-center gap-1.5 text-xs text-[#6B6561] dark:text-muted-foreground cursor-pointer select-none" data-testid="toggle-labour-subheadings">
                  <Switch checked={showSubHeadings} onCheckedChange={toggleSubHeadings} className="scale-75" />
                  Show sub headings
                </label>
                {/* The last of the three estimate grids to offer this. Resize
                    and reorder were already here; showing and hiding was not. */}
                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      className="flex items-center gap-1.5 text-xs border rounded-md px-2 h-6 hover-elevate active-elevate-2"
                      title="Show or hide columns"
                      data-testid="button-labour-columns"
                    >
                      <Columns3 className="w-3 h-3" />
                      <span>Columns</span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-56 p-2" data-testid="popover-labour-columns">
                    <div className="px-1.5 pt-1 text-sm font-semibold">Columns</div>
                    <p className="px-1.5 pb-2 text-xs text-muted-foreground">
                      Drag a heading to reorder · toggle to show or hide.
                    </p>
                    <div className="space-y-0.5">
                      {LABOUR_HIDEABLE.map(key => (
                        <label
                          key={key}
                          className="flex items-center gap-2 px-1.5 py-1 rounded-sm hover-elevate cursor-pointer text-sm"
                          data-testid={`labour-column-toggle-${key}`}
                        >
                          <Checkbox
                            checked={columnVisibility[key] !== false}
                            onCheckedChange={() => toggleLabourColumn(key)}
                          />
                          <span className="truncate">{colLabel(key)}</span>
                        </label>
                      ))}
                    </div>
                    <p className="px-1.5 pt-2 text-xs text-muted-foreground">
                      {labourLayout.labels.items} always shows — it is what names the row.
                    </p>
                    {canManageTemplates && (
                      <button
                        type="button"
                        onClick={() => setLayoutDialogOpen(true)}
                        className="mt-1 flex w-full items-center gap-1.5 rounded-sm border-t border-[#EFECE7] px-1.5 pt-2 text-left text-xs text-primary hover:underline dark:border-[#36332F]"
                        data-testid="button-labour-layout"
                      >
                        <Settings2 className="h-3 w-3" /> Rename columns &amp; statuses…
                      </button>
                    )}
                  </PopoverContent>
                </Popover>
              </div>
            </div>
          )}

          {/* Column headers — outside the rows' scroller, so they follow its
              sideways scroll (columns wider than the screen scroll, Sheets-style). */}
          <div ref={labourHeaderScrollRef} className="overflow-hidden flex-shrink-0">
          <div
            className="grid text-xs text-[#898680] border-b border-[#E5E2DC] dark:border-[#36332F] py-1.5"
            style={{ gridTemplateColumns: `24px ${taskCols.gridTemplate}`, minWidth: lead + taskCols.minWidth }}
          >
            <span className="flex items-center justify-end">
              {selectable && activeTasks.length > 0 && (
                <Checkbox
                  checked={selectAllState(selectedTasks, visibleTaskIds)}
                  onClick={e => { e.preventDefault(); toggleSelectAllTasks(); }}
                  className={cn("h-3.5 w-3.5 rounded-[3px]", selectedTasks.size > 0 ? "" : "opacity-0 hover:opacity-70 focus-visible:opacity-100")}
                  aria-label="Select all tasks in this category"
                  title="Select all"
                  data-testid="labour-select-all"
                />
              )}
            </span>
            {taskCols.cols.map(c => (
              <span
                key={c.key}
                {...taskCols.headerDragProps(c.key)}
                style={{ opacity: taskCols.draggingKey === c.key ? 0.4 : 1 }}
                className={`relative select-none cursor-grab active:cursor-grabbing truncate px-2 transition-opacity ${
                  c.key === 'totalHours' || c.key === 'numMen' || c.key === 'hoursPerMan' ? 'text-right' : c.key.startsWith('custom:') ? 'text-center' : ''
                }`}
                title="Drag to move · drag the edge to resize"
                data-testid={`labour-col-${c.key}`}
              >
                {c.key === 'totalHours' && mode === 'template' ? 'Default' : colLabel(c.key)}
                <ColResizeHandle
                  onStart={e => taskCols.startResize(c.key, e.clientX, c.width)}
                  onFit={w => taskCols.setWidth(c.key, w)}
                  testId={`labour-col-resize-${c.key}`}
                />
              </span>
            ))}
            <span />
          </div>
          </div>

          {/* Task rows */}
          <div
            // r8 B3: a Not required category reads greyed until it's marked required.
            className={cn("flex-1 overflow-auto", catOff && "text-[#898680] [&_span]:!text-[#898680]")}
            ref={taskListRef}
            onScroll={e => {
              if (labourHeaderScrollRef.current) labourHeaderScrollRef.current.scrollLeft = e.currentTarget.scrollLeft;
            }}
          >
            {!selectedCat ? (
              <div className="flex items-center justify-center h-full text-sm text-muted-foreground">
                Select a category to view {mode === 'template' ? 'template items' : 'tasks'}.
              </div>
            ) : mode === 'project' && tasksLoading ? (
              // Not "No tasks yet" while they're still on the way — that read
              // as "my tasks are gone" for the half-second a category loads.
              <div data-testid="labour-tasks-loading"><TableSkeleton rows={3} /></div>
            ) : mode === 'project' && tasksError ? (
              <div className="flex flex-col items-center justify-center gap-2 h-24 text-sm" data-testid="labour-tasks-error">
                <span className="text-muted-foreground">Couldn't load these tasks.</span>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => refetchTasks()}>Try again</Button>
              </div>
            ) : activeTasks.length === 0 && rowReadOnly ? (
              <EmptyState
                variant="inline"
                title={`No ${mode === 'template' ? 'template items' : 'tasks'} yet`}
                description={undefined}
                className="h-full"
              />
            ) : (
              <div style={{ minWidth: lead + taskCols.minWidth }}>
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={mode === 'template' ? handleTemplateDragEnd : handleTaskDragEnd}
              >
                <SortableContext items={activeTasks.map(t => t.id)} strategy={verticalListSortingStrategy}>
                  {activeTasks.map((task, taskIdx) => (
                    <React.Fragment key={task.id}>
                    <SortableTaskRow
                      selection={selectable ? {
                        checked: selectedTasks.has(task.id),
                        anySelected: selectedTasks.size > 0,
                        onClick: e => onTaskSelectClick(e, taskIdx),
                      } : undefined}
                      cols={taskCols.cols}
                      gridTemplate={taskCols.gridTemplate}
                      task={task}
                      editingCell={editingCell}
                      editValue={editValue}
                      suppressBlurRef={suppressBlurRef}
                      setEditValue={setEditValue}
                      startEdit={startEdit}
                      commitEdit={commitEdit}
                      navigateCell={navigateCell}
                      setEditingCell={setEditingCell}
                      onDelete={() => setConfirmDeleteTaskId(task.id)}
                      onCopyToTemplate={mode === 'project' ? () => copyTaskToTemplateMutation.mutate(task) : undefined}
                      onDuplicate={mode === 'project' ? () => duplicateTaskMutation.mutate(task.id) : undefined}
                      moveTargets={mode === 'project' ? moveTargets : undefined}
                      onMove={mode === 'project' ? (catId) => moveTaskMutation.mutate({ taskId: task.id, categoryId: catId }) : undefined}
                      isTemplate={mode === 'template'}
                      readOnly={rowReadOnly}
                      customCols={labourLayout.custom}
                      onCustomChange={mode === 'project' ? (id, v) => updateTaskMutation.mutate({ taskId: task.id, data: { customFields: { ...(((task as TaskLike).customFields ?? {}) as Record<string, unknown>), [id]: v } } as Partial<LabourEstimateTask> }) : undefined}
                      onInsertBelow={mode === 'project' && !rowReadOnly && !isMobile && !String(task.id).startsWith(PENDING_PREFIX) ? () => setInsertAfterId(task.id) : undefined}
                    />
                    {insertAfterId === task.id && (
                      // r8b: a blank row straight under the one it was asked for. Nothing
                      // is saved unless something is typed; leaving it empty drops it.
                      <div className="grid items-stretch border-b border-[#EFECE7] bg-[#F6F3EE] dark:border-[#2E2B28] dark:bg-[#24221F] min-h-[36px]" style={{ gridTemplateColumns: `24px ${taskCols.gridTemplate}` }} data-testid="labour-insert-row">
                        <div />
                        {taskCols.cols.map(c => c.key === 'description' ? (
                          <div key={c.key} className="self-stretch px-2 py-[7px] shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]">
                            <InlineText
                              value=""
                              autoFocus
                              placeholder="Type an item and press Enter"
                              keepAfterCommit={false}
                              onCommit={t => insertBelow(task.id, [t])}
                              onPasteLines={lines => insertBelow(task.id, lines)}
                              onLeave={() => setInsertAfterId(id => (id === task.id ? null : id))}
                              ariaLabel="New item below"
                              className="text-sm leading-5"
                              testId="labour-insert-input"
                            />
                          </div>
                        ) : <div key={c.key} className={c.key === 'totalHours' ? COMPUTED_COL : undefined} />)}
                        <div />
                      </div>
                    )}
                    </React.Fragment>
                  ))}
                </SortableContext>
              </DndContext>
              {!rowReadOnly && (
                // r8 D3: the last row of every category. Type, Enter, keep typing.
                <div className="grid items-stretch border-b border-[#EFECE7] focus-within:bg-[#F6F3EE] dark:border-[#2E2B28] dark:focus-within:bg-[#24221F] min-h-[36px]" style={{ gridTemplateColumns: `24px ${taskCols.gridTemplate}` }} data-testid="labour-ghost-row">
                  <div />
                  {taskCols.cols.map(c => c.key === 'description' ? (
                    <div key={c.key} className="self-stretch px-2 py-[7px] focus-within:shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]">
                      <InlineText
                        key={effectiveCatId ?? ""}
                        value=""
                        placeholder="Type an item and press Enter"
                        keepAfterCommit={false}
                        onCommit={t => addRow(t)}
                        onNav={() => undefined /* Enter keeps the cursor here for the next item */}
                        inputProps={{ "data-labour-add-item": "true" }}
                        ariaLabel="New item"
                        className="text-sm leading-5"
                        testId="labour-ghost-input"
                      />
                    </div>
                  ) : <div key={c.key} className={c.key === 'totalHours' ? COMPUTED_COL : undefined} />)}
                </div>
              )}
              </div>
            )}
          </div>

          {/* Selection bar — stands in for the add row while tasks are ticked */}
          {selectable && selectedTaskList.length > 0 ? (
            <BulkSelectionBar
              count={selectedTaskList.length}
              noun="task"
              onClear={clearTaskSelection}
              busy={bulkTaskMutation.isPending}
              note={bulkNote}
              onDelete={() => bulkTaskMutation.mutate({ action: "delete", ids: selectedTaskList.map(t => t.id) })}
            >
              <BulkNumberSetter
                label="No. men"
                testId="bulk-num-men"
                onApply={v => bulkTaskMutation.mutate({ action: "update", ids: selectedTaskList.map(t => t.id), changes: { numMen: v }, label: `No. men set to ${v}` })}
              />
              <BulkNumberSetter
                label="Hrs / man"
                testId="bulk-hours-per-man"
                onApply={v => bulkTaskMutation.mutate({ action: "update", ids: selectedTaskList.map(t => t.id), changes: { hoursPerMan: v }, label: `Hrs per man set to ${v}` })}
              />
              {moveTargets.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" className="h-7 text-xs gap-1" data-testid="bulk-move">
                      <FolderInput className="w-3 h-3" /> Move to
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-52 max-h-72 overflow-y-auto">
                    {moveTargets.map(t => (
                      <DropdownMenuItem
                        key={t.id}
                        className="text-xs"
                        onSelect={() => bulkTaskMutation.mutate({ action: "move", ids: selectedTaskList.map(x => x.id), categoryId: t.id, label: t.name })}
                      >
                        {t.name}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs gap-1"
                onClick={() => bulkTaskMutation.mutate({ action: "duplicate", ids: selectedTaskList.map(t => t.id) })}
                disabled={bulkTaskMutation.isPending}
                data-testid="bulk-duplicate"
              >
                <CopyPlus className="w-3 h-3" /> Duplicate
              </Button>
            </BulkSelectionBar>
          ) : null}

          {/* The category's hours are in its header now (one figure, not two). */}
        </div>
      </div>
    </div>
  );
}

/** Bulk bar button: "No. men ▾" opens a box to set one value on every selected task. */
function BulkNumberSetter({ label, onApply, testId }: { label: string; onApply: (v: number) => void; testId: string }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(n) && n >= 0;
  const apply = () => {
    if (!valid) return;
    onApply(n);
    setOpen(false);
    setValue("");
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 text-xs" data-testid={testId}>{label}</Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-48 p-2">
        <form className="flex items-center gap-1.5" onSubmit={e => { e.preventDefault(); apply(); }}>
          <Input
            autoFocus
            inputMode="decimal"
            value={value}
            onChange={e => setValue(e.target.value)}
            placeholder={label}
            className="h-7 text-sm"
            data-testid={`${testId}-input`}
          />
          <Button type="submit" size="sm" className="h-7 text-xs" disabled={!valid} data-testid={`${testId}-apply`}>Set</Button>
        </form>
        {value.trim() !== "" && !valid && (
          <p className="text-[11px] text-destructive mt-1">Enter a number, 0 or more.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

// ─── Standalone page wrapper ──────────────────────────────────────────────────

export default function LabourEstimate() {
  const { projectId } = useParams<{ projectId: string }>();
  const [, setLocation] = useLocation();

  usePageTitle({ pageName: "Labour Estimate" });

  const { data: project } = useQuery<Project>({
    queryKey: ["/api/projects", projectId],
    queryFn: () => fetch(`/api/projects/${projectId}`, { credentials: "include" }).then(r => r.json()),
    enabled: !!projectId,
  });

  return (
    <div className="flex flex-col h-full">
      <div className="mx-3 mt-3 rounded-lg border border-border bg-card flex-shrink-0 overflow-hidden">
        <div className="h-9 flex items-center px-3 border-b border-border/50">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 flex-shrink-0"
              onClick={() => setLocation(`/projects/${projectId}/estimates`)}
            >
              <ArrowLeft className="w-3 h-3" />
            </Button>
            <div className="flex items-center gap-1.5 text-xs min-w-0">
              <span className="text-muted-foreground flex-shrink-0">{project?.name || "Project"}</span>
              <span className="text-muted-foreground flex-shrink-0">/</span>
              <span className="font-semibold truncate">Labour Estimate</span>
            </div>
          </div>
        </div>
      </div>
      <div className="flex-1 min-h-0 mx-3 mt-2 mb-4 border border-border rounded-md overflow-hidden flex flex-col">
        {projectId && <LabourEstimatePanel projectId={projectId} />}
      </div>
    </div>
  );
}
