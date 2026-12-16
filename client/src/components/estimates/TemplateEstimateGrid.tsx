/**
 * The estimate grid, drawn for an estimate TEMPLATE.
 *
 * The template page used to draw its own flat table — a sticky header, grey
 * group header rows, and a hand-rolled SortableRow with a fixed set of columns.
 * It looked nothing like the estimate page it produces, which was the complaint.
 *
 * This renders the real thing instead: the same EstimateGroupCard, the same
 * cells from estimateGridRow.tsx, the same configurable columns and cell
 * cursor. Templates and estimates store their lines differently, so everything
 * that differs is confined to the two adapters at the top of this file.
 *
 * Column layout is remembered under its OWN viewKey, so widening a column here
 * doesn't reach into the estimate page and vice versa.
 */
import React, { useMemo, useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { planGroupDrop, type GroupMove } from "@/components/estimates/estimateDragTypes";
import { useEstimateTreeDnd, TreeDropOverlay } from "@/components/estimates/useEstimateTreeDnd";
import {
  UNGROUPED,
  currentTree,
  layoutTemplateGroups,
  moveTemplateLine,
  templateDescendants,
  templateGroupOrder,
  templateGroupParents,
} from "@/components/estimates/templateGroupTree";
import { computeEstimateItemPrice } from "@shared/pricing";
import { checkTemplateFormula, isPlainNumber, normaliseTakeoffName } from "@shared/quantityFormula";
import type { TakeoffTemplate } from "@shared/takeoffTemplates";
import type { CostCode, CostCategory, EstimateItem, EstimateGroup, FieldCategoryWithOptions } from "@shared/schema";
import { EstimateGroupCard } from "@/components/estimates/EstimateGroupCard";
import { AddLineRow, type AddLineFields } from "@/components/estimates/AddLineRow";
import { EstimateLinePanel } from "@/components/estimates/EstimateLinePanel";
import { EstimateSummaryBar } from "@/components/estimates/EstimateSummaryBar";
import { groupOptionTree } from "@/components/estimates/panelModel";
import { parsePastedLines } from "@/components/estimates/pasteLines";
import {
  TEMPLATE_ITEMS_DEFAULT_COLUMNS,
  TEMPLATE_LINE_TYPE_OPTIONS,
  TEMPLATE_TAX_RATE,
  groupsWithMatches,
  newTemplateLine,
  templateEstimateLines,
  templateGroupTotals,
  templateGroups,
  templateLineFromAddRow,
  templateLineMatches,
  templateLineToEstimateItem,
  templateLineToPanelLine,
  templateMoney,
  type TemplateItem,
} from "@/components/estimates/TemplateItemsModel";
import {
  GridScrollRootContext,
  renderEstimateItemWithSubItems,
  useGridScrollWatcher,
  type EstimateGridCtx,
  type ColumnConfig,
} from "@/components/estimates/estimateGridRow";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RichTextEditor } from "@/components/RichTextEditor";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import { useToast } from "@/hooks/use-toast";
import { BulkEditDropdown } from "@/components/estimates/BulkEditDropdown";
import { EstimateGridHeader } from "@/components/estimates/EstimateGridHeader";
import { EstimateSelectionBar } from "@/components/estimates/EstimateSelectionBar";
import {
  EstimateColumnsPicker,
  floatingGridLayout,
  mergeSavedColumns,
  useColumnResize,
} from "@/components/estimates/estimateColumns";
import { priceListItemToLineFields, priceListSelectToast } from "@/components/estimates/PriceListItemPicker";
import { useCommitOnDismiss } from "@/hooks/useCommitOnDismiss";
import type { AssemblyWithComponents } from "@shared/schema";
import { mergeInputEdits } from "@shared/assemblies";
import { RefreshCw } from "lucide-react";
import { DriftReviewDialog } from "@/components/estimates/DriftReviewDialog";
import {
  applyTemplateDrift,
  planTemplateDrift,
  buildTemplateAssembly,
  catalogueExGstCents,
  rescaleTemplateAssembly,
} from "@/components/estimates/templateAssemblies";

// ─── The template's own row shape ────────────────────────────────────────────
// Lives in TemplateItemsModel.ts with the other adapters (pure, tested).
// Re-exported so existing imports keep working.
export type { TemplateItem };
export { newTemplateLine };

const TAX_RATE = TEMPLATE_TAX_RATE;
const toEstimateItem = templateLineToEstimateItem;

/**
 * Typing a cost by hand takes the line off the catalogue.
 *
 * The estimate route enforces this server-side so every path obeys it; a
 * template has no server, and toTemplatePatch is its single write path, so the
 * rule lives beside it. Skipped when the same write SETS the link, because
 * that is the link being made — picking a catalogue item writes cost and link
 * together. Everything else about a line — name, quantity, markup — keeps it.
 */
export function unlinkIfRepriced(
  existing: TemplateItem,
  patch: Partial<TemplateItem>,
  data: Record<string, any>,
): Partial<TemplateItem> {
  if ("priceListItemId" in data) return {};
  if (!existing.priceListItemId) return {};
  const costChanged = patch.unitPrice !== undefined && patch.unitPrice !== existing.unitPrice;
  return costChanged ? { priceListItemId: null } : {};
}

/**
 * The estimate's assembly rules (applyAssemblyPatchRules, server-side there),
 * for a template line. Returned as the extra patch to lay over `patch`:
 *  - an assembly line has no money of its own, so money fields are put back;
 *  - a component quantity typed by hand stops following the assembly.
 */
export function assemblyPatchRules(existing: TemplateItem, patch: Partial<TemplateItem>): Partial<TemplateItem> {
  if (existing.assemblyId) {
    const restore: Partial<TemplateItem> = {};
    if ("unitPrice" in patch) restore.unitPrice = 0;
    if ("markup" in patch) restore.markup = 0;
    if ("wastagePercent" in patch) restore.wastagePercent = 0;
    if ("priceListItemId" in patch) restore.priceListItemId = null;
    // Raw edits [{ key, value, formula }] → the line's snapshot with them applied.
    if ("assemblyInputs" in patch) restore.assemblyInputs = mergeInputEdits(existing.assemblyInputs, patch.assemblyInputs as any);
    return restore;
  }
  if ("assemblyInputs" in patch) {
    // Inputs live on the assembly line only.
    return { assemblyInputs: existing.assemblyInputs ?? null, ...componentOverride(existing, patch) };
  }
  return componentOverride(existing, patch);
}

function componentOverride(existing: TemplateItem, patch: Partial<TemplateItem>): Partial<TemplateItem> {
  if (existing.parentItemId && existing.assemblyQtyMode && "quantity" in patch && !("assemblyQtyOverridden" in patch)) {
    return patch.quantity !== existing.quantity ? { assemblyQtyOverridden: true } : {};
  }
  return {};
}

/** Reverse of toEstimateItem for the fields the shared cells can write. */
export function toTemplatePatch(
  data: Record<string, any>,
  costCodes: CostCode[],
): Partial<TemplateItem> {
  const patch: Partial<TemplateItem> = {};
  if ("name" in data) patch.name = data.name;
  if ("description" in data) patch.description = data.description;
  if ("quantity" in data) {
    patch.quantity = Number(data.quantity) || 0;
    // A typed number takes the line off the take-off — the estimate's rule.
    patch.quantityFormula = null;
  }
  if ("quantityFormula" in data) patch.quantityFormula = data.quantityFormula || null;
  if ("unitType" in data) patch.unit = data.unitType;
  if ("type" in data) patch.type = data.type;
  if ("allowance" in data) patch.allowance = data.allowance;
  if ("wastagePercent" in data) patch.wastagePercent = Number(data.wastagePercent) || 0;
  if ("markupPercent" in data) patch.markup = Number(data.markupPercent) || 0;
  // The shared markup cell saves under the COLUMN name, "markup", not the field
  // name. Nothing here read it, so the patch came back empty and every markup
  // edit in a template was silently discarded — the cell snapped back to its old
  // value. Most visible as a markup that couldn't be taken to 0% (HIA Contract
  // stuck at 8%), but a change to any other value was lost the same way.
  if ("markup" in data) patch.markup = Number(data.markup) || 0;
  if ("unitCostExTax" in data) patch.unitPrice = Math.round((Number(data.unitCostExTax) || 0) * 100);
  // Where the cost came from. Picking from the catalogue sets it; typing a cost
  // by hand clears it, because the line no longer matches what it was linked to
  // — the same rule the estimate page follows (#67).
  if ("priceListItemId" in data) patch.priceListItemId = data.priceListItemId ?? null;
  if ("costCode" in data) {
    const cc = costCodes.find((c) => c.id === data.costCode);
    patch.costCodeId = data.costCode || undefined;
    patch.costCodeTitle = cc ? `${cc.code} - ${cc.title}` : undefined;
  }
  // Template lines are JSON, so these persist with no migration. They were
  // dropped here on the belief that a template had nowhere to put them.
  if ("proposalVisible" in data) patch.proposalVisible = !!data.proposalVisible;
  if ("shownAs" in data) patch.shownAs = data.shownAs;
  // The reset button on an overridden component quantity.
  if ("assemblyQtyOverridden" in data) patch.assemblyQtyOverridden = !!data.assemblyQtyOverridden;
  // The inputs popover: raw edits, merged onto the line's snapshot by assemblyPatchRules.
  if (Array.isArray(data.assemblyInputs)) patch.assemblyInputs = data.assemblyInputs;
  // status / notes remain estimate-only: a template has no workflow.
  return patch;
}

/** Where a cell's editor reads its starting value, when that isn't the column id. */
const CELL_FIELD_SOURCE: Record<string, string> = {
  markup: "markupPercent",
};

// ─── Columns ─────────────────────────────────────────────────────────────────
// The live Pricing sheet's columns (Allow. chip included), minus Status, Notes,
// hidden margin and outline numbers. Saved per browser under its own key, so
// a layout here doesn't reach into the estimate page. v3: the sheet moved to
// the live defaults (round 9), so older saved layouts start fresh.
const COLUMNS_KEY = "estimate-template-grid:columns-v3";

function readColumns(): ColumnConfig[] {
  try {
    const raw = localStorage.getItem(COLUMNS_KEY);
    return mergeSavedColumns(raw ? JSON.parse(raw) : null, TEMPLATE_ITEMS_DEFAULT_COLUMNS);
  } catch {
    // A private window, or something else wrote nonsense there. Defaults.
    return mergeSavedColumns(null, TEMPLATE_ITEMS_DEFAULT_COLUMNS);
  }
}

interface Props {
  items: TemplateItem[];
  /**
   * Every write: build the next blob from the NEWEST lines (edits not yet
   * drawn included) and queue it. The page owns the queue; resolves true once
   * the server has it.
   */
  commit: (build: (current: TemplateItem[]) => TemplateItem[]) => Promise<boolean>;
  /** The newest lines, for reads that must not lag a render (rename checks). */
  latest: () => TemplateItem[];
  /** The toolbar's "Search items". */
  search?: string;
  /** Where the Columns picker (and the drift button) draw: the page toolbar. */
  toolbarSlot?: HTMLElement | null;
  costCodes: CostCode[];
  costCategories: CostCategory[];
  formatCurrency: (n: number) => string;
  /**
   * Deleting a line is confirmed by the page's dialog, not done here. The old
   * template grid asked before removing a row and the shared cells do not, so
   * without this the move would have quietly turned a confirmed delete into an
   * instant one.
   */
  onRequestDelete: (id: string) => void;
  /**
   * A line the page just added (its Add Item button) whose name should open
   * for typing — the price-list search lives in that editor. The page's own
   * editing state never reached this grid, so the line just sat there blank.
   */
  editLineId?: string | null;
  onEditLineOpened?: () => void;
}

export function TemplateEstimateGrid({
  items,
  commit: commitItems,
  latest,
  search = "",
  toolbarSlot,
  costCodes,
  costCategories,
  formatCurrency,
  onRequestDelete,
  editLineId,
  onEditLineOpened,
}: Props) {
  // Column order, visibility and widths: the same model, picker and resizing
  // as the estimate page.
  const [columns, setColumnsState] = useState<ColumnConfig[]>(readColumns);
  const setColumns = useCallback((next: React.SetStateAction<ColumnConfig[]>) => {
    setColumnsState((prev) => {
      const value = typeof next === "function" ? (next as (p: ColumnConfig[]) => ColumnConfig[])(prev) : next;
      try { localStorage.setItem(COLUMNS_KEY, JSON.stringify(value)); } catch { /* not worth an error */ }
      return value;
    });
  }, []);
  const { resizingColumn, startResize } = useColumnResize(setColumns);
  /**
   * Every write builds from the newest lines, never the render's `items`.
   *
   * Two edits close together (Enter on one quantity, then straight into the
   * next) used to build the second from the list as it was BEFORE the first,
   * so the second save quietly put the first one back. The page's commit
   * reads the optimistic cache (which every write updates synchronously) and
   * keeps components with their assembly line — one path for the grid, the
   * panel and the page's own buttons.
   */
  const commit = commitItems;

  const [editingCell, setEditingCell] = useState<{ itemId: string; field: string } | null>(null);
  const [activeCell, setActiveCell] = useState<{ itemId: string; field: string } | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const { toast } = useToast();
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());

  /* The catalogue items this template's lines are linked to, so a linked line
     can be marked as one. Same shape as the estimate page: ids sorted for a
     stable query key, and no request at all when nothing is linked — which is
     every template written before this. */
  // The Library's assemblies, for drift (phase 4): a template line built from
  // version N of one now at M.
  const { data: libraryAssemblies = [] } = useQuery<AssemblyWithComponents[]>({
    queryKey: ["/api/assemblies"],
    enabled: items.some((i) => !!i.assemblyId),
    staleTime: 0,
  });
  const assemblyById = useMemo(() => new Map(libraryAssemblies.map((a) => [a.id, a] as const)), [libraryAssemblies]);
  const linkedPriceListIds = useMemo(() => {
    const ids = new Set(items.map((i) => i.priceListItemId).filter(Boolean) as string[]);
    // An assembly update re-links components only while the catalogue matches,
    // so the catalogue rows its Library components name are needed too.
    for (const i of items) {
      const a = i.assemblyId ? assemblyById.get(i.assemblyId) : undefined;
      for (const c of a?.components ?? []) if (c.priceListItemId) ids.add(c.priceListItemId);
    }
    return Array.from(ids).sort();
  }, [items, assemblyById]);
  const { data: linkedPriceListItems = [] } = useQuery<any[]>({
    queryKey: ["/api/price-list/items/by-ids", linkedPriceListIds.join(",")],
    queryFn: async () => {
      const res = await fetch(
        `/api/price-list/items/by-ids?ids=${encodeURIComponent(linkedPriceListIds.join(","))}`,
        { credentials: "include" },
      );
      if (!res.ok) return [];
      return res.json();
    },
    enabled: linkedPriceListIds.length > 0,
    // Coming back from editing the price list re-checks for drift.
    staleTime: 0,
  });
  const priceListItemMap = useMemo(
    () => new Map(linkedPriceListItems.map((i) => [i.id, i])),
    [linkedPriceListItems],
  );
  const catalogueCentsMap = useMemo(
    () => new Map(linkedPriceListItems.map((i: any) => [i.id as string, catalogueExGstCents(i)] as const)),
    [linkedPriceListItems],
  );
  const drift = useMemo(
    () => planTemplateDrift(items, assemblyById, catalogueCentsMap),
    [items, assemblyById, catalogueCentsMap],
  );
  const driftByItem = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of drift.prices) m.set(p.itemId, `The price list now says $${(p.afterCents / 100).toFixed(2)} (this line has $${(p.beforeCents / 100).toFixed(2)}). Click to review.`);
    for (const a of drift.assemblies) m.set(a.itemId, `This assembly changed in the Library (version ${a.fromVersion ?? "?"} → ${a.toVersion}). Click to review.`);
    return m;
  }, [drift]);
  const driftCount = drift.prices.length + drift.assemblies.length;
  const [driftOpen, setDriftOpen] = useState(false);
  const [driftFocus, setDriftFocus] = useState<string | null>(null);
  const [selectedGroups, setSelectedGroups] = useState<Set<string>>(new Set());
  const gridRef = useRef<HTMLDivElement>(null);
  // The scroll box as state too: drag and drop attaches to it once mounted.
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null);
  const setGridRefs = useCallback((el: HTMLDivElement | null) => {
    (gridRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    setGridEl(el);
  }, []);

  // NOTE: this grid used to persist its layout server-side under the view key
  // "estimate_template_detail". That followed a user between devices, which the
  // hook's localStorage does not — but it was only introduced with this grid, so
  // no one has a saved layout to lose, and having ONE owner of column state
  // beats two stores disagreeing about the same table.

  const { data: statusCategory } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate_item.status"],
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  const { data: unitCategory } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate_item.unit"],
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  // ── Derive groups ──────────────────────────────────────────────────────────
  // A group's identity is its NAME, not a generated id. Lines link to their
  // group by `groupName`, and that is what the apply-to-estimate path reads —
  // so keeping name as the id means group metadata can be added without
  // re-pointing a single line, and an older template with no group rows at all
  // still renders.
  const lineItems = useMemo(() => items.filter((i) => !i.isGroup), [items]);
  const groups: EstimateGroup[] = useMemo(() => templateGroups(items), [items]);

  // A sub-line (an assembly's component) is drawn under its parent by the
  // shared row renderer, not as a row of the group — but its money still
  // counts toward the group (templateGroupTotals reads every line).
  const lineIds = useMemo(() => new Set(lineItems.map((i) => i.id)), [lineItems]);
  const isSubLine = useCallback((i: TemplateItem) => !!i.parentItemId && lineIds.has(i.parentItemId), [lineIds]);

  // "Search items": a line shows when it — or one of its components — matches.
  const searching = search.trim().length > 0;
  const shownGroups = useMemo(() => groupsWithMatches(items, search), [items, search]);
  const groupedItems = useMemo(() => {
    const top: Record<string, EstimateItem[]> = {};
    groups.forEach((g) => { top[g.id] = []; });
    const childMatch = new Set<string>();
    if (searching) for (const i of lineItems) if (isSubLine(i) && templateLineMatches(i, search)) childMatch.add(i.parentItemId!);
    lineItems
      .slice()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .forEach((i) => {
        if (isSubLine(i)) return;
        if (searching && !templateLineMatches(i, search) && !childMatch.has(i.id)) return;
        (top[i.groupName || UNGROUPED] ||= []).push(toEstimateItem(i));
      });
    return top;
  }, [groups, lineItems, isSubLine, search, searching]);
  const visibleGroups = useMemo(
    () => (shownGroups ? groups.filter((g) => shownGroups.has(g.id)) : groups),
    [groups, shownGroups],
  );

  const subItemsByParent = useMemo(() => {
    const map = new Map<string, EstimateItem[]>();
    lineItems
      .filter(isSubLine)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
      .forEach((i) => map.set(i.parentItemId!, [...(map.get(i.parentItemId!) ?? []), toEstimateItem(i)]));
    return map;
  }, [lineItems, isSubLine]);
  const [collapsedItems, setCollapsedItems] = useState<Set<string>>(new Set());

  // ── Pricing ────────────────────────────────────────────────────────────────
  const calculatePricingValues = useCallback((item: EstimateItem) => {
    const priced = computeEstimateItemPrice({
      unitCostExTax: item.unitCostExTax,
      quantity: item.quantity,
      markupPercent: item.markupPercent,
      taxRate: TAX_RATE,
      wastagePercent: (item as any).wastagePercent,
    } as any);
    return {
      unitCostIncTax: priced.unitCostIncTax,
      builderCost: priced.builderCost,
      builderCostIncTax: priced.builderCostIncTax,
      markupPercent: item.markupPercent,
      clientPriceExTax: priced.lineExTax,
      clientTax: priced.taxAmount,
      clientPriceIncTax: priced.lineIncTax,
    };
  }, []);

  // One roll-up in integer cents (shared/estimateMoney.ts) — the estimate
  // page's selector — so a group header, its Amount cell and the summary bar
  // can't disagree by a cent.
  const allLines = useMemo(() => templateEstimateLines(items), [items]);
  const groupTotalsMap = useMemo(() => templateGroupTotals(allLines, groups), [allLines, groups]);
  const money = useMemo(() => templateMoney(allLines), [allLines]);

  /** The units this template's own Field Settings list offers. */
  const templateUnitNames = useMemo(
    () => ((unitCategory?.options ?? []) as any[]).map((o) => o.name).filter(Boolean) as string[],
    [unitCategory],
  );

  // ── Writes ─────────────────────────────────────────────────────────────────
  /**
   * Bulk edit, through the same menu the estimate page uses.
   *
   * The checkboxes have rendered on this grid since it was written and nothing
   * consumed the selection — you could tick twenty rows and the page did
   * nothing, which reads as broken rather than missing.
   *
   * BulkEditDropdown hands back a patch in ESTIMATE-ITEM terms and
   * toTemplatePatch already knows how to land that on a template line, money
   * unit and all. So the only template-specific part is the group, which is a
   * NAME here rather than an id.
   */
  const applyBulk = useCallback(
    (itemIds: string[], data: Record<string, any>) => {
      const ids = new Set(itemIds);
      const patch = toTemplatePatch(data, costCodes);
      // groupId is not in toTemplatePatch — on a template it is a group NAME,
      // and "none" means ungrouped.
      const movesGroup = "groupId" in data;
      const groupName = data.groupId === UNGROUPED || data.groupId === "none" ? undefined : data.groupId;
      if (Object.keys(patch).length === 0 && !movesGroup) return;
      commit((current) => {
        let next = current.map((i) =>
          ids.has(i.id) && !i.isGroup
            ? {
                ...i,
                ...patch,
                ...(movesGroup ? { groupName } : {}),
                // Bulk-setting a cost unlinks too — the same rule as typing one.
                ...unlinkIfRepriced(i, patch, data),
                ...assemblyPatchRules(i, patch),
              }
            : i,
        );
        if ("quantity" in patch) {
          for (const i of next) if (ids.has(i.id) && i.assemblyId) next = rescaleTemplateAssembly(next, i.id);
        }
        return next;
      });
    },
    [commit, costCodes],
  );

  /**
   * The Group option's choices.
   *
   * BulkEditDropdown takes EstimateGroup rows because that is what a job
   * estimate has. A template's groups are names on its lines, so each is
   * presented as a pseudo-group whose id IS its name — which is exactly what
   * applyBulk then writes to groupName.
   */
  const templateGroupsForBulk = useMemo(
    () =>
      Array.from(
        new Set(
          items
            .filter((i) => !i.isGroup)
            .map((i) => i.groupName)
            .filter((n): n is string => !!n && n !== UNGROUPED),
        ),
      )
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ id: name, name }) as unknown as EstimateGroup),
    [items],
  );

  /**
   * Delete everything ticked: lines, and whole groups (with their subgroups and
   * lines), as the estimate page's bulk delete does. Confirmed first — it used
   * to go straight through.
   */
  const deleteSelected = useCallback(() => {
    const ids = selectedItems;
    const groupNames = selectedGroups;
    if (ids.size === 0 && groupNames.size === 0) return;
    commit((current) => {
      const parents = templateGroupParents(current);
      const doomedGroups = new Set<string>();
      groupNames.forEach((g) => {
        doomedGroups.add(g);
        templateDescendants(parents, g).forEach((d) => doomedGroups.add(d));
      });
      return current.filter((i) =>
        i.isGroup
          ? !doomedGroups.has(i.name || UNGROUPED)
          : !ids.has(i.id) && !doomedGroups.has(i.groupName || UNGROUPED),
      );
    });
    setSelectedItems(new Set());
    setSelectedGroups(new Set());
  }, [commit, selectedItems, selectedGroups]);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);

  const clearSelection = useCallback(() => {
    setSelectedItems(new Set());
    setSelectedGroups(new Set());
  }, []);

  const handleSelectAll = useCallback(() => {
    setSelectedItems((prev) =>
      prev.size === lineItems.length ? new Set() : new Set(lineItems.map((i) => i.id)),
    );
  }, [lineItems]);

  /**
   * Ticking a group ticks its lines, exactly as on the estimate page. It used to
   * record the group and nothing else, so no line was selected and the bulk
   * bar never appeared — ticking a group looked like it did nothing.
   */
  const handleToggleGroupSelection = useCallback(
    (groupName: string) => {
      const lineIds = lineItems.filter((i) => (i.groupName || UNGROUPED) === groupName).map((i) => i.id);
      const selecting = !selectedGroups.has(groupName);
      setSelectedGroups((prev) => {
        const next = new Set(prev);
        selecting ? next.add(groupName) : next.delete(groupName);
        return next;
      });
      setSelectedItems((prev) => {
        const next = new Set(prev);
        lineIds.forEach((id) => (selecting ? next.add(id) : next.delete(id)));
        return next;
      });
    },
    [lineItems, selectedGroups],
  );

  const patchItem = useCallback(
    (itemId: string, data: Record<string, any>): Promise<boolean> => {
      const patch = toTemplatePatch(data, costCodes);
      if (Object.keys(patch).length === 0) return Promise.resolve(true);
      return commit((current) => {
        const existing = current.find((i) => i.id === itemId);
        if (!existing) return current;
        const next = { ...patch, ...unlinkIfRepriced(existing, patch, data), ...assemblyPatchRules(existing, patch) };
        const updated = current.map((i) => (i.id === itemId ? { ...i, ...next } : i));
        // The assembly line's quantity moved, or a component was reset: bring
        // the components back into step.
        if (existing.assemblyId && ("quantity" in next || "assemblyInputs" in next)) return rescaleTemplateAssembly(updated, itemId);
        if (existing.parentItemId && next.assemblyQtyOverridden === false) {
          return rescaleTemplateAssembly(updated, existing.parentItemId);
        }
        return updated;
      });
    },
    [commit, costCodes],
  );

  /**
   * The shared cells call `updateItemMutation.mutate({ itemId, data })` with
   * estimate field names. A template saves by rewriting the whole blob, so this
   * stands in for the react-query mutation with the same call shape.
   */
  const updateItemMutation = useMemo(
    () => ({ mutate: ({ itemId, data }: { itemId: string; data: any }) => patchItem(itemId, data), isPending: false }),
    [patchItem],
  );

  const noopMutation = useMemo(() => ({ mutate: () => {}, isPending: false }), []);

  const handleCellEdit = useCallback((item: EstimateItem, field: string) => {
    // A cell's column name and the field it holds differ for markup; reading
    // item.markup found nothing, so the editor opened blank.
    // A take-off quantity opens as its formula: the 0 behind it means nothing.
    const formula = field === "quantity" ? (item as any).quantityFormula : null;
    const raw = formula || (item as any)[CELL_FIELD_SOURCE[field] ?? field];
    setEditingCell({ itemId: item.id, field });
    setActiveCell({ itemId: item.id, field });
    setEditingValue(raw == null ? "" : String(raw));
  }, []);

  const handleCellSave = useCallback(
    (item: EstimateItem, field: string) => {
      // Not a number → a formula over take-off items by name. Checked here so
      // a broken one is caught once, at the template, not on every estimate.
      const text = String(editingValue ?? "").trim();
      if (field === "quantity" && text && !isPlainNumber(text)) {
        const checked = checkTemplateFormula(text);
        if (!checked.ok) {
          toast({ title: "Can't read that quantity", description: checked.error, variant: "destructive" });
          return;
        }
        if (checked.formula !== ((item as any).quantityFormula ?? null)) {
          // The number is the take-off's, once there is one. Until then 0 —
          // never a guess that could reach a quote.
          patchItem(item.id, { quantity: 0, quantityFormula: checked.formula });
        }
        setEditingCell(null);
        setEditingValue("");
        gridRef.current?.focus();
        return;
      }
      patchItem(item.id, { [field]: editingValue });
      setEditingCell(null);
      setEditingValue("");
      gridRef.current?.focus();
    },
    [editingValue, patchItem, toast],
  );

  const handleCellCancel = useCallback(() => {
    setEditingCell(null);
    setEditingValue("");
    gridRef.current?.focus();
  }, []);

  // The template grid has no type-to-open path yet, so every editor here opens
  // on a value the user means to replace.
  const handleEditorFocus = useCallback(
    (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => e.target.select(),
    [],
  );

  const handleCellKeyDown = useCallback(
    (e: React.KeyboardEvent, item: EstimateItem, field: string) => {
      if (e.key === "Enter") { e.preventDefault(); handleCellSave(item, field); }
      else if (e.key === "Escape") { e.preventDefault(); handleCellCancel(); }
    },
    [handleCellSave, handleCellCancel],
  );

  const handleToggleSelection = useCallback((id: string) => {
    setSelectedItems((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }, []);

  /**
   * The list with a real row for every group, in the order they show.
   *
   * A group that only exists as a name on its lines has nowhere to keep
   * anything (collapsed, a description, a parent). Giving it a row used to
   * APPEND one, and since group rows are read before name-only groups, that
   * quietly moved the group up the page. Laying the rows out in place keeps
   * every group where it was.
   */
  const withGroupRows = (current: TemplateItem[]) => {
    const { parentOf, orderOf } = currentTree(current);
    return layoutTemplateGroups(current, parentOf, orderOf);
  };

  const setGroupCollapsed = useCallback(
    (groupName: string, collapsed: boolean) => {
      commit((current) => {
        const rows = withGroupRows(current);
        // General gets no row of its own until it has something to remember.
        if (!rows.some((i) => i.isGroup && (i.name || UNGROUPED) === groupName)) {
          // After the other group rows: a group with no row reads after all of
          // them, so this keeps General exactly where it was on screen.
          const groupRows = rows.filter((i) => i.isGroup);
          return [
            ...groupRows,
            { id: crypto.randomUUID(), name: groupName, isGroup: true, isCollapsed: collapsed, sortOrder: groupRows.length } as TemplateItem,
            ...rows.filter((i) => !i.isGroup),
          ];
        }
        return rows.map((i) =>
          i.isGroup && (i.name || UNGROUPED) === groupName ? { ...i, isCollapsed: collapsed } : i,
        );
      });
    },
    [commit],
  );

  /**
   * Edit a group's name, description and default cost code (the template's
   * "Edit Group" used to be a no-op).
   *
   * Upserts the group row the way setGroupCollapsed does. Lines link to their
   * group by NAME, so a rename re-points every line in the group too — otherwise
   * they would silently fall out of it into a new name-only group.
   */
  const updateGroup = useCallback(
    (groupName: string, next: { name: string; description: string; costCodeId?: string }): boolean => {
      const items = withGroupRows(latest());
      const newName = next.name.trim() || groupName;
      // A group IS its name — lines and subgroups find it that way — so two
      // groups can't share one. Renaming onto an existing name would merge
      // them silently, which is not what anyone renaming means.
      if (newName !== groupName && templateGroupOrder(items).includes(newName)) {
        toast({
          title: "That name is taken",
          description: `This template already has a group called "${newName}". Group names need to be different, including subgroups.`,
          variant: "destructive",
        });
        return false;
      }
      // ">" separates a group from its subgroup in the Excel sheet and when the
      // template is applied ("Kitchen > Joinery"), so a name containing it
      // would come apart into two groups.
      if (newName !== groupName && newName.includes(">")) {
        toast({
          title: "Use a name without \">\"",
          description: "\">\" separates a group from its subgroup (Kitchen > Joinery), so it can't be part of a name.",
          variant: "destructive",
        });
        return false;
      }
      const cc = costCodes.find((c) => c.id === next.costCodeId);
      const groupFields = {
        name: newName,
        description: next.description || undefined,
        costCodeId: next.costCodeId || undefined,
        costCodeTitle: cc ? `${cc.code} - ${cc.title}` : undefined,
      };
      const renamed = newName !== groupName;
      let found = false;
      const updated = items.map((i) => {
        if (i.isGroup && (i.name || UNGROUPED) === groupName) {
          found = true;
          return { ...i, ...groupFields };
        }
        if (renamed && !i.isGroup && (i.groupName || UNGROUPED) === groupName) {
          return { ...i, groupName: newName === UNGROUPED ? undefined : newName };
        }
        // Subgroups point at their parent by name too.
        if (renamed && i.isGroup && i.parentGroupName === groupName) {
          return { ...i, parentGroupName: newName };
        }
        return i;
      });
      commit(() =>
        found
          ? updated
          : [...updated, { id: crypto.randomUUID(), isGroup: true, sortOrder: items.length, ...groupFields } as TemplateItem],
      );
      return true;
    },
    [commit, costCodes, toast],
  );

  // ── Edit Group dialog ──────────────────────────────────────────────────────
  // `groupName` is the name the group had when opened, which is its identity.
  const [editingGroup, setEditingGroup] = useState<
    { groupName: string; name: string; description: string; costCodeId: string } | null
  >(null);

  const openGroupEditor = useCallback(
    (groupName: string) => {
      const row = items.find((i) => i.isGroup && (i.name || UNGROUPED) === groupName);
      setEditingGroup({
        groupName,
        name: groupName === UNGROUPED ? "General" : groupName,
        description: row?.description ?? "",
        costCodeId: row?.costCodeId ?? "",
      });
    },
    [items],
  );

  // Round 6 §4: the Description cell saves straight from its own editor.
  const saveGroupDescription = useCallback(
    (groupName: string, html: string) => {
      const row = items.find((i) => i.isGroup && (i.name || UNGROUPED) === groupName);
      if ((row?.description ?? "") === html) return;
      updateGroup(groupName, { name: groupName, description: html, costCodeId: row?.costCodeId || undefined });
    },
    [items, updateGroup],
  );

  const groupEditorIsDirty = () => {
    if (!editingGroup) return false;
    const row = items.find((i) => i.isGroup && (i.name || UNGROUPED) === editingGroup.groupName);
    const originalName = editingGroup.groupName === UNGROUPED ? "General" : editingGroup.groupName;
    return (
      editingGroup.name !== originalName ||
      editingGroup.description !== (row?.description ?? "") ||
      editingGroup.costCodeId !== (row?.costCodeId ?? "")
    );
  };

  const saveGroupEditor = () => {
    if (!editingGroup) return;
    if (groupEditorIsDirty()) {
      const { groupName, name, description, costCodeId } = editingGroup;
      // "General" is the display name of the ungrouped bucket, not a real name.
      const keepUngrouped = groupName === UNGROUPED && name.trim() === "General";
      const ok = updateGroup(groupName, {
        name: keepUngrouped ? UNGROUPED : name,
        description,
        costCodeId: costCodeId || undefined,
      });
      if (!ok) return; // keep the dialog open so the name can be changed
    }
    setEditingGroup(null);
  };

  // ── Description dialog ─────────────────────────────────────────────────────
  // The shared Description cell only sets editingCell; the estimate page owns
  // the dialog that then opens. This grid never had one, so clicking a
  // template line's description did nothing and the column could never be
  // filled in.
  const editingDescriptionItem =
    editingCell?.field === "description" ? items.find((i) => i.id === editingCell.itemId) : undefined;

  const saveDescription = () => {
    if (!editingDescriptionItem) return;
    patchItem(editingDescriptionItem.id, { description: editingValue });
    setEditingCell(null);
    setEditingValue("");
  };

  const descriptionDialogDismiss = useCommitOnDismiss({
    isDirty: () =>
      !!editingDescriptionItem && (editingValue ?? "") !== (editingDescriptionItem.description ?? ""),
    commit: saveDescription,
    discard: () => {
      setEditingCell(null);
      setEditingValue("");
    },
  });

  const groupEditorDismiss = useCommitOnDismiss({
    isDirty: groupEditorIsDirty,
    commit: saveGroupEditor,
    discard: () => setEditingGroup(null),
  });

  const openNameEditor = (itemId: string) => {
    setEditingCell({ itemId, field: "name" });
    setActiveCell({ itemId, field: "name" });
    setEditingValue("");
  };

  // The page's Add Item hands its new line over here to open.
  useEffect(() => {
    if (!editLineId) return;
    const line = items.find((i) => i.id === editLineId);
    if (!line) return; // not drawn yet
    // Add Item puts the line in the last group, which may be collapsed — open
    // it, or the editor would be hidden inside it.
    const group = groups.find((g) => g.id === (line.groupName || UNGROUPED));
    if ((group as any)?.isCollapsed) setGroupCollapsed(group!.id, false);
    openNameEditor(editLineId);
    onEditLineOpened?.();
  }, [editLineId, items, groups, setGroupCollapsed, onEditLineOpened]);

  /**
   * Add Line: a blank line in the group, with its name open for typing — as on
   * the estimate, where typing a name searches the price list and picking one
   * fills the line. It used to add the blank line and stop, so there was no
   * search to see until you found the empty row and clicked into it.
   */
  const addItemToGroup = useCallback(
    (groupName: string) => {
      const line = newTemplateLine(latest(), groupName);
      commit((current) => [...current, line]);
      openNameEditor(line.id);
    },
    [commit],
  );

  /**
   * Delete a group with everything in it — its lines AND its subgroups, at any
   * depth. Leaving subgroups behind would orphan them at the top level, which
   * is the opposite of what deleting a section you've finished with means.
   */
  const deleteGroup = useCallback(
    (groupName: string) => {
      commit((current) => {
        const doomed = templateDescendants(templateGroupParents(current), groupName);
        doomed.add(groupName);
        return current.filter((i) =>
          i.isGroup ? !doomed.has(i.name || UNGROUPED) : !doomed.has(i.groupName || UNGROUPED),
        );
      });
    },
    [commit],
  );

  /**
   * Deleting a group asks first, saying what goes with it. It used to delete
   * on the click; with subgroups, one click can now take a whole section.
   */
  const [groupToDelete, setGroupToDelete] = useState<string | null>(null);
  const groupDeleteSummary = useMemo(() => {
    if (!groupToDelete) return null;
    const parents = templateGroupParents(items);
    const inside = templateDescendants(parents, groupToDelete);
    const all = new Set(inside);
    all.add(groupToDelete);
    const lines = items.filter((i) => !i.isGroup && all.has(i.groupName || UNGROUPED)).length;
    return { subgroups: inside.size, lines };
  }, [groupToDelete, items]);

  /**
   * Add Subgroup (from the group's menu). Was a no-op on templates. The new
   * subgroup goes last inside its parent with a unique name, and the Edit
   * Group dialog opens straight away to name it.
   */
  const addSubgroup = useCallback(
    (parentName: string) => {
      if (parentName === UNGROUPED) {
        toast({ title: "Name this group first", description: "General holds ungrouped lines and can't contain subgroups." });
        return;
      }
      const existing = new Set(templateGroupOrder(latest()));
      let name = "New Subgroup";
      for (let n = 2; existing.has(name); n++) name = `New Subgroup ${n}`;
      commit((current) => {
        const rows = withGroupRows(current);
        const { parentOf, orderOf } = currentTree(rows);
        const withChild = [
          ...rows,
          { id: crypto.randomUUID(), name, isGroup: true, isCollapsed: false, parentGroupName: parentName, sortOrder: rows.length } as TemplateItem,
        ];
        parentOf.set(name, parentName);
        orderOf.set(name, Number.MAX_SAFE_INTEGER); // last among its siblings
        return layoutTemplateGroups(withChild, parentOf, orderOf);
      });
      setEditingGroup({ groupName: name, name, description: "", costCodeId: "" });
    },
    [commit, toast],
  );

  // ── Group drag: nest, un-nest, reorder ──────────────────────────────────────
  // The same gesture and the same rules as the estimate page (#315), through
  // the same pure planner: the middle band of a group header drops the group
  // INSIDE it (last child); the top/bottom edges drop it beside it, which is
  // how groups reorder and how a subgroup is pulled back out.
  const applyGroupMoves = useCallback(
    (moves: GroupMove[]) => {
      commit((current) => {
        const rows = withGroupRows(current);
        const { parentOf, orderOf } = currentTree(rows);
        // planGroupDrop orders are per parent; currentTree's are global. Only
        // relative order among siblings is read, so a moved level is
        // re-sequenced on its own scale, after everything already there.
        const base = rows.length + 1;
        for (const m of moves) {
          orderOf.set(m.id, base + m.order);
          if ("parentGroupId" in m) parentOf.set(m.id, m.parentGroupId ?? null);
        }
        return layoutTemplateGroups(rows, parentOf, orderOf);
      });
    },
    [commit],
  );

  // Pragmatic drag and drop, shared with the estimate page (useEstimateTreeDnd):
  // the same hitboxes, drop line, pill and auto-scroll. What a drop DOES is
  // this grid's own — template rows are a flat list keyed by group name.
  const tplReadRef = useRef<() => any>(() => null);
  tplReadRef.current = () => ({
    groups: groups.map((g) => ({
      id: g.id, parentGroupId: (g as any).parentGroupId ?? null, isCollapsed: !!g.isCollapsed, name: g.name, position: null,
    })),
    lines: lineItems.map((l) => ({
      id: l.id, groupId: l.groupName || UNGROUPED, parentItemId: isSubLine(l) ? l.parentItemId : null, name: l.name, position: null,
    })),
    selectedItems, selectedGroups, collapsedItems, outline: new Map<string, string>(),
  });
  const treeDnd = useEstimateTreeDnd({
    scrollEl: gridEl,
    enabled: true,
    read: () => tplReadRef.current(),
    canDrop: (subjects, target, edge) => {
      if (subjects[0].type === "line") {
        // An assembly's component stays in its assembly: it can only be
        // dropped among that assembly's other components.
        const parentOf = (id: string) => {
          const l = lineItems.find((x) => x.id === id);
          return l && isSubLine(l) ? l.parentItemId ?? null : null;
        };
        const from = parentOf(subjects[0].id);
        if (!from) return true;
        return target.type === "line" && parentOf(target.id) === from;
      }
      const dragged = subjects[0].id;
      // General is the bucket for ungrouped lines: it can't hold subgroups
      // and can't go inside another group.
      if (edge === "inside" && (dragged === UNGROUPED || target.id === UNGROUPED)) return false;
      const moves = planGroupDrop(groups as any, dragged, target.id, edge);
      return moves.length > 0 && !moves.some((m) => m.id === UNGROUPED && m.parentGroupId);
    },
    describe: (subjects) => {
      const first = subjects[0];
      if (!first) return { title: "" };
      if (first.type === "group") return { title: groups.find((g) => g.id === first.id)?.name || "Group" };
      return { title: lineItems.find((l) => l.id === first.id)?.name || "Line", count: subjects.length };
    },
    onDrop: (subjects, target, edge) => {
      if (subjects[0]?.type === "group") {
        if (!target) return;
        const moves = planGroupDrop(groups as any, subjects[0].id, target.id, edge);
        if (moves.some((m) => m.id === UNGROUPED && m.parentGroupId)) return;
        if (moves.length > 0) applyGroupMoves(moves);
        return;
      }
      // withGroupRows first: on a template with no group rows yet, group
      // order is read from where lines sit, so moving the first line used to
      // drag its whole group to the top. Group rows pin every group in place.
      commit((current) => {
        let rows = withGroupRows(current);
        let t: { id: string; position: "above" | "below" | "inside" } =
          !target ? { id: `group-${UNGROUPED}`, position: "below" }
          : target.type === "group" ? { id: `group-${target.id}`, position: "below" }
          : { id: target.id, position: edge };
        for (const sub of subjects) {
          rows = moveTemplateLine(rows, sub.id, t);
          t = { id: sub.id, position: "below" };
        }
        return rows;
      });
    },
    onOpenGroup: (id) => setGroupCollapsed(id, false),
  });

  // ── Layout ─────────────────────────────────────────────────────────────────
  // The live sheet's floating-card layout: Item stretches, money never
  // narrower than a $1M figure; below tableWidth header and cards scroll
  // sideways together.
  const { visibleCols, gridTemplate, tableWidth } = floatingGridLayout(columns);

  /* Lines are drawn and measured on the job, so the right list here is what
     the company's take-off TEMPLATES measure: one entry per item name, grouped
     by the category it sits in. Loading both templates onto a job is what makes
     the names meet. */
  const { data: takeoffTemplates = [] } = useQuery<TakeoffTemplate[]>({
    queryKey: ["/api/takeoff-templates"],
  });
  const takeoffItems = useMemo(() => templateTakeoffItems(takeoffTemplates), [takeoffTemplates]);
  const quantityPreview = useCallback((text: string): { text: string; error?: string; label?: string } => {
    const trimmed = (text ?? "").trim();
    if (!trimmed || isPlainNumber(trimmed)) return { text: "" };
    const lastOpen = trimmed.lastIndexOf("{");
    if (lastOpen >= 0 && !trimmed.slice(lastOpen).includes("}")) return { text: "" };
    const checked = checkTemplateFormula(trimmed);
    if (!checked.ok) return { text: "", error: checked.error };
    const known = new Set(takeoffItems.measurements.map((m) => normaliseTakeoffName(m.name)));
    const unknown = checked.names.filter((n) => !known.has(normaliseTakeoffName(n)));
    return unknown.length
      ? { text: "", label: "from take-off · not in a template" }
      : { text: "", label: "from take-off" };
  }, [takeoffItems]);
  const takeoffCtx = useMemo(
    () => ({
      ...takeoffItems,
      names: new Map<string, string>(),
      preview: quantityPreview,
      onPick: () => {},
      mode: "template" as const,
    }),
    [takeoffItems, quantityPreview],
  );

  /**
   * An assembly was picked in a line's name cell: that line becomes the
   * assembly line and its components drop in under it. The price list is read
   * first so a component keeps its catalogue link only while its cost still
   * matches — the same rule the estimate applies on insert.
   */
  const selectAssembly = useCallback(
    async (lineId: string, assembly: AssemblyWithComponents) => {
      setEditingCell(null);
      setEditingValue("");
      const linked = Array.from(
        new Set(assembly.components.map((c) => c.priceListItemId).filter((x): x is string => !!x)),
      );
      let catalogueCents = new Map<string, number>();
      if (linked.length > 0) {
        try {
          const res = await fetch(`/api/price-list/items/by-ids?ids=${encodeURIComponent(linked.join(","))}`, {
            credentials: "include",
          });
          const rows: Array<{ id: string; costPrice: number; gstInclusive?: boolean }> = res.ok ? await res.json() : [];
          catalogueCents = new Map(rows.map((r) => [r.id, catalogueExGstCents(r)] as const));
        } catch {
          // No catalogue answer: components drop in unlinked, at the assembly's
          // own cost. Never a price we didn't read.
        }
      }
      let added = 0;
      commit((current) => {
        const line = current.find((i) => i.id === lineId);
        if (!line || line.isGroup || line.parentItemId || line.assemblyId) return current;
        if (current.some((i) => i.parentItemId === lineId)) return current;
        const { linePatch, components } = buildTemplateAssembly(line, assembly, {
          costCodes,
          catalogueCents,
          nextSortOrder: current.length,
        });
        added = components.length;
        return [...current.map((i) => (i.id === lineId ? { ...i, ...linePatch } : i)), ...(components as TemplateItem[])];
      });
      toast({
        title: `${assembly.name} added`,
        description: `${added} component${added === 1 ? "" : "s"} under this line, hidden from the client. Change its quantity and they rescale.`,
      });
    },
    [commit, costCodes, toast],
  );

  // ── Side panel (the live sheet's EstimateLinePanel) ─────────────────────────
  const [panelLineId, setPanelLineId] = useState<string | null>(null);
  // A click away just closed the panel for this line: the same click landing
  // on that line's name mustn't open it again.
  const panelClosedByClickRef = useRef<{ id: string; at: number } | null>(null);
  const openLinePanel = useCallback((id: string) => {
    const closed = panelClosedByClickRef.current;
    if (closed && closed.id === id && Date.now() - closed.at < 800) { panelClosedByClickRef.current = null; return; }
    setPanelLineId(id);
  }, []);
  const panelRow = panelLineId ? lineItems.find((i) => i.id === panelLineId) ?? null : null;
  // The line was deleted (here, by bulk delete, or a group delete): close it.
  useEffect(() => { if (panelLineId && !panelRow) setPanelLineId(null); }, [panelLineId, panelRow]);
  const panelGroupOptions = useMemo(
    () => groupOptionTree(groups.filter((g) => g.id !== UNGROUPED) as any),
    [groups],
  );
  /** Move a line (with its components) to the end of another group. */
  const moveLineToGroup = useCallback(
    (lineId: string, groupName: string | null) =>
      commit((current) => {
        const target = groupName && groupName !== UNGROUPED ? groupName : undefined;
        const maxOrder = current.reduce((m, i) => Math.max(m, i.sortOrder ?? 0), 0);
        // Components follow their assembly line (normaliseTemplateSubLines).
        return current.map((i) => (i.id === lineId ? { ...i, groupName: target, sortOrder: maxOrder + 1 } : i));
      }),
    [commit],
  );

  // ── "+ Add line" (AddLineRow resting, as on the estimate) ───────────────────
  /**
   * One line from the row. Shown at once (the optimistic blob), so the row is
   * ready for the next name straight away; the save queue keeps it if the
   * PATCH fails, and says so.
   */
  const addLineFromRow = useCallback(
    async (groupName: string, fields: AddLineFields) => {
      void commit((current) => [...current, templateLineFromAddRow(current, groupName, fields, costCodes)]);
    },
    [commit, costCodes],
  );
  /** A block pasted on the row: one line per row, as on the estimate. */
  const pasteLinesInto = useCallback(
    (groupName: string, text: string): boolean => {
      const parsed = parsePastedLines(text);
      if (parsed.lines.length === 0) return false;
      void commit((current) => {
        const next = [...current];
        for (const l of parsed.lines) {
          const line = templateLineFromAddRow(next, groupName, { name: l.name, quantity: l.quantity, unit: l.unit, unitCostExTax: l.rate }, costCodes);
          next.push(l.markupPercent != null ? { ...line, markup: l.markupPercent } : line);
        }
        return next;
      });
      const where = groupName === UNGROUPED ? "General" : groupName;
      toast({
        title: `Pasted ${parsed.lines.length} line${parsed.lines.length === 1 ? "" : "s"} into ${where}`,
        description: [
          parsed.skippedHeader ? "Skipped the titles row." : "",
          parsed.truncated ? `Only the first ${parsed.lines.length} rows were added.` : "",
        ].filter(Boolean).join(" ") || "Columns read as name · qty · unit · rate · markup.",
      });
      return true;
    },
    [commit, costCodes, toast],
  );

  const ctx: EstimateGridCtx = {
    editingCell, activeCell, editingValue, setEditingValue, setEditingCell, setActiveCell,
    handleCellEdit, handleCellSave, handleCellCancel, handleCellKeyDown, handleEditorFocus,
    handlePriceListSelect: (item, picked) => {
      setEditingCell(null);
      setEditingValue("");
      // priceListItemToLineFields is the SHARED helper the estimate page uses,
      // so a template line gets the same treatment: cost ex GST, the cost code
      // for provenance, and the unit only when this grid's own unit list has
      // it. toTemplatePatch then lands all of that in template terms.
      patchItem(item.id, priceListItemToLineFields(picked, { allowedUnits: templateUnitNames }));
      toast(priceListSelectToast(picked));
    },
    handleAssemblySelect: (item, assembly) => { void selectAssembly(item.id, assembly); },
    estimate: { isLocked: false, taxRate: TAX_RATE, projectMarkupPercent: null },
    columns,
    costCodes,
    costCategories,
    priceListItemMap,
    poLinkMap: new Map(),
    selectionByEstimateItemId: new Map(),
    estimateItemStatusCategory: statusCategory,
    estimateItemUnitCategory: unitCategory,
    calculatePricingValues,
    formatCurrency,
    // An assembly's components, drawn under it. One level, as on the estimate.
    getSubItems: (id: string) => subItemsByParent.get(id) ?? [],
    driftByItem,
    onOpenDrift: (id: string) => { setDriftFocus(id); setDriftOpen(true); },
    getItem: (id: string) => {
      const t = lineItems.find((i) => i.id === id);
      return t ? toEstimateItem(t) : undefined;
    },
    selectedItems,
    subItemsDraggable: true,
    handleToggleSelection,
    collapsedItems,
    handleToggleItemCollapse: (id: string) =>
      setCollapsedItems((prev) => {
        const next = new Set(prev);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
      }),
    updateItemMutation,
    createSelectionFromItemMutation: noopMutation,
    handleDuplicateItem: (id: string) => {
      commit((current) => {
        const src = current.find((i) => i.id === id);
        if (!src) return current;
        // An assembly line brings its components, re-pointed at the copy.
        const copyId = crypto.randomUUID();
        const kids = current
          .filter((i) => i.parentItemId === id)
          .map((k, n) => ({ ...k, id: crypto.randomUUID(), parentItemId: copyId, sortOrder: current.length + 1 + n }));
        return [...current, { ...src, id: copyId, sortOrder: current.length }, ...kids];
      });
    },
    handleCopyItem: () => {},
    form: { reset: () => {} },
    // A single click on the Item name opens the side panel, as on the estimate.
    openLinePanel,
    setIsAddItemOpen: () => {},
    setItemToDelete: (id: string | null) => { if (id) onRequestDelete(id); },
    setIsDeleteDialogOpen: () => {},
    setLocation: () => {},
    // Was `() => {}`, so every message the shared cells raised — a price-list
    // confirmation, a unit that could not come across, a failed save — went
    // nowhere. The grid looked silent when it was actually trying to speak.
    toast,
    takeoff: takeoffCtx,
  };

  const renderItemRow = useCallback(
    (item: EstimateItem, groupContext?: any, gt?: string, vc?: ColumnConfig[], rowIndex?: number) =>
      renderEstimateItemWithSubItems(ctx, item, groupContext, gt, vc, rowIndex ?? 0),
    [ctx],
  );

  // Off-screen rows build as they near the view, as on the estimate.
  const gridScrollWatcher = useGridScrollWatcher(gridEl);

  // While searching, a collapsed group opens so its matches show.
  const cardGroups = useMemo(
    () => (searching ? visibleGroups.map((g) => ({ ...g, isCollapsed: false }) as EstimateGroup) : visibleGroups),
    [visibleGroups, searching],
  );

  const toolbarControls = (
    <>
      {driftCount > 0 && (
        <button
          className="h-6 px-2 text-xs border rounded-md flex items-center gap-1 bg-amber-light text-foreground border-amber/40 hover-elevate"
          onClick={() => { setDriftFocus(null); setDriftOpen(true); }}
          title="Prices or assemblies in the Library have changed since these lines were priced"
          data-testid="button-drift-review"
        >
          <RefreshCw className="h-3 w-3 text-amber" />
          {driftCount} update{driftCount === 1 ? "" : "s"}
        </button>
      )}
      <EstimateColumnsPicker variant="pricing" columns={columns} onChange={setColumns} />
    </>
  );

  const panelPriceListItem = panelRow?.priceListItemId ? priceListItemMap.get(panelRow.priceListItemId) : undefined;
  const panelCode = panelRow?.costCodeId ? costCodes.find((c) => c.id === panelRow.costCodeId) : undefined;

  return (
    <div className="flex-1 min-h-0 flex flex-col" data-testid="template-items-sheet">
      {toolbarSlot ? createPortal(toolbarControls, toolbarSlot) : (
        <div className="flex items-center justify-end gap-2 px-2 py-1 border-b border-[#E9E9E7] dark:border-[#36332F]">{toolbarControls}</div>
      )}
      <DriftReviewDialog
        open={driftOpen}
        onOpenChange={setDriftOpen}
        prices={drift.prices}
        assemblies={drift.assemblies}
        focusItemId={driftFocus}
        onApply={(choice) => {
          void commit((current) => applyTemplateDrift(current, choice, drift, assemblyById, catalogueCentsMap, costCodes));
          setDriftOpen(false);
          toast({ title: "Template updated" });
        }}
      />

      <div className="flex flex-1 min-h-0">
        <div
          ref={setGridRefs}
          tabIndex={-1}
          className="flex-1 min-w-0 overflow-auto min-h-0 dt-autohide-scrollbar focus:outline-none bg-[#F9F6F1] dark:bg-[#1C1A19]"
          data-testid="template-items-grid-scroll"
        >
          <GridScrollRootContext.Provider value={gridScrollWatcher}>
            <div className="px-3">
              <div style={{ minWidth: `${tableWidth}px` }}>
                {/* The estimate page's own heading row, floating variant. */}
                <EstimateGridHeader
                  variant="floating"
                  visibleCols={visibleCols}
                  gridTemplate={gridTemplate}
                  tableWidth={tableWidth}
                  allSelected={selectedItems.size > 0 && selectedItems.size === lineItems.length}
                  onSelectAll={handleSelectAll}
                  onResizeStart={(id, e) => startResize(id, e, columns.find((c) => c.id === id)?.widthPx ?? 100)}
                  resizingColumn={resizingColumn}
                />

                {/* Group style E: the live sheet's floating cards. */}
                <div className="space-y-2 py-2 estimate-floating">
                  {cardGroups.filter((g) => !(g as any).parentGroupId).map((group, idx) => (
                    <EstimateGroupCard
                      key={group.id}
                      floating
                      // A template has no workflow and no group-level proposal switch.
                      hideGroupStatus
                      hideGroupProposalEye
                      group={group}
                      groupedItems={groupedItems}
                      columns={columns}
                      tableWidth={tableWidth}
                      gridTemplate={gridTemplate}
                      visibleCols={visibleCols}
                      groupIndex={idx}
                      nestingLevel={0}
                      handleToggleGroupCollapse={(id, current) => setGroupCollapsed(id, !current)}
                      renderItemRow={renderItemRow}
                      onDeleteGroup={setGroupToDelete}
                      onEditGroup={openGroupEditor}
                      onSaveGroupDescription={saveGroupDescription}
                      onDuplicateGroup={() => {}}
                      onCopyGroup={() => {}}
                      onAddSubgroup={addSubgroup}
                      subgroups={cardGroups.filter((g) => !!(g as any).parentGroupId)}
                      allGroups={groups}
                      onAddItemToGroup={addItemToGroup}
                      // The live sheet's "+ Add line": rests as the shared prompt,
                      // opens into the typed row. Not while searching — a new
                      // line that doesn't match would vanish as it's added.
                      hideAddLines={searching}
                      renderAddLineRow={(groupId, rowTemplate, rowCols) => (
                        <AddLineRow
                          key={`add-${groupId}`}
                          groupId={groupId}
                          gridTemplate={rowTemplate}
                          tableWidth={tableWidth}
                          fluid
                          visibleCols={rowCols}
                          units={templateUnitNames}
                          onCreate={addLineFromRow}
                          onPasteLines={pasteLinesInto}
                          onFocusRow={() => setActiveCell(null)}
                          resting
                        />
                      )}
                      isLocked={false}
                      selectedItems={selectedItems}
                      selectedGroups={selectedGroups}
                      onToggleGroupSelection={handleToggleGroupSelection}
                      groupTotals={groupTotalsMap[group.id]}
                      groupTotalsMap={groupTotalsMap}
                      formatCurrency={formatCurrency}
                      costCodes={costCodes}
                      costCategories={costCategories}
                      onCreateFrom={() => {}}
                    />
                  ))}
                  {searching && cardGroups.length === 0 && (
                    <p className="py-10 text-center text-[13px] text-[#6B6561] dark:text-[#A39E98]" data-testid="text-template-search-empty">
                      No lines match “{search.trim()}”.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </GridScrollRootContext.Provider>
          <TreeDropOverlay store={treeDnd.store} />
        </div>

        {/* The live sheet's side panel on the selected line. Saves through the
            same queue as the grid; it says "Saved" only once the server has it. */}
        {panelRow && (
          <EstimateLinePanel
            line={templateLineToPanelLine(panelRow) as any}
            lines={allLines as any}
            groupName={panelRow.groupName && panelRow.groupName !== UNGROUPED ? panelRow.groupName : null}
            taxRate={TAX_RATE}
            locked={false}
            costCodeLabel={panelCode ? `${panelCode.code} - ${panelCode.title}` : panelRow.costCodeTitle ?? null}
            supplierName={null}
            priceSource={{
              listName: panelPriceListItem?.listName ?? null,
              found: !!panelPriceListItem,
              drifted: drift.prices.some((p) => p.itemId === panelRow.id),
            }}
            links={[]}
            lastEdit={null}
            groupOptions={panelGroupOptions}
            statusOptions={[]}
            omitFields={["supplier", "links", "notes", "status", "trackLabourHours", "requestForQuote", "isSelection", "attachment"]}
            typeOptions={TEMPLATE_LINE_TYPE_OPTIONS}
            onSave={(data) => patchItem(panelRow.id, data)}
            onMoveToGroup={(groupId) => { void moveLineToGroup(panelRow.id, groupId); }}
            onCostCode={(costCode) => { void patchItem(panelRow.id, { costCode: costCode ?? "" }); }}
            onReviewDrift={() => { setDriftFocus(panelRow.id); setDriftOpen(true); }}
            onBlocked={(reason) => toast({ title: "Can't change that", description: reason })}
            onClose={() => { setPanelLineId(null); setActiveCell(null); gridRef.current?.focus(); }}
            onClickAway={() => { panelClosedByClickRef.current = { id: panelRow.id, at: Date.now() }; setPanelLineId(null); }}
          />
        )}
      </div>

      {/* The live sheet's dark summary bar. A template has no builder margin
          (that's the estimate's), so it reads Cost + Line markup = Subtotal
          ex GST + GST = Total, from the same pricing helpers. */}
      <EstimateSummaryBar money={money} />

      {/* The estimate page's selection pill. */}
      <EstimateSelectionBar
        itemCount={selectedItems.size}
        groupCount={selectedGroups.size}
        onClear={clearSelection}
        onDelete={() => setIsBulkDeleteOpen(true)}
      >
        {selectedItems.size > 0 && (
          <BulkEditDropdown
            // No estimate behind a template, so the route is never used —
            // onApply takes over. The id is still required by the props.
            estimateId=""
            selectedItemIds={Array.from(selectedItems)}
            groups={templateGroupsForBulk}
            unitOptions={(unitCategory?.options as any) || []}
            statusOptions={[]}
            taxRate={TAX_RATE}
            // A template has no per-line workflow and no tax of its own:
            // it is cost data that gets priced when it is used. The last
            // three are flags a template line has nowhere to keep, so the
            // menu offered them and applying one quietly did nothing.
            omitFields={["status", "unitCostIncTax", "trackLabourHours", "requestForQuote", "isSelection"]}
            onApply={applyBulk}
            onComplete={clearSelection}
          />
        )}
      </EstimateSelectionBar>

      <Dialog open={isBulkDeleteOpen} onOpenChange={setIsBulkDeleteOpen}>
        <DialogContent className="max-w-md rounded-xl">
          <DialogHeader>
            <DialogTitle>Delete {selectedGroups.size > 0 ? "groups and lines" : "lines"}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This removes
            {selectedItems.size > 0 && ` ${selectedItems.size} line${selectedItems.size !== 1 ? "s" : ""}`}
            {selectedItems.size > 0 && selectedGroups.size > 0 && " and"}
            {selectedGroups.size > 0 &&
              ` ${selectedGroups.size} group${selectedGroups.size !== 1 ? "s" : ""} (with everything in ${selectedGroups.size !== 1 ? "them" : "it"})`}{" "}
            from this template.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsBulkDeleteOpen(false)} data-testid="button-cancel-bulk-delete">
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                deleteSelected();
                setIsBulkDeleteOpen(false);
              }}
              data-testid="button-confirm-bulk-delete"
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete group — confirm, with what goes with it. */}
      <Dialog open={!!groupToDelete} onOpenChange={(open) => { if (!open) setGroupToDelete(null); }}>
        <DialogContent className="max-w-md rounded-xl">
          <DialogHeader>
            <DialogTitle>
              Delete {groupToDelete === UNGROUPED ? "General" : `"${groupToDelete}"`}?
            </DialogTitle>
          </DialogHeader>
          {groupDeleteSummary && (
            <p className="text-sm text-muted-foreground" data-testid="text-template-group-delete-summary">
              This removes {groupDeleteSummary.lines} line{groupDeleteSummary.lines === 1 ? "" : "s"}
              {groupDeleteSummary.subgroups > 0
                ? ` and ${groupDeleteSummary.subgroups} subgroup${groupDeleteSummary.subgroups === 1 ? "" : "s"}`
                : ""}{" "}
              from this template.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupToDelete(null)} data-testid="button-cancel-template-group-delete">
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (groupToDelete) deleteGroup(groupToDelete);
                setGroupToDelete(null);
              }}
              data-testid="button-confirm-template-group-delete"
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Description — the same dialog the estimate page opens. */}
      <Dialog open={!!editingDescriptionItem} onOpenChange={descriptionDialogDismiss.onOpenChange}>
        <DialogContent className="max-w-2xl rounded-xl" {...descriptionDialogDismiss.contentProps}>
          <DialogHeader>
            <DialogTitle>Edit Description</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <RichTextEditor
              content={editingValue}
              onChange={(html) => setEditingValue(html)}
              placeholder="Enter description..."
              data-testid="richtext-template-item-description"
            />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setEditingCell(null); setEditingValue(""); }}
              data-testid="button-cancel-template-description"
            >
              Cancel
            </Button>
            <Button onClick={saveDescription} data-testid="button-save-template-description">
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Group — clicking away keeps the edit, as on the estimate. */}
      <Dialog open={!!editingGroup} onOpenChange={groupEditorDismiss.onOpenChange}>
        <DialogContent className="max-w-lg rounded-xl" {...groupEditorDismiss.contentProps}>
          <DialogHeader>
            <DialogTitle>Edit Group</DialogTitle>
          </DialogHeader>
          {editingGroup && (
            <div className="space-y-4 py-2">
              <div className="space-y-1.5">
                <Label htmlFor="tpl-group-name">Name</Label>
                <Input
                  id="tpl-group-name"
                  value={editingGroup.name}
                  onChange={(e) => setEditingGroup((g) => (g ? { ...g, name: e.target.value } : g))}
                  data-testid="input-template-group-name"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Default cost code</Label>
                <CostCodeSelect
                  value={editingGroup.costCodeId || "none"}
                  onValueChange={(v) =>
                    setEditingGroup((g) => (g ? { ...g, costCodeId: v === "none" ? "" : v } : g))
                  }
                  data-testid="select-template-group-cost-code"
                />
                <p className="text-xs text-muted-foreground">
                  New lines in this group start on it, and the estimate's group gets it when the template is applied.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label>Description</Label>
                <RichTextEditor
                  content={editingGroup.description}
                  onChange={(html) => setEditingGroup((g) => (g ? { ...g, description: html } : g))}
                  placeholder="Describe this stage of the work — this appears on the proposal..."
                  data-testid="richtext-template-group-description"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingGroup(null)} data-testid="button-cancel-template-group">
              Cancel
            </Button>
            <Button onClick={saveGroupEditor} data-testid="button-save-template-group">
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * The company's take-off template items as the picker's list: one per name
 * (the same item in two templates is one choice — names are what link), with
 * categories made from the names they sit under. Shaped like measurements so
 * the estimate's own picker can draw them unchanged.
 */
export function templateTakeoffItems(templates: TakeoffTemplate[]) {
  const seen = new Set<string>();
  const categoryIds = new Map<string, string>();
  const measurements: any[] = [];
  const categories: any[] = [];
  for (const t of templates) {
    for (const item of t.items ?? []) {
      const name = String(item?.name ?? "").trim();
      const key = normaliseTakeoffName(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const catName = String(item.categoryName ?? "").trim();
      let categoryId: string | null = null;
      if (catName) {
        const catKey = catName.toLowerCase();
        if (!categoryIds.has(catKey)) {
          categoryIds.set(catKey, `cat:${catKey}`);
          categories.push({ id: `cat:${catKey}`, name: catName, order: categories.length });
        }
        categoryId = categoryIds.get(catKey)!;
      }
      measurements.push({
        id: `name:${key}`,
        name,
        categoryId,
        color: item.color || "#A890D4",
        unit: item.unit || "",
        quantity: 0,
      });
    }
  }
  return { measurements, categories };
}
