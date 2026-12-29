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
 * Typing into cells: a column with `edit` turns its cells into inputs on
 * click (the title column through its hover pencil, since a click there opens
 * the record). Enter saves and moves down, Tab / Shift+Tab move across the
 * editable cells (wrapping to the next row), Esc cancels, clicking away saves.
 *
 * Child rows: with `subRows`, a row that has children gets a chevron in its
 * title cell and opens to show them, indented, under it (Proposals' earlier
 * revisions, an RFQ's suppliers). Children follow their parent's place in the
 * sort and grouping, keep the order the page gives them, can't be selected,
 * and stay open across visits.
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
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, MoreHorizontal, MoreVertical, Pencil, Plus, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { TonePill } from "./bits";
import { PropertiesPanel, ResponsivePanel } from "./MoradaToolbar";
import type {
  MoradaBulkAction, MoradaCellEdit, MoradaColumn, MoradaGroupOption, MoradaMobileCard, MoradaSortOption,
} from "./types";
import { parseColumnSort, type MoradaTableState } from "./useMoradaTableState";

const GUTTER = 44;
const MENU = 32;
const DEFAULT_FLEX_MIN = 240;
const MIN_COL = 60;
const HEADER_H = 28;
const ROW_H = 34;
/** Money / number columns keep 32px clear before the next column. */
const NUM_PAD = 24;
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
  /**
   * The page's own row colouring (money tables: zebra stripes, a tinted
   * category row). A background set here replaces the white row and the hover.
   * Set `--mdt-row-edge` (a box-shadow, e.g. "inset 3px 0 0 hsl(var(--amber))")
   * to mark the row's left edge.
   */
  rowStyle?: (row: T) => React.CSSProperties | undefined;
  /**
   * No toolbar above this table (it sits in a card with its own header): the
   * "+" at the end of the header row opens the Properties panel itself.
   */
  ownProperties?: boolean;
  /**
   * A totals row, drawn in the same columns after every other row and pinned
   * to the bottom of the box while scrolling. It isn't sorted, grouped,
   * clicked or selected. The page works out its figures.
   */
  totalRow?: T;
  /** Pills shown beside the title on hover (Open, Run). */
  hoverActions?: (row: T) => React.ReactNode;
  /** Items for the row's ⋮ menu (DropdownMenuItem elements). */
  rowMenu?: (row: T) => React.ReactNode;
  bulkActions?: MoradaBulkAction<T>[];
  /**
   * Selection kept by the page (row keys), for a page with its own bulk bar.
   * Leave out and the table keeps it. Without bulkActions no bar is shown.
   */
  selected?: ReadonlySet<string>;
  onSelectedChange?: (next: Set<string>) => void;
  /** "+" on each group row, or the "+ Add" row when ungrouped. Gets the group key (null when ungrouped). */
  onAdd?: (groupKey: string | null) => void;
  addLabel?: string;
  mobileCard?: MoradaMobileCard<T>;
  emptyState?: React.ReactNode;
  /** Rows shown per group before "Show all". Leave out to show every row. */
  pageSize?: number;
  /** 34px rows (default), 42px, or "auto" for rows that wrap (thumbnails, notes). */
  rowHeight?: 34 | 36 | 42 | "auto";
  /** Where cells sit in an "auto" row. Default top, for long text; "center" for one- and two-line cells. */
  rowAlign?: "start" | "center";
  /**
   * The Tasks list look: warm tinted group bars, flush on a phone too (with
   * their "+"), and an always-visible ⋯ on each row.
   */
  tintedGroups?: boolean;
  /** Drawn in the gutter in place of the select box, e.g. a task's done tick. */
  leading?: (row: T) => React.ReactNode;
  /** The "+ Add" row under an ungrouped list. On by default when onAdd is given. */
  addRow?: boolean;
  /** A quiet note under the last row. */
  footer?: React.ReactNode;
  /** The list is scrolled near its end: fetch more. */
  onEndReached?: () => void;
  /** The page's own filter chips, shown above the table. */
  filterBar?: React.ReactNode;
  /**
   * Child rows shown under a row when it's opened (chevron in the title cell).
   * Their keys must not clash with any top-level row's key.
   */
  subRows?: (row: T) => T[] | null | undefined;
  /** Draw only the visible rows once the list has this many lines (36px rows only). */
  virtualizeAt?: number;
  testId?: string;
  /**
   * A quiet collapsed section after everything else (estimates: "› Archived · 3").
   * Its rows draw muted, in the order given. Hidden when it has no rows.
   */
  tailSection?: MoradaTailSection<T>;
}

export interface MoradaTailSection<T> {
  key: string;
  label: string;
  rows: T[];
  open: boolean;
  onToggle: () => void;
}

interface Group<T> { key: string; label: string; tone?: string; rows: T[] }
/** One line under the header. Worked out once per data/layout change, not per scroll. */
type Line<T> =
  | { kind: "group"; key: string; g: Group<T>; collapsed: boolean }
  | { kind: "row"; key: string; r: T; depth: 0 | 1; kids: number }
  | { kind: "pager"; key: string; g: Group<T>; shown: number }
  | { kind: "add"; key: string }
  | { kind: "tail"; key: string };
const TAIL_H = 32;
const lineHeight = (k: Line<unknown>["kind"], rowH: number) => (k === "group" ? GROUP_H : k === "pager" ? PAGER_H : k === "tail" ? TAIL_H : k === "row" ? rowH : ROW_H);

/**
 * A row only re-renders when its data, its selected state, selection mode or
 * the table layout (`version`) changes — so scrolling a long list only draws
 * the rows coming into view.
 */
const RowShell = memo(
  function RowShell({ render }: { r: unknown; isSel: boolean; selecting: boolean; version: number; editCol: string | null; open: boolean; render: () => React.ReactNode }) {
    return <>{render()}</>;
  },
  (a, b) => a.r === b.r && a.isSel === b.isSel && a.selecting === b.selecting && a.version === b.version && a.editCol === b.editCol && a.open === b.open,
);

type EditMove = "down" | "next" | "prev" | null;

/**
 * The input that stands in for a cell while it's being typed into. Saves at
 * most once (Enter, Tab and clicking away all end here), and only a change.
 */
function CellEditor<T>({ row, edit, onDone, testId }: {
  row: T;
  edit: MoradaCellEdit<T>;
  onDone: (move: EditMove) => void;
  testId: string;
}) {
  const start = useMemo(() => edit.value(row), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    if (edit.kind !== "date") ref.current?.select();
  }, [edit.kind]);
  const finish = (move: EditMove, keep: boolean) => {
    if (done.current) return;
    if (keep) {
      const value = edit.kind === "number" ? draft.trim() : draft;
      if (value !== start) {
        const problem = edit.validate?.(value, row) ?? null;
        if (problem) { setError(problem); ref.current?.focus(); return; }
        edit.save(row, value);
      }
    }
    done.current = true;
    onDone(move);
  };
  return (
    <span className="relative block w-full" onClick={(e) => e.stopPropagation()}>
      <input
        ref={ref}
        type={edit.kind === "date" ? "date" : "text"}
        inputMode={edit.kind === "number" ? "decimal" : undefined}
        value={draft}
        placeholder={edit.placeholder}
        onChange={(e) => { setDraft(e.target.value); setError(null); }}
        onKeyDown={(e) => {
          // Keep the table's own Esc (clear selection) and the row's click out of it.
          e.stopPropagation();
          if (e.key === "Enter") { e.preventDefault(); finish("down", true); }
          else if (e.key === "Tab") { e.preventDefault(); finish(e.shiftKey ? "prev" : "next", true); }
          else if (e.key === "Escape") { e.preventDefault(); finish(null, false); }
        }}
        onBlur={() => finish(null, true)}
        className={cn(
          "w-full h-7 -my-0.5 px-1.5 rounded-sm bg-card text-[13px] outline-none ring-2 ring-primary/40",
          error && "ring-destructive/60",
          edit.kind === "number" && "text-right tabular-nums",
        )}
        aria-invalid={!!error || undefined}
        data-testid={testId}
      />
      {error && (
        <span className="absolute left-0 top-full mt-1 z-20 whitespace-nowrap rounded bg-destructive px-1.5 py-0.5 text-[11px] text-destructive-foreground">
          {error}
        </span>
      )}
    </span>
  );
}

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
  rows, rowKey, columns, state, groups, sorts, onRowClick, rowMuted, rowStyle, ownProperties, totalRow, hoverActions, rowMenu,
  bulkActions = [], selected: selectedProp, onSelectedChange, onAdd, addLabel = "Add", mobileCard, emptyState, pageSize, rowHeight = 34, rowAlign = "start",
  filterBar, subRows, virtualizeAt = 150, testId = "mdt", tailSection,
  tintedGroups = false, leading, addRow = true, footer, onEndReached,
}: MoradaDataTableProps<T>) {
  const tail = tailSection && tailSection.rows.length > 0 ? tailSection : null;
  const tailIds = useMemo(() => new Set(tail ? tail.rows.map(rowKey) : []), [tail, rowKey]);
  const isMobile = useIsMobile();
  const fixedRows = rowHeight !== "auto";
  const tall = rowHeight === 42;
  const rowH = tall ? 42 : ROW_H;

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
    if (c.width === "flex") return state.widths[c.id] ?? c.minWidth ?? DEFAULT_FLEX_MIN;
    return Math.max(state.widths[c.id] ?? c.width, c.minWidth ?? 0);
  }, [live, state.widths]);
  // Right-aligned (number) columns get NUM_PAD more room, drawn as right padding.
  const padsRight = useCallback((c: MoradaColumn<T>) => c.align === "right" && widthOf(c) > 80, [widthOf]);
  const trackOf = useCallback((c: MoradaColumn<T>) => widthOf(c) + (padsRight(c) ? NUM_PAD : 0), [widthOf, padsRight]);
  const hasFlex = visible.some((c) => c.width === "flex");
  const tracks = visible.map((c) => (c.width === "flex" ? `minmax(${trackOf(c)}px, 1fr)` : `${trackOf(c)}px`));
  const firstRight = visible.findIndex((c) => c.pinRight);
  const fillerAt = firstRight >= 0 ? firstRight : visible.length;
  if (!hasFlex) tracks.splice(fillerAt, 0, "minmax(0, 1fr)");
  const template = [`${GUTTER}px`, ...tracks, `${MENU}px`].join(" ");
  const minWidth = GUTTER + MENU + visible.reduce((n, c) => n + trackOf(c), 0);
  // Right offsets for pinned-right columns (they stack leftwards from the ⋮).
  const rightOffset = useMemo(() => {
    const out = new Map<string, number>();
    let acc = MENU;
    for (let i = visible.length - 1; i >= 0 && visible[i].pinRight; i--) {
      out.set(visible[i].id, acc);
      acc += trackOf(visible[i]);
    }
    return out;
  }, [visible, trackOf]);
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
  const [ownSelected, setOwnSelected] = useState<Set<string>>(new Set());
  const selected = (selectedProp as Set<string> | undefined) ?? ownSelected;
  const selectedNow = useRef(selected); selectedNow.current = selected;
  const onSelChange = useRef(onSelectedChange); onSelChange.current = onSelectedChange;
  const setSelected = useCallback((u: Set<string> | ((prev: Set<string>) => Set<string>)) => {
    const next = typeof u === "function" ? u(selectedNow.current) : u;
    if (next === selectedNow.current) return;
    selectedNow.current = next;
    if (onSelChange.current) onSelChange.current(next); else setOwnSelected(next);
  }, []);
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
  // Ticking rows only means something when there's a bar to act on them.
  const selectable = bulkActions.length > 0 || !!onSelectedChange;
  const selectedRows = useMemo(() => (selecting ? rows.filter((r) => selected.has(rowKey(r))) : []), [selecting, rows, selected, rowKey]);
  const clearSelection = () => setSelected(new Set());

  // ── typing into cells ───────────────────────────────────────────────────
  const [editing, setEditing] = useState<{ row: string; col: string } | null>(null);
  const rowById = useMemo(() => new Map(rows.map((r) => [rowKey(r), r])), [rows, rowKey]);
  const editableCols = useMemo(() => visible.filter((c) => c.edit).map((c) => c.id), [visible]);
  const canEditCell = useCallback((rowId: string, colId: string) => {
    const r = rowById.get(rowId);
    const c = byId.get(colId);
    return !!r && !!c?.edit && (c.edit.canEdit?.(r) ?? true);
  }, [rowById, byId]);
  const startEdit = useCallback((rowId: string, colId: string) => {
    if (isMobile || !canEditCell(rowId, colId)) return;
    setEditing({ row: rowId, col: colId });
  }, [isMobile, canEditCell]);
  const finishEdit = useCallback((from: { row: string; col: string }, move: EditMove) => {
    const order = orderRef.current;
    const cols = editableCols;
    let next: { row: string; col: string } | null = null;
    if (move === "down") {
      for (let i = order.indexOf(from.row) + 1; i < order.length && !next; i++) {
        if (canEditCell(order[i], from.col)) next = { row: order[i], col: from.col };
      }
    } else if (move === "next" || move === "prev") {
      // Walk cell by cell through the editable columns, wrapping onto the next
      // (or previous) row, and stop at the first one this row allows.
      const step = move === "next" ? 1 : -1;
      let ri = order.indexOf(from.row);
      let ci = cols.indexOf(from.col);
      for (let guard = 0; guard < order.length * Math.max(1, cols.length) && !next; guard++) {
        ci += step;
        if (ci >= cols.length) { ci = 0; ri += 1; }
        if (ci < 0) { ci = cols.length - 1; ri -= 1; }
        if (ri < 0 || ri >= order.length) break;
        if (canEditCell(order[ri], cols[ci])) next = { row: order[ri], col: cols[ci] };
      }
    }
    setEditing(next);
  }, [editableCols, canEditCell]);
  // Rows are memoised and keep the handlers they last drew with: read through a ref.
  const editApi = useRef({ startEdit, finishEdit });
  editApi.current = { startEdit, finishEdit };
  // The row being edited left the list (filtered, deleted): stop editing it.
  useEffect(() => {
    if (editing && !rowById.has(editing.row)) setEditing(null);
  }, [editing, rowById]);

  const nothing = !tail && grouped.every((g) => g.rows.length === 0) && !(group && (state.showEmptyGroups || (group.keepEmpty && grouped.length > 0)));

  // Any row with children: then every title cell keeps the chevron's space so titles line up.
  const hasAnyKids = useMemo(() => !!subRows && rows.some((r) => (subRows(r)?.length ?? 0) > 0), [rows, subRows]);

  const lines = useMemo(() => {
    const out: Line<T>[] = [];
    for (const g of grouped) {
      const shown = shownRows(g);
      if (group) {
        const collapsed = state.isCollapsed(g.key);
        out.push({ kind: "group", key: `g-${g.key}`, g, collapsed });
        if (collapsed) continue;
      }
      for (const r of shown) {
        const key = rowKey(r);
        const kids = subRows?.(r) ?? [];
        out.push({ kind: "row", key, r, depth: 0, kids: kids.length });
        if (kids.length && state.isExpanded(key)) {
          for (const c of kids) out.push({ kind: "row", key: rowKey(c), r: c, depth: 1, kids: 0 });
        }
      }
      if (pageSize && g.rows.length > pageSize) out.push({ kind: "pager", key: `p-${g.key}`, g, shown: shown.length });
    }
    if (!group && onAdd && addRow) out.push({ kind: "add", key: "add" });
    if (tail) {
      out.push({ kind: "tail", key: `tail-${tail.key}` });
      if (tail.open) for (const r of tail.rows) out.push({ kind: "row", key: rowKey(r), r, depth: 0, kids: 0 });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grouped, group, state.isCollapsed, state.isExpanded, subRows, expandedGroups, mobileShown, pageSize, isMobile, !!onAdd, addRow, rowKey, tail]);
  const offsets = useMemo(() => {
    const o = new Array<number>(lines.length + 1);
    o[0] = 0;
    for (let i = 0; i < lines.length; i++) o[i + 1] = o[i] + lineHeight(lines[i].kind, rowH);
    return o;
  }, [lines, rowH]);
  // Bumps whenever anything a row draws from (other than its own data) changes.
  const versionRef = useRef(0);
  const version = useMemo(
    () => ++versionRef.current,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns, visible, state.widths, live, hoverActions, rowMenu, onRowClick, rowMuted, rowStyle, fixedRows, testId, tailIds, leading, tall],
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
  // Enter / Tab can move the editor onto a row that's off screen (and, in a
  // big list, not drawn yet): bring it into view so it draws and takes focus.
  useEffect(() => {
    const el = boxRef.current;
    if (!editing || !el) return;
    const idx = lines.findIndex((l) => l.kind === "row" && l.key === editing.row);
    if (idx < 0) return;
    const rowTop = offsets[idx] + HEADER_H;
    const rowBottom = offsets[idx + 1] + HEADER_H;
    if (el.scrollHeight > el.clientHeight + 1) {
      if (rowTop < el.scrollTop + HEADER_H) el.scrollTop = rowTop - HEADER_H;
      else if (rowBottom > el.scrollTop + el.clientHeight) el.scrollTop = rowBottom - el.clientHeight;
    } else {
      el.querySelector(`[data-testid="${testId}-row-${CSS.escape(editing.row)}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }, [editing, lines, offsets, testId]);

  // The marker under the last row comes within a screen of view: ask for more.
  const endRef = useRef<HTMLDivElement>(null);
  const onEnd = useRef(onEndReached); onEnd.current = onEndReached;
  useEffect(() => {
    const el = endRef.current;
    if (!el || !onEndReached) return;
    const io = new IntersectionObserver(
      (entries) => { if (entries.some((e) => e.isIntersecting)) onEnd.current?.(); },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
    // Re-armed as rows arrive: a marker still in view fires again.
  }, [!!onEndReached, rows.length, nothing, isMobile]); // eslint-disable-line react-hooks/exhaustive-deps
  const end = (
    <>
      {footer != null && <div className="px-4 py-3 text-xs text-[hsl(var(--mdt-faint))]" data-testid={`${testId}-footer`}>{footer}</div>}
      {onEndReached && <div ref={endRef} aria-hidden className="h-px" />}
    </>
  );

  // ── render ──────────────────────────────────────────────────────────────
  if (nothing) {
    return (
      <>
        {filterBar}
        <div className="mdt py-16 text-center text-[13px] text-muted-foreground" data-testid={`${testId}-empty`}>{emptyState ?? "Nothing here yet."}</div>
        {end}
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
            <section key={g.key} className={tintedGroups ? undefined : "mb-4"} data-testid={`${testId}-group-${g.key}`}>
              {group && <GroupHeader g={g} collapsed={collapsed} onToggle={() => state.toggleCollapsed(g.key)} menu={group.menu?.(g.key)} testId={testId} tinted={tintedGroups} onAdd={tintedGroups && onAdd ? () => onAdd(g.key) : undefined} addLabel={addLabel} />}
              {!collapsed && shown.map((r) => {
                const id = rowKey(r);
                const muted = rowMuted?.(r);
                return (
                  <div
                    key={id}
                    role="button"
                    tabIndex={0}
                    onClick={() => onRowClick?.(r)}
                    className={cn("flex flex-col gap-0.5 py-2.5 border-b border-border active:bg-[hsl(var(--mdt-hover))]", tintedGroups ? "px-4 gap-1" : "pl-6 pr-1", muted && "text-[hsl(var(--mdt-faint))]")}
                    data-testid={`${testId}-card-${id}`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="mt-[3px] flex-shrink-0">{mobileCard.icon?.(r)}</span>
                      <span className="flex-1 min-w-0 line-clamp-2 text-sm">{mobileCard.title(r)}</span>
                      {mobileCard.trailing?.(r)}
                    </div>
                    {mobileCard.meta && <div className={cn("flex items-center gap-1.5 min-w-0 text-xs text-[hsl(var(--mdt-faint))]", tintedGroups && "pl-[30px]")}>{mobileCard.meta(r)}</div>}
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
        {tail && (
          <section data-testid={`${testId}-tail-${tail.key}`}>
            <TailRow tail={tail} testId={testId} />
            {tail.open && tail.rows.map((r) => {
              const id = rowKey(r);
              return (
                <div
                  key={id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onRowClick?.(r)}
                  className="flex flex-col gap-0.5 py-2.5 pl-6 pr-1 border-b border-border text-[#898680] dark:text-[#A39E98] active:bg-[hsl(var(--mdt-hover))]"
                  data-testid={`${testId}-card-${id}`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="mt-[3px] flex-shrink-0 opacity-60">{mobileCard.icon?.(r)}</span>
                    <span className="flex-1 min-w-0 line-clamp-2 text-sm">{mobileCard.title(r)}</span>
                    {mobileCard.trailing?.(r)}
                  </div>
                  {mobileCard.meta && <div className="flex items-center gap-1.5 min-w-0 text-xs">{mobileCard.meta(r)}</div>}
                </div>
              );
            })}
          </section>
        )}
        {end}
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
      className={cn(
        "sticky top-0 z-10 grid items-center border-b border-border bg-card text-[11px] font-medium uppercase tracking-[0.04em] text-muted-foreground",
        // Buttons reset their case, so the capitals need passing on.
        tintedGroups && "[&_button]:uppercase",
      )}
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
                  padsRight(c) && "pr-8",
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
        {ownProperties ? (
          <ResponsivePanel
            open={state.propertiesOpen}
            onOpenChange={state.setPropertiesOpen}
            title="Properties"
            testId="panel-properties"
            trigger={<button
          data-testid={`${testId}-properties`}
          type="button"
          className="h-6 w-6 flex items-center justify-center rounded text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
          aria-label="Show or hide columns"
          title="Properties"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>}
          >
            <PropertiesPanel columns={columns} state={state} />
          </ResponsivePanel>
        ) : (
          <button
          type="button"
          onClick={() => state.setPropertiesOpen(true)}
          className="h-6 w-6 flex items-center justify-center rounded text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
          aria-label="Show or hide columns"
          title="Properties"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        )}
      </span>
    </div>
  );

  const renderRow = (r: T, depth: 0 | 1 = 0, kids = 0, total = false) => {
    const id = rowKey(r);
    const isSel = !total && depth === 0 && selected.has(id);
    const muted = !total && (tailIds.has(id) || rowMuted?.(r));
    const menu = total ? null : rowMenu?.(r);
    const open = kids > 0 && state.isExpanded(id);
    // The chevron (or its space, so titles line up) and the child indent.
    const nest = hasAnyKids ? (
      depth === 1 ? (
        <span className="w-9 flex-shrink-0" aria-hidden />
      ) : kids > 0 ? (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); state.toggleExpanded(id); }}
          aria-expanded={open}
          aria-label={open ? "Hide the rows under this one" : `Show ${kids} row${kids === 1 ? "" : "s"} under this one`}
          title={open ? "Hide" : `Show ${kids}`}
          className="h-5 w-5 -ml-1 flex-shrink-0 flex items-center justify-center rounded text-muted-foreground hover:bg-black/5"
          data-testid={`${testId}-expand-${id}`}
        >
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
      ) : (
        <span className="w-5 -ml-1 flex-shrink-0" aria-hidden />
      )
    ) : null;
    return (
      <div
        key={id}
        role="row"
        aria-selected={isSel}
        aria-level={hasAnyKids ? depth + 1 : undefined}
        onClick={total ? undefined : (e) => {
          if (depth === 0 && selecting && (e.metaKey || e.ctrlKey || e.shiftKey)) { toggleRow(id, e.shiftKey); return; }
          onRowClick?.(r);
        }}
        className={cn(
          "group/row grid border-b border-border text-[13px] transition-colors",
          fixedRows ? cn(tall ? "h-[42px]" : "h-[34px]", "items-center") : cn("min-h-[44px] py-1.5", rowAlign === "center" ? "items-center" : "items-start"),
          onRowClick && !total && "cursor-pointer",
          total ? "sticky bottom-0 z-[3] border-t border-b-0 font-semibold bg-[hsl(var(--mdt-hover))] shadow-[0_-1px_0_hsl(var(--border))]" : isSel ? "bg-[hsl(var(--mdt-selected))]" : depth === 1 ? "bg-[hsl(var(--mdt-hover))] hover:bg-[hsl(var(--mdt-selected))]" : "bg-card hover:bg-[hsl(var(--mdt-hover))]",
          muted ? "text-[hsl(var(--mdt-faint))]" : "text-foreground",
        )}
        style={{ gridTemplateColumns: template, ...rowStyle?.(r) }}
        data-testid={total ? `${testId}-total` : `${testId}-row-${id}`}
        data-selected={isSel || undefined}
      >
        {/* Gutter: checkbox on hover / while selecting */}
        <span
          style={{ boxShadow: "var(--mdt-row-edge, none)" }}
          className={cn(stickLeft, "left-0 self-stretch flex items-center justify-center", leading || selecting || isSel ? "[&>*]:opacity-100" : "[&>*]:opacity-0 group-hover/row:[&>*]:opacity-100 focus-within:[&>*]:opacity-100")}
          onClick={(e) => e.stopPropagation()}
        >
          {leading && !total && !selectable && leading(r)}
          {depth === 0 && selectable && !total && <RowCheckbox checked={isSel} onChange={(shift) => toggleRow(id, shift)} label="Select row" testId={`${testId}-check-${id}`} />}
        </span>
        {visible.map((c, i) => {
          const stick = cellStick(c);
          const isEditing = editing?.row === id && editing.col === c.id;
          const editable = !total && !!c.edit && !isMobile && (c.edit.canEdit?.(r) ?? true);
          const editor = isEditing && c.edit ? (
            <CellEditor
              row={r}
              edit={c.edit}
              onDone={(move) => editApi.current.finishEdit({ row: id, col: c.id }, move)}
              testId={`${testId}-edit-${c.id}-${id}`}
            />
          ) : null;
          return (
            <Fragment key={c.id}>
              {!hasFlex && i === fillerAt && filler("filler")}
              <span
                role="cell"
                onClick={editable && !c.primary && !isEditing ? (e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.stopPropagation();
                  editApi.current.startEdit(id, c.id);
                } : undefined}
                className={cn(
                  editable && !c.primary && !isEditing && "cursor-text hover:shadow-[inset_0_0_0_1px_hsl(var(--border))] rounded-sm",
                  isEditing && "overflow-visible",
                  "min-w-0 overflow-hidden",
                  fixedRows ? "whitespace-nowrap" : "whitespace-normal break-words",
                  narrow(c) ? "px-1" : "px-2",
                  padsRight(c) && "pr-8",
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
                {editor ?? (c.primary ? (
                  <>
                    {nest}
                    <span className={cn("min-w-0 flex items-center gap-2", fixedRows && "truncate")}>{c.cell(r)}</span>
                    {editable && (
                      <button
                        type="button"
                        className="hidden group-hover/row:flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-black/5"
                        onClick={(e) => { e.stopPropagation(); editApi.current.startEdit(id, c.id); }}
                        aria-label={`Edit ${c.label.toLowerCase()}`}
                        title="Edit"
                        data-testid={`${testId}-edit-start-${c.id}-${id}`}
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    )}
                    {hoverActions && !total && (
                      <span className="hidden group-hover/row:flex items-center gap-1 flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                        {hoverActions(r)}
                      </span>
                    )}
                  </>
                ) : c.cell(r))}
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
                  className="h-6 w-6 rounded flex items-center justify-center text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(pointer:coarse)]:opacity-100 hover:bg-black/5 data-[always]:opacity-100"
                  data-always={tintedGroups || undefined}
                  aria-label="Row actions"
                  data-testid={`${testId}-menu-${id}`}
                >
                  {tintedGroups ? <MoreHorizontal className="h-3.5 w-3.5" /> : <MoreVertical className="h-3.5 w-3.5" />}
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
        <RowShell key={id} r={line.r} isSel={line.depth === 0 && selected.has(id)} selecting={selecting} version={version} editCol={editing?.row === id ? editing.col : null} open={line.kids > 0 && state.isExpanded(id)} render={() => renderRow(line.r, line.depth, line.kids)} />
      );
    }
    if (line.kind === "pager") {
      const g = line.g;
      return pager(g, g.rows.slice(0, line.shown));
    }
    if (line.kind === "tail") return tail ? <TailRow key={line.key} tail={tail} testId={testId} /> : null;
    if (line.kind === "add") {
      return (
        <button
          key="add"
          type="button"
          onClick={() => onAdd?.(null)}
          className="w-full flex items-center h-[34px] text-[13px] text-[hsl(var(--mdt-faint))] hover:text-foreground hover:bg-[hsl(var(--mdt-hover))]"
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
        tinted={tintedGroups}
        testId={testId}
        menu={group?.menu?.(g.key)}
        summary={group?.summary?.(g.key, g.rows)}
        selectAll={selectable && selecting && g.rows.length > 0 ? (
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
        className="mdt dt-autohide-scrollbar flex-1 min-h-0 max-h-full overflow-auto bg-card"
        data-testid={testId}
        data-virtual={virtual || undefined}
      >
        <div style={{ minWidth }}>
          {headerCells}
          {body}
          {totalRow !== undefined && renderRow(totalRow, 0, 0, true)}
          {(footer != null || onEndReached) && <div className="sticky left-0 w-fit">{end}</div>}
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
/** The collapsed tail section's one quiet row: chevron · label · count, a hairline above. */
function TailRow<T>({ tail, testId }: { tail: MoradaTailSection<T>; testId: string }) {
  const Chevron = tail.open ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      onClick={tail.onToggle}
      aria-expanded={tail.open}
      className="flex w-full items-center border-t border-[#EFECE7] dark:border-[#36332F] text-[12px] text-[#898680] dark:text-[#A39E98] hover:text-[#6B6561] dark:hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary"
      style={{ height: TAIL_H }}
      data-testid={`${testId}-tail-toggle-${tail.key}`}
      data-open={tail.open ? "true" : "false"}
    >
      <span className="sticky left-0 flex items-center gap-1" style={{ paddingLeft: GUTTER - 6 }}>
        <Chevron className="h-3.5 w-3.5" aria-hidden />
        <span>{tail.label}</span>
        <span aria-hidden>·</span>
        <span className="tabular-nums" data-testid={`${testId}-tail-count-${tail.key}`}>{tail.rows.length}</span>
      </span>
    </button>
  );
}

/** A 34px full-width divider row inside the table: chevron, pill, count, + on the right. */
function GroupRow<T>({ g, collapsed, onToggle, onAdd, addLabel, selectAll, menu, summary, testId, tinted }: {
  g: Group<T>;
  tinted?: boolean;
  summary?: React.ReactNode;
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
      className={cn("flex items-center border-b border-border", tinted ? "bg-[hsl(var(--mdt-group))]" : "bg-[hsl(var(--mdt-hover))]")}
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
        {summary != null && summary !== false && (
          <span className="pr-3 flex items-center gap-4 text-xs tabular-nums text-muted-foreground whitespace-nowrap" data-testid={`${testId}-group-summary-${g.key}`}>
            {summary}
          </span>
        )}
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
function GroupHeader<T>({ g, collapsed, onToggle, menu, testId, tinted, onAdd, addLabel }: {
  g: Group<T>; collapsed: boolean; onToggle: () => void; menu?: React.ReactNode; testId: string;
  tinted?: boolean; onAdd?: () => void; addLabel?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2.5", tinted ? "h-[34px] px-3 border-b border-border bg-[hsl(var(--mdt-group))]" : "h-10", !tinted && collapsed && "border-b border-border")}>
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
      <button type="button" onClick={onToggle} className="flex items-center gap-2.5 min-w-0">
        <TonePill caps color={g.tone} className="min-w-0"><span className="truncate">{g.label}</span></TonePill>
        <span className="text-xs tabular-nums text-[hsl(var(--mdt-faint))]">{g.rows.length}</span>
      </button>
      {menu != null && menu !== false && (
        <span className="ml-auto"><GroupMenu label={g.label} testId={`${testId}-group-menu-${g.key}`}>{menu}</GroupMenu></span>
      )}
      {onAdd && (
        <button
          type="button"
          onClick={onAdd}
          className="ml-auto h-8 w-8 flex-shrink-0 -mr-1 flex items-center justify-center rounded text-muted-foreground"
          aria-label={`${addLabel} to ${g.label}`}
          data-testid={`${testId}-add-${g.key}`}
        >
          <Plus className="h-4 w-4" />
        </button>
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
