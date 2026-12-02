// Where an approved selection is up to: not ordered, ordered, on site,
// installed. Team only; nothing here reaches the client.

import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { format } from "date-fns";
import { ExternalLink, Loader2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { isFinalised, procurementOf, PROCUREMENT_LABEL, PROCUREMENT_STATUSES, type ProcurementStatus } from "@shared/selectionSignoff";
import type { SelectionWithOptions } from "@shared/schema";
import { ProcurementPill } from "./selectionHelpers";
import { signoffError } from "./SelectionSignoffPanel";

const Dated = ({ label, at }: { label: string; at: string | Date | null }) => at ? (
  <div>
    <div className="text-data text-muted-foreground uppercase tracking-wide mb-1">{label}</div>
    <div className="text-sm font-medium">{format(new Date(at), "d MMM yyyy")}</div>
  </div>
) : null;

export function SelectionProcurementPanel({ selection, canEdit, onChanged }: {
  selection: SelectionWithOptions;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [confirmReset, setConfirmReset] = useState(false);
  const current = procurementOf(selection);
  const poId = selection.purchaseOrderId;

  const move = useMutation({
    mutationFn: (status: ProcurementStatus) =>
      apiRequest(`/api/selections/${selection.id}/procurement`, "PATCH", { status }),
    onSuccess: (_data, status) => {
      onChanged();
      queryClient.invalidateQueries({ queryKey: ["/api/selections", selection.id, "history"] });
      toast({ title: PROCUREMENT_LABEL[status] });
    },
    onError: (err: any) =>
      toast({ title: "That didn't work", description: signoffError(err, "Please try again."), variant: "destructive" }),
  });

  if (!isFinalised(selection.status)) return null;

  const choose = (status: ProcurementStatus) => {
    if (status === "not_ordered" && poId) setConfirmReset(true);
    else move.mutate(status);
  };

  return (
    <div className="surface-panel p-3" data-testid="selection-procurement">
      <div className="flex items-start gap-6 flex-wrap">
        <div>
          <div className="text-data text-muted-foreground uppercase tracking-wide mb-1">Ordering</div>
          {canEdit ? (
            <Select value={current} onValueChange={(v) => v && v !== current && choose(v as ProcurementStatus)} disabled={move.isPending}>
              <SelectTrigger className="h-8 w-40 text-sm" data-testid="select-procurement">
                {move.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <SelectValue />}
              </SelectTrigger>
              <SelectContent>
                {PROCUREMENT_STATUSES.map((s) => (
                  <SelectItem key={s} value={s} data-testid={`procurement-${s}`}>{PROCUREMENT_LABEL[s]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <ProcurementPill selection={selection} />
          )}
        </div>
        {poId && (
          <div>
            <div className="text-data text-muted-foreground uppercase tracking-wide mb-1">Purchase order</div>
            <a
              href={`/projects/${selection.projectId}/purchase-orders/${poId}`}
              className="inline-flex items-center gap-1 text-sm font-medium text-status-info hover:underline"
              data-testid="link-procurement-po"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              View PO
            </a>
          </div>
        )}
        <Dated label="Ordered" at={selection.orderedAt} />
        <Dated label="On site" at={selection.receivedAt} />
        <Dated label="Installed" at={selection.installedAt} />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {current === "not_ordered"
          ? "Your team only. The client doesn't see this."
          : "Your team only. To remove the approval, set this back to Not ordered first."}
      </p>

      <AlertDialog open={confirmReset} onOpenChange={setConfirmReset}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Set back to Not ordered?</AlertDialogTitle>
            <AlertDialogDescription>
              This unlinks the purchase order from this selection. The purchase order itself isn't changed or cancelled.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => move.mutate("not_ordered")} data-testid="button-confirm-not-ordered">
              Set to Not ordered
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
