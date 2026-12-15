import React, { useRef, useState } from "react";
import { plainName } from "@shared/notePreview";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronDown,
  ChevronRight,
  MoreVertical,
  GripVertical,
  Plus,
  Edit,
  Copy,
  Trash2,
  FileText,
  FolderPlus,
  Tag,
  Eye,
  FolderInput,
  ArrowUpToLine,
} from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { useQuery } from "@tanstack/react-query";
import { useTreeDraggable } from './useEstimateTreeDnd';
import { StatusBadge } from "@/components/StatusBadge";
import type { EstimateGroup, EstimateItem, CostCode, CostCategory, FieldCategoryWithOptions, FieldOption } from "@shared/schema";
import { activeStatusOptions, effectiveStatusKey, nextStatusKey, resolveStatusChip } from "@/lib/statusChip";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { groupCountLabel } from "./panelModel";

/** Any key configured under Field Settings > Estimate Section Statuses. */
type GroupStatus = string;

/**
 * A section and the lines inside it are the same kind of thing at different
 * scales, so they share one list of statuses — the estimate_item.status
 * options from Field Settings. Configure them once and both follow.
 *
 * There is deliberately no group-only fallback list. The one that used to live
 * here (not_started / in_progress / complete) is where groups got a status the
 * lines beneath them could never have, under a label no one had configured.
 */
function useGroupStatusOptions(): FieldOption[] {
  const { data } = useQuery<FieldCategoryWithOptions>({
    queryKey: ["/api/field-categories/by-key/estimate_item.status"],
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return data?.options ?? [];
}

type ColumnConfig = { id: string; label: string; visible: boolean; widthPx: number };

type GroupTotals = {
  builderCostExTax: number;
  builderCostIncTax: number;
  clientAmountExTax: number;
  clientTax: number;
  clientAmountIncTax: number;
  /** 0% markup on every priced line and no builder margin — shows the amber hint. */
  allPricedLinesZeroMarkup?: boolean;
  /** Lines under the group, sub-groups included. */
  lineCount?: number;
  /** Hidden margin: net moved onto (+) / off (−) this group, inc GST. Null when off. */
  redistributedIncTax?: number | null;
};

interface EstimateGroupCardProps {
  group: EstimateGroup;
  groupedItems: Record<string, EstimateItem[]>;
  columns: ColumnConfig[];
  tableWidth: number;
  gridTemplate?: string;
  visibleCols?: ColumnConfig[];
  handleToggleGroupCollapse: (id: string, currentState: boolean) => void;
  renderItemRow: (item: EstimateItem, groupContext?: { isInGroup?: boolean; isLastInGroup?: boolean }, gridTemplate?: string, visibleCols?: ColumnConfig[], rowIndex?: number) => React.ReactNode;
  onDeleteGroup: (groupId: string) => void;
  onEditGroup: (groupId: string) => void;
  /** Open the group's description in the rich-text editor. */
  onEditGroupDescription?: (groupId: string) => void;
  onDuplicateGroup: (groupId: string) => void;
  onCopyGroup: (groupId: string) => void;
  onAddSubgroup: (parentGroupId: string) => void;
  /** Open the "Move to…" picker for this group. */
  onMoveTo?: (groupId: string) => void;
  /** Outline numbers (1 / 1.2 / 1.2.1) for the optional "#" column. */
  outlineMap?: Map<string, string>;
  /** Move this subgroup to the top level. */
  onMakeTopLevel?: (groupId: string) => void;
  onAddItemToGroup: (groupId: string) => void;
  onInlineAddItem?: (groupId: string, name: string) => Promise<void>;
  /**
   * The typed "Add line…" row (revamp §3.2). When given it replaces the old
   * one-click "Add Line" button, which made a blank line to fill in after.
   */
  renderAddLineRow?: (groupId: string, gridTemplate: string, visibleCols: ColumnConfig[]) => React.ReactNode;
  isLocked: boolean;
  selectedItems: Set<string>;
  selectedGroups: Set<string>;
  onToggleGroupSelection: (groupId: string) => void;
  nestingLevel?: number;
  groupTotals?: GroupTotals;
  groupTotalsMap?: Record<string, GroupTotals>;
  formatCurrency: (amount: number) => string;
  subgroups?: EstimateGroup[];
  allGroups?: EstimateGroup[];
  onCreateFrom: () => void;
  hideAddLines?: boolean;
  groupIndex?: number;
  onApplyCostCode?: (groupId: string) => void;
  costCodes?: CostCode[];
  costCategories?: CostCategory[];
  onUpdateStatus?: (groupId: string, status: GroupStatus) => void;
  /** Group-level show/hide in the client proposal; hides descendants with it. */
  onToggleProposalVisible?: (groupId: string, next: boolean) => void;
  /**
   * The estimate page's floating cards (round 2 §1–§3): 8px radius, one
   * #E5E2DC hairline, no shadow, no vertical dividers, 24px subgroup indent.
   * Off for the template page, which keeps its old look.
   */
  floating?: boolean;
}

export const EstimateGroupCard: React.FC<EstimateGroupCardProps> = ({
  group,
  groupedItems,
  columns,
  tableWidth,
  gridTemplate: parentGridTemplate,
  visibleCols: parentVisibleCols,
  handleToggleGroupCollapse,
  renderItemRow,
  onDeleteGroup,
  onEditGroup,
  onEditGroupDescription,
  onDuplicateGroup,
  onCopyGroup,
  onAddSubgroup,
  onMoveTo,
  onMakeTopLevel,
  outlineMap,
  onAddItemToGroup,
  onInlineAddItem,
  renderAddLineRow,
  isLocked,
  selectedItems,
  selectedGroups,
  onToggleGroupSelection,
  nestingLevel = 0,
  groupTotals,
  groupTotalsMap,
  formatCurrency,
  subgroups = [],
  allGroups = [],
  onCreateFrom,
  hideAddLines = false,
  groupIndex = 0,
  onApplyCostCode,
  costCodes = [],
  costCategories = [],
  onUpdateStatus,
  onToggleProposalVisible,
  floating = false,
}) => {
  // Resolve this card's totals: prefer the map (accurate for nested groups) over the prop
  const effectiveGroupTotals = groupTotalsMap?.[group.id] ?? groupTotals;
  const [isAdding, setIsAdding] = useState(false);

  const handleAddLine = async () => {
    if (!onInlineAddItem || isAdding) return;
    setIsAdding(true);
    try {
      await onInlineAddItem(group.id, '');
    } catch (error) {
      console.error('Failed to add item:', error);
    } finally {
      setIsAdding(false);
    }
  };

  // Pragmatic drag and drop (revamp PR 3): the grip is the draggable; where
  // it lands is worked out for the whole page (useEstimateTreeDnd). The card
  // holds its place, faded, while it is carried.
  const handleRef = useRef<HTMLDivElement>(null);
  const isDragging = useTreeDraggable(handleRef, { id: group.id, type: 'group' }, !isLocked);
  const style: React.CSSProperties = { minWidth: `${tableWidth}px` };

  const isGroupSelected = selectedGroups.has(group.id);
  const childSubgroups = subgroups
    .filter(sg => sg.parentGroupId === group.id)
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  const isExpanded = !group.isCollapsed;
  // A collapsed group's rows used to be built anyway and squeezed to 0 height:
  // on a 600-line estimate that was most of the page's work for rows nobody can
  // see. Build them the first time the group opens, then keep them so the
  // collapse animation still has something to slide shut.
  const hasOpenedRef = React.useRef(isExpanded);
  if (isExpanded) hasOpenedRef.current = true;
  const renderBody = hasOpenedRef.current;
  const groupItems = groupedItems[group.id] || [];
  
  const visibleCols = parentVisibleCols || columns.filter(col => col.visible);
  const gridTemplate = parentGridTemplate || `40px ${visibleCols.map(c => `${c.widthPx}px`).join(' ')} 80px`;

  /* A subgroup is a HEADING INSIDE its parent's table, not a second table.
     It used to render as its own Card — same purple band, same weight, same
     chrome — offset by `ml-8`. Two things went wrong with that. Visually a
     nested card wearing its parent's header reads as a sibling, which is
     exactly the distinction it exists to make. Structurally `ml-8` shifted the
     nested grid while it kept the parent's column template, so every cell in a
     subgroup sat 32px right of the column it belonged to.

     So the indent now applies to the NAME, inside the item cell, and the row
     stays in the parent's own column tracks. The treatment follows the one the
     proposal PDF already uses for the same thing (PdfLineTable.renderGroup):
     the parent keeps the filled band, a child drops the fill for a plain rule,
     lighter weight, sentence case. */
  const nested = nestingLevel > 0;
  const Wrapper: React.ElementType = nested ? 'div' : Card;
  const headerH = nested ? 'h-8' : 'h-9';
  const cellBase = `${headerH} px-2 flex items-center text-sm overflow-hidden`;

  // Kept in step with the line-item cells in EstimateDetail: same numeric
  // right-alignment, same muted band on computed figures, same money boundary.
  const NUMERIC_COLUMNS = new Set([
    'quantity', 'unitCostExTax', 'unitCostIncTax', 'builderCost', 'builderCostIncTax',
    'markup', 'markupDollarAmount', 'clientPriceExTax', 'clientTax', 'clientPriceIncTax',
    'redistributedMargin',
  ]);
  // Kept in step with estimateGridRow, so a column reads the same on the group
  // row as on the lines under it. Unit Cost Inc Tax is editable, so not here.
  const DERIVED_COLUMNS = new Set([
    'builderCost', 'builderCostIncTax',
    'clientTax', 'markupDollarAmount', 'clientPriceExTax', 'clientPriceIncTax',
    'redistributedMargin',
  ]);
  const columnCellClass = (columnId: string) =>
    `${cellBase}` +
    (NUMERIC_COLUMNS.has(columnId) ? ' justify-end text-right tabular-nums' : '') +
    (DERIVED_COLUMNS.has(columnId) ? (floating ? ' text-muted-foreground' : ' text-muted-foreground bg-muted/40') : '') +
    (columnId === 'unitCostExTax' && !floating ? ' border-l border-border' : '') +
    // Money never clips (round 2 §3): it may run into the padding, not vanish.
    (NUMERIC_COLUMNS.has(columnId) ? ' overflow-visible whitespace-nowrap' : '');

  // Right-click opens the full list; left click just cycles.
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const statusOptions = useGroupStatusOptions();
  // Same resolver as the line chips beneath (lib/statusChip.ts). The column
  // default "not_started" was never a configured option, so it resolves to the
  // Field Settings default — the status a new line starts on too.
  const currentStatus: GroupStatus = effectiveStatusKey((group as any).status, statusOptions);
  const statusChip = resolveStatusChip(currentStatus, statusOptions);
  const activeStatuses = activeStatusOptions(statusOptions);

  // Direct lines only: an assembly's sub-items belong to their line, and a
  // subgroup's lines are that subgroup's count.
  const directLineCount = groupItems.filter((i) => !(i as any).parentItemId).length;
  const statusColumnShown = visibleCols.some((c) => c.id === 'status');
  const proposalColumnShown = visibleCols.some((c) => c.id === 'proposalVisible');
  const amountColumnShown = visibleCols.some((c) => c.id === 'clientPriceExTax');
  const groupVisibleInProposal = (group as any).proposalVisible !== false;
  // With the Status / Proposal columns off (the round-2 default), the group
  // keeps its status chip and proposal eye beside its name.
  const statusChipInline = (
    <span className="flex-shrink-0" data-testid={`badge-group-status-inline-${group.id}`}>
      {onUpdateStatus && !isLocked ? (
        <button
          type="button"
          className="inline-flex rounded-[9px] hover-elevate active-elevate-2"
          title="Click to cycle"
          onPointerDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            const next = nextStatusKey(currentStatus, statusOptions);
            if (next) onUpdateStatus(group.id, next);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <StatusBadge status={statusChip.key} label={statusChip.label} paint={statusChip.paint} tone={statusChip.tone} />
        </button>
      ) : (
        <StatusBadge status={statusChip.key} label={statusChip.label} paint={statusChip.paint} tone={statusChip.tone} />
      )}
    </span>
  );
  const proposalEyeInline = onToggleProposalVisible && !isLocked ? (
    <button
      type="button"
      className="flex-shrink-0 h-6 w-6 inline-flex items-center justify-center rounded hover:bg-muted text-muted-foreground"
      title={groupVisibleInProposal ? "Shown in proposal — click to hide this section" : "Hidden from proposal"}
      onPointerDown={(e) => e.preventDefault()}
      onClick={(e) => { e.stopPropagation(); onToggleProposalVisible(group.id, !groupVisibleInProposal); }}
      onDoubleClick={(e) => e.stopPropagation()}
      data-testid={`button-toggle-group-proposalVisible-inline-${group.id}`}
    >
      <Eye className={`w-3.5 h-3.5 ${groupVisibleInProposal ? '' : 'opacity-30'}`} />
    </button>
  ) : (
    <Eye className={`flex-shrink-0 w-3.5 h-3.5 text-muted-foreground ${groupVisibleInProposal ? '' : 'opacity-30'}`} />
  );

  return (
    <div
      style={style}
      className={`relative group/grp ${isDragging ? 'opacity-40 [&>*]:outline-dashed [&>*]:outline-1 [&>*]:outline-border' : ''}`}
      data-dragging={isDragging || undefined}
      data-sortable-group-id={group.id}
    >
    <Wrapper
      className={
        nested
          ? `bg-card ${isGroupSelected ? 'ring-2 ring-inset ring-primary' : ''}`
          : floating
            ? `rounded-[8px] border border-[#E5E2DC] dark:border-[#36332F] bg-card shadow-none overflow-hidden ${isGroupSelected ? 'ring-2 ring-primary' : ''}`
            : `rounded-xl border border-border bg-card shadow-sm mb-4 overflow-hidden ${isGroupSelected ? 'ring-2 ring-primary' : ''}`
      }
      data-testid={`card-group-${group.id}`}
    >
      {/* Group Header - CSS Grid */}
      <div
        role="row"
        style={{
          display: 'grid',
          gridTemplateColumns: gridTemplate,
          width: floating ? '100%' : `${tableWidth}px`,
          minWidth: `${tableWidth}px`
        }}
        className={
          `relative ${headerH} group/ghead transition-colors border-border ` +
          (nested
            // A NEUTRAL band, where a top-level section gets the purple one.
            // Colour is what marks a top-level section, so a child never wears
            // it — but it still needs a fill: the grid has no zebra striping,
            // so an unfilled heading has nothing to read against and sits at
            // the same visual weight as the lines beneath it.
            // Subgroups: white, so a second level never looks like the first.
            ? (floating ? 'bg-card hover:bg-muted/40 border-t border-[#EFECE7] dark:border-[#36332F] ' : 'bg-card hover:bg-muted/40 border-t ')
            // Top level: a faint warm band (revamp frame 1).
            : (floating ? 'bg-[#FCFBF9] dark:bg-[#2E2B28] hover:bg-[#F7F5F1] dark:hover:bg-[#322F2B] border-b border-[#EFECE7] dark:border-[#36332F] ' : 'bg-[#FCFBF9] dark:bg-muted/30 hover:bg-muted/50 border-b ')) +
''
        }
        data-testid={`row-group-${group.id}`}
        data-group-header-id={group.id}
      >
        {/* Drag handle — only on GROUP-ROW hover (not when hovering the group's items) */}
        {!isLocked && (
          <div
            ref={handleRef}
            className={`absolute left-0 top-0 ${headerH} w-5 flex items-center justify-center opacity-30 group-hover/ghead:opacity-100 text-muted-foreground hover:text-foreground cursor-grab active:cursor-grabbing transition-all z-20`}
            data-testid={`drag-handle-group-${group.id}`}
            title="Drag to reorder group"
          >
            <GripVertical className="h-4 w-4" />
          </div>
        )}
        {/* Purple left stripe — the mark of a top-level section. A subgroup
            carrying it too was most of why a nested card read as a sibling. */}
        {/* Checkbox — pl-5 clears the drag-handle lane at the left */}
        <div className={`${headerH} pl-5 pr-1 flex items-center`} role="gridcell">
          <Checkbox
            checked={isGroupSelected}
            onCheckedChange={() => onToggleGroupSelection(group.id)}
            aria-label={`Select group ${group.name}`}
            data-testid={`checkbox-group-${group.id}`}
            disabled={isLocked}
          />
        </div>
        {/* Dynamic columns */}
        {visibleCols.map(column => {
          if (column.id === 'item') {
            return (
              <div key={column.id} className={`${columnCellClass(column.id)} font-semibold`} role="gridcell">
                {/* w-full so the total's ml-auto has room to push into: the name
                    sits left, the amount pins to the right edge of the column,
                    and the amounts line up down the page. */}
                <div className="flex items-center gap-2 min-w-0 w-full">
                  {/* Depth lives HERE, on the name, not on the row — the row
                      has to stay in the parent's column tracks or the figures
                      stop lining up with the lines above and below. The rule is
                      what carries the containment: it draws the bracket from
                      the parent's name down to its child's. */}
                  {/* 20px per level, with a 1px guide line for each level. */}
                  {nested && (
                    <div
                      className="relative flex-shrink-0 self-stretch"
                      style={{ width: nestingLevel * (floating ? 24 : 20) }}
                      aria-hidden
                    >
                      {Array.from({ length: nestingLevel }, (_, lvl) => (
                        <div
                          key={lvl}
                          className={`absolute top-0 bottom-0 w-px ${floating ? 'bg-[#EFECE7]' : 'bg-[#E5E2DC]'} dark:bg-[#36332F]`}
                          style={{ left: lvl * (floating ? 24 : 20) + 9 }}
                        />
                      ))}
                    </div>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className={`${nested ? 'h-5 w-5' : 'h-6 w-6'} p-0 flex-shrink-0`}
                    onClick={() => handleToggleGroupCollapse(group.id, group.isCollapsed || false)}
                    data-testid={`button-toggle-group-${group.id}`}
                    title={group.isCollapsed ? 'Expand' : 'Collapse'}
                  >
                    {group.isCollapsed ? (
                      <ChevronRight className={nested ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                    ) : (
                      <ChevronDown className={nested ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
                    )}
                  </Button>
                  <span className={`flex-shrink-0 ${nested ? 'text-[13px] font-medium' : 'text-[13.5px] font-semibold'}`}>{plainName(group.name)}</span>
                  {/* "4 items · 1 subgroup": its OWN lines and subgroups (round 2 §3). */}
                  {(directLineCount > 0 || childSubgroups.length > 0) && (
                    <span className="flex-shrink-0 text-[11px] font-normal text-muted-foreground whitespace-nowrap" data-testid={`group-count-${group.id}`}>
                      {groupCountLabel(directLineCount, childSubgroups.length)}
                    </span>
                  )}
                  {(group as any).defaultCostCode && costCodes.length > 0 && (() => {
                    const code = costCodes.find(c => c.id === (group as any).defaultCostCode);
                    return code ? (
                      <Badge variant="outline" className="text-xs px-1.5 py-0 h-5 flex-shrink-0">
                        {code.code}
                      </Badge>
                    ) : null;
                  })()}
                  {/* The "Markup 0% · typical 10–15%" chip lives only in the summary
                      bar now (round 2 §3, §8). */}
                  {floating && !statusColumnShown && statusChipInline}
                  {floating && !proposalColumnShown && proposalEyeInline}
                  {/* Same figure as the group's Amount cell (markup included) —
                      both come from groupRollupCents. */}
                  {effectiveGroupTotals && effectiveGroupTotals.clientAmountExTax !== 0 && !(floating && amountColumnShown) && (
                    <span
                      className={`text-xs font-semibold ml-auto flex-shrink-0 tabular-nums whitespace-nowrap ${nested ? 'text-muted-foreground' : 'text-primary'}`}
                      data-testid={`group-total-badge-${group.id}`}
                    >
                      {formatCurrency(effectiveGroupTotals.clientAmountExTax)}
                    </span>
                  )}
                </div>
              </div>
            );
          }

          // Group-level "show in proposal", in the same column as the per-line
          // eye toggles beneath it. Hiding a group hides everything inside it,
          // subgroups included, and takes that money out of the proposal total
          // — previously the only way to drop a section from a client document
          // was to toggle every line in it, and re-toggle any line added later.
          if (column.id === 'proposalVisible') {
            const groupVisible = (group as any).proposalVisible !== false;
            return (
              <div
                key={column.id}
                className={`${columnCellClass(column.id)} justify-center`}
                role="gridcell"
                data-testid={`cell-group-proposalVisible-${group.id}`}
              >
                {onToggleProposalVisible && !isLocked ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    title={groupVisible ? "Shown in proposal — click to hide this section" : "Hidden from proposal"}
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleProposalVisible(group.id, !groupVisible);
                    }}
                    onDoubleClick={(e) => e.stopPropagation()}
                    data-testid={`button-toggle-group-proposalVisible-${group.id}`}
                  >
                    {groupVisible ? <Eye className="w-4 h-4" /> : <Eye className="w-4 h-4 opacity-30" />}
                  </Button>
                ) : (
                  <Eye className={`w-4 h-4 ${groupVisible ? "" : "opacity-30"}`} />
                )}
              </div>
            );
          }

          // The group's description lives in the Description column, drawn the
          // same way as the line descriptions directly beneath it: a one-line
          // preview, the full formatted text on hover, and a click to edit in the
          // rich-text editor (#19). It used to sit truncated inside the name cell,
          // leaving this column empty on every group row. It is the text the
          // proposal prints under the group, so it is rich text like the lines.
          if (column.id === 'description') {
            const canEdit = !isLocked && !!onEditGroupDescription;
            return (
              <div key={column.id} className={columnCellClass(column.id)} role="gridcell" data-testid={`group-description-${group.id}`}>
                <HoverCard openDelay={200}>
                  <HoverCardTrigger asChild>
                    <div
                      className={`truncate w-full min-w-0 text-xs text-muted-foreground font-normal ${canEdit ? 'cursor-pointer border-b border-transparent hover:border-primary/30 transition-colors' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (canEdit) onEditGroupDescription!(group.id);
                      }}
                      // A click opens the editor; don't let the second click of a
                      // double-click reach the row and open something else too.
                      onDoubleClick={(e) => e.stopPropagation()}
                      dangerouslySetInnerHTML={{ __html: group.description || '' }}
                    />
                  </HoverCardTrigger>
                  {group.description && (
                    <HoverCardContent className="w-96" align="start">
                      <div
                        className="prose prose-sm max-w-none"
                        dangerouslySetInnerHTML={{ __html: group.description }}
                      />
                    </HoverCardContent>
                  )}
                </HoverCard>
              </div>
            );
          }

          // Group status badge lives in the Status column, aligned with the
          // line-item status cells below it.
          if (column.id === 'status') {
            return (
              <div key={column.id} className={`${columnCellClass(column.id)} justify-center`} role="gridcell">
                {onUpdateStatus && !isLocked ? (
                  <DropdownMenu open={statusMenuOpen} onOpenChange={setStatusMenuOpen}>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        className="inline-flex rounded-[9px] hover-elevate active-elevate-2 flex-shrink-0"
                        data-testid={`badge-group-status-${group.id}`}
                        title="Click to cycle, right-click to choose"
                        // Left click cycles, matching the line-item chips below
                        // it. The full list is a right-click away, for jumping
                        // straight to a status rather than clicking through.
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={(e) => {
                          e.stopPropagation();
                          const next = nextStatusKey(currentStatus, statusOptions);
                          if (next) onUpdateStatus(group.id, next);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setStatusMenuOpen(true);
                        }}
                      >
                        <StatusBadge status={statusChip.key} label={statusChip.label} paint={statusChip.paint} tone={statusChip.tone} />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
                      {activeStatuses.map((option) => (
                        <DropdownMenuItem
                          key={option.key}
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateStatus(group.id, option.key);
                            setStatusMenuOpen(false);
                          }}
                          className={currentStatus === option.key ? "font-medium" : ""}
                          data-testid={`menu-item-status-${option.key}-${group.id}`}
                        >
                          {(() => {
                            const c = resolveStatusChip(option.key, statusOptions);
                            return <StatusBadge status={c.key} label={c.label} paint={c.paint} tone={c.tone} />;
                          })()}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <span className="flex-shrink-0" data-testid={`badge-group-status-${group.id}`}>
                    <StatusBadge status={statusChip.key} label={statusChip.label} paint={statusChip.paint} tone={statusChip.tone} />
                  </span>
                )}
              </div>
            );
          }

          if (column.id === 'outline') {
            return (
              <div key={column.id} className={`${cellBase} text-muted-foreground tabular-nums text-xs`} role="gridcell" data-testid={`group-outline-${group.id}`}>
                {outlineMap?.get(group.id) ?? ''}
              </div>
            );
          }
          let cellContent = '';
          if (effectiveGroupTotals) {
            if (column.id === 'builderCost') {
              cellContent = formatCurrency(effectiveGroupTotals.builderCostExTax);
            } else if (column.id === 'builderCostIncTax') {
              cellContent = formatCurrency(effectiveGroupTotals.builderCostIncTax);
            } else if (column.id === 'clientPriceExTax') {
              cellContent = formatCurrency(effectiveGroupTotals.clientAmountExTax);
            } else if (column.id === 'clientTax') {
              cellContent = formatCurrency(effectiveGroupTotals.clientTax);
            } else if (column.id === 'clientPriceIncTax') {
              cellContent = formatCurrency(effectiveGroupTotals.clientAmountIncTax);
            } else if (column.id === 'redistributedMargin') {
              const r = effectiveGroupTotals.redistributedIncTax;
              cellContent = r == null || Math.abs(r) < 0.005
                ? (r == null ? '' : '—')
                : `${r > 0 ? '+' : '−'}${formatCurrency(Math.abs(r))}`;
            }
          }

          return (
            <div
              key={column.id}
              className={`${columnCellClass(column.id)} font-semibold`}
              role="gridcell"
              data-testid={cellContent ? `group-total-${column.id}-${group.id}` : undefined}
            >
              {cellContent}
            </div>
          );
        })}
        {/* Actions menu cell — centered + left divider to match line-item rows */}
        <div className={`${cellBase} justify-center ${floating ? '' : 'border-l border-border/50'}`} role="gridcell">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                data-testid={`button-group-menu-${group.id}`}
                disabled={isLocked}
              >
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={() => onAddSubgroup(group.id)}
                data-testid={`button-add-subgroup-${group.id}`}
                disabled={isLocked}
              >
                <FolderPlus className="w-4 h-4 mr-2" />
                Add Subgroup
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onAddItemToGroup(group.id)}
                data-testid={`button-add-item-to-group-${group.id}`}
                disabled={isLocked}
              >
                <Plus className="w-4 h-4 mr-2" />
                Add Item
              </DropdownMenuItem>
              <Separator />
              <DropdownMenuItem
                onClick={() => onEditGroup(group.id)}
                data-testid={`button-edit-group-${group.id}`}
                disabled={isLocked}
              >
                <Edit className="w-4 h-4 mr-2" />
                Edit Group
              </DropdownMenuItem>
              {onMoveTo && (
                <DropdownMenuItem
                  onClick={() => onMoveTo(group.id)}
                  data-testid={`button-move-group-${group.id}`}
                  disabled={isLocked}
                >
                  <FolderInput className="w-4 h-4 mr-2" />
                  Move to…
                </DropdownMenuItem>
              )}
              {onMakeTopLevel && group.parentGroupId && (
                <DropdownMenuItem
                  onClick={() => onMakeTopLevel(group.id)}
                  data-testid={`button-make-top-level-${group.id}`}
                  disabled={isLocked}
                >
                  <ArrowUpToLine className="w-4 h-4 mr-2" />
                  Make top-level
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => onDuplicateGroup(group.id)}
                data-testid={`button-duplicate-group-${group.id}`}
                disabled={isLocked}
              >
                <Copy className="w-4 h-4 mr-2" />
                Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => onCopyGroup(group.id)}
                data-testid={`button-copy-group-${group.id}`}
                disabled={isLocked}
              >
                <FileText className="w-4 h-4 mr-2" />
                Copy To...
              </DropdownMenuItem>
              <Separator />
              <DropdownMenuItem
                onClick={onCreateFrom}
                data-testid={`button-create-from-group-${group.id}`}
                disabled={isLocked}
              >
                <Plus className="w-4 h-4 mr-2" />
                Create from...
              </DropdownMenuItem>
              {((group as any).defaultCostCode || (group as any).defaultCostCategoryId) && onApplyCostCode && (
                <>
                  <Separator />
                  <DropdownMenuItem
                    onClick={() => onApplyCostCode(group.id)}
                    data-testid={`button-apply-cost-code-${group.id}`}
                    disabled={isLocked}
                  >
                    <Tag className="w-4 h-4 mr-2" />
                    Apply to all items
                  </DropdownMenuItem>
                </>
              )}
              <Separator />
              <DropdownMenuItem
                onClick={() => onDeleteGroup(group.id)}
                data-testid={`button-delete-group-${group.id}`}
                className="text-destructive"
                disabled={isLocked}
              >
                <Trash2 className="w-4 h-4 mr-2" />
                Delete Group
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Animated Collapsible Content */}
      <div 
        className="grid transition-[grid-template-rows] duration-300 ease-in-out"
        style={{ gridTemplateRows: isExpanded ? '1fr' : '0fr' }}
      >
        <div className="overflow-hidden">
          {renderBody && groupItems.length > 0 && (
            <div 
              role="rowgroup"
              style={{ width: floating ? '100%' : `${tableWidth}px`, minWidth: `${tableWidth}px` }}
            >
              {groupItems.map((item, index, array) => {
                const isLastInGroup = index === array.length - 1 && childSubgroups.length === 0;
                return renderItemRow(item, { isInGroup: true, isLastInGroup }, gridTemplate, visibleCols, index);
              })}
            </div>
          )}

          {renderBody && !isLocked && !hideAddLines && renderAddLineRow && renderAddLineRow(group.id, gridTemplate, visibleCols)}

          {renderBody && !isLocked && !hideAddLines && !renderAddLineRow && (
            <div 
              role="row"
              style={{ 
                display: 'grid', 
                gridTemplateColumns: gridTemplate,
                width: floating ? '100%' : `${tableWidth}px`,
                minWidth: `${tableWidth}px`
              }}
              className="h-10 transition-colors border-t border-border hover:bg-primary/5 group/addline cursor-pointer"
            >
              <div className="h-10 px-2 flex items-center" role="gridcell" />
              <div className="h-10 px-2 flex items-center col-span-1" role="gridcell">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 px-2 text-xs font-medium text-primary/70 hover:text-primary transition-colors"
                  onClick={onInlineAddItem ? handleAddLine : () => onAddItemToGroup(group.id)}
                  disabled={isAdding}
                  data-testid={`button-add-line-${group.id}`}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {isAdding ? 'Adding...' : 'Add Line'}
                </Button>
              </div>
            </div>
          )}

          {renderBody && childSubgroups.map((childGroup, childIndex) => (
            // No rule here: the nested header draws its own, and two stacked
            // borders read as a double line.
            <div key={`subgroup-${childGroup.id}`}>
              <EstimateGroupCard
                group={childGroup}
                groupedItems={groupedItems}
                columns={columns}
                tableWidth={tableWidth}
                gridTemplate={gridTemplate}
                visibleCols={visibleCols}
                handleToggleGroupCollapse={handleToggleGroupCollapse}
                renderItemRow={renderItemRow}
                onDeleteGroup={onDeleteGroup}
                onEditGroup={onEditGroup}
                onEditGroupDescription={onEditGroupDescription}
                onDuplicateGroup={onDuplicateGroup}
                onCopyGroup={onCopyGroup}
                onAddSubgroup={onAddSubgroup}
                onMoveTo={onMoveTo}
                onMakeTopLevel={onMakeTopLevel}
                outlineMap={outlineMap}
                onAddItemToGroup={onAddItemToGroup}
                onInlineAddItem={onInlineAddItem}
                renderAddLineRow={renderAddLineRow}
                isLocked={isLocked}
                selectedItems={selectedItems}
                selectedGroups={selectedGroups}
                onToggleGroupSelection={onToggleGroupSelection}
                nestingLevel={nestingLevel + 1}
                groupTotals={groupTotalsMap?.[childGroup.id]}
                groupTotalsMap={groupTotalsMap}
                formatCurrency={formatCurrency}
                subgroups={subgroups}
                allGroups={allGroups}
                onCreateFrom={onCreateFrom}
                hideAddLines={hideAddLines}
                groupIndex={childIndex}
                onApplyCostCode={onApplyCostCode}
                costCodes={costCodes}
                costCategories={costCategories}
                onUpdateStatus={onUpdateStatus}
                onToggleProposalVisible={onToggleProposalVisible}
                floating={floating}
              />
            </div>
          ))}
        </div>
      </div>
    </Wrapper>
    </div>
  );
};
