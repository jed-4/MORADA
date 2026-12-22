/**
 * How deep a schedule may nest, and how a flat list of items is turned into the
 * contiguous parent→children→sub-children order both the Gantt and the row
 * drag code render from.
 *
 * This lived inside Gantt.tsx and only ever understood two levels: an item with
 * a grandparent was bucketed under a parent nobody read, so it silently never
 * drew — even though <MoradaScheduleList> has always rendered three levels of
 * the same data. Pulling it out here fixes that, gives the logic somewhere to
 * be tested without standing up React, and lets the schedule TEMPLATE Gantt
 * reuse exactly the ordering the project Gantt uses.
 *
 * Tests: server/__tests__/schedule-nesting.test.ts
 */

export const MAX_NEST_DEPTH = 2;

// Work out, for every visible id, which item it should RENDER under and how
// deep that puts it.
//
// The real parent chain can be arbitrarily deep (nothing in the API stops it)
// but the Gantt only draws MAX_NEST_DEPTH levels. Rather than let a too-deep
// item fall off the page — which is what used to happen, silently — it is
// re-attached to the ancestor that sits one level above the cap. So a
// great-grandchild draws as a sibling of its own parent instead of vanishing.
//
// `parentIdOf` holds REAL parent links; an ancestor that has been filtered out
// of `ids` (by search or a filter pill) is treated as absent, which promotes
// its descendants rather than orphaning them.
export function resolveDisplayParents(
  ids: string[],
  parentIdOf: Map<string, string | null | undefined>,
): { displayParentOf: Map<string, string | null>; depthOf: Map<string, number> } {
  const visible = new Set(ids);
  const displayParentOf = new Map<string, string | null>();
  const depthOf = new Map<string, number>();

  // Ancestors of `id` that are themselves visible, nearest first. A cyclic
  // parent link reports `cyclic` so the caller can strand the row at top level
  // rather than hanging the render — or, worse, leaving it with a parent that
  // is reachable only through itself, which would make it unreachable from any
  // root and so invisible.
  const chainOf = (id: string): { chain: string[]; cyclic: boolean } => {
    const chain: string[] = [];
    const seen = new Set<string>([id]);
    let cur = parentIdOf.get(id);
    while (cur && visible.has(cur)) {
      if (seen.has(cur)) return { chain, cyclic: true };
      chain.push(cur);
      seen.add(cur);
      cur = parentIdOf.get(cur);
    }
    return { chain, cyclic: false };
  };

  for (const id of ids) {
    const { chain, cyclic } = chainOf(id);
    const depth = cyclic ? 0 : Math.min(chain.length, MAX_NEST_DEPTH);
    depthOf.set(id, depth);
    // The ancestor at `depth - 1`. `chain` runs nearest-first, so the ancestor
    // at depth k is chain[chain.length - 1 - k]; for k = depth - 1 that is
    // chain[chain.length - depth].
    displayParentOf.set(id, depth === 0 ? null : chain[chain.length - depth] ?? null);
  }

  return { displayParentOf, depthOf };
}

// Given a flat sequence of visible item ids plus a parent lookup, produce a
// normalized order where every group (parent + its descendants) is contiguous:
// each top-level item appears in `flatOrder` sequence, immediately followed by
// its children (also in `flatOrder` sequence), each of those followed by its
// own children. This guarantees a stray item can never sit between a parent and
// its children — regardless of drag state — so the mid-drag view always matches
// what persists after a refresh.
export function buildNormalizedOrder(
  flatOrder: string[],
  parentIdOf: Map<string, string | null | undefined>,
  collapsedItems: Set<string>,
): string[] {
  const { displayParentOf } = resolveDisplayParents(flatOrder, parentIdOf);

  const topLevel: string[] = [];
  const kidsByParent = new Map<string, string[]>();
  for (const id of flatOrder) {
    const p = displayParentOf.get(id) ?? null;
    if (p) {
      let arr = kidsByParent.get(p);
      if (!arr) {
        arr = [];
        kidsByParent.set(p, arr);
      }
      arr.push(id);
    } else {
      topLevel.push(id);
    }
  }

  // Emit parent-then-descendants depth first.
  //
  // `reached` marks every id the walk *accounted for*, including the ones a
  // collapsed ancestor deliberately hides; `result` holds only the ids that
  // should actually draw. Keeping the two apart is what lets the safety net
  // below tell "hidden on purpose" from "unreachable by accident".
  const result: string[] = [];
  const reached = new Set<string>();
  const markSubtree = (id: string) => {
    if (reached.has(id)) return;
    reached.add(id);
    const kids = kidsByParent.get(id);
    if (kids) for (const k of kids) markSubtree(k);
  };
  const emit = (id: string) => {
    if (reached.has(id)) return;
    reached.add(id);
    result.push(id);
    if (collapsedItems.has(id)) {
      // Hidden by design — account for the subtree so it is not "rescued".
      const kids = kidsByParent.get(id);
      if (kids) for (const k of kids) markSubtree(k);
      return;
    }
    const kids = kidsByParent.get(id);
    if (kids) for (const k of kids) emit(k);
  };
  for (const pid of topLevel) emit(pid);
  // Safety net for the "no visible row is ever dropped" guarantee: anything the
  // walk could not reach at all (only possible via a malformed parent link) is
  // appended at top level rather than disappearing.
  for (const id of flatOrder) emit(id);
  return result;
}

// ── moving a row ────────────────────────────────────────────────────────────

export interface NestItem {
  id: string;
  parentItemId?: string | null;
  sortOrder?: number | null;
  startDate?: Date | string | null;
}

/** The order siblings are shown in, everywhere: as placed, then by date. */
export function bySortOrder(a: NestItem, b: NestItem): number {
  const order = (a.sortOrder ?? Infinity) - (b.sortOrder ?? Infinity);
  if (order) return order; // NaN when both are unplaced, which falls through
  const at = (i: NestItem) => (i.startDate ? new Date(i.startDate).getTime() : Infinity);
  const [x, y] = [at(a), at(b)];
  return x === y ? 0 : x - y;
}

function childrenByParent<T extends NestItem>(items: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const i of items) if (i.parentItemId) map.set(i.parentItemId, [...(map.get(i.parentItemId) ?? []), i]);
  return map;
}

/** An item and everything inside it, and how many levels that is below it. */
function subtree(items: readonly NestItem[], id: string): { ids: Set<string>; height: number } {
  const kids = childrenByParent(items);
  const ids = new Set([id]);
  let height = 0;
  for (let level = [id]; ; height++) {
    level = level.flatMap((p) => (kids.get(p) ?? []).map((k) => k.id)).filter((k) => !ids.has(k));
    if (!level.length) return { ids, height };
    level.forEach((k) => ids.add(k));
  }
}

function depthIn(byId: Map<string, NestItem>, id: string): number {
  const seen = new Set([id]);
  let depth = 0;
  for (let up = byId.get(id)?.parentItemId; up && byId.has(up) && !seen.has(up); up = byId.get(up)?.parentItemId) {
    seen.add(up);
    depth++;
  }
  return depth;
}

/** Where an item goes: under a parent (or none), straight after or before a sibling. Neither means first. */
export interface RowPlace {
  parentId: string | null;
  afterId: string | null;
  beforeId: string | null;
}

export interface RowDrop extends RowPlace {
  /** On a row, to go inside it; or on the line between two. */
  kind: "inside" | "line";
  /** The level it lands at, for indenting the line. */
  depth: number;
  /** The row the line is drawn against, and which side of it. */
  lineId: string;
  lineSide: "above" | "below";
}

/**
 * What letting go here would do. Null where nothing can land (it would nest too deep).
 *
 * `rows` is what's on screen, top to bottom. The middle of a row means inside
 * it; its edges mean the gap above or below, at that row's own level. Pulling
 * left (`outdent`) takes the shallowest level the gap allows, which is how
 * something leaves a phase from its last row. A phase only ever lands between
 * phases, unless it's pulled right (`indent`): passing over the others would
 * otherwise drop it inside one.
 */
export function resolveRowDrop({ rows, items, dragId, over, outdent = false, indent = false }: {
  rows: readonly { id: string; depth: number }[];
  items: readonly NestItem[];
  dragId: string;
  over: { id: string; half: "above" | "below"; middle: boolean };
  outdent?: boolean;
  indent?: boolean;
}): RowDrop | null {
  const byId = new Map(items.map((i) => [i.id, i]));
  const { ids: block, height } = subtree(items, dragId);
  const rest = rows.filter((r) => !block.has(r.id));
  const at = rest.findIndex((r) => r.id === over.id);
  if (at < 0 || !byId.has(dragId)) return null;
  const row = rest[at];
  const isPhase = height > 0 && !byId.get(dragId)!.parentItemId;
  const fits = (parentId: string | null) => (parentId ? depthIn(byId, parentId) + 1 : 0) + height <= MAX_NEST_DEPTH;

  if (over.middle && !outdent && (!isPhase || indent) && byId.get(dragId)!.parentItemId !== row.id) {
    if (!fits(row.id)) return null;
    const inside = (childrenByParent(items).get(row.id) ?? []).slice().sort(bySortOrder);
    return { kind: "inside", parentId: row.id, afterId: inside[inside.length - 1]?.id ?? null, beforeId: null, depth: row.depth + 1, lineId: row.id, lineSide: "below" };
  }

  const prev = over.half === "above" ? at - 1 : at;
  const next = rest[prev + 1];
  const shallowest = next?.depth ?? 0;
  let depth = over.half === "above" ? row.depth : Math.max(row.depth, shallowest);
  if (outdent) depth = Math.min(depth, shallowest);
  if (isPhase) depth = 0;
  depth = Math.min(depth, MAX_NEST_DEPTH - height);

  let a = prev;
  while (a >= 0 && rest[a].depth > depth) a--;
  if (a < 0) {
    const first = rest[0];
    const parentId = byId.get(first.id)?.parentItemId ?? null;
    return fits(parentId) ? { kind: "line", parentId, afterId: null, beforeId: first.id, depth, lineId: first.id, lineSide: "above" } : null;
  }
  const anchor = rest[a];
  if (anchor.depth < depth) {
    return fits(anchor.id) ? { kind: "line", parentId: anchor.id, afterId: null, beforeId: null, depth, lineId: anchor.id, lineSide: "below" } : null;
  }
  // After a group means after the last row of it that's showing.
  let end = a;
  while (rest[end + 1] && rest[end + 1].depth > depth) end++;
  // The anchor's own parent, not the one it's drawn under: a filter can hide that.
  const parentId = byId.get(anchor.id)?.parentItemId ?? null;
  return fits(parentId) ? { kind: "line", parentId, afterId: anchor.id, beforeId: null, depth, lineId: rest[end].id, lineSide: "below" } : null;
}

export interface OrderUpdate { id: string; sortOrder: number; parentItemId?: string | null }

/**
 * Puts one item where a RowPlace says, and renumbers its new siblings. Only
 * what changes comes back. Throws on a move the hierarchy doesn't allow.
 */
export function placeItem(items: readonly NestItem[], id: string, place: RowPlace): OrderUpdate[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const moving = byId.get(id);
  if (!moving) throw new Error("Item not found on this schedule");
  const { ids: block, height } = subtree(items, id);
  const { parentId } = place;
  if (parentId) {
    if (!byId.has(parentId)) throw new Error("Parent must be an item on the same schedule");
    if (block.has(parentId)) throw new Error("An item can't go inside itself");
    if (depthIn(byId, parentId) + 1 + height > MAX_NEST_DEPTH) throw new Error("That would nest more than three levels deep");
  }
  const siblings = items.filter((i) => i.id !== id && (i.parentItemId ?? null) === parentId).sort(bySortOrder);
  const after = siblings.findIndex((s) => s.id === place.afterId);
  const before = siblings.findIndex((s) => s.id === place.beforeId);
  siblings.splice(after >= 0 ? after + 1 : before >= 0 ? before : place.afterId ? siblings.length : 0, 0, moving);

  const updates: OrderUpdate[] = [];
  siblings.forEach((s, n) => {
    const sortOrder = (n + 1) * 10;
    const reparented = s.id === id && (moving.parentItemId ?? null) !== parentId;
    if (reparented) updates.push({ id, sortOrder, parentItemId: parentId });
    else if (s.sortOrder !== sortOrder) updates.push({ id: s.id, sortOrder });
  });
  // Already in that order, whatever its numbers are.
  const was = items.filter((i) => (i.parentItemId ?? null) === parentId).sort(bySortOrder);
  if ((moving.parentItemId ?? null) === parentId && was.every((s, n) => s.id === siblings[n].id)) return [];
  return updates;
}

/** Every item in date order within its own parent, however deep. */
export function dateOrder(items: readonly NestItem[]): OrderUpdate[] {
  const ids = new Set(items.map((i) => i.id));
  const kids = childrenByParent(items);
  // A group starts when the first thing inside it does.
  const startOf = (i: NestItem, seen = new Set<string>()): number => {
    if (seen.has(i.id)) return Infinity;
    seen.add(i.id);
    const inside = (kids.get(i.id) ?? []).map((k) => startOf(k, seen));
    if (inside.length) return Math.min(...inside);
    const t = i.startDate ? new Date(i.startDate).getTime() : NaN;
    return Number.isNaN(t) ? Infinity : t;
  };
  const updates: OrderUpdate[] = [];
  const place = (group: NestItem[]) =>
    group
      .map((i) => ({ i, start: startOf(i) }))
      .sort((a, b) => (a.start === b.start ? bySortOrder(a.i, b.i) : a.start - b.start))
      .forEach(({ i }, n) => { if (i.sortOrder !== (n + 1) * 10) updates.push({ id: i.id, sortOrder: (n + 1) * 10 }); });
  place(items.filter((i) => !i.parentItemId || !ids.has(i.parentItemId)));
  kids.forEach((group, parent) => { if (ids.has(parent)) place(group); });
  return updates;
}
