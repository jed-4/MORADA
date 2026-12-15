/**
 * Drag and drop on the estimate grid with Pragmatic drag and drop (revamp
 * PR 3), replacing dnd-kit. Three pieces:
 *
 *  - useTreeDraggable: a row or group registers its GRIP as the draggable.
 *    Only the grip: Pragmatic marks its element `draggable`, and a draggable
 *    row would stop you drag-selecting text in its cells.
 *  - useEstimateTreeDnd: one monitor for the whole page. Each frame it
 *    measures the visible rows, asks treeDropTarget where the pointer points,
 *    checks the tree allows it (resolveDrop) and hands the answer to the
 *    overlay. On drop it calls the move hook, so drag goes through the same
 *    one-row endpoint, optimistic update and Undo as everything else.
 *  - TreeDropOverlay: the drop line / "Move into" tint, drawn once over the
 *    grid. Rows never re-render while dragging; only this does.
 *
 * Also: a pill under the pointer (name + amount, or "N items"), several
 * selected lines dragged as one stack, auto-scroll at the grid's edges, and a
 * collapsed group opens after the pointer rests on it for 500ms.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { draggable, dropTargetForElements, monitorForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { setCustomNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview";
import { pointerOutsideOfPreview } from "@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview";
import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { autoScrollForElements } from "@atlaskit/pragmatic-drag-and-drop-auto-scroll/element";
import { announce } from "@atlaskit/pragmatic-drag-and-drop-live-region";
import { resolveDrop, groupDepth, descendantGroupIds, type TreeGroup, type TreeLine } from "@shared/estimateTree";
import { cardGapLineY, pickTreeDrop, rowBoundaryLineY, LEVEL_PX, NAME_INSET_PX, type CardRect, type MeasuredRow, type TreeDrop } from "./treeDropTarget";

const TREE_KEY = "morada-estimate-tree";
type Subject = { id: string; type: "group" | "line" };
const isTreeData = (d: Record<string | symbol, unknown>) => d[TREE_KEY] === true;

const HOVER_OPEN_MS = 500;

// ── Draggable ───────────────────────────────────────────────────────────────

export function useTreeDraggable(
  handleRef: React.RefObject<HTMLElement>,
  subject: Subject,
  enabled: boolean,
): boolean {
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const el = handleRef.current;
    if (!el || !enabled) return;
    return draggable({
      element: el,
      getInitialData: () => ({ [TREE_KEY]: true, id: subject.id, type: subject.type }),
      onDragStart: () => setDragging(true),
      onDrop: () => setDragging(false),
    });
  }, [handleRef, subject.id, subject.type, enabled]);
  return dragging;
}

// ── Overlay store ───────────────────────────────────────────────────────────

type OverlayState =
  | null
  | { kind: "line"; top: number; left: number; width: number }
  | { kind: "inside"; top: number; left: number; width: number; height: number; label: string };

function createStore() {
  let state: OverlayState = null;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(next: OverlayState) {
      if (JSON.stringify(next) === JSON.stringify(state)) return;
      state = next;
      subs.forEach((f) => f());
    },
    subscribe(f: () => void) {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
}
export type TreeOverlayStore = ReturnType<typeof createStore>;

export function TreeDropOverlay({ store }: { store: TreeOverlayStore }) {
  const s = useSyncExternalStore(store.subscribe, store.get, store.get);
  if (!s) return null;
  if (s.kind === "line") {
    // Round 5 §29: a 2px plum line (#A08DB3 in dark) with a 6px dot at its
    // left end, centred on \`top\`. Fixed-position, so the layout never moves.
    return (
      <div
        aria-hidden
        className="pointer-events-none fixed z-[60]"
        style={{ top: s.top - 1, left: s.left, width: s.width, height: 2 }}
        data-testid="tree-drop-line"
      >
        <div className="absolute inset-0 rounded-full bg-[#87749A] dark:bg-[#A08DB3]" />
        <div className="absolute -left-[3px] -top-[2px] h-1.5 w-1.5 rounded-full bg-[#87749A] dark:bg-[#A08DB3]" data-testid="tree-drop-line-dot" />
      </div>
    );
  }
  // Dropping INTO a group: no line — the whole target card takes a #F3EFF6
  // tint (a 10% wash, so its rows still read through) and a 1px outline.
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed z-[60] rounded-[8px] bg-[rgba(135,95,165,0.1)] shadow-[inset_0_0_0_1px_#87749A] dark:bg-[rgba(160,141,179,0.12)] dark:shadow-[inset_0_0_0_1px_#A08DB3]"
      style={{ top: s.top, left: s.left, width: s.width, height: s.height }}
      data-testid="tree-drop-inside"
    >
      <span className="absolute right-3 top-2 whitespace-nowrap rounded-md bg-primary px-2 py-0.5 text-[11.5px] font-medium text-primary-foreground shadow-sm">
        {s.label}
      </span>
    </div>
  );
}

// ── The page's monitor ──────────────────────────────────────────────────────

type GroupRow = TreeGroup & { name?: string | null; isCollapsed?: boolean | null };
type LineRow = TreeLine & { name?: string | null };

export interface TreeDndOptions {
  scrollEl: HTMLElement | null;
  enabled: boolean;
  /** Read at drag time, so the hook never holds stale rows. */
  read: () => {
    groups: GroupRow[];
    lines: LineRow[];
    selectedItems: Set<string>;
    selectedGroups: Set<string>;
    collapsedItems: Set<string>;
    outline: Map<string, string>;
  };
  /** Pill text for what is being dragged. */
  describe: (subjects: Subject[]) => { title: string; chip?: string; count?: number };
  onDrop: (subjects: Subject[], target: Subject | null, edge: "above" | "below" | "inside") => void;
  onOpenGroup: (groupId: string) => void;
  /**
   * Whether a drop is allowed. Default: what the estimate tree accepts
   * (resolveDrop). The template grid, which has its own tree, passes its own.
   */
  canDrop?: (subjects: Subject[], target: Subject, edge: "above" | "below" | "inside") => boolean;
}

export function useEstimateTreeDnd(opts: TreeDndOptions) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const storeRef = useRef<TreeOverlayStore>();
  if (!storeRef.current) storeRef.current = createStore();
  const store = storeRef.current;

  useEffect(() => {
    const el = opts.scrollEl;
    if (!el || !opts.enabled) return;

    let subjects: Subject[] = [];
    let last: TreeDrop | null = null;
    let startX = 0;
    let hover: { id: string; since: number; done: boolean } | null = null;

    const pick = (x: number, y: number) => {
      const o = optsRef.current;
      const t = o.read();
      const dragType = subjects[0]?.type ?? "line";
      const rows = measure(t, subjects, dragType);
      let drop = pickTreeDrop({ x, y, startX, dragType, rows });
      // Only show what the tree will accept.
      if (drop && drop.target) {
        const edge = drop.kind === "inside" ? "inside" : drop.edge;
        const ok = o.canDrop
          ? o.canDrop(subjects, drop.target, edge)
          : !!resolveDrop({ groups: t.groups, lines: t.lines }, subjects[0], drop.target, edge);
        if (!ok) drop = null;
        // A no-op drop (onto itself) shows nothing either.
        else if (subjects.some((s) => s.id === drop!.target!.id)) drop = null;
      }
      last = drop;
      if (!drop) return store.set(null);

      // Rows run the full table width; draw only over the part on screen, or
      // the "Move into" label lands past the right edge.
      const vis = el.getBoundingClientRect();
      if (drop.kind === "between") {
        hover = null;
        // Round 5 §29 (drawing only — the target above is unchanged).
        const card = drop.target?.type === "group" ? cardRectOf(drop.target.id) : null;
        if (card) {
          // Beside a group: in the gap between the floating cards, card-wide.
          const others = allCardRects().filter((c) => c !== card && !sameRect(c, card));
          const left = Math.max(vis.left, card.left);
          const right = Math.min(vis.right, card.right);
          store.set({ kind: "line", top: cardGapLineY(card, others, drop.edge), left, width: Math.max(40, right - left) });
          return;
        }
        // Between lines: on the hairline between the two rows.
        const left = Math.max(vis.left, drop.left + NAME_INSET_PX + drop.depth * LEVEL_PX);
        const right = Math.min(vis.right, drop.right);
        const top = drop.target ? rowBoundaryLineY(drop.lineY) : drop.lineY;
        store.set({ kind: "line", top, left, width: Math.max(40, right - left) });
        return;
      }
      const header = document.querySelector(`[data-group-header-id="${drop.target.id}"]`) as HTMLElement | null;
      // The whole card takes the tint, clipped to what's on screen.
      const cardEl = document.querySelector(`[data-sortable-group-id="${drop.target.id}"]`) as HTMLElement | null;
      const cr = (cardEl ?? header)?.getBoundingClientRect();
      const r = cr && { top: Math.max(vis.top, cr.top), bottom: Math.min(vis.bottom, cr.bottom), left: cr.left, right: cr.right, height: 0 };
      if (r) r.height = Math.max(0, r.bottom - r.top);
      if (!r || r.height === 0) return store.set(null);
      const g = t.groups.find((x) => x.id === drop!.target!.id);
      let label = `Move into ${g?.name || "group"}`;
      if (dragType === "group") {
        const kids = t.groups.filter((x) => x.parentGroupId === g?.id && !subjects.some((s) => s.id === x.id)).length;
        const base = t.outline.get(g?.id ?? "");
        if (base) label += ` → becomes ${base}.${kids + 1}`;
      }
      const left = Math.max(vis.left, r.left);
      const right = Math.min(vis.right, r.right);
      store.set({ kind: "inside", top: r.top, left, width: Math.max(40, right - left), height: r.height, label });

      // Rest on a collapsed group to open it.
      if (g?.isCollapsed) {
        const now = performance.now();
        if (!hover || hover.id !== g.id) hover = { id: g.id, since: now, done: false };
        else if (!hover.done && now - hover.since >= HOVER_OPEN_MS) {
          hover.done = true;
          o.onOpenGroup(g.id);
        }
      } else hover = null;
    };

    return combine(
      // The drop zone is the page's main area, not just the grid: the grip
      // sits at the grid's left edge, and pulling left to lift a row out a
      // level has to stay "over" something. Released anywhere else, or
      // Escape, and nothing happens.
      dropTargetForElements({
        element: (el.closest("main") as HTMLElement | null) ?? el,
        canDrop: ({ source }) => isTreeData(source.data),
      }),
      autoScrollForElements({ element: el, canScroll: ({ source }) => isTreeData(source.data) }),
      monitorForElements({
        canMonitor: ({ source }) => isTreeData(source.data),
        onGenerateDragPreview: ({ source, nativeSetDragImage }) => {
          const s = { id: String(source.data.id), type: source.data.type as Subject["type"] };
          const d = optsRef.current.describe(subjectsFor(s, optsRef.current.read()));
          setCustomNativeDragPreview({
            nativeSetDragImage,
            getOffset: pointerOutsideOfPreview({ x: "12px", y: "8px" }),
            render: ({ container }) => {
              container.appendChild(pill(d));
            },
          });
        },
        onDragStart: ({ source, location }) => {
          const s = { id: String(source.data.id), type: source.data.type as Subject["type"] };
          subjects = subjectsFor(s, optsRef.current.read());
          startX = location.initial.input.clientX;
          last = null;
          hover = null;
          const d = optsRef.current.describe(subjects);
          announce(`Dragging ${d.count && d.count > 1 ? `${d.count} items` : d.title}`);
        },
        onDrag: ({ location }) => pick(location.current.input.clientX, location.current.input.clientY),
        onDrop: ({ location }) => {
          // Where it was released is what the drop means; the last frame's
          // answer can be a frame old.
          if (subjects.length && location.current.dropTargets.length) {
            pick(location.current.input.clientX, location.current.input.clientY);
          }
          const drop = last;
          store.set(null);
          last = null;
          hover = null;
          const moved = subjects;
          subjects = [];
          // Released outside the grid, or Escape: nothing happens.
          if (!drop || location.current.dropTargets.length === 0) return;
          if (drop.kind === "inside") optsRef.current.onDrop(moved, drop.target, "inside");
          else optsRef.current.onDrop(moved, drop.target, drop.edge);
        },
      }),
    );
  }, [opts.scrollEl, opts.enabled, store]);

  return { store };
}

function cardRectOf(id: string): CardRect | null {
  const r = document.querySelector(`[data-sortable-group-id="${id}"]`)?.getBoundingClientRect();
  return r && r.height > 0 ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right } : null;
}
function allCardRects(): CardRect[] {
  return Array.from(document.querySelectorAll("[data-sortable-group-id]"))
    .map((e) => e.getBoundingClientRect())
    .filter((r) => r.height > 0)
    .map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right }));
}
const sameRect = (a: CardRect, b: CardRect) => a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right;

/** One row, or every selected line when the grabbed line is one of them. */
function subjectsFor(s: Subject, t: ReturnType<TreeDndOptions["read"]>): Subject[] {
  if (s.type !== "line" || t.selectedGroups.size > 0 || t.selectedItems.size < 2 || !t.selectedItems.has(s.id)) return [s];
  const byId = new Map(t.lines.map((l) => [l.id, l]));
  const sel = t.selectedItems;
  // Screen order, and a sub-item rides with its parent if both are picked.
  const order = Array.from(document.querySelectorAll("[data-sortable-id]")).map((e) => e.getAttribute("data-sortable-id")!);
  const rank = new Map(order.map((id, i) => [id, i]));
  return Array.from(sel)
    .filter((id) => byId.has(id) && !(byId.get(id)!.parentItemId && sel.has(byId.get(id)!.parentItemId!)))
    .sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9))
    .map((id) => ({ id, type: "line" as const }));
}

/** The visible rows, in screen order, minus what is being dragged. */
function measure(t: ReturnType<TreeDndOptions["read"]>, subjects: Subject[], dragType: "group" | "line"): MeasuredRow[] {
  const groupsById = new Map(t.groups.map((g) => [g.id, g]));
  const dragged = new Set(subjects.map((s) => s.id));
  const blocked = new Set<string>();
  // Inside a collapsed group: clipped, not removed, so still measurable.
  for (const g of t.groups) if (g.isCollapsed) for (const d of descendantGroupIds(t.groups, g.id)) blocked.add(d);
  if (dragType === "group") for (const s of subjects) { blocked.add(s.id); for (const d of descendantGroupIds(t.groups, s.id)) blocked.add(d); }

  const rows: MeasuredRow[] = [];
  document.querySelectorAll<HTMLElement>("[data-group-header-id]").forEach((el) => {
    const id = el.getAttribute("data-group-header-id")!;
    const g = groupsById.get(id);
    if (!g || blocked.has(id)) return;
    const r = el.getBoundingClientRect();
    if (r.height === 0) return;
    const card = document.querySelector(`[data-sortable-group-id="${id}"]`)?.getBoundingClientRect();
    rows.push({
      id, type: "group", top: r.top, bottom: r.bottom, left: r.left, right: r.right,
      depth: groupDepth(t.groups, id) - 1,
      parentId: g.parentGroupId ?? null,
      collapsed: !!g.isCollapsed,
      cardBottom: card ? card.bottom : r.bottom,
    });
  });
  if (dragType === "line") {
    const linesById = new Map(t.lines.map((l) => [l.id, l]));
    document.querySelectorAll<HTMLElement>("[data-sortable-id]").forEach((el) => {
      const id = el.getAttribute("data-sortable-id")!;
      const l = linesById.get(id);
      if (!l || dragged.has(id)) return;
      if (l.parentItemId && (dragged.has(l.parentItemId) || t.collapsedItems.has(l.parentItemId))) return;
      if (l.groupId && (blocked.has(l.groupId) || groupsById.get(l.groupId)?.isCollapsed)) return;
      const r = el.getBoundingClientRect();
      if (r.height === 0) return;
      const base = l.groupId ? groupDepth(t.groups, l.groupId) : 0;
      rows.push({
        id, type: "line", top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        depth: base + (l.parentItemId ? 1 : 0),
        parentId: l.groupId ?? null,
        isSubItem: !!l.parentItemId,
      });
    });
  }
  return rows.sort((a, b) => a.top - b.top);
}

/** The thing under the pointer (Figma: name + amount chip, or a count badge). */
function pill(d: { title: string; chip?: string; count?: number }): HTMLElement {
  const el = document.createElement("div");
  el.className =
    "flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-[13px] font-medium text-foreground shadow-lg";
  el.style.maxWidth = "360px";
  const grip = document.createElement("span");
  grip.textContent = "⠿";
  grip.className = "text-muted-foreground";
  const name = document.createElement("span");
  name.textContent = d.title;
  name.className = "truncate";
  el.append(grip, name);
  if (d.count && d.count > 1) {
    const b = document.createElement("span");
    b.textContent = `${d.count} items`;
    b.className = "rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground";
    el.append(b);
  } else if (d.chip) {
    const c = document.createElement("span");
    c.textContent = d.chip;
    c.className = "rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground tabular-nums";
    el.append(c);
  }
  return el;
}
