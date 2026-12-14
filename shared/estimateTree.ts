/**
 * The estimate tree — groups, subgroups and lines — and how things move in it.
 * Shared by the server (POST /api/estimates/:id/move) and the client
 * (optimistic moves, drop targets), so both refuse exactly the same moves.
 *
 * Ordering: `position` is a fractional-indexing key (migration 0171). A move
 * gives the moved row a key between its new neighbours and writes ONLY that
 * row — siblings never renumber. Moving a group carries its children through
 * parent_group_id.
 *
 * Legacy `order`: ~30 readers (proposals, PDF, assemblies) still sort by the
 * integer `order`. The server derives `order` from position on read
 * (`withDerivedOrder`), so they keep working unchanged. Rows inserted by paths
 * that set no position sort after positioned rows, by `order` then id, and get
 * a real key the next time their container takes a move.
 */
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

/** Max group nesting: group › subgroup › sub-subgroup. */
export const MAX_GROUP_DEPTH = 3;

export type TreeItemType = "group" | "line";

export interface TreeGroup {
  id: string;
  parentGroupId?: string | null;
  position?: string | null;
  order?: number | null;
}

export interface TreeLine {
  id: string;
  groupId?: string | null;
  parentItemId?: string | null;
  position?: string | null;
  order?: number | null;
}

export interface MoveRequest {
  itemId: string;
  itemType: TreeItemType;
  /** Group to move into; null = top level (groups) / ungrouped (lines). */
  newParentId: string | null;
  /** Fractional key for the new slot. Omitted = end of the new container. */
  newPosition?: string | null;
}

export type MoveError = "not_found" | "bad_parent" | "cycle" | "depth" | "sub_item" | "bad_position";

/** Plain byte order — positions are ASCII, so this matches COLLATE "C". */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The one sort order for siblings: position, then legacy order, then id. */
export function compareTreeRows(a: { id: string; position?: string | null; order?: number | null }, b: { id: string; position?: string | null; order?: number | null }): number {
  const ap = a.position ?? null;
  const bp = b.position ?? null;
  if (ap !== null && bp !== null && ap !== bp) return cmpStr(ap, bp);
  if (ap !== null && bp === null) return -1;
  if (ap === null && bp !== null) return 1;
  const ao = a.order ?? 0;
  const bo = b.order ?? 0;
  if (ao !== bo) return ao - bo;
  return cmpStr(a.id, b.id);
}

export function isValidPosition(key: unknown): key is string {
  if (typeof key !== "string" || key.length === 0 || key.length > 200) return false;
  try {
    // Throws on a malformed key.
    generateKeyBetween(key, null);
    return true;
  } catch {
    return false;
  }
}

/** Key for a slot between two neighbours (either may be null = edge). */
export function keyBetween(before: string | null | undefined, after: string | null | undefined): string {
  return generateKeyBetween(before ?? null, after ?? null);
}

export function keysFor(n: number): string[] {
  return generateNKeysBetween(null, null, n);
}

/** 1 = top-level group. 0 if unknown. Stops on a loop. */
export function groupDepth(groups: TreeGroup[], id: string): number {
  const byId = new Map(groups.map((g) => [g.id, g]));
  let depth = 0;
  let cur = byId.get(id);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    depth++;
    cur = cur.parentGroupId ? byId.get(cur.parentGroupId) : undefined;
  }
  return depth;
}

/** Levels in a group's subtree, counting itself (a leaf group = 1). */
export function subtreeHeight(groups: TreeGroup[], id: string, seen = new Set<string>()): number {
  if (seen.has(id)) return 0;
  seen.add(id);
  let max = 0;
  for (const g of groups) if (g.parentGroupId === id) max = Math.max(max, subtreeHeight(groups, g.id, seen));
  return 1 + max;
}

/** Is `id` the group itself or anywhere beneath `ancestorId`? */
export function isInSubtree(groups: TreeGroup[], ancestorId: string, id: string): boolean {
  const byId = new Map(groups.map((g) => [g.id, g]));
  let cur: TreeGroup | undefined = byId.get(id);
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    if (cur.id === ancestorId) return true;
    seen.add(cur.id);
    cur = cur.parentGroupId ? byId.get(cur.parentGroupId) : undefined;
  }
  return false;
}

/** Group ids in the subtree under `id` (excluding itself). */
export function descendantGroupIds(groups: TreeGroup[], id: string): string[] {
  const out: string[] = [];
  const walk = (pid: string, seen: Set<string>) => {
    for (const g of groups) {
      if (g.parentGroupId === pid && !seen.has(g.id)) {
        seen.add(g.id);
        out.push(g.id);
        walk(g.id, seen);
      }
    }
  };
  walk(id, new Set([id]));
  return out;
}

/** Can this move happen? Same answer on server and client. */
export function validateMove(tree: { groups: TreeGroup[]; lines: TreeLine[] }, move: MoveRequest): { ok: true } | { ok: false; error: MoveError; message: string } {
  const { groups, lines } = tree;
  if (move.newPosition != null && !isValidPosition(move.newPosition)) {
    return { ok: false, error: "bad_position", message: "That position isn't valid." };
  }
  const parent = move.newParentId ? groups.find((g) => g.id === move.newParentId) : null;
  if (move.newParentId && !parent) {
    return { ok: false, error: "bad_parent", message: "That group isn't in this estimate." };
  }
  if (move.itemType === "line") {
    const line = lines.find((l) => l.id === move.itemId);
    if (!line) return { ok: false, error: "not_found", message: "Line not found." };
    if (line.parentItemId) {
      return { ok: false, error: "sub_item", message: "Move the line it belongs to instead." };
    }
    return { ok: true };
  }
  const group = groups.find((g) => g.id === move.itemId);
  if (!group) return { ok: false, error: "not_found", message: "Group not found." };
  if (move.newParentId && isInSubtree(groups, group.id, move.newParentId)) {
    return { ok: false, error: "cycle", message: "A group can't go inside itself." };
  }
  const parentDepth = move.newParentId ? groupDepth(groups, move.newParentId) : 0;
  if (parentDepth + subtreeHeight(groups, group.id) > MAX_GROUP_DEPTH) {
    return { ok: false, error: "depth", message: `Groups go ${MAX_GROUP_DEPTH} levels deep at most.` };
  }
  return { ok: true };
}

/** Siblings of a move's target container, sorted, excluding the moved row. */
export function containerSiblings<T extends TreeGroup | TreeLine>(rows: T[], itemType: TreeItemType, parentId: string | null, excludeId?: string): T[] {
  return rows
    .filter((r) => {
      if (r.id === excludeId) return false;
      if (itemType === "group") return ((r as TreeGroup).parentGroupId ?? null) === parentId;
      const l = r as TreeLine;
      return !l.parentItemId && (l.groupId ?? null) === parentId;
    })
    .sort(compareTreeRows);
}

/**
 * Keys for a container's rows that have none yet, appended after the last
 * positioned row. Returns only the rows that need a write.
 */
export function materialisePositions<T extends { id: string; position?: string | null; order?: number | null }>(sortedSiblings: T[]): Array<{ id: string; position: string }> {
  const lastKeyed = [...sortedSiblings].reverse().find((r) => r.position);
  const missing = sortedSiblings.filter((r) => !r.position);
  if (missing.length === 0) return [];
  const keys = generateNKeysBetween(lastKeyed?.position ?? null, null, missing.length);
  return missing.map((r, i) => ({ id: r.id, position: keys[i] }));
}

/** Key for inserting at `index` among sorted, fully-keyed siblings. */
export function positionAtIndex(sortedSiblings: Array<{ position?: string | null }>, index: number): string {
  const i = Math.max(0, Math.min(index, sortedSiblings.length));
  return keyBetween(sortedSiblings[i - 1]?.position ?? null, sortedSiblings[i]?.position ?? null);
}

/**
 * Set `order` = rank among siblings by position, for every row. What the
 * legacy readers of `order` see. Pure — returns new objects.
 */
export function withDerivedOrder<T extends { id: string; position?: string | null; order?: number | null }>(rows: T[], containerOf: (r: T) => string): T[] {
  const buckets = new Map<string, T[]>();
  for (const r of rows) {
    const k = containerOf(r);
    const b = buckets.get(k) ?? [];
    b.push(r);
    buckets.set(k, b);
  }
  const rank = new Map<string, number>();
  for (const b of Array.from(buckets.values())) {
    b.sort(compareTreeRows).forEach((r, i) => rank.set(r.id, i));
  }
  // Same overall shape the old `ORDER BY order` gave: by rank, ties by key.
  return rows
    .map((r) => ({ ...r, order: rank.get(r.id) ?? 0 }))
    .sort((a, b) => (a.order as number) - (b.order as number) || compareTreeRows(a, b));
}

export const groupContainer = (g: TreeGroup) => `g:${g.parentGroupId ?? ""}`;
export const lineContainer = (l: TreeLine) => (l.parentItemId ? `i:${l.parentItemId}` : `l:${l.groupId ?? ""}`);

/**
 * Apply a validated move to an in-memory tree (client optimistic update, and
 * the server's response). Lines carry their sub-items' groupId along.
 */
export function applyMove<G extends TreeGroup, L extends TreeLine>(tree: { groups: G[]; lines: L[] }, move: MoveRequest & { newPosition: string }): { groups: G[]; lines: L[] } {
  if (move.itemType === "group") {
    const groups = tree.groups.map((g) => (g.id === move.itemId ? { ...g, parentGroupId: move.newParentId, position: move.newPosition } : g));
    return { groups: withDerivedOrder(groups, groupContainer) as G[], lines: tree.lines };
  }
  const lines = tree.lines.map((l) => {
    if (l.id === move.itemId) return { ...l, groupId: move.newParentId, position: move.newPosition };
    if (l.parentItemId === move.itemId) return { ...l, groupId: move.newParentId };
    return l;
  });
  return { groups: tree.groups, lines: withDerivedOrder(lines, lineContainer) as L[] };
}

export type DropEdge = "above" | "below" | "inside";

/**
 * Turn "dropped X above/below/inside Y" into a move with a real key. Every
 * way of moving — drag, Move to…, Make top-level, keyboard — goes through
 * this, so they all land rows in the same slots.
 *
 * `target` is a group or line id (its type is looked up). Dropping a line
 * onto a group (any edge) puts it at the end of that group; dropping a group
 * onto a line is refused (null). `inside` only applies to groups.
 */
export function resolveDrop(
  tree: { groups: TreeGroup[]; lines: TreeLine[] },
  dragged: { id: string; type: TreeItemType },
  target: { id: string; type: TreeItemType },
  edge: DropEdge,
): (MoveRequest & { newPosition: string }) | null {
  const rows: Array<TreeGroup | TreeLine> = dragged.type === "group" ? tree.groups : tree.lines;
  let parentId: string | null;
  let index: number;

  if (dragged.type === "group") {
    if (target.type !== "group") return null;
    const t = tree.groups.find((g) => g.id === target.id);
    if (!t) return null;
    if (edge === "inside") {
      parentId = t.id;
      index = Number.MAX_SAFE_INTEGER;
    } else {
      parentId = t.parentGroupId ?? null;
      const sib = containerSiblings(rows, "group", parentId, dragged.id);
      const at = sib.findIndex((s) => s.id === t.id);
      index = at < 0 ? sib.length : at + (edge === "below" ? 1 : 0);
    }
  } else if (target.type === "group") {
    parentId = target.id;
    index = Number.MAX_SAFE_INTEGER;
  } else {
    const t = tree.lines.find((l) => l.id === target.id);
    if (!t) return null;
    // A sub-item target means its parent line's slot.
    const anchor = t.parentItemId ? tree.lines.find((l) => l.id === t.parentItemId) ?? t : t;
    parentId = anchor.groupId ?? null;
    const sib = containerSiblings(rows, "line", parentId, dragged.id);
    const at = sib.findIndex((s) => s.id === anchor.id);
    index = at < 0 ? sib.length : at + (edge === "above" ? 0 : 1);
  }

  const siblings = containerSiblings(rows, dragged.type, parentId, dragged.id);
  // Unkeyed siblings (pre-0171 inserts) have no key to sit between; put the
  // row after the last keyed one and let the server key the rest.
  const keyed = siblings.filter((s) => s.position);
  const slot = Math.min(index, keyed.length);
  const move = { itemId: dragged.id, itemType: dragged.type, newParentId: parentId, newPosition: positionAtIndex(keyed, slot) };
  return validateMove(tree, move).ok ? move : null;
}

type Tree = { groups: TreeGroup[]; lines: TreeLine[] };
type Subject = { id: string; type: TreeItemType };

function parentOf(tree: Tree, s: Subject): string | null {
  if (s.type === "group") return tree.groups.find((g) => g.id === s.id)?.parentGroupId ?? null;
  return tree.lines.find((l) => l.id === s.id)?.groupId ?? null;
}

/** Alt+↑ / Alt+↓: swap with the sibling above / below. Null at an edge. */
export function nudgeMove(tree: Tree, s: Subject, dir: "up" | "down"): (MoveRequest & { newPosition: string }) | null {
  const parent = parentOf(tree, s);
  const rows: Array<TreeGroup | TreeLine> = s.type === "group" ? tree.groups : tree.lines;
  const all = containerSiblings(rows, s.type, parent);
  const i = all.findIndex((r) => r.id === s.id);
  if (i < 0) return null;
  const neighbour = all[dir === "up" ? i - 1 : i + 1];
  if (!neighbour) return null;
  return resolveDrop(tree, s, { id: neighbour.id, type: s.type }, dir === "up" ? "above" : "below");
}

/**
 * Tab: a group becomes the last child of the group just above it (same
 * level). Lines don't indent — they live in groups, not under other lines.
 */
export function indentMove(tree: Tree, s: Subject): (MoveRequest & { newPosition: string }) | null {
  if (s.type !== "group") return null;
  const all = containerSiblings(tree.groups, "group", parentOf(tree, s));
  const i = all.findIndex((g) => g.id === s.id);
  const above = i > 0 ? all[i - 1] : null;
  if (!above) return null;
  return resolveDrop(tree, s, { id: above.id, type: "group" }, "inside");
}

/**
 * Shift+Tab: leave the current parent and sit just after it. A line in a
 * top-level group goes to Ungrouped.
 */
export function outdentMove(tree: Tree, s: Subject): (MoveRequest & { newPosition: string }) | null {
  const parent = parentOf(tree, s);
  if (!parent) return null;
  if (s.type === "group") return resolveDrop(tree, s, { id: parent, type: "group" }, "below");
  const grand = tree.groups.find((g) => g.id === parent)?.parentGroupId ?? null;
  if (grand) return resolveDrop(tree, s, { id: grand, type: "group" }, "inside");
  const ungrouped = containerSiblings(tree.lines, "line", null, s.id).filter((l) => l.position);
  const m = { itemId: s.id, itemType: "line" as const, newParentId: null, newPosition: positionAtIndex(ungrouped, ungrouped.length) };
  return validateMove(tree, m).ok ? m : null;
}

/** "1", "1.2", "1.2.3" — the optional outline-number column. */
export function outlineNumbers(groups: TreeGroup[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (parentId: string | null, prefix: string, seen: Set<string>) => {
    containerSiblings(groups, "group", parentId).forEach((g, i) => {
      if (seen.has(g.id)) return;
      seen.add(g.id);
      const n = prefix ? `${prefix}.${i + 1}` : String(i + 1);
      out.set(g.id, n);
      walk(g.id, n, seen);
    });
  };
  walk(null, "", new Set());
  return out;
}
