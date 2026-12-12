/**
 * MoradaDataTable — collapsible ClickUp-style groups of quiet Notion-style rows.
 *
 * Desktop: each open group has its own header row, 36px rows on hairlines and a
 * ghost "+ Add" row. The left gutter (checkbox) and the far-right ⋮ menu only
 * show on hover or while rows are selected. Selecting rows (Shift+click for a
 * range, Esc to clear) brings up a floating bulk bar.
 *
 * Phone (< 768px): the same groups as 2-line cards.
 *
 * Layout state (columns, group, sort, collapsed groups) lives in
 * useMoradaTableState so the toolbar panels and the table share it.
 */
import { Fragment, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, MoreVertical, Plus, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { TonePill } from "./bits";
import type {
  MoradaBulkAction, MoradaColumn, MoradaGroupOption, MoradaMobileCard, MoradaSortOption,
} from "./types";
import type { MoradaTableState } from "./useMoradaTableState";

const GUTTER = 44;
const MENU = 32;
const DEFAULT_FLEX_MIN = 240;

export interface MoradaDataTableProps<T> {
  /** Rows after the page's own search and filters. */
  rows: T[];
  rowKey: (row: T) => string;
  columns: MoradaColumn<T>[];
  state: MoradaTableState;
  groups: MoradaGroupOption<T>[];
  sorts: MoradaSortOption<T>[];
  onRowClick?: (row: T) => void;
  /** Off / paused rows: muted text. */
  rowMuted?: (row: T) => boolean;
  /** Pills shown beside the title on hover (Open, Run). */
  hoverActions?: (row: T) => React.ReactNode;
  /** Items for the row's ⋮ menu (DropdownMenuItem elements). */
  rowMenu?: (row: T) => React.ReactNode;
  bulkActions?: MoradaBulkAction<T>[];
  /** The ghost "+ Add" row at the foot of each group. Gets the group key (null when ungrouped). */
  onAdd?: (groupKey: string | null) => void;
  addLabel?: string;
  mobileCard?: MoradaMobileCard<T>;
  emptyState?: React.ReactNode;
  /** Rows shown per group before "Show all". */
  pageSize?: number;
  testId?: string;
}

interface Group<T> { key: string; label: string; tone?: string; rows: T[] }

export function MoradaDataTable<T>({
  rows, rowKey, columns, state, groups, sorts, onRowClick, rowMuted, hoverActions, rowMenu,
  bulkActions = [], onAdd, addLabel = "Add", mobileCard, emptyState, pageSize = 25, testId = "mdt",
}: MoradaDataTableProps<T>) {
  const isMobile = useIsMobile();

  // ── columns ─────────────────────────────────────────────────────────────
  const byId = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  const visible = useMemo(
    () => state.order.map((id) => byId.get(id)).filter((c): c is MoradaColumn<T> => !!c && (c.primary || !state.hidden.has(c.id))),
    [state.order, state.hidden, byId],
  );
  const template = [
    `${GUTTER}px`,
    ...visible.map((c) => (c.width === "flex" ? `minmax(${c.minWidth ?? DEFAULT_FLEX_MIN}px, 1fr)` : `${c.width}px`)),
    `${MENU}px`,
  ].join(" ");
  const minWidth = GUTTER + MENU + visible.reduce((n, c) => n + (c.width === "flex" ? c.minWidth ?? DEFAULT_FLEX_MIN : c.width), 0);

  // ── sort + group ────────────────────────────────────────────────────────
  const sort = sorts.find((s) => s.id === state.sortBy) ?? sorts[0];
  const group = groups.find((g) => g.id === state.groupBy);
  const sorted = useMemo(() => (sort ? [...rows].sort(sort.compare) : rows), [rows, sort]);
  const grouped: Group<T>[] = useMemo(() => {
    if (!group) return [{ key: "__all__", label: "", rows: sorted }];
    const buckets = new Map<string, T[]>();
    for (const r of sorted) {
      const k = group.key(r);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k)!.push(r);
    }
    const known = group.allKeys?.() ?? [];
    const keys = [...known.filter((k) => buckets.has(k) || state.showEmptyGroups), ...Array.from(buckets.keys()).filter((k) => !known.includes(k))];
    return keys.map((k) => ({ key: k, label: group.groupLabel(k), tone: group.tone?.(k), rows: buckets.get(k) ?? [] }));
  }, [sorted, group, state.showEmptyGroups]);

  // ── paging per group ────────────────────────────────────────────────────
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const shownRows = (g: Group<T>) => (expandedGroups[g.key] ? g.rows : g.rows.slice(0, pageSize));

  // ── selection ───────────────────────────────────────────────────────────
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const flatVisible = useMemo(
    () => grouped.flatMap((g) => (group && state.isCollapsed(g.key) ? [] : shownRows(g))).map(rowKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [grouped, group, state.isCollapsed, expandedGroups, pageSize],
  );
  // Rows that left the list (filtered out, deleted) leave the selection too.
  useEffect(() => {
    const ids = new Set(rows.map(rowKey));
    setSelected((prev) => {
      const next = new Set(Array.from(prev).filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [rows, rowKey]);
  useEffect(() => {
    if (selected.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Leave Esc to an open dialog or menu.
      if (document.querySelector("[role=dialog],[role=menu],[data-radix-popper-content-wrapper]")) return;
      setSelected(new Set());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size]);

  const toggleRow = (id: string, shift: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && anchor && anchor !== id) {
        const a = flatVisible.indexOf(anchor);
        const b = flatVisible.indexOf(id);
        if (a >= 0 && b >= 0) {
          const [from, to] = a < b ? [a, b] : [b, a];
          flatVisible.slice(from, to + 1).forEach((k) => next.add(k));
          return next;
        }
      }
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setAnchor(id);
  };
  const selecting = selected.size > 0;
  const selectedRows = rows.filter((r) => selected.has(rowKey(r)));
  const clearSelection = () => setSelected(new Set());

  // ── render ──────────────────────────────────────────────────────────────
  const nothing = grouped.every((g) => g.rows.length === 0) && !(group && state.showEmptyGroups);
  if (nothing) {
    return <div className="mdt py-16 text-center text-[13px] text-muted-foreground" data-testid={`${testId}-empty`}>{emptyState ?? "Nothing here yet."}</div>;
  }

  if (isMobile && mobileCard) {
    return (
      <div className="mdt" data-testid={testId}>
        {grouped.map((g) => {
          const collapsed = !!group && state.isCollapsed(g.key);
          return (
            <section key={g.key} className="mb-4" data-testid={`${testId}-group-${g.key}`}>
              {group && <GroupHeader g={g} collapsed={collapsed} onToggle={() => state.toggleCollapsed(g.key)} />}
              {!collapsed && shownRows(g).map((r) => {
                const id = rowKey(r);
                const muted = rowMuted?.(r);
                return (
                  <div
                    key={id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onRowClick?.(r)}
                    className={cn("flex flex-col gap-0.5 py-2.5 pl-6 pr-1 border-b border-border active:bg-[hsl(var(--mdt-hover))]", muted && "text-[hsl(var(--mdt-faint))]")}
                    data-testid={`${testId}-card-${id}`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="mt-[3px] flex-shrink-0">{mobileCard.icon?.(r)}</span>
                      <span className="flex-1 min-w-0 line-clamp-2 text-sm">{mobileCard.title(r)}</span>
                      {mobileCard.trailing?.(r)}
                    </div>
                    {mobileCard.meta && <div className="flex items-center gap-1.5 min-w-0 text-xs text-[hsl(var(--mdt-faint))]">{mobileCard.meta(r)}</div>}
                  </div>
                );
              })}
              {!collapsed && g.rows.length > shownRows(g).length && (
                <button type="button" className="ml-6 mt-2 text-xs text-primary" onClick={() => setExpandedGroups((p) => ({ ...p, [g.key]: true }))}>
                  Show all {g.rows.length}
                </button>
              )}
            </section>
          );
        })}
      </div>
    );
  }

  return (
    <div className="mdt overflow-x-auto" data-testid={testId}>
      <div style={{ minWidth }}>
        {grouped.map((g, gi) => {
          const collapsed = !!group && state.isCollapsed(g.key);
          const shown = shownRows(g);
          const groupIds = g.rows.map(rowKey);
          const allSelected = groupIds.length > 0 && groupIds.every((id) => selected.has(id));
          return (
            <section key={g.key} className={cn(gi > 0 && "mt-5")} data-testid={`${testId}-group-${g.key}`}>
              {group && (
                <GroupHeader
                  g={g}
                  collapsed={collapsed}
                  onToggle={() => state.toggleCollapsed(g.key)}
                  right={selecting && g.rows.length > 0 ? (
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
                      <RowCheckbox
                        checked={allSelected}
                        onChange={() => setSelected((prev) => {
                          const next = new Set(prev);
                          groupIds.forEach((id) => (allSelected ? next.delete(id) : next.add(id)));
                          return next;
                        })}
                        label={`Select all ${g.rows.length}`}
                      />
                      Select all {g.rows.length}
                    </label>
                  ) : undefined}
                />
              )}
              {!collapsed && (
                <>
                  {/* Column header row */}
                  <div className="grid items-center h-8 border-b border-border text-xs text-muted-foreground" style={{ gridTemplateColumns: template }} role="row">
                    <span />
                    {visible.map((c) => {
                      const Icon = c.icon;
                      const sortHere = sort?.columnId === c.id;
                      return (
                        <span
                          key={c.id}
                          role="columnheader"
                          className={cn("flex items-center gap-1 px-2 min-w-0", c.align === "right" && "justify-end", c.align === "center" && "justify-center")}
                        >
                          {Icon && <Icon className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />}
                          <span className="truncate">{c.label}</span>
                          {sortHere && (sort?.descending
                            ? <ArrowDown className="h-3 w-3 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />
                            : <ArrowUp className="h-3 w-3 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />)}
                        </span>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => state.setPropertiesOpen(true)}
                      className="h-6 w-6 mx-auto flex items-center justify-center rounded text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
                      aria-label="Show or hide columns"
                      title="Properties"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {shown.map((r) => {
                    const id = rowKey(r);
                    const isSel = selected.has(id);
                    const muted = rowMuted?.(r);
                    return (
                      <div
                        key={id}
                        role="row"
                        aria-selected={isSel}
                        onClick={(e) => {
                          if (selecting && (e.metaKey || e.ctrlKey || e.shiftKey)) { toggleRow(id, e.shiftKey); return; }
                          onRowClick?.(r);
                        }}
                        className={cn(
                          "group/row grid items-center h-9 border-b border-border text-[13px] transition-colors",
                          onRowClick && "cursor-pointer",
                          isSel ? "bg-[hsl(var(--mdt-selected))]" : "hover:bg-[hsl(var(--mdt-hover))]",
                          muted ? "text-[hsl(var(--mdt-faint))]" : "text-foreground",
                        )}
                        style={{ gridTemplateColumns: template }}
                        data-testid={`${testId}-row-${id}`}
                        data-selected={isSel || undefined}
                      >
                        {/* Gutter: checkbox on hover / while selecting */}
                        <span
                          className={cn("flex items-center justify-center", selecting || isSel ? "opacity-100" : "opacity-0 group-hover/row:opacity-100 focus-within:opacity-100")}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <RowCheckbox checked={isSel} onChange={(shift) => toggleRow(id, shift)} label="Select row" testId={`${testId}-check-${id}`} />
                        </span>
                        {visible.map((c) => (
                          <span
                            key={c.id}
                            role="cell"
                            className={cn(
                              "px-2 min-w-0 overflow-hidden whitespace-nowrap",
                              c.align === "right" && "text-right tabular-nums",
                              c.align === "center" && "text-center",
                              c.primary && "flex items-center gap-2",
                            )}
                          >
                            {c.primary ? (
                              <>
                                <span className="min-w-0 truncate flex items-center gap-2">{c.cell(r)}</span>
                                {hoverActions && (
                                  <span className="hidden group-hover/row:flex items-center gap-1 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                                    {hoverActions(r)}
                                  </span>
                                )}
                              </>
                            ) : c.cell(r)}
                          </span>
                        ))}
                        <span className="flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
                          {rowMenu && (
                            <DropdownMenu modal={false}>
                              <DropdownMenuTrigger asChild>
                                <button
                                  type="button"
                                  className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 hover:bg-black/5"
                                  aria-label="Row actions"
                                  data-testid={`${testId}-menu-${id}`}
                                >
                                  <MoreVertical className="h-3.5 w-3.5" />
                                </button>
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end">{rowMenu(r)}</DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </span>
                      </div>
                    );
                  })}

                  {/* Ghost add row + paging */}
                  {(onAdd || g.rows.length > shown.length) && (
                    <div className="grid items-center h-9 text-[13px]" style={{ gridTemplateColumns: `${GUTTER}px 1fr auto` }}>
                      <span />
                      {onAdd ? (
                        <button
                          type="button"
                          onClick={() => onAdd(group ? g.key : null)}
                          className="justify-self-start flex items-center gap-1.5 px-2 h-7 rounded text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
                          data-testid={`${testId}-add-${g.key}`}
                        >
                          <Plus className="h-3.5 w-3.5" />{addLabel}
                        </button>
                      ) : <span />}
                      {g.rows.length > pageSize && (
                        <span className="flex items-center gap-3 pr-4 text-xs">
                          <span className="text-[hsl(var(--mdt-faint))]">Showing {shown.length} of {g.rows.length}</span>
                          <button
                            type="button"
                            className="text-primary hover:underline"
                            onClick={() => setExpandedGroups((p) => ({ ...p, [g.key]: !p[g.key] }))}
                            data-testid={`${testId}-show-all-${g.key}`}
                          >
                            {expandedGroups[g.key] ? "Show fewer" : "Show all"}
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          );
        })}
      </div>

      {selecting && bulkActions.length > 0 && (
        <BulkBar count={selected.size} actions={bulkActions} rows={selectedRows} onClear={clearSelection} />
      )}
    </div>
  );
}

// ── pieces ──────────────────────────────────────────────────────────────────
function GroupHeader<T>({ g, collapsed, onToggle, right }: {
  g: Group<T>;
  collapsed: boolean;
  onToggle: () => void;
  right?: React.ReactNode;
}) {
  return (
    <div className={cn("flex items-center gap-2.5 h-10", collapsed && "border-b border-border")}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!collapsed}
        aria-label={collapsed ? `Open ${g.label}` : `Collapse ${g.label}`}
        className="h-6 w-6 -ml-0.5 flex items-center justify-center rounded text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]"
        data-testid={`mdt-toggle-${g.key}`}
      >
        {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      <button type="button" onClick={onToggle} className="flex items-center gap-2.5">
        <TonePill caps color={g.tone}>{g.label}</TonePill>
        <span className="text-xs tabular-nums text-[hsl(var(--mdt-faint))]">{g.rows.length}</span>
      </button>
      <span className="flex-1" />
      {right}
    </div>
  );
}

function RowCheckbox({ checked, onChange, label, testId }: {
  checked: boolean;
  onChange: (shift: boolean) => void;
  label: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={(e) => { e.stopPropagation(); onChange(e.shiftKey); }}
      className={cn(
        "h-4 w-4 rounded-[4px] border flex items-center justify-center transition-colors",
        checked ? "bg-primary border-primary text-white" : "border-[hsl(var(--mdt-faint))]/60 bg-card hover:border-primary",
      )}
      data-testid={testId}
    >
      {checked && (
        <svg viewBox="0 0 12 12" className="h-3 w-3" aria-hidden><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      )}
    </button>
  );
}

function BulkBar<T>({ count, actions, rows, onClear }: {
  count: number;
  actions: MoradaBulkAction<T>[];
  rows: T[];
  onClear: () => void;
}) {
  const [openPicker, setOpenPicker] = useState<string | null>(null);
  return (
    <div
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center h-11 pl-4 pr-2 rounded-xl bg-[hsl(var(--mdt-bar))] text-white shadow-[0_8px_24px_rgba(0,0,0,0.25)] text-[13px] max-w-[calc(100vw-2rem)] overflow-x-auto"
      role="toolbar"
      aria-label="Bulk actions"
      data-testid="mdt-bulk-bar"
    >
      <span className="font-semibold whitespace-nowrap pr-3 mr-1 border-r border-white/15" data-testid="mdt-bulk-count">{count} selected</span>
      {actions.map((a) => {
        const Icon = a.icon;
        const button = (
          <button
            type="button"
            onClick={a.run ? () => a.run!(rows) : undefined}
            className={cn(
              "flex items-center gap-1.5 h-8 px-2.5 rounded-md whitespace-nowrap hover:bg-white/10",
              a.destructive && "text-[hsl(var(--mdt-danger-on-dark))]",
            )}
            data-testid={`mdt-bulk-${a.id}`}
          >
            {Icon && <Icon className="h-3.5 w-3.5" />}{a.label}
          </button>
        );
        if (!a.renderPicker) return <Fragment key={a.id}>{button}</Fragment>;
        return (
          <Popover key={a.id} open={openPicker === a.id} onOpenChange={(o) => setOpenPicker(o ? a.id : null)}>
            <PopoverTrigger asChild>{button}</PopoverTrigger>
            <PopoverContent side="top" align="center" sideOffset={10} className="w-60 p-1">
              {a.renderPicker(rows, () => setOpenPicker(null))}
            </PopoverContent>
          </Popover>
        );
      })}
      <button type="button" onClick={onClear} aria-label="Clear selection" className="ml-1 pl-2 h-8 flex items-center border-l border-white/15 text-white/70 hover:text-white" data-testid="mdt-bulk-clear">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
