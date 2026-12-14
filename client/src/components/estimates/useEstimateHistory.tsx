/**
 * Estimate history on the client (revamp PR 4): Ctrl/⌘+Z, Ctrl/⌘+Shift+Z,
 * the History popover and toast Undo buttons all go through here, to the
 * server's history (server/services/estimateHistory.ts). Nothing is kept on
 * the client, so it survives a reload and two people see one history.
 */
import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import type { HistoryListEntry } from "@shared/estimateHistory";

export const historyKey = (estimateId: string | undefined) => ["/api/estimates", estimateId, "history"];

/** Every query an undo can change. */
export function invalidateAfterHistory(queryClient: QueryClient, estimateId: string) {
  for (const k of ["items", "groups", "summary", "history"]) {
    queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId, k] });
  }
  queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId] });
}

/**
 * Wait (briefly) for saves still in flight: Ctrl+Z straight after typing in
 * a cell must undo THAT edit, not the one before it.
 */
async function settle(queryClient: QueryClient) {
  for (let i = 0; i < 40 && queryClient.isMutating() > 0; i++) {
    await new Promise((r) => setTimeout(r, 75));
  }
}

const cleanError = (err: any) => String(err?.message ?? "").replace(/^\d+:\s*/, "").replace(/^\{"error":"(.*?)".*$/, "$1");

/** Undo the newest change, or only `batchId` if it is still the newest. */
export async function historyUndo(queryClient: QueryClient, estimateId: string, batchId?: string) {
  await settle(queryClient);
  try {
    return (await apiRequest(`/api/estimates/${estimateId}/history/undo`, "POST", batchId ? { batchId } : {})) as {
      batchId: string;
      label: string;
    };
  } finally {
    invalidateAfterHistory(queryClient, estimateId);
  }
}

export function useEstimateHistory(
  estimateId: string | undefined,
  opts: { locked?: boolean; listOpen?: boolean } = {},
) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const busy = useRef(false);

  const list = useQuery<HistoryListEntry[]>({
    queryKey: historyKey(estimateId),
    enabled: !!estimateId && !!opts.listOpen,
    staleTime: 0,
  });

  const run = useCallback(
    async (what: "undo" | "redo", fn: () => Promise<{ label?: string; undone?: number }>) => {
      if (!estimateId || busy.current) return;
      if (opts.locked) {
        toast({ title: "Estimate is locked", description: "Unlock it to undo changes." });
        return;
      }
      busy.current = true;
      try {
        const res = await fn();
        const title = what === "undo" ? "Undone" : "Redone";
        toast({
          duration: 6000,
          title: res.undone != null ? `Undid ${res.undone} change${res.undone === 1 ? "" : "s"}` : title,
          description: res.label,
          action: what === "undo" && res.undone == null ? (
            <ToastAction altText="Redo" onClick={() => void redo()}>Redo</ToastAction>
          ) : undefined,
        });
      } catch (err: any) {
        const msg = cleanError(err);
        toast({
          title: what === "undo" ? "Couldn't undo" : "Couldn't redo",
          description: /^Nothing to/.test(msg) ? msg : msg || "Please try again.",
          variant: /^Nothing to/.test(msg) ? undefined : "destructive",
        });
      } finally {
        busy.current = false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [estimateId, opts.locked],
  );

  const undo = useCallback(
    () => run("undo", () => historyUndo(queryClient, estimateId!)),
    [run, queryClient, estimateId],
  );

  const redo = useCallback(
    () => run("redo", async () => {
      await settle(queryClient);
      try {
        return await apiRequest(`/api/estimates/${estimateId}/history/redo`, "POST", {});
      } finally {
        invalidateAfterHistory(queryClient, estimateId!);
      }
    }),
    [run, queryClient, estimateId],
  );

  const undoTo = useCallback(
    (batchId: string) => run("undo", async () => {
      await settle(queryClient);
      try {
        return await apiRequest(`/api/estimates/${estimateId}/history/undo-to`, "POST", { batchId });
      } finally {
        invalidateAfterHistory(queryClient, estimateId!);
      }
    }),
    [run, queryClient, estimateId],
  );

  // Ctrl/⌘+Z and Ctrl/⌘+Shift+Z (Ctrl+Y too). Left alone while typing in a
  // field — there it is the field's own text undo, and on the Add line row
  // it must never create or remove a line.
  useEffect(() => {
    if (!estimateId) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      const isUndo = k === "z" && !e.shiftKey;
      const isRedo = (k === "z" && e.shiftKey) || (k === "y" && e.ctrlKey && !e.metaKey);
      if (!isUndo && !isRedo) return;
      const t = e.target as HTMLElement | null;
      if (t && typeof t.closest === "function"
        && t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
      // A dialog open over the grid owns the keyboard.
      // (Popovers — the History one included — are dialogs too, but don't.)
      const modal = Array.from(document.querySelectorAll("[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']"))
        .some((d) => !d.closest("[data-radix-popper-content-wrapper]"));
      if (modal) return;
      e.preventDefault();
      void (isUndo ? undo() : redo());
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [estimateId, undo, redo]);

  return { list, undo, redo, undoTo };
}
