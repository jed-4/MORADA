/**
 * Where a drag on the estimate grid would land (revamp PR 3, Figma "Drag &
 * drop — nesting states"). Pure: the page measures the visible rows and hands
 * them in, so this can be tested with `npx tsx`.
 *
 *  - A group row: top quarter = drop above, bottom quarter = drop below (or
 *    above its first subgroup, or into it, so the line is drawn where the
 *    group really lands), middle half = drop INTO it.
 *  - A line row: top half = above, bottom half = below. Lines have no "into".
 *  - A dragged line over a group row always means "into that group".
 *  - Sideways: every 24px the pointer has moved LEFT since the drag began
 *    lifts a "below" drop one level, while the target is the last thing at
 *    its level. Left only: the grip sits at the far left, so every drag heads
 *    right, and "right = deeper" nested everything dropped mid-row. And
 *    measured from the start, not the row: a straight drag down the grip
 *    column is left of every row's indent and must not lift anything.
 *    Going deeper is the middle of a group row ("into"), or Tab.
 *
 * It answers only "where is the pointer pointing". Whether the tree allows it
 * (depth, cycles) is resolveDrop's call, made by the caller on every frame.
 */

export const INDENT_PX = 24;
/** Where a row's name starts: the checkbox lane, then 20px per level. */
export const NAME_INSET_PX = 40;
export const LEVEL_PX = 20;

export interface MeasuredRow {
  id: string;
  type: "group" | "line";
  top: number;
  bottom: number;
  left: number;
  right: number;
  /** 0 = top-level group / ungrouped line. A line in a top-level group is 1. */
  depth: number;
  /** Parent group (groups) or owning group (lines); null at the top. */
  parentId: string | null;
  isSubItem?: boolean;
  collapsed?: boolean;
  /** Groups: bottom of the whole card, children included. */
  cardBottom?: number;
}

export type TreeDrop =
  | {
      kind: "between";
      /** null = the very end of the top level (or Ungrouped, for lines). */
      target: { id: string; type: "group" | "line" } | null;
      edge: "above" | "below";
      lineY: number;
      depth: number;
      left: number;
      right: number;
    }
  | { kind: "inside"; target: { id: string; type: "group" }; rowId: string };

export interface PickArgs {
  x: number;
  y: number;
  /** Pointer x when the drag began. */
  startX: number;
  dragType: "group" | "line";
  /** Visible rows in screen order, with whatever is being dragged left out. */
  rows: MeasuredRow[];
}

const between = (r: MeasuredRow, edge: "above" | "below"): TreeDrop => ({
  kind: "between",
  target: { id: r.id, type: r.type },
  edge,
  lineY: edge === "above" ? r.top : r.cardBottom ?? r.bottom,
  depth: r.depth,
  left: r.left,
  right: r.right,
});

const inside = (r: MeasuredRow): TreeDrop => ({ kind: "inside", target: { id: r.id, type: "group" }, rowId: r.id });

const contains = (r: MeasuredRow, y: number) => y >= r.top && y < r.bottom;

export function pickTreeDrop(a: PickArgs): TreeDrop | null {
  return a.dragType === "group" ? pickForGroup(a) : pickForLine(a);
}

/** Levels moved left since the drag began (≤ 0). */
function outdent(a: PickArgs): number {
  return Math.min(0, Math.trunc((a.x - a.startX) / INDENT_PX));
}

function pickForGroup(a: PickArgs): TreeDrop | null {
  const headers = a.rows.filter((r) => r.type === "group");
  if (!headers.length) return null;
  const byId = new Map(headers.map((h) => [h.id, h]));
  const childOf = (id: string) => headers.find((h) => h.parentId === id);
  const isLastSibling = (h: MeasuredRow) => {
    const i = headers.indexOf(h);
    return !headers.slice(i + 1).some((o) => o.parentId === h.parentId);
  };

  let drop: TreeDrop | null = null;
  const h = headers.find((r) => contains(r, a.y));
  if (h) {
    const rel = (a.y - h.top) / Math.max(1, h.bottom - h.top);
    const firstChild = h.collapsed ? undefined : childOf(h.id);
    if (rel < 0.25) drop = between(h, "above");
    else if (rel > 0.75) drop = firstChild ? between(firstChild, "above") : h.collapsed ? between(h, "below") : inside(h);
    else drop = inside(h);
  } else if (a.y < headers[0].top) {
    drop = between(headers[0], "above");
  } else {
    // Over a group's lines: the innermost card under the pointer takes it.
    const cards = headers.filter((c) => a.y >= c.top && a.y < (c.cardBottom ?? c.bottom));
    const container = cards[cards.length - 1];
    if (container) drop = inside(container);
    else {
      const next = headers.find((c) => c.top > a.y);
      if (next) drop = between(next, "above");
      else {
        const lastTop = [...headers].reverse().find((c) => c.depth === 0) ?? headers[headers.length - 1];
        drop = between(lastTop, "below");
      }
    }
  }

  // Sideways: out of a parent, from its last child.
  if (drop.kind === "between" && drop.target && drop.edge === "below") {
    let t = byId.get(drop.target.id)!;
    const levels = outdent(a);
    if (levels < 0) {
      for (let k = 0; k < -levels && t.parentId && isLastSibling(t); k++) {
        const up = byId.get(t.parentId);
        if (!up) break;
        t = up;
      }
      drop = { ...(between(t, "below") as Extract<TreeDrop, { kind: "between" }>), lineY: drop.lineY };
    }
  }
  return drop;
}

function pickForLine(a: PickArgs): TreeDrop | null {
  const rows = a.rows;
  if (!rows.length) return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  let r = rows.find((x) => contains(x, a.y));
  if (!r) {
    // In a gap (card padding, the add-line row): the nearest row decides.
    let best: MeasuredRow | undefined;
    let bestD = Infinity;
    for (const x of rows) {
      const d = a.y < x.top ? x.top - a.y : a.y - x.bottom;
      if (d < bestD) { bestD = d; best = x; }
    }
    r = best!;
  }
  if (r.type === "group") return inside(r);
  let drop = between(r, (a.y - r.top) / Math.max(1, r.bottom - r.top) < 0.5 ? "above" : "below");

  // Sideways: off the end of a group, out to its parent (or Ungrouped).
  const levels = outdent(a);
  if (levels < 0 && drop.kind === "between" && drop.edge === "below" && !r.isSubItem && r.parentId) {
    const i = rows.indexOf(r);
    const lastLine = !rows.slice(i + 1).some((o) => o.type === "line" && !o.isSubItem && o.parentId === r!.parentId);
    let g = byId.get(r.parentId);
    const hasSubgroups = g && rows.some((o) => o.type === "group" && o.parentId === g!.id);
    if (lastLine && g && !hasSubgroups) {
      for (let k = 1; k < -levels && g.parentId; k++) {
        const up = byId.get(g.parentId);
        if (!up) break;
        g = up;
      }
      const parent = g.parentId ? byId.get(g.parentId) : undefined;
      if (parent) return inside(parent);
      return {
        kind: "between",
        target: null,
        edge: "below",
        lineY: drop.lineY,
        depth: 0,
        left: g.left,
        right: g.right,
      };
    }
  }
  return drop;
}

// ── Where the indicator is drawn (round 5 §29) ─────────────────────────────
// Visual only: pickTreeDrop above decides the target; these only place the
// line. The overlay is position:fixed, so nothing here moves the layout.

/** Group cards float 8px apart; the line sits in the middle of that gap. */
export const CARD_GAP_PX = 8;

export interface CardRect { top: number; bottom: number; left: number; right: number }

/**
 * The y for a drop line beside a group card: centred in the gap to the
 * neighbouring card (a card within 24px), or half a gap outside the card
 * when it's the first / last — never over a header or content.
 */
export function cardGapLineY(card: CardRect, others: CardRect[], edge: "above" | "below"): number {
  const near = CARD_GAP_PX * 3;
  if (edge === "above") {
    const prev = others
      .filter((o) => o.bottom <= card.top + 0.5 && o.bottom > card.top - near)
      .reduce<number | null>((m, o) => (m === null || o.bottom > m ? o.bottom : m), null);
    return prev === null ? card.top - CARD_GAP_PX / 2 : (prev + card.top) / 2;
  }
  const next = others
    .filter((o) => o.top >= card.bottom - 0.5 && o.top < card.bottom + near)
    .reduce<number | null>((m, o) => (m === null || o.top < m ? o.top : m), null);
  return next === null ? card.bottom + CARD_GAP_PX / 2 : (card.bottom + next) / 2;
}

/**
 * The y for a drop line between two rows: centred on the hairline. A row's
 * hairline is its own 1px bottom border, so the boundary above a row is the
 * previous row's border (0.5px above its top) and below it, its own.
 */
export function rowBoundaryLineY(edgeY: number): number {
  return edgeY - 0.5;
}
