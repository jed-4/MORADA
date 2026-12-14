import { ARCHIVED_READ_ONLY_CODE, ARCHIVED_READ_ONLY_MESSAGE, isArchivedEstimate } from "@shared/estimateStatus";
/**
 * POST /api/estimates/:id/move — one move in the estimate tree (revamp PR 2).
 *
 * Writes ONE row: the moved group or line gets its new parent and a
 * fractional key between its new neighbours. A group's children follow it
 * through parent_group_id; a line's sub-items (assembly components) carry a
 * copy of groupId, so those are updated with it in the same transaction.
 * The only other write is the rare one-off keying of siblings that predate
 * 0171 or came from an insert path that sets no position.
 *
 * Validation is shared/estimateTree.ts validateMove — the same rules the
 * client uses to decide where a drop indicator may show.
 */
import { and, eq, inArray } from "drizzle-orm";
import * as schema from "@shared/schema";
import { db } from "../db";
import {
  compareTreeRows,
  containerSiblings,
  keyBetween,
  materialisePositions,
  validateMove,
  type MoveRequest,
  type TreeGroup,
  type TreeLine,
} from "@shared/estimateTree";

export class TreeMoveError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export interface TreeMoveResult {
  itemId: string;
  itemType: MoveRequest["itemType"];
  newParentId: string | null;
  position: string;
  /** Siblings that were given a key on the way (normally empty). */
  keyed: Array<{ id: string; position: string }>;
  /** Before-state, for history / undo. */
  before: { parentId: string | null; position: string | null };
}

export async function moveEstimateTreeItem(
  estimate: { id: string; isLocked?: boolean | null; status?: string | null },
  move: MoveRequest,
): Promise<TreeMoveResult> {
  // Archived = read-only (round 2 §9) — separate from the lock.
  if (isArchivedEstimate(estimate.status)) {
    throw new TreeMoveError(409, ARCHIVED_READ_ONLY_CODE, ARCHIVED_READ_ONLY_MESSAGE);
  }
  if (estimate.isLocked) {
    throw new TreeMoveError(423, "locked", "This estimate is locked. Unlock it to make changes.");
  }

  return db.transaction(async (tx) => {
    const groups: TreeGroup[] = await tx
      .select({
        id: schema.estimateGroups.id,
        parentGroupId: schema.estimateGroups.parentGroupId,
        position: schema.estimateGroups.position,
        order: schema.estimateGroups.order,
      })
      .from(schema.estimateGroups)
      .where(eq(schema.estimateGroups.estimateId, estimate.id));

    const lines: TreeLine[] = move.itemType === "line"
      ? await tx
        .select({
          id: schema.estimateItems.id,
          groupId: schema.estimateItems.groupId,
          parentItemId: schema.estimateItems.parentItemId,
          position: schema.estimateItems.position,
          order: schema.estimateItems.order,
        })
        .from(schema.estimateItems)
        .where(eq(schema.estimateItems.estimateId, estimate.id))
      : [];

    const verdict = validateMove({ groups, lines }, move);
    if (!verdict.ok) {
      throw new TreeMoveError(verdict.error === "not_found" ? 404 : 400, verdict.error, verdict.message);
    }

    const rows: Array<TreeGroup | TreeLine> = move.itemType === "group" ? groups : lines;
    const moved = rows.find((r) => r.id === move.itemId)!;
    const before = {
      parentId: (move.itemType === "group" ? (moved as TreeGroup).parentGroupId : (moved as TreeLine).groupId) ?? null,
      position: moved.position ?? null,
    };

    // Siblings in the new container, all keyed.
    const siblings = containerSiblings(rows, move.itemType, move.newParentId, move.itemId);
    const keyed = materialisePositions(siblings);
    if (keyed.length > 0) {
      const table = move.itemType === "group" ? schema.estimateGroups : schema.estimateItems;
      for (const k of keyed) {
        await tx.update(table).set({ position: k.position }).where(eq(table.id, k.id));
      }
      const byId = new Map(keyed.map((k) => [k.id, k.position]));
      for (const s of siblings) if (byId.has(s.id)) s.position = byId.get(s.id)!;
      siblings.sort(compareTreeRows);
    }

    // The requested key, unless it collides with a sibling (stale client
    // cache): then the slot just after it. No key = end of the container.
    let position: string;
    const taken = new Set(siblings.map((s) => s.position));
    if (move.newPosition && !taken.has(move.newPosition)) {
      position = move.newPosition;
    } else if (move.newPosition) {
      const next = siblings.find((s) => (s.position as string) > (move.newPosition as string));
      position = keyBetween(move.newPosition, next?.position ?? null);
    } else {
      position = keyBetween(siblings[siblings.length - 1]?.position ?? null, null);
    }

    if (move.itemType === "group") {
      await tx.update(schema.estimateGroups)
        .set({ parentGroupId: move.newParentId, position, updatedAt: new Date() })
        .where(and(eq(schema.estimateGroups.id, move.itemId), eq(schema.estimateGroups.estimateId, estimate.id)));
    } else {
      await tx.update(schema.estimateItems)
        .set({ groupId: move.newParentId, position, updatedAt: new Date() })
        .where(and(eq(schema.estimateItems.id, move.itemId), eq(schema.estimateItems.estimateId, estimate.id)));
      const subIds = lines.filter((l) => l.parentItemId === move.itemId).map((l) => l.id);
      if (subIds.length > 0) {
        await tx.update(schema.estimateItems)
          .set({ groupId: move.newParentId })
          .where(inArray(schema.estimateItems.id, subIds));
      }
    }

    return { itemId: move.itemId, itemType: move.itemType, newParentId: move.newParentId, position, keyed, before };
  });
}
