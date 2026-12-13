/**
 * MoradaDataTable — the one Notion/ClickUp-style table for every list in Morada.
 *
 * Desktop: one bordered box with a single sticky column header, then rows on
 * hairlines. Grouped, the groups are 34px inline divider rows (chevron, pill,
 * count, + to add) in the same grid. Ungrouped, one flat list with a quiet
 * "+ Add" row at the foot. A column marked groupedBy steps out while the table
 * is grouped by it.
 *
 * Columns: people drag a header edge to resize (saved, kept exact). One "flex"
 * column takes the spare width; with none, a blank filler does, so the ⋮
 * column is always flush right. On sideways scroll the checkbox gutter + first
 * column stay pinned left and the ⋮ (and any pinRight column) pinned right.
 * Click a header with sortValue to sort by it (again for descending, again to
 * go back to the page's default).
 *
 * The checkbox gutter and the ⋮ menu show on hover or while rows are selected
 * (⋮ always on touch screens). Selecting (Shift+click for a range, Esc to
 * clear) brings up a floating bulk bar.
 *
 * Big lists: with fixed-height rows, only the rows near the screen are drawn,
 * so thousands of rows stay smooth.
 *
 * Phone (< 768px): the same groups as 2-line cards, 100 at a time.
 *
 * Layout state (columns, widths, group, sort, collapsed groups) lives in
 * useMoradaTableState so the toolbar panels and the table share it.
 */
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, MoreVertical, Plus, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { TonePill } from "./bits";
import type {
  MoradaBulkAction, MoradaColumn, MoradaGroupOption, MoradaMobileCard, MoradaSortOption,
} from "./types";
import { parseColumnSort, type MoradaTableState } from "./useMoradaTableState";

const GUTTER = 44;
const MENU = 32;
const DEFAULT_FLEX_MIN = 240;
const MIN_COL = 60;
const HEADER_H = 33;
const ROW_H = 36;
const GROUP_H = 34;
const PAGER_H = 32;
const OVERSCAN_PX = 600;
const MOBILE_STEP = 100;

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
  /** "+" on each group row, or the "+ Add" row when ungrouped. Gets the group key (null when ungrouped). */
  onAdd?: (groupKey: string | null) => void;
  addLabel?: string;
  mobileCard?: MoradaMobileCard<T>;
  emptyState?: React.ReactNode;
  /** Rows shown per group before "Show all". Leave out to show every row. */
  pageSize?: number;
  /** 36px rows (default), or "auto" for rows that wrap (thumbnails, notes). */
  rowHeight?: 36 | "auto";
  /** The page's own filter chips, shown above the table. */
  filterBar?: React.ReactNode;
  /** Draw only the visible rows once the list has this many lines (36px rows only). */
  virtualizeAt?: number;
  testId?: string;
}

interface Group<T> { key: string; label: string; tone?: string; rows: T[] }
/** One line under the header. Worked out once per data/layout change, not per scroll. */
type Line<T> =
  | { kind: "group"; key: string; g: Group<T>; collapsed: boolean }
  | { kind: "row"; key: string; r: T }
  | { kind: "pager"; key: string; g: Group<T>; shown: number }
  | { kind: "add"; key: string };
const lineHeight = (k: Line<unknown>["kind"]) => (k === "group" ? GROUP_H : k === "pager" ? PAGER_H : ROW_H);

/**
 * A row only re-renders when its data, its selected state, selection mode or
 * the table layout (`version`) changes — so scrolling a long list only draws
 * the rows coming into view.
 */
const RowShell = memo(
  function RowShell({ render }: { r: unknown; isSel: boolean; selecting: boolean; version: number; render: () => React.ReactNode }) {
    return <>{render()}</>;
  },
  (a, b) => a.r === b.r && a.isSel === b.isSel && a.selecting === b.selecting && a.version === b.version,
);

function compareValues(a: unknown, b: unknown): number {
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  if (blank(a) && blank(b)) return 0;
  if (blank(a)) return 1; // blanks last
  if (blank(b)) return -1;
  if (a instanceof Date && b instanceof Date) return a.getTime() - b.getTime();
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? -1 : 1;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

export function MoradaDataTable<T>({
  rows, rowKey, columns, state, groups, sorts, onRowClick, rowMuted, hoverActions, rowMenu,
  bulkActions = [], onAdd, addLabel = "Add", mobileCard, emptyState, pageSize, rowHeight = 36,
  filterBar, virtualizeAt = 150, testId = "mdt",
}: MoradaDataTableProps<T>) {
  const isMobile = useIsMobile();
  const fixedRows = rowHeight === 36;

  // ── columns ─────────────────────────────────────────────────────────────
  const byId = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  const visible = useMemo(() => {
    const list = state.order.map((id) => byId.get(id)).filter((c): c is MoradaColumn<T> =>
      !!c && (c.primary || (!state.hidden.has(c.id) && !(c.groupedBy && c.groupedBy === state.groupBy))));
    // Right-pinned columns always sit last, next to the ⋮.
    return [...list.filter((c) => !c.pinRight), ...list.filter((c) => c.pinRight)];
  }, [state.order, state.hidden, state.groupBy, byId]);

  // A drag in progress overrides the saved width live; it's saved on release.
  const [live, setLive] = useState<{ id: string; px: number } | null>(null);
  const widthOf = useCallback((c: MoradaColumn<T>) => {
    if (live?.id === c.id) return live.px;
    return state.widths[c.id] ?? (c.width === "flex" ? c.minWidth ?? DEFAULT_FLEX_MIN : c.width);
  }, [live, state.widths]);
  const hasFlex = visible.some((c) => c.width === "flex");
  const tracks = visible.map((c) => (c.width === "flex" ? `minmax(${widthOf(c)}px, 1fr)` : `${widthOf(c)}px`));
  const firstRight = visible.findIndex((c) => c.pinRight);
  const fillerAt = firstRight >= 0 ? firstRight : visible.length;
  if (!hasFlex) tracks.splice(fillerAt, 0, "minmax(0, 1fr)");
  const template = [`${GUTTER}px`, ...tracks, `${MENU}px`].join(" ");
  const minWidth = GUTTER + MENU + visible.reduce((n, c) => n + widthOf(c), 0);
  // Right offsets for pinned-right columns (they stack leftwards from the ⋮).
  const rightOffset = useMemo(() => {
    const out = new Map<string, number>();
    let acc = MENU;
    for (let i = visible.length - 1; i >= 0 && visible[i].pinRight; i--) {
      out.set(visible[i].id, acc);
      acc += widthOf(visible[i]);
    }
    return out;
  }, [visible, widthOf]);
  const firstColId = visible[0]?.id;

  const startResize = (c: MoradaColumn<T>, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = widthOf(c);
    let px = startW;
    const move = (ev: PointerEvent) => {
      px = Math.max(MIN_COL, startW + ev.clientX - startX);
      setLive({ id: c.id, px });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.cursor = "";
      setLive(null);
      if (px !== startW) state.setWidth(c.id, px);
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // ── sort + group ────────────────────────────────────────────────────────
  const colSort = parseColumnSort(state.sortBy);
  const sortCol = colSort ? byId.get(colSort.columnId) : undefined;
  const named = sorts.find((s) => s.id === state.sortBy) ?? (sortCol?.sortValue ? undefined : sorts[0]);
  const compare = useMemo<((a: T, b: T) => number) | undefined>(() => {
    if (sortCol?.sortValue && colSort) {
      const get = sortCol.sortValue;
      const dir = colSort.descending ? -1 : 1;
      return (a, b) => {
        const va = get(a); const vb = get(b);
        const blankA = va === null || va === undefined || va === "";
        const blankB = vb === null || vb === undefined || vb === "";
        if (blankA || blankB) return compareValues(va, vb); // blanks stay last either way
        return dir * compareValues(va, vb);
      };
    }
    return named?.compare;
  }, [sortCol, colSort?.descending, named]);
  const arrowFor = (c: MoradaColumn<T>): "up" | "down" | null => {
    if (colSort && colSort.columnId === c.id && sortCol?.sortValue) return colSort.descending ? "down" : "up";
    if (!colSort && named?.columnId === c.id) return named.descending ? "down" : "up";
    return null;
  };
  const clickSort = (c: MoradaColumn<T>) => {
    if (!c.sortValue) return;
    const now = colSort?.columnId === c.id ? (colSort.descending ? "desc" : "asc") : null;
    if (now === null) state.setSortBy(`col:${c.id}:asc`);
    else if (now === "asc") state.setSortBy(`col:${c.id}:desc`);
    else state.setSortBy(sorts[0]?.id ?? "");
  };

  const group = groups.find((g) => g.id === state.groupBy);
  const sorted = useMemo(() => (compare ? [...rows].sort(compare) : rows), [rows, compare]);
  const grouped: Group<T>[] = useMemo(() => {
    if (!group) return [{ key: "__all__", label: "", rows: sorted }];
    const buckets = new Map<string, T[]>();
    for (const r of sorted) {
      const k = group.key(r);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k)!.push(r);
    }
    const known = group.allKeys?.() ?? [];
    const keys = [...known.filter((k) => buckets.has(k) || state.showEmptyGroups || group.keepEmpty), ...Array.from(buckets.keys()).filter((k) => !known.includes(k))];
    return keys.map((k) => ({ key: k, label: group.groupLabel(k), tone: group.tone?.(k), rows: buckets.get(k) ?? [] }));
  }, [sorted, group, state.showEmptyGroups]);

  // ── paging per group (desktop: optional pageSize; phone: 100 at a time) ──
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [mobileShown, setMobileShown] = useState<Record<string, number>>({});
  const shownRows = (g: Group<T>) => {
    if (isMobile && mobileCard) return g.rows.slice(0, mobileShown[g.key] ?? MOBILE_STEP);
    return !pageSize || expandedGroups[g.key] ? g.rows : g.rows.slice(0, pageSize);
  };

  // ── selection ───────────────────────────────────────────────────────────
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const flatVisible = useMemo(
    () => grouped.flatMap((g) => (group && state.isCollapsed(g.key) ? [] : shownRows(g))).map(rowKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [grouped, group, state.isCollapsed, expandedGroups, mobileShown, pageSize, isMobile],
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

  // Read through refs: memoised rows keep the handler from when they last drew.
  const anchorRef = useRef(anchor); anchorRef.current = anchor;
  const orderRef = useRef(flatVisible); orderRef.current = flatVisible;
  const toggleRow = useCallback((id: string, shift: boolean) => {
    const anchorNow = anchorRef.current;
    const order = orderRef.current;
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && anchorNow && anchorNow !== id) {
        const a = order.indexOf(anchorNow);
        const b = order.indexOf(id);
        if (a >= 0 && b >= 0) {
          const [from, to] = a < b ? [a, b] : [b, a];
          order.slice(from, to + 1).forEach((k) => next.add(k));
          return next;
        }
      }
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setAnchor(id);
  }, []);
  const selecting = selected.size > 0;
  const selectedRows = useMemo(() => (selecting ? rows.filter((r) => selected.has(rowKey(r))) : []), [selecting, rows, selected, rowKey]);
  const clearSelection = () => setSelected(new Set());

  const nothing = grouped.every((g) => g.rows.length === 0) && !(group && (state.showEmptyGroups || (group.keepEmpty && grouped.length > 0)));

  const lines = useMemo(() => {
    const out: Line<T>[] = [];
    for (const g of grouped) {
      const shown = shownRows(g);
      if (group) {
        const collapsed = state.isCollapsed(g.key);
        out.push({ kind: "group", key: `g-${g.key}`, g, collapsed });
        if (collapsed) continue;
      }
      for (const r of shown) out.push({ kind: "row", key: rowKey(r), r });
      if (pageSize && g.rows.length > pageSize) out.push({ kind: "pager", key: `p-${g.key}`, g, shown: shown.length });
    }
    if (!group && onAdd) out.push({ kind: "add", key: "add" });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grouped, group, state.isCollapsed, expandedGroups, mobileShown, pageSize, isMobile, !!onAdd, rowKey]);
  const offsets = useMemo(() => {
    const o = new Array<number>(lines.length + 1);
    o[0] = 0;
    for (let i = 0; i < lines.length; i++) o[i + 1] = o[i] + lineHeight(lines[i].kind);
    return o;
  }, [lines]);
  // Bumps whenever anything a row draws from (other than its own data) changes.
  const versionRef = useRef(0);
  const version = useMemo(
    () => ++versionRef.current,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, visible, state.widths, live, hoverActions, rowMenu, onRowClick, rowMuted, fixedRows, testId],
  );

  // ── scrolling: pinned-column shadows, hiding scrollbars, virtual window ──
  const boxRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, h: 1200 });
  const measure = useCallback(() => {
    const el = boxRef.current;
    if (!el) return;
    el.dataset.sxLeft = el.scrollLeft > 0 ? "true" : "false";
    el.dataset.sxRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 1 ? "true" : "false";
    const rect = el.getBoundingClientRect();
    // Works whether the box scrolls itself or the page around it scrolls.
    const top = Math.max(0, el.scrollTop + Math.max(0, -rect.top) - HEADER_H);
    const h = Math.max(0, Math.min(el.clientHeight, window.innerHeight - Math.max(rect.top, 0)));
    setView((v) => (Math.abs(v.top - top) < 8 && v.h === h ? v : { top, h }));
  }, []);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const onScroll = () => {
      el.dataset.scrolling = "true";
      clearTimeout(idle);
      idle = setTimeout(() => { el.dataset.scrolling = "false"; }, 1000);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const onOuter = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onOuter, { passive: true, capture: true });
    const ro = new ResizeObserver(onOuter);
    ro.observe(el);
    measure();
    return () => {
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onOuter, { capture: true } as EventListenerOptions);
      ro.disconnect();
      clearTimeout(idle);
      cancelAnimationFrame(frame);
    };
  }, [measure, isMobile, nothing]);
  useEffect(() => { measure(); }, [minWidth, measure]);

  // ── render ──────────────────────────────────────────────────────────────
  if (nothing) {
    return (
      <>
        {filterBar}
        <div className="mdt py-16 text-center text-[13px] text-muted-foreground" data-testid={`${testId}-empty`}>{emptyState ?? "Nothing here yet."}</div>
      </>
    );
  }

  if (isMobile && mobileCard) {
    return (
      <div className="mdt" data-testid={testId}>
        {filterBar}
        {grouped.map((g) => {
          const collapsed = !!group && state.isCollapsed(g.key);
          const shown = shownRows(g);
          return (
            <section key={g.key} className="mb-4" data-testid={`${testId}-group-${g.key}`}>
              {group && <GroupHeader g={g} collapsed={collapsed} onToggle={() => state.toggleCollapsed(g.key)} menu={group.menu?.(g.key)} testId={testId} />}
              {!collapsed && shown.map((r) => {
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
              {!collapsed && g.rows.length > shown.length && (
                <button
                  type="button"
                  className="ml-6 mt-2 text-xs text-primary"
                  onClick={() => setMobileShown((p) => ({ ...p, [g.key]: shown.length + MOBILE_STEP }))}
                  data-testid={`${testId}-more-${g.key}`}
                >
                  Show more · {shown.length} of {g.rows.length}
                </button>
              )}
            </section>
          );
        })}
      </div>
    );
  }

  const stickLeft = "sticky z-[1] bg-inherit mdt-stick-l";
  const stickRight = "sticky z-[1] bg-inherit mdt-stick-r";
  const narrow = (c: MoradaColumn<T>) => widthOf(c) <= 80;
  const cellStick = (c: MoradaColumn<T>): { className?: string; style?: React.CSSProperties } => {
    if (c.id === firstColId) return { className: stickLeft, style: { left: GUTTER } };
    const r = rightOffset.get(c.id);
    if (r !== undefined) return { className: stickRight, style: { right: r } };
    return {};
  };
  const filler = (key: string) => (!hasFlex ? <span key={key} aria-hidden /> : null);

  const headerCells = (
    <div
      className="sticky top-0 z-10 grid items-center border-b border-border bg-card text-xs text-muted-foreground"
      style={{ gridTemplateColumns: template, height: HEADER_H }}
      role="row"
    >
      <span className={cn(stickLeft, "left-0 h-full")} />
      {visible.map((c, i) => {
        const Icon = c.icon;
        const arrow = arrowFor(c);
        const stick = cellStick(c);
        const thin = narrow(c);
        const canResize = c.resizable !== false && !c.pinRight;
        return (
          <Fragment key={c.id}>
            {!hasFlex && i === fillerAt && filler("filler-h")}
            <span
              role="columnheader"
              aria-sort={arrow === "up" ? "ascending" : arrow === "down" ? "descending" : undefined}
              className={cn("relative h-full flex items-center min-w-0", stick.className)}
              style={stick.style}
            >
              <button
                type="button"
                disabled={!c.sortValue}
                onClick={() => clickSort(c)}
                className={cn(
                  "flex-1 h-full flex items-center gap-1 min-w-0 text-left",
                  thin ? "px-1" : "px-2",
                  c.align === "right" && "justify-end",
                  c.align === "center" && "justify-center",
                  c.sortValue ? "hover:text-foreground cursor-pointer" : "cursor-default",
                )}
                title={c.sortValue ? `Sort by ${c.label}` : undefined}
                data-testid={`${testId}-sort-${c.id}`}
              >
                {Icon && !(thin && arrow) && <Icon className="h-3.5 w-3.5 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />}
                <span className="truncate">{c.label}</span>
                {arrow === "down" && <ArrowDown className="h-3 w-3 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />}
                {arrow === "up" && <ArrowUp className="h-3 w-3 flex-shrink-0 text-[hsl(var(--mdt-faint))]" />}
              </button>
              {canResize && (
                <span
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={`Resize ${c.label}`}
                  onPointerDown={(e) => startResize(c, e)}
                  onDoubleClick={() => state.setWidth(c.id, c.width === "flex" ? c.minWidth ?? DEFAULT_FLEX_MIN : c.width)}
                  className="absolute right-0 top-1.5 bottom-1.5 w-[5px] translate-x-1/2 z-[2] cursor-col-resize rounded-full hover:bg-primary/40 active:bg-primary/60"
                  data-testid={`${testId}-resize-${c.id}`}
                />
              )}
            </span>
          </Fragment>
        );
      })}
      {!hasFlex && fillerAt === visible.length && filler("filler-h")}
      <span className={cn(stickRight, "right-0 h-full flex items-center justify-center")}>
        <button
          type="button"
          onClick={() => state.setPropertiesOpen(true)}
          className="h-6 w-6 flex items-center justify-center rounded text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
          aria-label="Show or hide columns"
          title="Properties"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </span>
    </div>
  );

  const renderRow = (r: T) => {
    const id = rowKey(r);
    const isSel = selected.has(id);
    const muted = rowMuted?.(r);
    const menu = rowMenu?.(r);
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
          "group/row grid border-b border-border text-[13px] transition-colors",
          fixedRows ? "h-9 items-center" : "min-h-[44px] items-start py-1.5",
          onRowClick && "cursor-pointer",
          isSel ? "bg-[hsl(var(--mdt-selected))]" : "bg-card hover:bg-[hsl(var(--mdt-hover))]",
          muted ? "text-[hsl(var(--mdt-faint))]" : "text-foreground",
        )}
        style={{ gridTemplateColumns: template }}
        data-testid={`${testId}-row-${id}`}
        data-selected={isSel || undefined}
      >
        {/* Gutter: checkbox on hover / while selecting */}
        <span
          className={cn(stickLeft, "left-0 self-stretch flex items-center justify-center", selecting || isSel ? "[&>*]:opacity-100" : "[&>*]:opacity-0 group-hover/row:[&>*]:opacity-100 focus-within:[&>*]:opacity-100")}
          onClick={(e) => e.stopPropagation()}
        >
          <RowCheckbox checked={isSel} onChange={(shift) => toggleRow(id, shift)} label="Select row" testId={`${testId}-check-${id}`} />
        </span>
        {visible.map((c, i) => {
          const stick = cellStick(c);
          return (
            <Fragment key={c.id}>
              {!hasFlex && i === fillerAt && filler("filler")}
              <span
                role="cell"
                className={cn(
                  "min-w-0 overflow-hidden",
                  fixedRows ? "whitespace-nowrap" : "whitespace-normal break-words",
                  narrow(c) ? "px-1" : "px-2",
                  c.align === "right" && "text-right tabular-nums",
                  c.align === "center" && "text-center",
                  c.primary && "flex items-center gap-2",
                  stick.className,
                  stick.className && "self-stretch flex items-center",
                  stick.className && c.align === "right" && "justify-end",
                  stick.className && c.align === "center" && "justify-center",
                )}
                style={stick.style}
              >
                {c.primary ? (
                  <>
                    <span className={cn("min-w-0 flex items-center gap-2", fixedRows && "truncate")}>{c.cell(r)}</span>
                    {hoverActions && (
                      <span className="hidden group-hover/row:flex items-center gap-1 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                        {hoverActions(r)}
                      </span>
                    )}
                  </>
                ) : c.cell(r)}
              </span>
            </Fragment>
          );
        })}
        {!hasFlex && fillerAt === visible.length && filler("filler")}
        {/* A row whose menu has nothing in it (null/false) gets no ⋮. */}
        <span className={cn(stickRight, "right-0 self-stretch flex items-center justify-center")} onClick={(e) => e.stopPropagation()}>
          {menu != null && menu !== false && (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100 hover:bg-black/5"
                  aria-label="Row actions"
                  data-testid={`${testId}-menu-${id}`}
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">{menu}</DropdownMenuContent>
            </DropdownMenu>
          )}
        </span>
      </div>
    );
  };

  const pager = (g: Group<T>, shown: T[]) => (
    <div className="flex items-center h-8 border-b border-border bg-card text-xs" key={`pager-${g.key}`}>
      <span className="sticky left-0 flex items-center gap-3" style={{ paddingLeft: GUTTER + 8 }}>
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
    </div>
  );

  const drawLine = (line: Line<T>): React.ReactNode => {
    if (line.kind === "row") {
      const id = line.key;
      return (
        <RowShell key={id} r={line.r} isSel={selected.has(id)} selecting={selecting} version={version} render={() => renderRow(line.r)} />
      );
    }
    if (line.kind === "pager") {
      const g = line.g;
      return pager(g, g.rows.slice(0, line.shown));
    }
    if (line.kind === "add") {
      return (
        <button
          key="add"
          type="button"
          onClick={() => onAdd?.(null)}
          className="w-full flex items-center h-9 text-[13px] text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
          data-testid={`${testId}-add`}
        >
          <span className="sticky left-0 flex items-center gap-1.5" style={{ paddingLeft: GUTTER + 8 }}>
            <Plus className="h-3.5 w-3.5" />{addLabel}
          </span>
        </button>
      );
    }
    const g = line.g;
    const groupIds = g.rows.map(rowKey);
    const allSelected = selecting && groupIds.length > 0 && groupIds.every((id) => selected.has(id));
    return (
      <GroupRow
        key={line.key}
        g={g}
        collapsed={line.collapsed}
        onToggle={() => state.toggleCollapsed(g.key)}
        onAdd={onAdd ? () => onAdd(g.key) : undefined}
        addLabel={addLabel}
        testId={testId}
        menu={group?.menu?.(g.key)}
        selectAll={selecting && g.rows.length > 0 ? (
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
    );
  };

  // Virtual window: only with fixed row heights and a long list.
  const virtual = fixedRows && lines.length >= virtualizeAt;
  let body: React.ReactNode;
  if (!virtual) {
    body = lines.map(drawLine);
  } else {
    const total = offsets[lines.length];
    const lo = Math.max(0, view.top - OVERSCAN_PX);
    const hi = view.top + view.h + OVERSCAN_PX;
    let start = 0;
    let a = 0; let b = lines.length - 1;
    while (a <= b) { const m = (a + b) >> 1; if (offsets[m + 1] <= lo) a = m + 1; else { start = m; b = m - 1; } }
    let end = start;
    while (end < lines.length && offsets[end] < hi) end++;
    body = (
      <>
        <div style={{ height: offsets[start] }} aria-hidden />
        {lines.slice(start, end).map(drawLine)}
        <div style={{ height: total - offsets[end] }} aria-hidden data-testid={`${testId}-virtual-tail`} />
      </>
    );
  }

  return (
    <>
      {filterBar}
      {/* One continuous table in a bordered box that scrolls both ways, so the header and pinned columns stay put. */}
      <div
        ref={boxRef}
        className="mdt dt-autohide-scrollbar min-h-0 max-h-full overflow-auto rounded-lg border border-border bg-card"
        data-testid={testId}
        data-virtual={virtual || undefined}
      >
        <div style={{ minWidth }} className="[&>*:last-child]:border-b-0">
          {headerCells}
          {body}
          {/* Room so the floating bulk bar never covers the last row. */}
          {selecting && bulkActions.length > 0 && <div className="h-16" aria-hidden />}
        </div>

        {selecting && bulkActions.length > 0 && (
          <BulkBar count={selected.size} actions={bulkActions} rows={selectedRows} onClear={clearSelection} />
        )}
      </div>
    </>
  );
}

// ── pieces ──────────────────────────────────────────────────────────────────
/** A 34px full-width divider row inside the table: chevron, pill, count, + on the right. */
function GroupRow<T>({ g, collapsed, onToggle, onAdd, addLabel, selectAll, menu, testId }: {
  g: Group<T>;
  menu?: React.ReactNode;
  collapsed: boolean;
  onToggle: () => void;
  onAdd?: () => void;
  addLabel: string;
  selectAll?: React.ReactNode;
  testId: string;
}) {
  return (
    <div
      className="flex items-center border-b border-border bg-[hsl(var(--mdt-hover))]"
      style={{ height: GROUP_H }}
      role="row"
      data-testid={`${testId}-group-${g.key}`}
    >
      {/* Stays in view when the table scrolls sideways. */}
      <span className="sticky left-0 flex items-center bg-inherit h-full">
        <span className="flex items-center justify-center" style={{ width: GUTTER }}>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-label={collapsed ? `Open ${g.label}` : `Collapse ${g.label}`}
            className="h-6 w-6 flex items-center justify-center rounded text-muted-foreground hover:bg-black/5"
            data-testid={`mdt-toggle-${g.key}`}
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
        </span>
        <button type="button" onClick={onToggle} className="flex items-center gap-2.5 px-2 min-w-0">
          <TonePill caps color={g.tone}>{g.label}</TonePill>
          <span className="text-xs tabular-nums text-[hsl(var(--mdt-faint))]">{g.rows.length}</span>
        </button>
      </span>
      <span className="flex-1" />
      <span className="sticky right-0 flex items-center bg-inherit h-full">
        <span className="pr-2">{selectAll}</span>
        {menu != null && menu !== false && <GroupMenu label={g.label} testId={`${testId}-group-menu-${g.key}`}>{menu}</GroupMenu>}
        <span className="flex items-center justify-center" style={{ width: MENU }}>
          {onAdd && (
            <button
              type="button"
              onClick={onAdd}
              className="h-6 w-6 flex items-center justify-center rounded text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-black/5"
              aria-label={`${addLabel} to ${g.label}`}
              title={`${addLabel} to ${g.label}`}
              data-testid={`${testId}-add-${g.key}`}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          )}
        </span>
      </span>
    </div>
  );
}

/** A group's own ⋮ (the category's Edit / Merge / Archive). */
function GroupMenu({ label, testId, children }: { label: string; testId: string; children: React.ReactNode }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="h-6 w-6 flex items-center justify-center rounded text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-black/5"
          aria-label={`${label} options`}
          data-testid={testId}
        >
          <MoreVertical className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Phone section header. */
function GroupHeader<T>({ g, collapsed, onToggle, menu, testId }: { g: Group<T>; collapsed: boolean; onToggle: () => void; menu?: React.ReactNode; testId: string }) {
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
      {menu != null && menu !== false && (
        <span className="ml-auto"><GroupMenu label={g.label} testId={`${testId}-group-menu-${g.key}`}>{menu}</GroupMenu></span>
      )}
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
