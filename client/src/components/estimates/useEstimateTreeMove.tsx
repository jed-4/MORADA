/**
 * Moves in the estimate tree (revamp PR 2): drag, Move to…, Make top-level
 * and keyboard all call `move`. It
 *   1. resolves the drop to a parent + fractional key (shared/estimateTree),
 *   2. applies it to the items/groups cache at once (optimistic),
 *   3. POSTs /api/estimates/:id/move, which writes one row,
 *   4. on failure rolls the cache back and says why,
 *   5. on success shows "Moved … · Undo". The moves of one action share a
 *      history batch id (sent as a header), so the server records them as
 *      one change: the toast's Undo, Ctrl/⌘+Z and the History popover all
 *      undo the lot. The toast puts the rows back on screen at once, then
 *      asks the server to undo that batch.
 */
import { useCallback, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { HISTORY_BATCH_HEADER } from "@shared/estimateHistory";
import { historyUndo } from "./useEstimateHistory";
import {
  applyMove,
  indentMove,
  nudgeMove,
  outdentMove,
  resolveDrop,
  validateMove,
  type DropEdge,
  type MoveRequest,
  type TreeGroup,
  type TreeItemType,
  type TreeLine,
} from "@shared/estimateTree";

type Row = { id: string; name?: string | null } & Record<string, any>;

export interface TreeMoveIntent {
  dragged: { id: string; type: TreeItemType };
  target: { id: string; type: TreeItemType };
  edge: DropEdge;
}

export function useEstimateTreeMove(estimateId: string | undefined, opts: { locked?: boolean; archived?: boolean } = {}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const itemsKey = ["/api/estimates", estimateId, "items"];
  const groupsKey = ["/api/estimates", estimateId, "groups"];
  const inFlight = useRef(0);

  const read = () => ({
    groups: (queryClient.getQueryData<Row[]>(groupsKey) ?? []) as Array<Row & TreeGroup>,
    lines: (queryClient.getQueryData<Row[]>(itemsKey) ?? []) as Array<Row & TreeLine>,
  });

  const write = (tree: { groups: Row[]; lines: Row[] }) => {
    queryClient.setQueryData(groupsKey, tree.groups);
    queryClient.setQueryData(itemsKey, tree.lines);
  };

  const nameOf = (type: TreeItemType, id: string | null) => {
    if (!id) return type === "group" ? "top level" : "Ungrouped";
    const { groups, lines } = read();
    const row = (type === "group" ? groups : lines).find((r) => r.id === id);
    return row?.name || (type === "group" ? "group" : "line");
  };

  const mutation = useMutation({
    mutationFn: async ({ batchId, ...m }: MoveRequest & { newPosition: string; batchId: string }) => {
      return (await apiRequest(`/api/estimates/${estimateId}/move`, "POST", m, { [HISTORY_BATCH_HEADER]: batchId })) as {
        position: string;
        before: { parentId: string | null; position: string | null };
      };
    },
  });

  type Resolved = MoveRequest & { newPosition: string };

  /**
   * Apply fully-resolved moves, in order, as one action: one optimistic
   * update, the POSTs one after another (a later key may sit next to an
   * earlier one), one toast, one Undo that puts every row back. Returns
   * false if refused before anything was sent.
   */
  const commitBatch = useCallback(
    (moves: Resolved[], label: { undo?: boolean; title?: string } = {}) => {
      if (!estimateId || !moves.length) return false;
      if (opts.locked) {
        toast(opts.archived
          ? { title: "Archived · read-only", description: "Restore it to make changes." }
          : { title: "Estimate is locked", description: "Unlock it to move things." });
        return false;
      }
      const prev = read();
      let next: ReturnType<typeof read> = prev;
      const befores: Array<{ m: Resolved; parentId: string | null; position: string | null; name?: string | null }> = [];
      for (const m of moves) {
        const verdict = validateMove(next, m);
        if (!verdict.ok) {
          toast({ title: "Can't move there", description: verdict.message });
          return false;
        }
        const moved = (m.itemType === "group" ? prev.groups : prev.lines).find((r) => r.id === m.itemId);
        befores.push({
          m,
          parentId: (m.itemType === "group" ? moved?.parentGroupId : moved?.groupId) ?? null,
          position: moved?.position ?? null,
          name: moved?.name,
        });
        next = applyMove(next, m) as typeof next;
      }
      write(next);
      inFlight.current++;
      const batchId = crypto.randomUUID();
      (async () => {
        try {
          for (const m of moves) {
            const res = await mutation.mutateAsync({ ...m, batchId });
            // Server may have nudged the key (stale cache / unkeyed siblings).
            if (res.position !== m.newPosition) write(applyMove(read(), { ...m, newPosition: res.position }));
          }
          const first = befores[0];
          const what = moves.length > 1 ? `${moves.length} items` : first.name || (first.m.itemType === "group" ? "Group" : "Line");
          const where = nameOf("group", first.m.newParentId);
          const undoNow = async () => {
            // Back on screen at once; the server undoes the batch behind it.
            const now = read();
            let back = now;
            for (const b of [...befores].reverse()) {
              back = applyMove(back, {
                itemId: b.m.itemId, itemType: b.m.itemType, newParentId: b.parentId,
                newPosition: b.position ?? (b.m.newPosition as string),
              }) as typeof back;
            }
            write(back);
            try {
              await historyUndo(queryClient, estimateId, batchId);
            } catch (err: any) {
              write(now);
              toast({
                title: "Couldn't undo that move",
                description: err?.message?.replace(/^\d+:\s*/, "").replace(/^\{"error":"(.*?)".*$/, "$1") || "Please try again.",
                variant: "destructive",
              });
            }
          };
          toast({
            // Long enough to reach Undo (Radix's default is 5s).
            duration: 10_000,
            title: label.title ?? (first.m.newParentId ? `Moved ${what} to ${where}` : `Moved ${what}${first.m.itemType === "group" ? " to top level" : " to Ungrouped"}`),
            action: (
              <ToastAction altText="Undo move" onClick={() => void undoNow()}>
                Undo
              </ToastAction>
            ),
          });
        } catch (err: any) {
          write(prev);
          toast({ title: "Couldn't move that", description: err?.message?.replace(/^\d+:\s*/, "") || "Please try again.", variant: "destructive" });
        } finally {
          inFlight.current--;
          // Re-sync once the last of a burst of moves lands; derived `order`
          // and any server-keyed siblings come back with it.
          if (inFlight.current === 0) {
            queryClient.invalidateQueries({ queryKey: itemsKey });
            queryClient.invalidateQueries({ queryKey: groupsKey });
          }
        }
      })();
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [estimateId, opts.locked, opts.archived],
  );

  const commit = useCallback(
    (m: Resolved, label: { undo?: boolean } = {}) => commitBatch([m], label),
    [commitBatch],
  );

  /** Drop X above/below/inside Y. False when that drop isn't allowed. */
  const move = useCallback(
    (intent: TreeMoveIntent) => {
      const m = resolveDrop(read(), intent.dragged, intent.target, intent.edge);
      if (!m) {
        toast({ title: "Can't move there", description: intent.dragged.type === "group" ? "Groups go 3 levels deep at most, and never inside themselves." : undefined });
        return false;
      }
      return commit(m);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commit],
  );

  /** Move to the end of a group (or top level / ungrouped with null). */
  const moveToParent = useCallback(
    (dragged: { id: string; type: TreeItemType }, parentId: string | null) => {
      const tree = read();
      if (parentId) return move({ dragged, target: { id: parentId, type: "group" }, edge: dragged.type === "group" ? "inside" : "below" });
      // Top level: after the last top-level group / ungrouped line.
      const rows = dragged.type === "group" ? tree.groups : tree.lines;
      const top = rows
        .filter((r) => r.id !== dragged.id && (dragged.type === "group" ? !r.parentGroupId : !r.groupId && !r.parentItemId))
        .sort((a, b) => ((a.position ?? "~") < (b.position ?? "~") ? -1 : 1));
      const last = top[top.length - 1];
      if (last) return move({ dragged, target: { id: last.id, type: dragged.type }, edge: "below" });
      return commit({ itemId: dragged.id, itemType: dragged.type, newParentId: null, newPosition: "a0" });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [move, commit],
  );

  /**
   * Drag several lines as one stack: the first lands where it was dropped,
   * each next one just below the one before, in the order given.
   * `target: null` = the end of Ungrouped / the top level.
   */
  const moveMany = useCallback(
    (
      dragged: Array<{ id: string; type: TreeItemType }>,
      target: { id: string; type: TreeItemType } | null,
      edge: DropEdge,
    ) => {
      let tree = read();
      const moves: Resolved[] = [];
      let anchor = target;
      let anchorEdge: DropEdge = edge;
      for (const d of dragged) {
        let m: Resolved | null;
        if (anchor) m = resolveDrop(tree, d, anchor, anchorEdge);
        else {
          const rows = d.type === "group" ? tree.groups : tree.lines;
          const top = rows
            .filter((r) => r.id !== d.id && (d.type === "group" ? !r.parentGroupId : !r.groupId && !r.parentItemId))
            .sort((x, y) => ((x.position ?? "~") < (y.position ?? "~") ? -1 : 1));
          const last = top[top.length - 1];
          m = last
            ? resolveDrop(tree, d, { id: last.id, type: d.type }, "below")
            : { itemId: d.id, itemType: d.type, newParentId: null, newPosition: "a0" };
        }
        if (!m) {
          toast({ title: "Can't move there", description: d.type === "group" ? "Groups go 3 levels deep at most, and never inside themselves." : undefined });
          return false;
        }
        moves.push(m);
        tree = applyMove(tree, m) as typeof tree;
        anchor = { id: d.id, type: d.type };
        anchorEdge = "below";
      }
      return commitBatch(moves);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commitBatch],
  );

  /** Keyboard: Alt+↑/↓ (nudge), Tab (indent), Shift+Tab (outdent). */
  const keyMove = useCallback(
    (subject: { id: string; type: TreeItemType }, kind: "up" | "down" | "indent" | "outdent") => {
      const tree = read();
      const m =
        kind === "indent" ? indentMove(tree, subject)
        : kind === "outdent" ? outdentMove(tree, subject)
        : nudgeMove(tree, subject, kind);
      if (!m) {
        if (kind === "indent" && subject.type === "line") {
          toast({ title: "Lines can't be indented", description: "Use Move to… to put a line in another group." });
        }
        return false;
      }
      return commit(m);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commit],
  );

  return { move, moveMany, moveToParent, commit, commitBatch, keyMove, isMoving: mutation.isPending };
}
