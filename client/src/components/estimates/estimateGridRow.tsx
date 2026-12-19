/**
 * The estimate grid's row and cell renderers.
 *
 * Moved here VERBATIM from EstimateDetail.tsx so the estimate page and the
 * estimate-template page can draw the same grid instead of maintaining two
 * lookalikes. Nothing about the markup or behaviour changed in the move —
 * see scripts/estimate-grid-fingerprint.tsx for the proof.
 *
 * These are plain functions returning JSX, not components, on purpose: a new
 * component boundary would change React's tree and with it reconciliation and
 * focus, and focus is load-bearing here (the cursor hands focus back to the
 * grid container when an editor closes).
 */
import React from "react";
import { htmlToLinesText, plainName } from "@shared/notePreview";
import { estimateLifecycle } from "@shared/estimateStatus";
import { RichText } from "@/components/RichText";
import { toEditorHtml } from "@/lib/descriptionHtml";
import { Link } from "wouter";
import { useTreeDraggable } from "./useEstimateTreeDnd";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { StatusBadge } from "@/components/StatusBadge";
import { effectiveStatusKey, nextStatusKey, resolveStatusChip } from "@/lib/statusChip";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MoreVertical, Plus, Edit, Copy, FileText, Trash2, Palette, ExternalLink,
  ChevronRight, ChevronDown, Eye, EyeOff, Tag, ShoppingCart, GripVertical, Ruler, Layers, RotateCcw, RefreshCw,
  FolderInput, ArrowUpToLine,
} from "lucide-react";
import { PriceListItemPicker } from "@/components/estimates/PriceListItemPicker";
import { AllowanceToggle } from "@/components/estimates/AllowanceToggle";
import QuantityFormulaEditor from "@/components/estimates/QuantityFormulaEditor";
import { extractNameRefs, formulaToDisplay, normaliseTakeoffName } from "@shared/quantityFormula";
import { isFixedPriceLine, isLumpSumLine, orderQuantity } from "@shared/pricing";
import { factorFirst, isAssemblyComponentLine, isAssemblyLine, recipeToDisplay, type AssemblyInputValue } from "@shared/assemblies";
import { AssemblyInputsPopover } from "@/components/estimates/AssemblyInputsPopover";
import type {
  EstimateItem,
  CostCode,
  CostCategory,
  FieldCategoryWithOptions,
  TakeoffMeasurement,
  TakeoffCategory,
} from "@shared/schema";

// Column configuration type - defined outside component to avoid re-creation

/** Single click on a line's name opens the panel after this long, unless a double click comes. */
const NAME_CLICK_DELAY_MS = 220;
let nameClickTimer: ReturnType<typeof setTimeout> | null = null;
function clearNameClick() {
  if (nameClickTimer) clearTimeout(nameClickTimer);
  nameClickTimer = null;
}

export type ColumnConfig = { id: string; label: string; visible: boolean; widthPx: number };

export interface SortableRowProps {
  id: string;
  children: React.ReactNode;
  className?: string;
  isDraggable?: boolean;
  gridTemplate: string;
  onDoubleClick?: () => void;
}

/**
 * A grid-cell chip. The visual is the app's StatusBadge — same pill everywhere
 * else in Morada — wrapped in a button so it can cycle its value on click.
 * A real <button> also makes these keyboard-reachable, which the old
 * onClick-on-a-div version was not.
 */
function CellChip({
  onClick,
  onPickFromList,
  disabled,
  lockedReason,
  onBlocked,
  className,
  title,
  testId,
  children,
}: {
  onClick: () => void;
  /** Right-click: jump straight to a value instead of cycling to it. */
  onPickFromList?: () => void;
  disabled?: boolean;
  /**
   * Why this chip can't be used right now. Set it instead of `disabled` when
   * the answer is a RULE the estimator should hear rather than a momentary
   * unavailability: the chip stays hoverable, focusable and clickable, shows
   * this as its tooltip, and reports it through onBlocked when clicked.
   *
   * `disabled` can't do that job — it carries `pointer-events-none`, so a
   * disabled chip swallows the hover and the click and explains nothing. On a
   * contracted estimate that reads as a broken cell, which is exactly how it
   * was reported.
   */
  lockedReason?: string;
  onBlocked?: (reason: string) => void;
  className?: string;
  title?: string;
  testId: string;
  children: React.ReactNode;
}) {
  const blocked = !!lockedReason;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (blocked) { onBlocked?.(lockedReason!); return; }
        if (!disabled) onClick();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        if (blocked) { e.preventDefault(); e.stopPropagation(); onBlocked?.(lockedReason!); return; }
        if (!onPickFromList || disabled) return;
        e.preventDefault();
        e.stopPropagation();
        onPickFromList();
      }}
      disabled={disabled}
      aria-disabled={blocked || undefined}
      title={lockedReason ?? title}
      className={`inline-flex rounded-[9px] disabled:opacity-60 disabled:cursor-not-allowed disabled:pointer-events-none ${blocked ? 'opacity-60 cursor-not-allowed' : 'hover-elevate active-elevate-2'} ${className || ''}`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

export const SortableRow = React.memo(({ id, children, className, isDraggable = true, gridTemplate, onDoubleClick }: SortableRowProps) => {
  // Pragmatic drag and drop (revamp PR 3): only the grip is draggable, and
  // where it lands is worked out once for the page (useEstimateTreeDnd). The
  // row just dims while it is the one being carried.
  const handleRef = React.useRef<HTMLDivElement>(null);
  const isDragging = useTreeDraggable(handleRef, { id, type: "line" }, isDraggable);

  const style: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: gridTemplate,
  };

  return (
    <div
      role="row"
      style={style}
      className={`relative ${className} group hover-elevate transition-colors border-b border-border/50 last:border-b-0 ${isDragging ? 'opacity-40' : ''}`}
      data-testid={`row-item-${id}`}
      data-sortable-id={id}
      data-dragging={isDragging || undefined}
      onDoubleClick={onDoubleClick}
    >
      {/* Drag handle — its own 20px lane at the left (checkbox is shifted right),
          so it no longer overlaps the checkbox and is actually grabbable. */}
      {isDraggable && (
        <div
          ref={handleRef}
          className="absolute left-0 top-0 h-full w-5 flex items-center justify-center opacity-30 group-hover:opacity-100 text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing transition-all z-20"
          title="Drag to reorder"
          data-testid={`drag-handle-${id}`}
        >
          <GripVertical className="h-4 w-4" />
        </div>
      )}
      {children}
    </div>
  );
});


/**
 * Everything the grid row/cell renderers closed over when they lived inside
 * EstimateDetail. Passing it as one bag keeps the moved bodies verbatim — the
 * alternative was rewriting 1,100 lines of call sites into props, which is
 * exactly the kind of change that hides a regression.
 *
 * `any` here is deliberate: these are react-query mutations and a
 * react-hook-form instance whose real types add nothing at this boundary.
 */
export interface EstimateGridCtx {
  // cursor + editor state
  editingCell: { itemId: string; field: string } | null;
  activeCell: { itemId: string; field: string } | null;
  editingValue: string;
  setEditingValue: (v: string) => void;
  setEditingCell: (v: { itemId: string; field: string } | null) => void;
  setActiveCell: (v: { itemId: string; field: string } | null) => void;
  handleCellEdit: (item: EstimateItem, field: string) => void;
  handleCellSave: (item: EstimateItem, field: string) => void;
  handleCellCancel: () => void;
  handleCellKeyDown: (e: React.KeyboardEvent, item: EstimateItem, field: string) => void;
  /** Shared caret placement for every cell editor — see EstimateDetail. */
  handleEditorFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  handlePriceListSelect: (item: EstimateItem, picked: any) => void;
  /** A Library assembly was picked in a line's name cell: the line becomes it. */
  handleAssemblySelect?: (item: EstimateItem, assembly: any) => void;
  /**
   * A price-list suggestion was taken from the keyboard in a line's name cell:
   * move the cursor on (Enter: into the next cell, editing; Tab: next cell).
   */
  handlePickerAccept?: (item: EstimateItem, via: "enter" | "tab", shiftKey: boolean) => void;

  // data
  estimate: any;
  columns: ColumnConfig[];
  costCodes: CostCode[];
  /**
   * Cost codes have their own writer, because they stay editable on a locked
   * estimate. Optional: the template grid reuses this row renderer and a
   * template is never a contracted estimate, so it falls back to the generic
   * item update there.
   */
  costCodeMutation?: { mutate: (vars: { itemIds: string[]; costCode: string | null }) => void };
  costCategories: CostCategory[];
  priceListItemMap: Map<string, any>;
  poLinkMap: Map<string, { poId?: string; poNumber: string }[]>;
  selectionByEstimateItemId: Map<string, { id: string }>;
  estimateItemStatusCategory: FieldCategoryWithOptions | undefined;
  estimateItemUnitCategory: FieldCategoryWithOptions | undefined;

  /**
   * Hidden margin on allowances: per-line client split, or null when the
   * estimate's switch is off (or nothing moves). Estimate only.
   */
  hiddenMargin?: Map<string, { redistributedIncTaxCents: number; hidesMargin: boolean; receivesMargin: boolean }> | null;

  // derived helpers
  calculatePricingValues: (item: EstimateItem) => any;
  formatCurrency: (amount: number) => string;
  getSubItems: (itemId: string) => EstimateItem[];
  /** Save a line + its sub-items as a new Library assembly (phase 5). Estimate only. */
  handleSaveAsAssembly?: (item: EstimateItem) => void;
  /** Lines out of date with the price list or the Library (phase 4): id → why. */
  driftByItem?: Map<string, string>;
  /** Open the "Updates available" review at this line. */
  onOpenDrift?: (itemId: string) => void;
  /** A line by id — an assembly component reads its recipe's input names off its parent. */
  getItem?: (itemId: string) => EstimateItem | undefined;

  // selection / collapse / drag
  selectedItems: Set<string>;
  /**
   * Can an assembly's components be dragged? The template grid reorders them
   * within their assembly; the estimate tree moves a line with its
   * components, never one on its own, so there they get no grip.
   */
  subItemsDraggable?: boolean;
  handleToggleSelection: (id: string) => void;
  collapsedItems: Set<string>;
  handleToggleItemCollapse: (id: string) => void;

  // take-off backed quantities (optional: the template grid has no take-off)
  takeoff?: {
    measurements: TakeoffMeasurement[];
    categories: TakeoffCategory[];
    /** id → name, for reading a stored formula back as words. */
    names: Map<string, string>;
    /** What the text in the cell comes to right now. */
    preview: (text: string) => { text: string; error?: string };
    /** Remember which item a picked name came from. */
    onPick: (name: string, id: string) => void;
    onAddInTakeoff?: () => void;
    /**
     * "template": the list is take-off TEMPLATE items and a formula names its
     * items rather than linking them — there is no project to link into yet.
     */
    mode?: "estimate" | "template";
  };

  // actions
  updateItemMutation: any;
  createSelectionFromItemMutation: any;
  handleDuplicateItem: (id: string) => void;
  handleCopyItem: (id: string) => void;
  /** Open the "Move to…" picker for a line (revamp PR 2). */
  handleMoveItemTo?: (id: string) => void;
  /** Move a line out of its group to Ungrouped. */
  handleUngroupItem?: (id: string) => void;
  form: any;
  /** Opens the side panel on a line — the one place a line is edited in full. */
  openLinePanel: (id: string) => void;
  setIsAddItemOpen: (v: boolean) => void;
  setItemToDelete: (id: string | null) => void;
  setIsDeleteDialogOpen: (v: boolean) => void;
  setLocation: (path: string) => void;
  toast: (opts: any) => void;
}


/** Money cells an assembly line rolls up from its components instead of pricing itself. */
const ASSEMBLY_ROLLUP_COLUMNS = new Set([
  'unitCostExTax', 'unitCostIncTax', 'builderCost', 'builderCostIncTax', 'markup',
  'markupDollarAmount', 'clientPriceExTax', 'clientTax', 'clientPriceIncTax', 'wastage',
]);

export function renderEstimateCell(ctx: EstimateGridCtx, item: EstimateItem, columnId: string) {
  const { editingCell, activeCell, editingValue, setEditingValue, setEditingCell, setActiveCell, estimate, calculatePricingValues, costCodes, costCategories, updateItemMutation, costCodeMutation, handleCellEdit, handleCellSave, handleCellCancel, handleCellKeyDown, handleEditorFocus, handlePriceListSelect, handleAssemblySelect, getSubItems, getItem, driftByItem, onOpenDrift, collapsedItems, handleToggleItemCollapse, priceListItemMap, poLinkMap, toast, estimateItemStatusCategory, estimateItemUnitCategory, formatCurrency, takeoff } = ctx;
    // The name is edited as the field "name" but lives in the column "item",
    // so both checks below match on the field the column actually edits.
    const cursorField = columnId === 'item' ? 'name' : columnId;
    const isEditing = editingCell?.itemId === item.id && editingCell?.field === cursorField;
    const isCursor =
      !isEditing && activeCell?.itemId === item.id && activeCell?.field === cursorField;
    // Assemblies r1 §2: an assembly's sub-lines are read-only in the grid —
    // they follow the assembly line (its quantity) and the Library (its recipe).
    const isAssemblyPart = isAssemblyComponentLine(item);
    const isLocked = estimate?.isLocked || isAssemblyPart;
    // What a locked control says when you reach for it. A contracted estimate
    // is frozen deliberately, but it used to say so by going inert, which reads
    // as a broken cell rather than a rule — that is how this came in as a bug.
    // Allowances get their own line because the designation is a CONTRACT TERM
    // (it is what says a line is reconciled later at actual cost), so the way
    // to change one is a variation, not an edit.
    // A hand-applied lock (the padlock) isn't a contract — say which it is.
    const isContractLock = estimate?.status === "contract";
    // r8 E3: an archived estimate is read-only; there's nothing to unlock.
    const isArchivedLock = estimateLifecycle(estimate?.status) === "archived";
    const LOCKED_MSG = isAssemblyPart && !estimate?.isLocked && !isArchivedLock
      ? "Part of an assembly — it follows the assembly line's quantity."
      : isArchivedLock
      ? "Archived · read-only"
      : isContractLock
      ? "Locked — this estimate is a contract."
      : "Locked — unlock the estimate to edit.";
    const LOCKED_ALLOWANCE_MSG = isContractLock
      ? "Allowances are locked once the estimate is a contract. Raise a variation to change what's included."
      : LOCKED_MSG;
    const lockedReason = isLocked ? LOCKED_MSG : undefined;
    const notifyLocked = (reason: string) => {
      toast({ title: isContractLock ? "Locked by the contract" : "Estimate is locked", description: reason });
    };
    const pricingValues = calculatePricingValues(item);
    const cellKey = `${item.id}-${columnId}`;
    
    // No outline in either state. A ring around the cell read as a box
    // appearing the moment you clicked, which is the thing that looked wrong.
    // The cursor is a soft tint instead, and editing looks identical to it —
    // only the caret arrives.
    const cellHighlight = "bg-primary/[0.07]";
    // Figures read right-aligned, and the editor has to agree with the display
    // or the number jumps sides the moment you click it.
    const NUMERIC_COLUMNS = new Set([
      'quantity', 'unitCostExTax', 'unitCostIncTax', 'builderCost', 'builderCostIncTax',
      'markup', 'markupDollarAmount', 'clientPriceExTax', 'clientTax', 'clientPriceIncTax',
      'redistributedMargin',
    ]);
    // The status chip sits in a narrow column and reads better centred under
    // its heading than pinned to the left edge.
    // Chips sit in narrow columns and vary in width with their label — a
    // "Confirmed" is 75px against a "Todo" at 43px. Centred, that variation
    // reads as symmetric rather than ragged, without forcing every chip to a
    // fixed width and going back to the blocky look.
    const CENTERED_COLUMNS = new Set(['status', 'shownAs', 'allowance', 'type']);
    // Computed from the entered figures — nothing here is typed. Muted so the
    // numbers you can actually change come forward. The line's final client
    // price stays at full weight: it's the answer the row exists to give.
    // Unit Cost Inc Tax is NOT here: it is typed, and saving it back-calculates
    // the ex-tax cost. Shading it made an editable cell read as computed (#7).
    const DERIVED_COLUMNS = new Set([
      'builderCost', 'builderCostIncTax',
      'clientTax', 'markupDollarAmount', 'clientPriceExTax', 'clientPriceIncTax',
      'redistributedMargin',
    ]);
    // Where entering stops and pricing begins. One hairline gives the eye a
    // landmark instead of sixteen columns of equal weight.
    const MONEY_BOUNDARY = 'unitCostExTax';
    const cellBase =
      "h-9 px-2 flex items-center text-sm overflow-hidden" +
      (NUMERIC_COLUMNS.has(columnId) ? " justify-end text-right tabular-nums" : "") +
      (CENTERED_COLUMNS.has(columnId) ? " justify-center" : "") +
      (DERIVED_COLUMNS.has(columnId) ? " text-muted-foreground bg-muted/40" : "") +
      (columnId === MONEY_BOUNDARY ? " border-l border-border" : "") +
      (isCursor ? ` ${cellHighlight}` : "");
    // Round 6 §3: cells edit exactly as they did before round 5 (no white
    // fill, plum ring or extra border) — the active cell keeps the cursor style.
    const cellActive = cellHighlight;
    // Editable cell hover: layout-neutral bottom-border underline (border-b space pre-reserved)
    const cellEditable = !isLocked ? "border-b border-transparent hover:border-primary/30 transition-colors cursor-pointer" : "";

    // An assembly line has no money of its own (shared/assemblies.ts): every
    // money cell shows what its components add up to, read-only. Its quantity,
    // unit and name stay editable — the quantity rescales the components.
    if (isAssemblyLine(item) && ASSEMBLY_ROLLUP_COLUMNS.has(columnId)) {
      const parts = getSubItems(item.id).map((c) => calculatePricingValues(c));
      const sum = (k: string) => parts.reduce((s, p) => s + (Number(p?.[k]) || 0), 0);
      const qty = Number(item.quantity) || 0;
      const perUnit = (n: number) => (qty > 0 ? n / qty : 0);
      const value: string = (() => {
        switch (columnId) {
          case 'unitCostExTax': return qty > 0 ? formatCurrency(perUnit(sum('builderCost'))) : '—';
          case 'unitCostIncTax': return qty > 0 ? formatCurrency(perUnit(sum('builderCostIncTax'))) : '—';
          case 'builderCost': return formatCurrency(sum('builderCost'));
          case 'builderCostIncTax': return formatCurrency(sum('builderCostIncTax'));
          case 'markupDollarAmount': return formatCurrency(sum('clientPriceExTax') - sum('builderCost'));
          case 'clientPriceExTax': return formatCurrency(sum('clientPriceExTax'));
          case 'clientTax': return formatCurrency(sum('clientTax'));
          case 'clientPriceIncTax': return formatCurrency(sum('clientPriceIncTax'));
          default: return '—'; // markup %, wastage: each component has its own
        }
      })();
      const isRate = columnId === 'unitCostExTax' || columnId === 'unitCostIncTax';
      return (
        <div
          className={`${cellBase} text-muted-foreground`}
          role="gridcell"
          title={isRate
            ? `What the components work out to per ${item.unitType || 'unit'}. Edit the components to change it.`
            : "The sum of this assembly's components. Edit the components to change it."}
          data-testid={`cell-${columnId}-${item.id}`}
        >
          <span className={columnId === 'clientPriceIncTax' ? 'text-foreground font-medium' : ''}>{value}</span>
        </div>
      );
    }

    switch (columnId) {
      case 'costCode':
        if (isEditing) {
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              <CostCodeSelect
                value={editingValue || ''}
                onValueChange={(value) => {
                  const newValue = value || undefined;
                  setEditingValue(newValue || '');
                  // Its own endpoint, not updateItemMutation: this is the one
                  // field that may be set on a contracted estimate, and the
                  // generic item PATCH would be refused by the lock.
                  if (costCodeMutation) {
                    costCodeMutation.mutate({ itemIds: [item.id], costCode: newValue ?? null });
                  } else {
                    updateItemMutation.mutate({ itemId: item.id, data: { costCode: newValue } });
                  }
                  setEditingCell(null);
                }}
                placeholder="None"
                triggerClassName="h-8 text-sm border-0 shadow-none focus-visible:ring-0 bg-transparent"
                data-testid={`select-edit-costCode-${item.id}`}
              />
            </div>
          );
        }
        const matchedCode = costCodes.find(code => code.id === item.costCode);
        const displayCode = matchedCode ? `${matchedCode.code} - ${matchedCode.title}` : (item.costCode || '');
        return (
          <div 
            className={`${cellBase} truncate ${cellEditable}`}
            role="gridcell"
            /* Editable even when the estimate is locked. Coding a job for
               reporting is not changing what it costs, and an estimate that was
               contracted before anyone set its cost codes could otherwise never
               be coded at all — reverting is refused once a claim is raised. */
            title="Click to edit"
            onClick={(e) => {
              e.stopPropagation();
              handleCellEdit(item, 'costCode');
            }}
            data-testid={`cell-costCode-${item.id}`}
          >
            {displayCode}
          </div>
        );
      
      case 'costCategoryId': {
        if (isEditing) {
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              <Select
                value={editingValue || 'none'}
                onValueChange={(value) => {
                  const newValue = value === 'none' ? undefined : value;
                  setEditingValue(newValue || '');
                  updateItemMutation.mutate({
                    itemId: item.id,
                    data: { costCategoryId: newValue } as any,
                  });
                  setEditingCell(null);
                }}
              >
                <SelectTrigger className="h-8 text-sm border-0 shadow-none focus:ring-0 bg-transparent" data-testid={`select-edit-costCategoryId-${item.id}`}>
                  <SelectValue placeholder="None" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {costCategories.map(cat => (
                    <SelectItem key={cat.id} value={cat.id}>{cat.code} - {cat.title}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          );
        }
        const matchedCat = costCategories.find(cat => cat.id === (item as any).costCategoryId);
        const displayCat = matchedCat ? `${matchedCat.code} - ${matchedCat.title}` : ((item as any).costCategoryId ? (item as any).costCategoryId : '-');
        return (
          <div
            className={`${cellBase} truncate text-xs ${cellEditable}`}
            role="gridcell"
            onClick={(e) => { e.stopPropagation(); if (!isLocked) handleCellEdit(item, 'costCategoryId'); }}
            data-testid={`cell-costCategoryId-${item.id}`}
          >
            {displayCat}
          </div>
        );
      }

      case 'type': {
        const typeColors: Record<string, string> = {
          Material: 'bg-teal/10 text-teal dark:bg-teal/20',
          Labour: 'bg-status-success-bg text-status-success',
          Subcontractor: 'bg-amber-light text-amber',
          Fee: 'bg-primary/10 text-primary dark:bg-primary/20',
          Equipment: 'bg-status-warning-bg text-status-warning',
        };
        const typeColor = typeColors[item.type] || typeColors.Material;
        if (isEditing) {
          return (
            <div className={cellBase} role="gridcell">
              <Select
                value={editingValue || item.type}
                onValueChange={(value) => {
                  updateItemMutation.mutate({ itemId: item.id, data: { type: value as any } });
                  setEditingCell(null);
                }}
              >
                <SelectTrigger className="h-8 text-sm" data-testid={`select-edit-type-${item.id}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Material">Material</SelectItem>
                  <SelectItem value="Labour">Labour</SelectItem>
                  <SelectItem value="Subcontractor">Subcontractor</SelectItem>
                  <SelectItem value="Fee">Fee</SelectItem>
                  <SelectItem value="Equipment">Equipment</SelectItem>
                </SelectContent>
              </Select>
            </div>
          );
        }
        return (
          <div
            className={`${cellBase} ${cellEditable}`}
            role="gridcell"
            onClick={(e) => { e.stopPropagation(); if (!isLocked) handleCellEdit(item, 'type'); }}
            data-testid={`cell-type-${item.id}`}
          >
            <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium ${typeColor}`}>
              {item.type || 'Material'}
            </span>
          </div>
        );
      }
      
      case 'item':
        const subItems = getSubItems(item.id);
        const hasSubItems = subItems.length > 0;
        const isCollapsed = collapsedItems.has(item.id);
        const isSubItem = !!item.parentItemId;
        const indentClass = isSubItem ? 'pl-6' : '';
        // This column is "item" but it edits the `name` field, and the shared
        // isEditing above compares the field against the COLUMN id — so it was
        // always false here and clicking the name never opened an input.
        const isEditingName = editingCell?.itemId === item.id && editingCell?.field === 'name';

        if (isEditingName) {
          return (
            <div className={`${cellBase} ${indentClass} ${cellActive}`} role="gridcell">
              <PriceListItemPicker
                value={editingValue}
                onChange={setEditingValue}
                onSelect={(picked) => handlePriceListSelect(item, picked)}
                // Only a plain top-level line can become an assembly: not a
                // sub-item, not one that already has sub-items, not an assembly.
                onSelectAssembly={handleAssemblySelect && !isSubItem && !hasSubItems && !isAssemblyLine(item)
                  ? (assembly) => handleAssemblySelect(item, assembly)
                  : undefined}
                onCommit={() => handleCellSave(item, 'name')}
                onCancel={handleCellCancel}
                onKeyDown={(e) => handleCellKeyDown(e, item, 'name')}
                onAccept={ctx.handlePickerAccept ? (via, shift) => ctx.handlePickerAccept!(item, via, shift) : undefined}
                hints
                linked={!!item.priceListItemId}
                // Round 6 §3: the single-line editor from before round 5.
                className="h-full w-full bg-transparent border-0 border-none rounded-none shadow-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 px-0 text-xs md:text-xs font-medium"
                autoFocus
                data-testid={`input-edit-name-${item.id}`}
              />
            </div>
          );
        }
        return (
          <div
            className={`${cellBase} ${indentClass} ${cellEditable}`}
            role="gridcell"
            data-testid={`cell-name-${item.id}`}
            onClick={(e) => {
              // Round 3 §17: one click on the name opens the side panel
              // (read-only when the estimate is). Held briefly so a double
              // click can claim it for inline editing instead.
              e.stopPropagation();
              if (e.detail > 1) return;
              setActiveCell({ itemId: item.id, field: 'name' });
              clearNameClick();
              nameClickTimer = setTimeout(() => { nameClickTimer = null; ctx.openLinePanel(item.id); }, NAME_CLICK_DELAY_MS);
            }}
            onDoubleClick={(e) => {
              // Double-click the name inline-edits it (and must NOT bubble to
              // the row's double-click, which opens the panel).
              e.stopPropagation();
              clearNameClick();
              if (!isLocked) handleCellEdit(item, 'name');
              else ctx.openLinePanel(item.id);
            }}
          >
            <div className="flex items-center gap-2 min-w-0 w-full">
              {hasSubItems && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-4 w-4 p-0"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleToggleItemCollapse(item.id);
                  }}
                  data-testid={`button-toggle-item-${item.id}`}
                >
                  {isCollapsed ? (
                    <ChevronRight className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </Button>
              )}
              {isAssemblyLine(item) && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Layers className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" aria-label="Assembly" data-testid={`marker-assembly-${item.id}`} />
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    <p className="text-xs">Assembly — {subItems.length} sub-line{subItems.length === 1 ? "" : "s"}. Change the quantity and they follow.</p>
                  </TooltipContent>
                </Tooltip>
              )}
              {/* Round 5 §9: one line as typed, ellipsis, the full text on hover. */}
              <span
                className={`${isAssemblyPart ? "font-normal" : "font-medium"} truncate text-xs leading-[18px] min-w-0 normal-case ${isAssemblyLine(item) && !isCollapsed && hasSubItems ? "" : "flex-1"}`}
                title={plainName(item.name)}
                data-testid={`text-item-name-${item.id}`}
              >
                {plainName(item.name)}
              </span>
              {isAssemblyLine(item) && !isCollapsed && hasSubItems && (() => {
                const shown = subItems.filter((s) => s.proposalVisible).length;
                return (
                  <span
                    className="flex-1 min-w-0 truncate text-[10px] text-muted-foreground"
                    title={`${subItems.length} sub-line${subItems.length === 1 ? "" : "s"} · ${shown === 0 ? "hidden on proposal" : `${shown} on proposal`}`}
                    data-testid={`note-assembly-sublines-${item.id}`}
                  >
                    <span className="inline-flex items-center gap-1 rounded border border-border px-1 py-px">
                      <EyeOff className="h-2.5 w-2.5" />
                      {subItems.length} sub-line{subItems.length === 1 ? "" : "s"} · {shown === 0 ? "hidden on proposal" : `${shown} on proposal`}
                    </span>
                  </span>
                );
              })()}
              {isAssemblyLine(item) && (item as any).assemblyVersion != null && (
                <span
                  className="flex-shrink-0 rounded bg-primary/10 px-1 text-[10px] font-medium leading-[16px] text-primary"
                  title={`Built from version ${(item as any).assemblyVersion} of the assembly`}
                  data-testid={`tag-assembly-version-${item.id}`}
                >
                  v{(item as any).assemblyVersion}
                </span>
              )}
              {driftByItem?.has(item.id) && (
                <button
                  className="flex-shrink-0 text-amber hover:text-foreground"
                  title={driftByItem.get(item.id)}
                  onClick={(e) => { e.stopPropagation(); onOpenDrift?.(item.id); }}
                  data-testid={`marker-drift-${item.id}`}
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              )}
              {isAssemblyLine(item) && Array.isArray((item as any).assemblyInputs) && (item as any).assemblyInputs.length > 0 && (
                <AssemblyInputsPopover
                  itemId={item.id}
                  inputs={(item as any).assemblyInputs as AssemblyInputValue[]}
                  locked={isLocked}
                  mode={takeoff?.mode === "template" ? "template" : "estimate"}
                  measurements={(takeoff?.measurements ?? []).map((m: any) => ({ id: m.id, name: m.name, quantity: m.quantity, unit: m.unit }))}
                  onSave={(edits) => updateItemMutation.mutate({ itemId: item.id, data: { assemblyInputs: edits } as any })}
                />
              )}
              {/* Priced from the catalogue. Sits in the same slot as the PO marker
                  and reads the same way: a quiet icon, the detail in the tooltip.
                  It disappears the moment someone edits the unit cost, which is the
                  whole point — the marker only ever claims "this IS the book price". */}
              {/* A fixed slot at the cell's right edge, so names line up whether or not
                  a line is priced from the list (round 5 §9). */}
              <span className="ml-auto flex w-3.5 shrink-0 justify-end" data-testid={`slot-price-list-${item.id}`}>
              {item.priceListItemId && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Tag
                      className="w-3 h-3 text-muted-foreground flex-shrink-0"
                      style={priceListItemMap.get(item.priceListItemId)?.listColour
                        ? { color: priceListItemMap.get(item.priceListItemId)!.listColour! }
                        : undefined}
                      data-testid={`marker-price-list-${item.id}`}
                    />
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    <p className="text-xs">
                      {(() => {
                        const linked = priceListItemMap.get(item.priceListItemId!);
                        if (!linked) return 'Priced from a price list';
                        return [linked.listName, linked.code].filter(Boolean).join(' · ');
                      })()}
                    </p>
                  </TooltipContent>
                </Tooltip>
              )}
              </span>
              {poLinkMap.has(item.id) && (() => {
                // "PO created" pill: the first PO's number, opening that PO;
                // any others are counted, with every number in the tooltip.
                const links = poLinkMap.get(item.id)!;
                const first = links[0];
                const label = (
                  <>
                    <ShoppingCart className="w-2.5 h-2.5 flex-shrink-0" />
                    <span className="truncate">{first.poNumber}</span>
                    {links.length > 1 && <span className="opacity-70">+{links.length - 1}</span>}
                  </>
                );
                const pillClass = "inline-flex max-w-[9rem] flex-shrink-0 items-center gap-1 rounded-full bg-[hsl(var(--primary-light))] px-1.5 py-px text-[10px] font-medium leading-4 text-primary hover:bg-primary/15";
                return (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      {first.poId ? (
                        <Link
                          href={`/purchase-orders/${first.poId}`}
                          className={pillClass}
                          onClick={(e: React.MouseEvent) => e.stopPropagation()}
                          onDoubleClick={(e: React.MouseEvent) => e.stopPropagation()}
                          data-testid={`pill-po-${item.id}`}
                        >
                          {label}
                        </Link>
                      ) : (
                        <span className={pillClass} data-testid={`pill-po-${item.id}`}>{label}</span>
                      )}
                    </TooltipTrigger>
                    <TooltipContent side="top">
                      <p className="text-xs">PO created: {links.map(l => l.poNumber).join(', ')}</p>
                    </TooltipContent>
                  </Tooltip>
                );
              })()}
            </div>
          </div>
        );
      
      case 'description':
        return (
          <div
            className={`${cellBase} ${!isLocked ? 'cursor-pointer' : ''}`}
            role="gridcell"
            data-testid={`cell-description-${item.id}`}
            // On the CELL, not the text inside it. The text div collapses to
            // 1px tall when there is no description yet, so a line without
            // one had nothing you could actually click to start one.
            onClick={(e) => {
              e.stopPropagation();
              if (!isLocked) {
                handleCellEdit(item, 'description');
              }
            }}
          >
            <HoverCard openDelay={200}>
              <HoverCardTrigger asChild>
                {/* Round 5 §8: one decoded line here (no raw tags, &amp; or lost
                    breaks), the formatted text on hover — sanitised. */}
                <div
                  className={`truncate w-full min-w-0 ${!isLocked ? 'border-b border-transparent hover:border-primary/30 transition-colors' : ''}`}
                  data-testid={`text-description-${item.id}`}
                >
                  {htmlToLinesText(item.description).replace(/\n/g, " · ")}
                </div>
              </HoverCardTrigger>
              {htmlToLinesText(item.description) && (
                <HoverCardContent className="w-96" align="start">
                  <RichText html={toEditorHtml(item.description)} className="text-[13px]" />
                </HoverCardContent>
              )}
            </HoverCard>
          </div>
        );
      
      case 'proposalVisible':
        return (
          <div className={`${cellBase} justify-center`} role="gridcell" data-testid={`cell-proposalVisible-${item.id}`}>
            <Button
              variant="ghost"
              size="icon"
              className={`h-6 w-6 ${isLocked ? 'opacity-60 cursor-not-allowed' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                if (isLocked) {
                  notifyLocked(LOCKED_MSG);
                  return;
                }
                updateItemMutation.mutate({
                  itemId: item.id,
                  data: { proposalVisible: !item.proposalVisible }
                });
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              // Deliberately NOT `disabled`: that carries pointer-events-none,
              // which swallowed the click and left the toast above as dead code
              // for as long as it has existed. Blocked, but it says so.
              aria-disabled={isLocked || undefined}
              title={isLocked ? LOCKED_MSG : undefined}
              data-testid={`button-toggle-proposalVisible-${item.id}`}
            >
              {item.proposalVisible ? <Eye className="w-4 h-4" /> : <Eye className="w-4 h-4 opacity-30" />}
            </Button>
          </div>
        );
      
      case 'shownAs':
        // How a line reads on the proposal only means anything if the line is ON
        // the proposal. For a hidden line the chip was pure noise — and still
        // clickable, changing a setting with no visible effect (#9).
        if (item.proposalVisible === false) {
          return (
            <div className={cellBase} role="gridcell" key={`${item.id}-shownAs`} data-testid={`cell-shownAs-${item.id}`}>
              <span className="text-muted-foreground/60" aria-label="Not shown on the proposal">—</span>
            </div>
          );
        }
        const shownAsOptions = ['empty', 'price', 'included', 'excluded'];
        const currentShownAs = item.shownAs || 'price';
        const currentIndex = shownAsOptions.indexOf(currentShownAs);
        const validIndex = currentIndex >= 0 ? currentIndex : 1; // Default to 'price' if invalid

        // Semantic tones rather than hand-picked classes. "price" used a raw
        // #7c5bb0 literal that sat off Morada's lavender and couldn't follow
        // the theme; "action" is the palette's plum and keeps it purple.
        const shownAsTone =
          currentShownAs === 'price' ? 'action' :
          currentShownAs === 'included' ? 'success' :
          currentShownAs === 'excluded' ? 'danger' :
          'neutral';

        return (
          <div className={cellBase} role="gridcell" key={`${item.id}-shownAs`} data-testid={`cell-shownAs-${item.id}`}>
            <CellChip
              lockedReason={lockedReason}
              onBlocked={notifyLocked}
              title={'Click to change how this line is shown'}
              testId={`button-toggle-shownAs-${item.id}`}
              onClick={() => {
                const nextIndex = (validIndex + 1) % shownAsOptions.length;
                updateItemMutation.mutate({
                  itemId: item.id,
                  data: { shownAs: shownAsOptions[nextIndex] }
                });
              }}
            >
              <StatusBadge
                status={currentShownAs}
                tone={shownAsTone}
                label={currentShownAs.charAt(0).toUpperCase() + currentShownAs.slice(1)}
              />
            </CellChip>
          </div>
        );
      
      case 'status': {
        // One resolver for line and group chips (lib/statusChip.ts), reading the
        // estimate_item.status options from Field Settings. It used to force a
        // hardcoded tone here — pending/incomplete/todo all → amber — and never
        // read the configured colour, so every line rendered yellow regardless
        // of what Field Settings said. The unset column default "incomplete"
        // also fell through to a hardcoded "Todo" label that isn't a status.
        const statusOptions = estimateItemStatusCategory?.options;
        const currentStatus = effectiveStatusKey(item.status, statusOptions);
        const statusChip = resolveStatusChip(currentStatus, statusOptions);

        return (
          <div className={cellBase} role="gridcell" key={`${item.id}-status`} data-testid={`cell-status-${item.id}`}>
            <CellChip
              lockedReason={lockedReason}
              onBlocked={notifyLocked}
              title={'Click to change status'}
              testId={`button-toggle-status-${item.id}`}
              onClick={() => {
                const next = nextStatusKey(currentStatus, statusOptions);
                if (!next) return;
                updateItemMutation.mutate({ itemId: item.id, data: { status: next } });
              }}
            >
              <StatusBadge
                status={statusChip.key}
                label={statusChip.label}
                paint={statusChip.paint}
                tone={statusChip.tone}
              />
            </CellChip>
          </div>
        );
      }

      case 'allowance': {
        const allowanceType = item.allowance || 'None';
        // Round 5 §10: one chip that cycles; "—" is faint, PC / PS read clearly.
        return (
          <div className={cellBase} role="gridcell" key={`${item.id}-allowance`} data-testid={`cell-allowance-${item.id}`}>
            <AllowanceToggle
              value={allowanceType}
              lockedReason={isLocked ? LOCKED_ALLOWANCE_MSG : undefined}
              onBlocked={notifyLocked}
              testId={`button-toggle-allowance-${item.id}`}
              onChange={(next) => updateItemMutation.mutate({ itemId: item.id, data: { allowance: next } })}
            />
          </div>
        );
      }
      
      case 'quantity':
        if (isEditing) {
          // With a take-off on the project the cell takes a formula as well as
          // a number; without one it stays the plain number field it was.
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              {takeoff ? (
                <QuantityFormulaEditor
                  value={String(editingValue ?? "")}
                  onChange={(v) => setEditingValue(v)}
                  onKeyDown={(e) => handleCellKeyDown(e, item, 'quantity')}
                  onBlur={() => handleCellSave(item, 'quantity')}
                  onFocus={handleEditorFocus}
                  measurements={takeoff.measurements}
                  categories={takeoff.categories}
                  preview={takeoff.preview(String(editingValue ?? ""))}
                  onPick={takeoff.onPick}
                  onAddInTakeoff={takeoff.onAddInTakeoff}
                  variant={takeoff.mode}
                  testId={`input-edit-quantity-${item.id}`}
                />
              ) : (
                <Input
                  type="number"
                  value={editingValue}
                  onChange={(e) => setEditingValue(e.target.value)}
                  onKeyDown={(e) => handleCellKeyDown(e, item, 'quantity')}
                  onBlur={() => handleCellSave(item, 'quantity')}
                  onFocus={handleEditorFocus}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="h-full w-full bg-transparent border-0 border-none rounded-none shadow-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 px-0 text-sm md:text-sm text-right [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  autoFocus
                  min="0"
                  step="0.01"
                  data-testid={`input-edit-quantity-${item.id}`}
                />
              )}
            </div>
          );
        }
        // The quantity ORDERED: measured + wastage (13.42 + 10% = 14.76), so
        // Qty × rate is the builder cost and the waste is visible where tiles
        // and the like are ordered from. The cell still EDITS the measured
        // quantity; the tooltip shows both.
        const baseQuantity = item.quantity;
        const wastage = (item as any).wastagePercent || 0;
        const fmtQty = (n: number) => n.toFixed(2).replace(/\.?0+$/, '');
        const shownQuantity = orderQuantity(baseQuantity, wastage);
        const wasteNote = wastage > 0
          ? `${fmtQty(Number(baseQuantity) || 0)} measured + ${wastage}% waste = ${fmtQty(shownQuantity)}`
          : '';
        // A quantity that came off the plan says so, and says what from.
        const formula = (item as any).quantityFormula as string | null | undefined;
        const formulaWords = formula && takeoff ? formulaToDisplay(formula, takeoff.names) : null;
        const formulaBroken = !!formulaWords && formulaWords.includes("{deleted item}");
        // Names still in braces: on a template that is the design (it links on
        // load); on an estimate it is a line waiting for its take-off item.
        const waitingFor = formula ? extractNameRefs(formula) : [];
        const onTemplate = takeoff?.mode === "template";
        const isWaiting = !onTemplate && waitingFor.length > 0;
        const ambiguousNames = isWaiting && takeoff
          ? waitingFor.filter((n) => {
              const key = normaliseTakeoffName(n);
              return takeoff.measurements.filter((m) => normaliseTakeoffName(m.name) === key).length > 1;
            })
          : [];
        const formulaTitle = !formulaWords
          ? ""
          : onTemplate
            ? `${formulaWords} — the quantity comes from the take-off once this template is loaded into an estimate`
            : isWaiting
              ? `Waiting for take-off: ${waitingFor.join(", ")}. ${
                  ambiguousNames.length
                    ? `More than one take-off item is called ${ambiguousNames.map((n) => `"${n}"`).join(", ")} — click to pick one.`
                    : "This line links itself as soon as an item with that name is measured."
                }`
              : `${formulaWords}${formulaBroken ? " — a take-off item in this formula was deleted, so this is the last figure it gave" : " — from the take-off"}`;

        return (
          <div
            className={`${cellBase} ${cellEditable} gap-1`}
            role="gridcell"
            title={
              isLocked
                ? ''
                : formulaWords
                  ? `${formulaTitle}${wasteNote ? `. ${wasteNote}` : ''}`
                  : `Click to edit the measured quantity${wasteNote ? ` (${wasteNote})` : ''}`
            }
            onClick={(e) => {
              e.stopPropagation();
              if (!isLocked) handleCellEdit(item, 'quantity');
            }}
            data-testid={`cell-quantity-${item.id}`}
          >
            {isLumpSumLine(item.unitCostExTax, item.priceIncTax) && !formulaWords ? (
              /* 0 × $0 = $454.55 reads as a broken row. A lump sum has no
                 quantity and no unit cost; its amount is in Builder Cost.
                 An EMPTY line is not a lump sum — it has no amount either —
                 and dashing it out took away the cell people type into. */
              /* A lump sum has no quantity, so a dash is right. But a lump sum
                 whose quantity is ZERO is the shape a priced line takes when
                 its unit cost gets cleared: the amount is preserved on
                 purpose, the quantity stops being consulted, and the row then
                 reads as empty while still being charged for. Mark that one —
                 it is almost always meant to be nothing. */
              <span
                className={(Number(item.quantity) || 0) === 0 ? "text-amber font-medium" : "text-muted-foreground"}
                title={
                  (Number(item.quantity) || 0) === 0
                    ? "No quantity, but this line still carries an amount in Builder Cost. If it is meant to cost nothing, clear the amount there."
                    : "A lump sum — its amount is in Builder Cost"
                }
                data-testid={`lump-sum-qty-${item.id}`}
              >
                {(Number(item.quantity) || 0) === 0 ? "0 — priced" : "—"}
              </span>
            ) : null}
            {isAssemblyComponentLine(item) && (
              (item as any).assemblyQtyOverridden ? (
                <button
                  className="flex items-center gap-0.5 text-[10px] text-amber hover:text-foreground flex-shrink-0"
                  title="Typed by hand, so it no longer follows the assembly. Click to follow it again."
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!estimate?.isLocked) updateItemMutation.mutate({ itemId: item.id, data: { assemblyQtyOverridden: false } as any });
                  }}
                  data-testid={`button-reset-assembly-qty-${item.id}`}
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              ) : (
                (item as any).assemblyQtyMode === 'formula' ? (() => {
                  const parent = item.parentItemId ? getItem?.(item.parentItemId) : undefined;
                  const recipe = recipeToDisplay(factorFirst((item as any).assemblyQtyFormula), {
                    mainLabel: (parent as any)?.assemblyQtyLabel,
                    inputs: ((parent as any)?.assemblyInputs as AssemblyInputValue[] | undefined) ?? [],
                  });
                  return (
                    <span
                      className="text-[10px] text-muted-foreground flex-shrink-0 italic"
                      title={`${recipe} — worked out from the assembly's inputs. Type a number to set it by hand.`}
                      data-testid={`assembly-qty-rule-${item.id}`}
                    >
                      ƒ
                    </span>
                  );
                })() : (
                <span
                  className="text-[10px] text-muted-foreground flex-shrink-0"
                  title={(item as any).assemblyQtyMode === 'fixed'
                    ? 'Fixed — the same whatever the assembly quantity'
                    : 'Follows the assembly quantity. Type a number to set it by hand.'}
                  data-testid={`assembly-qty-rule-${item.id}`}
                >
                  {(item as any).assemblyQtyMode === 'fixed' ? 'fixed' : `×${Number((item as any).assemblyQtyFactor ?? 0)}`}
                </span>
                )
              )
            )}
            {formulaWords && (
              <Ruler
                className={`h-3 w-3 flex-shrink-0 ${
                  formulaBroken ? "text-destructive" : isWaiting ? "text-amber" : onTemplate ? "text-primary" : "text-muted-foreground"
                }`}
                data-testid={isWaiting ? `quantity-waiting-takeoff-${item.id}` : `quantity-from-takeoff-${item.id}`}
              />
            )}
            {onTemplate && formulaWords ? (
              <span className="truncate text-xs text-muted-foreground" data-testid={`quantity-takeoff-names-${item.id}`}>
                {waitingFor.join(", ")}
              </span>
            ) : isLumpSumLine(item.unitCostExTax, item.priceIncTax) && !formulaWords ? null : (
              /* The Waste column beside it says the %, so a dotted underline
                 is enough here — a "+10%" tag pushed the number out of view. */
              <span
                className={wastage > 0 ? "underline decoration-dotted decoration-amber underline-offset-2" : undefined}
                data-testid={wastage > 0 ? `quantity-waste-${item.id}` : undefined}
              >
                {fmtQty(shownQuantity)}
              </span>
            )}
          </div>
        );
      
      case 'wastage':
        const wastageOptions = [0, 10, 15, 20];
        const currentWastage = (item as any).wastagePercent || 0;
        const wastageIndex = wastageOptions.indexOf(currentWastage);
        const validWastageIndex = wastageIndex >= 0 ? wastageIndex : 0;
        
        // Chip color based on wastage value
        const wastageChipClass = 
          currentWastage === 0 ? 'bg-muted/50 text-muted-foreground border-border' :
          currentWastage === 10 ? 'bg-status-info-bg text-status-info border-status-info/30' :
          currentWastage === 15 ? 'bg-status-warning-bg text-status-warning border-status-warning/30' :
          'bg-status-danger-bg text-status-danger border-status-danger/30'; // 20%
        
        const wastageLabel = currentWastage === 0 ? '-' : `${currentWastage}%`;
        
        return (
          <div className={cellBase} role="gridcell" key={`${item.id}-wastage`} data-testid={`cell-wastage-${item.id}`}>
            <Badge
              variant="outline"
              className={`h-5 w-10 px-1 text-xs cursor-pointer hover-elevate justify-center ${wastageChipClass} ${isLocked ? 'cursor-not-allowed opacity-60' : ''}`}
              onClick={() => {
                if (isLocked) return;
                // Cycle through options
                const nextWastageIndex = (validWastageIndex + 1) % wastageOptions.length;
                const nextWastage = wastageOptions[nextWastageIndex];
                updateItemMutation.mutate({
                  itemId: item.id,
                  data: { wastagePercent: nextWastage }
                });
              }}
              data-testid={`button-toggle-wastage-${item.id}`}
            >
              {wastageLabel}
            </Badge>
          </div>
        );
      
      case 'unitType':
        if (isEditing) {
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              <Select
                value={editingValue}
                onValueChange={(value) => {
                  setEditingValue(value);
                  // Auto-save on selection
                  updateItemMutation.mutate({
                    itemId: item.id,
                    data: { unitType: value }
                  });
                  setEditingCell(null);
                  // Stay on the cell so the next Tab continues along the row
                  // instead of falling out of the grid onto the notes button.
                  setActiveCell({ itemId: item.id, field: 'unitType' });
                }}
                data-testid={`select-edit-unitType-${item.id}`}
                defaultOpen
              >
                <SelectTrigger className="h-full w-full px-0 text-sm bg-transparent border-0 border-none rounded-none shadow-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0">
                  <SelectValue placeholder="Unit" />
                </SelectTrigger>
                <SelectContent>
                  {estimateItemUnitCategory?.options
                    ?.filter(opt => opt.isActive)
                    .sort((a, b) => a.sortOrder - b.sortOrder)
                    .map(option => (
                      <SelectItem key={option.id} value={option.name}>
                        {option.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          );
        }
        return (
          <div 
            className={`${cellBase} truncate ${cellEditable}`}
            role="gridcell"
            title={isLocked ? item.unitType || '' : 'Click to edit'}
            onClick={(e) => {
              e.stopPropagation();
              if (!isLocked) handleCellEdit(item, 'unitType');
            }}
            data-testid={`cell-unitType-${item.id}`}
          >
            {item.unitType || ''}
          </div>
        );
      
      case 'unitCostExTax':
        if (isEditing) {
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              <Input
                type="number"
                value={editingValue}
                onChange={(e) => setEditingValue(e.target.value)}
                onKeyDown={(e) => handleCellKeyDown(e, item, 'unitCostExTax')}
                onBlur={() => handleCellSave(item, 'unitCostExTax')}
                onFocus={handleEditorFocus}
                onDoubleClick={(e) => e.stopPropagation()}
                className="h-full w-full bg-transparent border-0 border-none rounded-none shadow-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 px-0 text-sm md:text-sm text-right [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                autoFocus
                min="0"
                step="0.01"
                data-testid={`input-edit-unitCostExTax-${item.id}`}
              />
            </div>
          );
        }
        return (
          <div 
            className={`${cellBase} ${cellEditable}`}
            role="gridcell"
            title={isLocked ? '' : 'Click to edit'}
            onClick={(e) => {
              e.stopPropagation();
              if (!isLocked) handleCellEdit(item, 'unitCostExTax');
            }}
            data-testid={`cell-unitCostExTax-${item.id}`}
          >
            {isLumpSumLine(item.unitCostExTax, item.priceIncTax)
              ? (
                /* "Lump sum", not a dash.
                   A dash here and a dash in Quantity read as an empty line,
                   so a line still carrying an amount looked like it carried
                   nothing — the money was only visible in Builder Cost, three
                   columns away. Saying what the line IS costs no space and
                   explains the figure. */
                <span
                  className="text-muted-foreground italic"
                  title="A lump sum: no quantity and no unit cost. Its amount is in Builder Cost."
                  data-testid={`lump-sum-unit-${item.id}`}
                >
                  Lump sum
                </span>
              )
              : formatCurrency(item.unitCostExTax)}
          </div>
        );
      
      case 'unitCostIncTax':
        const unitCostIncTax = pricingValues.unitCostIncTax || 0;
        const unitIncIsFlat = isLumpSumLine(item.unitCostExTax, item.priceIncTax);
        
        if (isEditing) {
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              <Input
                type="number"
                value={editingValue}
                onChange={(e) => setEditingValue(e.target.value)}
                onKeyDown={(e) => handleCellKeyDown(e, item, 'unitCostIncTax')}
                onBlur={() => handleCellSave(item, 'unitCostIncTax')}
                onFocus={handleEditorFocus}
                onDoubleClick={(e) => e.stopPropagation()}
                className="h-full w-full bg-transparent border-0 border-none rounded-none shadow-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 px-0 text-sm md:text-sm text-right [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                autoFocus
                min="0"
                step="0.01"
                data-testid={`input-edit-unitCostIncTax-${item.id}`}
              />
            </div>
          );
        }
        return (
          <div 
            className={`${cellBase} ${cellEditable}`}
            role="gridcell"
            title={isLocked ? '' : 'Click to edit'}
            onClick={(e) => {
              e.stopPropagation();
              if (!isLocked) handleCellEdit(item, 'unitCostIncTax');
            }}
            data-testid={`cell-unitCostIncTax-${item.id}`}
          >
            {unitIncIsFlat
              ? <span className="text-muted-foreground" title="Fixed amount — set it in Builder Cost">—</span>
              : formatCurrency(unitCostIncTax)}
          </div>
        );
      
      case 'builderCost': {
        const wastagePct = (item as any).wastagePercent || 0;
        /* On a flat line — a lump sum with no unit cost — this cell IS the
           line's amount rather than qty × unit cost, so it is the one place
           the amount can be typed. On a priced line it stays derived.
           Deliberately the LOOSER test, unlike the cells above: an empty line
           has no amount yet, and typing one here is how it becomes a lump sum
           in the first place. */
        const isFlat = isFixedPriceLine(item.unitCostExTax);
        if (isFlat && isEditing) {
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              <Input
                type="number"
                value={editingValue}
                onChange={(e) => setEditingValue(e.target.value)}
                onKeyDown={(e) => handleCellKeyDown(e, item, 'builderCost')}
                onBlur={() => handleCellSave(item, 'builderCost')}
                onFocus={handleEditorFocus}
                onDoubleClick={(e) => e.stopPropagation()}
                className="h-full w-full bg-transparent border-0 rounded-none shadow-none px-0 text-sm text-right focus-visible:ring-0 focus-visible:ring-offset-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                autoFocus
                step="0.01"
                data-testid={`input-edit-builderCost-${item.id}`}
              />
            </div>
          );
        }
        return (
          <div
            className={`${cellBase} ${isFlat && !isLocked ? cellEditable : ""} ${wastagePct > 0 ? "ring-1 ring-inset ring-amber/60 rounded-sm bg-amber/5" : ""}`}
            role="gridcell"
            data-testid={`cell-builderCost-${item.id}`}
            title={
              isFlat
                ? "A fixed amount for the whole line — click to change it"
                : wastagePct > 0 ? `Includes +${wastagePct}% wastage` : undefined
            }
            onClick={(e) => {
              if (!isFlat || isLocked) return;
              e.stopPropagation();
              handleCellEdit(item, 'builderCost');
            }}
          >
            {formatCurrency(pricingValues.builderCost)}
          </div>
        );
      }
      
      case 'builderCostIncTax':
        return (
          <div className={cellBase} role="gridcell" data-testid={`cell-builderCostIncTax-${item.id}`}>
            {formatCurrency(pricingValues.builderCostIncTax)}
          </div>
        );
      
      case 'markup':
        if (isEditing) {
          return (
            <div className={`${cellBase} ${cellActive}`} role="gridcell">
              <Input
                type="number"
                value={editingValue}
                onChange={(e) => setEditingValue(e.target.value)}
                onKeyDown={(e) => handleCellKeyDown(e, item, 'markup')}
                onBlur={() => handleCellSave(item, 'markup')}
                onFocus={handleEditorFocus}
                onDoubleClick={(e) => e.stopPropagation()}
                className="h-full w-full bg-transparent border-0 border-none rounded-none shadow-none outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0 px-0 text-sm md:text-sm text-right [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                autoFocus
                min="0"
                step="1"
                data-testid={`input-edit-markup-${item.id}`}
              />
            </div>
          );
        }
        return (
          <div 
            className={`${cellBase} ${cellEditable}`}
            role="gridcell"
            title={isLocked ? '' : 'Click to edit'}
            onClick={(e) => {
              e.stopPropagation();
              if (!isLocked) handleCellEdit(item, 'markup');
            }}
            data-testid={`cell-markup-${item.id}`}
          >
            {pricingValues.markupPercent != null ? `${pricingValues.markupPercent}%` : 
             (estimate?.projectMarkupPercent != null ? `${estimate.projectMarkupPercent}% (project)` : '-')}
          </div>
        );
      
      case 'markupDollarAmount':
        return (
          <div className={cellBase} role="gridcell" data-testid={`cell-markupDollarAmount-${item.id}`}>
            {formatCurrency(pricingValues.clientPriceExTax - pricingValues.builderCost)}
          </div>
        );
      
      case 'clientPriceExTax':
        return (
          <div className={cellBase} role="gridcell" data-testid={`cell-clientPriceExTax-${item.id}`}>
            {formatCurrency(pricingValues.clientPriceExTax)}
          </div>
        );
      
      case 'clientTax':
        return (
          <div className={cellBase} role="gridcell" data-testid={`cell-clientTax-${item.id}`}>
            {formatCurrency(pricingValues.clientTax)}
          </div>
        );
      
      case 'clientPriceIncTax':
        return (
          <div className={`${cellBase} font-medium`} role="gridcell" data-testid={`cell-clientPriceIncTax-${item.id}`}>
            {formatCurrency(pricingValues.clientPriceIncTax)}
          </div>
        );
      
      case 'redistributedMargin': {
        const v = ctx.hiddenMargin?.get(item.id);
        const cents = v?.redistributedIncTaxCents ?? 0;
        const title = !ctx.hiddenMargin
          ? "Hidden margin on allowances is off for this estimate."
          : v?.hidesMargin
            ? "Margin taken off this line: the client sees it at cost + GST."
            : v?.receivesMargin
              ? "Margin moved onto this line from the allowances, as the client sees it."
              : "This line takes no redistributed margin.";
        return (
          <div className={cellBase} role="gridcell" title={title} data-testid={`cell-redistributedMargin-${item.id}`}>
            {!ctx.hiddenMargin || cents === 0
              ? "—"
              : <span className={cents < 0 ? "text-coral" : ""}>{cents > 0 ? "+" : "−"}{formatCurrency(Math.abs(cents) / 100)}</span>}
          </div>
        );
      }

      case 'notes':
        return (
          <div className={`${cellBase} justify-center`} role="gridcell" data-testid={`cell-notes-${item.id}`}>
            <Popover>
              <Tooltip>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={`h-6 w-6 ${item.notes ? 'text-primary' : 'text-muted-foreground/30'}`}
                      title={isLocked ? (isAssemblyPart && !estimate?.isLocked ? 'Notes (read-only — part of an assembly)' : isContractLock ? 'Notes (read-only — this estimate is a contract)' : 'Notes (read-only — the estimate is locked)') : undefined}
                      data-testid={`button-notes-${item.id}`}
                    >
                      <FileText className="w-4 h-4" />
                    </Button>
                  </PopoverTrigger>
                </TooltipTrigger>
                {item.notes && (
                  <TooltipContent>
                    <p className="max-w-xs">{`${item.notes.substring(0, 100)}${item.notes.length > 100 ? '...' : ''}`}</p>
                  </TooltipContent>
                )}
              </Tooltip>
              <PopoverContent className="w-96" align="start">
                <div className="space-y-3">
                  <h4 className="font-medium text-sm">Notes - {item.name}</h4>
                  <form onSubmit={(e) => {
                    e.preventDefault();
                    if (isLocked) return;
                    const formData = new FormData(e.currentTarget);
                    const notes = formData.get('notes') as string;
                    updateItemMutation.mutate({
                      itemId: item.id,
                      data: { notes }
                    });
                  }}>
                    <Textarea
                      name="notes"
                      defaultValue={item.notes || ''}
                      placeholder={isLocked ? 'No notes on this line.' : 'Enter notes...'}
                      rows={6}
                      readOnly={isLocked}
                      data-testid={`textarea-notes-${item.id}`}
                    />
                    {isLocked ? (
                      <p className="text-xs text-muted-foreground mt-3">{LOCKED_MSG} Notes are read-only.</p>
                    ) : (
                      <div className="flex justify-end space-x-2 mt-3">
                        <Button
                          type="submit"
                          size="sm"
                          data-testid={`button-save-notes-${item.id}`}
                        >
                          Save
                        </Button>
                      </div>
                    )}
                  </form>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        );
      
      default:
        return <div className={cellBase} role="gridcell" />;
    }
}

export function renderEstimateItemWithSubItems(
  ctx: EstimateGridCtx,
    item: EstimateItem, 
    groupContext?: { isInGroup?: boolean; isLastInGroup?: boolean }, 
    gridTemplate?: string,
    visibleCols?: ColumnConfig[],
    rowIndex: number = 0
) {
  const { getSubItems, handleSaveAsAssembly, collapsedItems, estimate, columns, editingCell, selectedItems, openLinePanel, handleToggleSelection, form, setIsAddItemOpen, handleDuplicateItem, handleCopyItem, handleMoveItemTo, handleUngroupItem, selectionByEstimateItemId, setLocation, createSelectionFromItemMutation, setItemToDelete, setIsDeleteDialogOpen } = ctx;
  const renderCell = (cellItem: EstimateItem, columnId: string) => renderEstimateCell(ctx, cellItem, columnId);
    const subItems = getSubItems(item.id);
    const isCollapsed = collapsedItems.has(item.id);
    const isLocked = estimate?.isLocked;
    const isInGroup = groupContext?.isInGroup || false;
    const isLastInGroup = groupContext?.isLastInGroup || false;
    
    // Use passed visibleCols for consistency, fallback to filtering columns
    const visibleColumns = visibleCols || columns.filter(col => col.visible);
    
    // Generate grid template if not provided (no 32px handle column)
    const effectiveGridTemplate = gridTemplate || `40px ${visibleColumns.map(c => `${c.widthPx}px`).join(' ')} 80px`;
    
    // Build className for visual containment - 40px row height
    // Helper: precedence pipeline shared by parent & sub-item rows
    // editing > selected > status > zebra
    const buildRowBg = (rowItem: EstimateItem, idx: number): string => {
      if (editingCell?.itemId === rowItem.id) return "bg-primary/[0.04]";
      if (selectedItems.has(rowItem.id)) return "bg-[#f6f3ff]";
      const lc = (rowItem.status || '').toString().toLowerCase();
      if (lc === 'done' || lc === 'complete') return "bg-sage/10";
      if (lc === 'not relevant' || lc === 'not_relevant') return "bg-muted/70";
      // No zebra striping. Rows already answer "which one am I on" three
      // ways — hover, selection tint and the cell cursor — and a fourth
      // signal underneath them was just noise.
      return "bg-card";
    };

    let itemClassName = buildRowBg(item, rowIndex);
    itemClassName += " hover:bg-primary/5 transition-colors";
    // Selected rows get a clear active state.
    if (selectedItems.has(item.id)) {
      itemClassName += " !bg-primary/10 ring-1 ring-inset ring-primary/30";
    }
    if (isInGroup) {
      itemClassName += " item-in-group";
    }

    // Calculate drop indicator for this item
    
    const rows = [
      // Parent item row - CSS Grid
      <SortableRow key={item.id} id={item.id} className={itemClassName} isDraggable={!isLocked} gridTemplate={effectiveGridTemplate} onDoubleClick={() => openLinePanel(item.id)}>
        {/* Checkbox cell — pl-5 clears the 20px drag-handle lane at the left */}
        <div className="h-9 pl-5 pr-1 flex items-center" role="gridcell">
          <Checkbox
            checked={selectedItems.has(item.id)}
            onCheckedChange={() => handleToggleSelection(item.id)}
            aria-label={`Select ${item.name}`}
            data-testid={`checkbox-item-${item.id}`}
            /* Selectable on a contract too. Selection alone does nothing: the
               bulk ACTIONS menu beside it stays disabled when locked, and the
               group/ungroup shortcuts are guarded. Without it Bulk Edit is
               unreachable, and coding a contracted job means clicking every
               cell one at a time. */
            onClick={(e) => e.stopPropagation()}
          />
        </div>
        {visibleColumns.map(column => {
          const cell = renderCell(item, column.id);
          return React.cloneElement(cell as React.ReactElement, { key: `${item.id}-${column.id}` });
        })}
        {/* Actions cell — vertical 3-dot, centered, with a left divider (matches groups) */}
        <div className="h-9 px-2 flex items-center justify-center border-l border-border/50" role="gridcell">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                data-testid={`button-actions-${item.id}`}
                disabled={estimate?.isLocked}
              >
                <MoreVertical className="w-4 h-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem 
                onClick={() => {
                  if (estimate?.isLocked) return;
                  form.reset({
                    name: '',
                    type: 'Material',
                    quantity: 1,
                    unitCostExTax: 0,
                    markupPercent: 0,
                    groupId: item.groupId || undefined,
                    parentItemId: item.id,
                    status: 'pending',
                    description: '',
                    costCode: '',
                    notes: '',
                    attachmentUrl: '',
                    requestForQuote: false,
                    isSelection: false,
                    proposalVisible: false,
                    shownAs: 'price',
                    order: 0,
                  });
                  setIsAddItemOpen(true);
                }}
                data-testid={`button-add-subitem-${item.id}`}
                disabled={estimate?.isLocked}
              >
                <Plus className="w-4 h-4 mr-2" />
                Add Sub-Item
              </DropdownMenuItem>
              {/* A line with sub-items that isn't a Library assembly yet — e.g. one
                  imported from Buildern — can become one. */}
              {handleSaveAsAssembly && !item.parentItemId && !isAssemblyLine(item) && getSubItems(item.id).length > 0 && (
                <DropdownMenuItem
                  onClick={() => handleSaveAsAssembly(item)}
                  data-testid={`button-save-as-assembly-${item.id}`}
                  disabled={estimate?.isLocked}
                >
                  <Layers className="w-4 h-4 mr-2" />
                  Save as assembly
                </DropdownMenuItem>
              )}
              <DropdownMenuItem 
                onClick={() => {
                  openLinePanel(item.id);
                }}
                data-testid={`button-edit-item-${item.id}`}
                disabled={estimate?.isLocked}
              >
                <Edit className="w-4 h-4 mr-2" />
                Edit Item
              </DropdownMenuItem>
              <DropdownMenuItem 
                onClick={() => handleDuplicateItem(item.id)}
                data-testid={`button-duplicate-item-${item.id}`}
                disabled={estimate?.isLocked}
              >
                <Copy className="w-4 h-4 mr-2" />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem 
                onClick={() => handleCopyItem(item.id)}
                data-testid={`button-copy-item-${item.id}`}
                disabled={estimate?.isLocked}
              >
                <FileText className="w-4 h-4 mr-2" />
                Copy To...
              </DropdownMenuItem>
              {handleMoveItemTo && !item.parentItemId && (
                <DropdownMenuItem
                  onClick={() => handleMoveItemTo(item.id)}
                  data-testid={`button-move-item-${item.id}`}
                  disabled={estimate?.isLocked}
                >
                  <FolderInput className="w-4 h-4 mr-2" />
                  Move to…
                </DropdownMenuItem>
              )}
              {handleUngroupItem && !item.parentItemId && item.groupId && (
                <DropdownMenuItem
                  onClick={() => handleUngroupItem(item.id)}
                  data-testid={`button-ungroup-item-${item.id}`}
                  disabled={estimate?.isLocked}
                >
                  <ArrowUpToLine className="w-4 h-4 mr-2" />
                  Make top-level
                </DropdownMenuItem>
              )}
              {item.isSelection && (() => {
                const linkedSelection = selectionByEstimateItemId.get(item.id);
                return (<>
                  <Separator />
                  {linkedSelection ? (
                    <DropdownMenuItem
                      onClick={() => setLocation(`/selections/${linkedSelection.id}`)}
                      data-testid={`button-view-selection-${item.id}`}
                    >
                      <ExternalLink className="w-4 h-4 mr-2" />
                      View Selection
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      onClick={() => createSelectionFromItemMutation.mutate(item.id)}
                      data-testid={`button-create-selection-${item.id}`}
                      disabled={createSelectionFromItemMutation.isPending}
                    >
                      <Palette className="w-4 h-4 mr-2" />
                      Create Selection
                    </DropdownMenuItem>
                  )}
                </>);
              })()}
              <Separator />
              <DropdownMenuItem 
                onClick={() => {
                  setItemToDelete(item.id);
                  setIsDeleteDialogOpen(true);
                }}
                data-testid={`button-delete-item-${item.id}`} 
                className="text-destructive"
                disabled={estimate?.isLocked}
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Delete Item
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </SortableRow>
    ];
    
    // Add sub-items if not collapsed - CSS Grid based
    if (!isCollapsed) {
      subItems.forEach((subItem, subIndex) => {
        rows.push(
          <SortableRow key={subItem.id} id={subItem.id} className={`${buildRowBg(subItem, subIndex)} hover:bg-primary/5 transition-colors${isAssemblyComponentLine(subItem) ? " text-muted-foreground" : ""}`} isDraggable={!isLocked && !!ctx.subItemsDraggable && !isAssemblyComponentLine(subItem)} gridTemplate={effectiveGridTemplate} onDoubleClick={!isLocked ? () => { openLinePanel(subItem.id); } : undefined}>
            <div className="h-9 px-2 flex items-center" role="gridcell">
              <Checkbox
                checked={selectedItems.has(subItem.id)}
                onCheckedChange={() => handleToggleSelection(subItem.id)}
                aria-label={`Select ${subItem.name}`}
                data-testid={`checkbox-item-${subItem.id}`}
            /* Selectable on a contract too. Selection alone does nothing: the
               bulk ACTIONS menu beside it stays disabled when locked, and the
               group/ungroup shortcuts are guarded. Without it Bulk Edit is
               unreachable, and coding a contracted job means clicking every
               cell one at a time. */
                onClick={(e) => e.stopPropagation()}
              />
            </div>
            {visibleColumns.map(column => {
              const cell = renderCell(subItem, column.id);
              return React.cloneElement(cell as React.ReactElement, { key: `${subItem.id}-${column.id}` });
            })}
            <div className="h-9 px-2 flex items-center justify-center border-l border-border/50" role="gridcell">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    data-testid={`button-actions-${subItem.id}`}
                    disabled={estimate?.isLocked}
                  >
                    <MoreVertical className="w-4 h-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem 
                    onClick={() => {
                      openLinePanel(subItem.id);
                    }}
                    data-testid={`button-edit-item-${subItem.id}`}
                    disabled={estimate?.isLocked}
                  >
                    <Edit className="w-4 h-4 mr-2" />
                    Edit Item
                  </DropdownMenuItem>
                  <DropdownMenuItem 
                    onClick={() => handleDuplicateItem(subItem.id)}
                    data-testid={`button-duplicate-item-${subItem.id}`}
                    disabled={estimate?.isLocked}
                  >
                    <Copy className="w-4 h-4 mr-2" />
                    Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuItem 
                    onClick={() => handleCopyItem(subItem.id)}
                    data-testid={`button-copy-item-${subItem.id}`}
                    disabled={estimate?.isLocked}
                  >
                    <FileText className="w-4 h-4 mr-2" />
                    Copy To...
                  </DropdownMenuItem>
                  {subItem.isSelection && (() => {
                    const linkedSel = selectionByEstimateItemId.get(subItem.id);
                    return (<>
                      <Separator />
                      {linkedSel ? (
                        <DropdownMenuItem
                          onClick={() => setLocation(`/selections/${linkedSel.id}`)}
                          data-testid={`button-view-selection-${subItem.id}`}
                        >
                          <ExternalLink className="w-4 h-4 mr-2" />
                          View Selection
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem
                          onClick={() => createSelectionFromItemMutation.mutate(subItem.id)}
                          data-testid={`button-create-selection-${subItem.id}`}
                          disabled={createSelectionFromItemMutation.isPending}
                        >
                          <Palette className="w-4 h-4 mr-2" />
                          Create Selection
                        </DropdownMenuItem>
                      )}
                    </>);
                  })()}
                  <Separator />
                  <DropdownMenuItem 
                    onClick={() => {
                      setItemToDelete(subItem.id);
                      setIsDeleteDialogOpen(true);
                    }}
                    data-testid={`button-delete-item-${subItem.id}`} 
                    className="text-destructive"
                    disabled={estimate?.isLocked}
                  >
                    <Trash2 className="w-4 h-4 mr-2" />
                    Delete Item
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </SortableRow>
        );
      });
    }
    
    return rows;
}

/* ------------------------------------------------------------------------ */
/* Memoised rows                                                             */
/* ------------------------------------------------------------------------ */

/**
 * Wrap the grid context so every function on it is a STABLE wrapper that
 * calls the latest version. A row that skips a render (see EstimateItemRows)
 * keeps the click/key handlers from its last render; through this proxy those
 * handlers still reach the current state instead of a stale closure.
 *
 * Plain values are read live at render time. A row only renders when its own
 * slice or `shared` changed, so any value a row draws from must be in `shared`.
 */
export function useStableGridCtx(ctx: EstimateGridCtx): EstimateGridCtx {
  const ref = React.useRef(ctx);
  ref.current = ctx;
  const proxy = React.useMemo(() => {
    const fns = new Map<PropertyKey, (...a: any[]) => any>();
    return new Proxy({} as EstimateGridCtx, {
      get(_t, key) {
        const v = (ref.current as any)[key];
        if (typeof v !== "function") return v;
        let f = fns.get(key);
        if (!f) {
          f = (...a: any[]) => (ref.current as any)[key](...a);
          fns.set(key, f);
        }
        return f;
      },
    });
  }, []);
  return proxy;
}

export interface EstimateItemRowsProps {
  ctx: EstimateGridCtx;
  item: EstimateItem;
  subItems: EstimateItem[];
  groupContext?: { isInGroup?: boolean; isLastInGroup?: boolean };
  gridTemplate?: string;
  visibleCols?: ColumnConfig[];
  rowIndex: number;
  /**
   * Everything (besides the props above) a row draws from, compared by
   * identity: estimate, columns, lookup maps, drag state… Change one and every
   * row redraws, which is correct — they all show it.
   */
  shared: readonly unknown[];
  // Per-row state, passed whole and narrowed to this row in the comparator.
  editingCell: EstimateGridCtx["editingCell"];
  activeCell: EstimateGridCtx["activeCell"];
  editingValue: string;
  selectedItems: Set<string>;
  collapsedItems: Set<string>;
}

const sameArray = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) => {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

function rowsPropsEqual(p: EstimateItemRowsProps, n: EstimateItemRowsProps): boolean {
  if (p.item !== n.item || p.rowIndex !== n.rowIndex || p.gridTemplate !== n.gridTemplate) return false;
  if (!sameArray(p.subItems, n.subItems)) return false;
  if (!sameArray(p.visibleCols, n.visibleCols)) return false;
  if (!sameArray(p.shared, n.shared)) return false;
  if (p.groupContext?.isInGroup !== n.groupContext?.isInGroup) return false;
  if (p.groupContext?.isLastInGroup !== n.groupContext?.isLastInGroup) return false;

  const ids = [n.item.id, ...n.subItems.map((s) => s.id)];
  const mine = (id: string | undefined | null) => !!id && ids.includes(id);

  // Cell cursor + open editor: only the rows it leaves or lands on redraw.
  if (p.editingCell !== n.editingCell && (mine(p.editingCell?.itemId) || mine(n.editingCell?.itemId))) {
    if (p.editingCell?.itemId !== n.editingCell?.itemId || p.editingCell?.field !== n.editingCell?.field) return false;
  }
  if (mine(n.editingCell?.itemId) && p.editingValue !== n.editingValue) return false;
  if (p.activeCell !== n.activeCell && (mine(p.activeCell?.itemId) || mine(n.activeCell?.itemId))) {
    if (p.activeCell?.itemId !== n.activeCell?.itemId || p.activeCell?.field !== n.activeCell?.field) return false;
  }

  if (p.selectedItems !== n.selectedItems) {
    for (const id of ids) if (p.selectedItems.has(id) !== n.selectedItems.has(id)) return false;
  }
  if (p.collapsedItems !== n.collapsedItems && p.collapsedItems.has(n.item.id) !== n.collapsedItems.has(n.item.id)) {
    return false;
  }
  return true;
}

/**
 * One line and its sub-items. Memoised so a keystroke, a click or a selection
 * redraws only the rows it touches — not all 600 on a large estimate. The
 * output is identical to renderEstimateItemWithSubItems; only WHEN it runs
 * changes.
 */
export const EstimateItemRows = React.memo(function EstimateItemRows(props: EstimateItemRowsProps) {
  const ids = [props.item.id, ...props.subItems.map((s) => s.id)];
  const hot = ids.includes(props.editingCell?.itemId ?? "") || ids.includes(props.activeCell?.itemId ?? "");
  const shownSubItems = props.collapsedItems.has(props.item.id) ? 0 : props.subItems.length;
  return (
    <LazyRows rowCount={1 + shownSubItems} forceMount={hot}>
      {renderEstimateItemWithSubItems(props.ctx, props.item, props.groupContext, props.gridTemplate, props.visibleCols, props.rowIndex)}
    </LazyRows>
  );
}, rowsPropsEqual);

/* ------------------------------------------------------------------------ */
/* Off-screen rows                                                           */
/* ------------------------------------------------------------------------ */

type Watcher = { observe: (el: Element, onNear: () => void) => () => void };

/**
 * Provided by the grid's scroll container. Without it (template grid, tests)
 * LazyRows renders straight away, so the behaviour is opt-in.
 */
export const GridScrollRootContext = React.createContext<Watcher | null>(null);

/** Scroll box not attached yet: hold everything back until it is. */
const PENDING_WATCHER: Watcher = { observe: () => () => {} };
/** No IntersectionObserver (very old browser): build every row. */
const IMMEDIATE_WATCHER: Watcher = { observe: (_el, onNear) => { onNear(); return () => {}; } };

/** One IntersectionObserver for the whole grid, rooted at its scroll box. */
export function useGridScrollWatcher(root: HTMLElement | null): Watcher {
  return React.useMemo(() => {
    if (!root) return PENDING_WATCHER;
    if (typeof IntersectionObserver === "undefined") return IMMEDIATE_WATCHER;
    const callbacks = new Map<Element, () => void>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const cb = callbacks.get(e.target);
          if (cb) {
            callbacks.delete(e.target);
            io.unobserve(e.target);
            cb();
          }
        }
      },
      // About two screens of rows above and below are built ahead of the scroll,
      // so arrow keys and normal scrolling never meet an empty slot.
      { root, rootMargin: "1500px 0px 1500px 0px" },
    );
    return {
      observe(el, onNear) {
        callbacks.set(el, onNear);
        io.observe(el);
        return () => {
          callbacks.delete(el);
          io.unobserve(el);
        };
      },
    };
  }, [root]);
}

/** Matches h-9 rows; only sizes the stand-in, real rows measure themselves. */
const ROW_PX = 36;

/**
 * Builds its rows only once they come within ~two screens of view, then keeps
 * them. Until then it holds their space with an empty block, so the scrollbar
 * and everything below stay put. `forceMount` builds immediately — used when
 * the cell cursor or an editor lands in these rows.
 */
export function LazyRows({ rowCount, forceMount, children }: { rowCount: number; forceMount?: boolean; children: React.ReactNode }) {
  const watcher = React.useContext(GridScrollRootContext);
  const [near, setNear] = React.useState(!watcher);
  const holder = React.useRef<HTMLDivElement | null>(null);
  const mounted = near || !!forceMount;

  React.useEffect(() => {
    if (mounted || !watcher || !holder.current) return;
    return watcher.observe(holder.current, () => setNear(true));
  }, [mounted, watcher]);

  React.useEffect(() => {
    if (forceMount) setNear(true);
  }, [forceMount]);

  if (mounted) return <>{children}</>;
  return <div ref={holder} aria-hidden style={{ height: rowCount * ROW_PX }} />;
}
