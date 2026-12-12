/**
 * Budget → Forecast: the POs behind one cost row, with 1-click Close / Reopen.
 *
 * Closing a PO sets its committed remaining to $0 even when its bills came in
 * under it, so the underrun shows straight away as a saving in Forecast Cost
 * and Forecast GP. Nothing is blocked: bills can still be matched to it.
 * Figures are ex GST, the same as the Forecast table.
 */
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatCents } from "@shared/money";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { Loader2, Lock, LockOpen } from "lucide-react";

export interface CostRowPurchaseOrder {
  id: string;
  poNumber: string;
  supplierName: string | null;
  status: string;
  isFixedPrice: boolean;
  closedAt: string | null;
  closedByName: string | null;
  totalExCents: number;
  billedExCents: number;
  rowExCents: number;
  committedRowCents: number;
}

/** After a PO is closed / reopened, everything that shows committed cost. */
export function invalidateAfterPOClose(projectId: string | undefined, poId: string): Promise<unknown> {
  // Returned so a mutation can await it: the button keeps its spinner until
  // the refetched figures are on screen (Neon round trips take a few seconds).
  const keys: unknown[][] = [["/api/purchase-orders"], ["/api/purchase-orders", poId]];
  if (projectId) {
    keys.push(
      ["/api/projects", projectId, "cost-summary"],
      ["/api/projects", projectId, "cost-forecast"],
      [`/api/projects/${projectId}/committed-costs`],
    );
  }
  return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

export function ForecastPurchaseOrdersDialog({
  projectId,
  row,
  onClose,
}: {
  projectId: string;
  row: { key: string; title: string } | null;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const queryKey = ["/api/projects", projectId, "cost-forecast", "purchase-orders", row?.key];
  const { data, isLoading } = useQuery<{ purchaseOrders: CostRowPurchaseOrder[] }>({
    queryKey,
    queryFn: () =>
      apiRequest(`/api/projects/${projectId}/cost-forecast/purchase-orders?key=${encodeURIComponent(row!.key)}`, "GET"),
    enabled: !!projectId && !!row,
    staleTime: 0,
  });

  const toggle = useMutation({
    mutationFn: ({ id, close }: { id: string; close: boolean }) =>
      apiRequest(`/api/purchase-orders/${id}/${close ? "close" : "reopen"}`, "POST"),
    onSuccess: async (_po, { id, close }) => {
      await invalidateAfterPOClose(projectId, id);
      toast({ title: close ? "PO closed" : "PO reopened", description: close ? "Its remaining commitment is now $0." : undefined });
    },
    onError: (e: any) =>
      toast({ title: "Couldn't update the PO", description: e?.message || "You may not have permission to edit purchase orders.", variant: "destructive" }),
  });

  const pos = data?.purchaseOrders ?? [];
  const openCommitted = pos.reduce((s, p) => s + p.committedRowCents, 0);

  return (
    <Dialog open={!!row} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl gap-0 p-0 overflow-hidden" data-testid="dialog-forecast-pos">
        <DialogHeader className="px-4 py-3 border-b border-border">
          <DialogTitle className="text-sm font-semibold">Purchase orders — {row?.title}</DialogTitle>
          <DialogDescription className="text-xs">
            Close a PO when its last bill is in. Whatever it didn't bill stops counting as committed and shows as a saving. Ex GST.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="p-4 space-y-2">
            {[1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : pos.length === 0 ? (
          <p className="text-sm text-muted-foreground py-10 text-center">No purchase orders on this cost code.</p>
        ) : (
          <>
            <div className="grid grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_7rem_6.5rem] gap-x-3 px-4 py-2 border-b border-border text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              <span>PO / supplier</span>
              <span className="text-right">PO total</span>
              <span className="text-right">Billed so far</span>
              <span className="text-right">Committed here</span>
              <span />
            </div>
            <div className="max-h-[60vh] overflow-y-auto divide-y divide-border">
              {pos.map((po) => {
                const closed = !!po.closedAt;
                const busy = toggle.isPending && toggle.variables?.id === po.id;
                return (
                  <div
                    key={po.id}
                    className={cn("grid grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_7rem_6.5rem] items-center gap-x-3 px-4 py-2", closed && "bg-muted/40")}
                    data-testid={`row-forecast-po-${po.id}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Link href={`/purchase-orders/${po.id}`} onClick={onClose} className="text-sm font-medium hover:underline">
                          {po.poNumber}
                        </Link>
                        {po.isFixedPrice && (
                          <Badge variant="outline" className="h-4 px-1.5 text-data flex-shrink-0" title="Fixed-price quote">Fixed</Badge>
                        )}
                        {closed && (
                          <Badge
                            variant="secondary"
                            className="h-4 px-1.5 text-data flex-shrink-0"
                            title={`Closed ${new Date(po.closedAt!).toLocaleDateString("en-AU")}${po.closedByName ? ` by ${po.closedByName}` : ""}`}
                          >
                            Closed
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {po.supplierName || "—"}
                        {po.rowExCents !== po.totalExCents && ` · ${formatCents(po.rowExCents)} on this code`}
                      </p>
                    </div>
                    <span className="text-right text-sm tabular-nums">{formatCents(po.totalExCents)}</span>
                    <span className="text-right text-sm tabular-nums">{formatCents(po.billedExCents)}</span>
                    <span
                      className={cn("text-right text-sm font-semibold tabular-nums", po.committedRowCents > 0 ? "text-[hsl(var(--amber))]" : "text-muted-foreground")}
                      data-testid={`text-forecast-po-committed-${po.id}`}
                    >
                      {formatCents(po.committedRowCents)}
                    </span>
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        variant={closed ? "ghost" : "outline"}
                        className="h-7 px-2 text-xs"
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate({ id: po.id, close: !closed })}
                        data-testid={`button-forecast-po-${closed ? "reopen" : "close"}-${po.id}`}
                      >
                        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : closed ? <><LockOpen className="w-3 h-3 mr-1" />Reopen</> : <><Lock className="w-3 h-3 mr-1" />Close</>}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between px-4 py-2.5 border-t border-border bg-[hsl(var(--bp-subtle))]">
              <span className="text-xs uppercase tracking-wide text-muted-foreground font-semibold">Committed on POs</span>
              <span className="text-sm font-bold tabular-nums" data-testid="text-forecast-pos-committed">{formatCents(openCommitted)}</span>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
