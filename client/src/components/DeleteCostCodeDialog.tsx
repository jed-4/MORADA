/**
 * Cost Codes → Delete. A code nothing uses is deleted. A code in use can't be
 * (the server refuses with 409 too); this offers:
 *   • Archive instead (default) — keeps history, hides it from new pickers.
 *   • Replace with… (admins) — pick another code, see the lines it touches,
 *     confirm, and every reference moves in one go, then the code is deleted.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CostCodeSelect } from "@/components/CostCodeSelect";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import type { CostCode } from "@shared/schema";

interface UsageLine {
  table: string;
  label: string;
  projectName: string | null;
  estimateName: string | null;
  lineId: string;
  lineLabel: string | null;
}
interface Usage {
  costCodeId: string;
  code: string;
  title: string;
  total: number;
  projects: number;
  estimates: number;
  byTable: { table: string; label: string; scope: string; count: number }[];
  lines: UsageLine[];
  message: string | null;
}

function invalidateAfterChange() {
  queryClient.invalidateQueries({ queryKey: ["/api/cost-codes"] });
  queryClient.invalidateQueries({ queryKey: ["/api/labour-cost-roles"] });
  // Every budget shows code labels and totals by code.
  queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] === "/api/projects" });
}

export function DeleteCostCodeDialog({
  code,
  onOpenChange,
}: {
  code: CostCode | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const isAdmin = !!(user as { isAdminLike?: boolean } | null)?.isAdminLike;
  const [mode, setMode] = useState<"choose" | "replace">("choose");
  const [targetId, setTargetId] = useState("");
  const open = !!code;

  const { data: usage, isLoading } = useQuery<Usage>({
    queryKey: ["/api/cost-codes", code?.id, "usage"],
    queryFn: () => apiRequest(`/api/cost-codes/${code!.id}/usage`, "GET"),
    enabled: open,
    staleTime: 0,
  });

  const close = () => {
    setMode("choose");
    setTargetId("");
    onOpenChange(false);
  };

  const del = useMutation({
    mutationFn: () => apiRequest(`/api/cost-codes/${code!.id}`, "DELETE"),
    onSuccess: () => {
      invalidateAfterChange();
      toast({ title: `Deleted ${code!.code}` });
      close();
    },
    onError: (e: Error & { status?: number }) => {
      // Something started using it since the dialog opened: show the choices.
      if (e.status === 409) {
        queryClient.invalidateQueries({ queryKey: ["/api/cost-codes", code?.id, "usage"] });
        return;
      }
      toast({ title: "Couldn't delete the cost code", description: e.message, variant: "destructive" });
    },
  });

  const archive = useMutation({
    mutationFn: () => apiRequest(`/api/cost-codes/${code!.id}/archive`, "POST"),
    onSuccess: () => {
      invalidateAfterChange();
      toast({ title: `Archived ${code!.code}`, description: "Its lines keep working; it's hidden from pickers for new lines." });
      close();
    },
    onError: (e: Error) => toast({ title: "Couldn't archive the cost code", description: e.message, variant: "destructive" }),
  });

  const replace = useMutation({
    mutationFn: () => apiRequest(`/api/cost-codes/${code!.id}/replace`, "POST", { targetId }),
    onSuccess: (r: { to: { code: string }; total: number }) => {
      invalidateAfterChange();
      toast({ title: `Moved ${r.total} line${r.total === 1 ? "" : "s"} to ${r.to.code} and deleted ${code!.code}` });
      close();
    },
    onError: (e: Error) => toast({ title: "Couldn't replace the cost code", description: e.message, variant: "destructive" }),
  });

  const inUse = !!usage && usage.total > 0;
  const shownLines = usage?.lines ?? [];
  const busy = del.isPending || archive.isPending || replace.isPending;

  const byProject = useMemo(() => {
    const m = new Map<string, UsageLine[]>();
    for (const l of shownLines) {
      const k = l.projectName ?? "Company setup";
      m.set(k, [...(m.get(k) ?? []), l]);
    }
    return Array.from(m.entries());
  }, [shownLines]);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent className="sm:max-w-lg" data-testid="dialog-delete-cost-code">
        <DialogHeader>
          <DialogTitle>
            {mode === "replace" ? `Replace ${code?.code}` : `Delete ${code?.code} - ${code?.title}`}
          </DialogTitle>
          {isLoading ? (
            <Skeleton className="h-4 w-2/3" />
          ) : !inUse ? (
            <DialogDescription>Nothing uses this code. Deleting it can't be undone.</DialogDescription>
          ) : mode === "choose" ? (
            <DialogDescription data-testid="text-cost-code-usage">
              {usage!.message}, so it can't be deleted.{" "}
              {code?.isArchived
                ? "It's archived already — hidden from pickers for new lines, with its history kept"
                : "Archive it to keep that history and hide it from pickers for new lines"}
              {isAdmin ? ", or move everything on it to another code" : ""}.
            </DialogDescription>
          ) : (
            <DialogDescription>
              Every line on {code?.code} moves to the code you pick, in one go, and {code?.code} is then deleted.
              This is logged.
            </DialogDescription>
          )}
        </DialogHeader>

        {inUse && mode === "choose" && (
          <ul className="space-y-0.5 text-xs text-muted-foreground" data-testid="list-cost-code-usage">
            {usage!.byTable.map((t) => (
              <li key={t.table} className="flex justify-between gap-4 max-w-[16rem]">
                <span>{t.label.charAt(0).toUpperCase() + t.label.slice(1)}</span>
                <span className="tabular-nums">{t.count}</span>
              </li>
            ))}
          </ul>
        )}

        {inUse && mode === "replace" && (
          <div className="space-y-3">
            <CostCodeSelect
              value={targetId}
              onValueChange={setTargetId}
              allowNone={false}
              placeholder="Replace with…"
              data-testid="select-replacement-code"
            />
            <div className="max-h-64 overflow-y-auto rounded-md border text-xs" data-testid="list-replace-lines">
              {byProject.map(([project, lines]) => (
                <div key={project} className="border-b last:border-b-0">
                  <p className="bg-muted/50 px-2 py-1 font-medium">{project}</p>
                  {lines.map((l) => (
                    <p key={`${l.table}-${l.lineId}`} className="flex justify-between gap-3 px-2 py-0.5">
                      <span className="truncate">{l.lineLabel || "—"}</span>
                      <span className="flex-shrink-0 text-muted-foreground">
                        {l.estimateName ? `${l.estimateName} · ` : ""}{l.label}
                      </span>
                    </p>
                  ))}
                </div>
              ))}
              {usage!.total > shownLines.length && (
                <p className="px-2 py-1 text-muted-foreground">…and {usage!.total - shownLines.length} more</p>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          {mode === "replace" ? (
            <>
              <Button variant="outline" onClick={() => setMode("choose")} disabled={busy}>
                Back
              </Button>
              <Button
                variant="destructive"
                onClick={() => replace.mutate()}
                disabled={!targetId || targetId === code?.id || busy}
                data-testid="button-confirm-replace"
              >
                {replace.isPending ? "Moving…" : `Move ${usage?.total ?? 0} line${usage?.total === 1 ? "" : "s"} and delete`}
              </Button>
            </>
          ) : inUse ? (
            <>
              <Button variant="outline" onClick={close} disabled={busy}>
                Cancel
              </Button>
              {isAdmin && (
                <Button variant="outline" onClick={() => setMode("replace")} disabled={busy} data-testid="button-replace-with">
                  Replace with…
                </Button>
              )}
              {!code?.isArchived && (
                <Button onClick={() => archive.mutate()} disabled={busy} autoFocus data-testid="button-archive-instead">
                  {archive.isPending ? "Archiving…" : "Archive instead"}
                </Button>
              )}
            </>
          ) : (
            <>
              <Button variant="outline" onClick={close} disabled={busy}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={() => del.mutate()} disabled={busy || isLoading} data-testid="button-confirm-delete">
                {del.isPending ? "Deleting…" : "Delete"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
