/**
 * Moves in the estimate tree (revamp PR 2): drag, Move to…, Make top-level
 * and keyboard all call `move`. It
 *   1. resolves the drop to a parent + fractional key (shared/estimateTree),
 *   2. applies it to the items/groups cache at once (optimistic),
 *   3. POSTs /api/estimates/:id/move, which writes one row,
 *   4. on failure rolls the cache back and says why,
 *   5. on success shows "Moved … · Undo"; Undo moves it back to where it was.
 */
import { useCallback, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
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

export function useEstimateTreeMove(estimateId: string | undefined, opts: { locked?: boolean } = {}) {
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
    mutationFn: async (m: MoveRequest & { newPosition: string }) => {
      return (await apiRequest(`/api/estimates/${estimateId}/move`, "POST", m)) as {
        position: string;
        before: { parentId: string | null; position: string | null };
      };
    },
  });

  /** Apply a fully-resolved move. Returns false if refused before sending. */
  const commit = useCallback(
    (m: MoveRequest & { newPosition: string }, label: { undo?: boolean } = {}) => {
      if (!estimateId) return false;
      if (opts.locked) {
        toast({ title: "Estimate is locked", description: "Unlock it to move things." });
        return false;
      }
      const prev = read();
      const verdict = validateMove(prev, m);
      if (!verdict.ok) {
        toast({ title: "Can't move there", description: verdict.message });
        return false;
      }
      const moved = (m.itemType === "group" ? prev.groups : prev.lines).find((r) => r.id === m.itemId);
      const before = {
        parentId: (m.itemType === "group" ? moved?.parentGroupId : moved?.groupId) ?? null,
        position: moved?.position ?? null,
      };
      write(applyMove(prev, m));
      inFlight.current++;
      mutation.mutate(m, {
        onSuccess: (res) => {
          // Server may have nudged the key (stale cache / unkeyed siblings).
          if (res.position !== m.newPosition) write(applyMove(read(), { ...m, newPosition: res.position }));
          if (label.undo) return;
          const what = moved?.name || (m.itemType === "group" ? "Group" : "Line");
          const where = nameOf("group", m.newParentId);
          toast({
            // Long enough to reach Undo (Radix's default is 5s).
            duration: 10_000,
            title: m.newParentId ? `Moved ${what} to ${where}` : `Moved ${what}${m.itemType === "group" ? " to top level" : ""}`,
            action: before.position ? (
              <ToastAction
                altText="Undo move"
                onClick={() =>
                  commit(
                    { itemId: m.itemId, itemType: m.itemType, newParentId: before.parentId, newPosition: before.position! },
                    { undo: true },
                  )
                }
              >
                Undo
              </ToastAction>
            ) : undefined,
          });
        },
        onError: (err: any) => {
          write(prev);
          toast({ title: "Couldn't move that", description: err?.message?.replace(/^\d+:\s*/, "") || "Please try again.", variant: "destructive" });
        },
        onSettled: () => {
          inFlight.current--;
          // Re-sync once the last of a burst of moves lands; derived `order`
          // and any server-keyed siblings come back with it.
          if (inFlight.current === 0) {
            queryClient.invalidateQueries({ queryKey: itemsKey });
            queryClient.invalidateQueries({ queryKey: groupsKey });
          }
        },
      });
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [estimateId, opts.locked],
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

  return { move, moveToParent, commit, keyMove, isMoving: mutation.isPending };
}
