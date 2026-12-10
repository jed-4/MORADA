// Where a selection's two sign-offs stand, what the team can do next, and the
// permanent history. Team only.

import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { Check, ChevronDown, ChevronRight, Clock, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatCents } from "@shared/money";
import { isOrderedOrLater, PROCUREMENT_LABEL } from "@shared/selectionSignoff";
import type { SelectionEvent, SelectionWithOptions } from "@shared/schema";
import { ReasonDialog } from "./ReasonDialog";

export const signoffError = (err: any, fallback: string) =>
  String(err?.message ?? "").replace(/^\d+:\s*/, "") || fallback;

const EVENT_LABEL: Record<string, string> = {
  opened: "Opened to the client",
  returned_to_draft: "Moved back to draft",
  client_approved: "Client approved",
  team_approved: "Team approved",
  client_approved_on_behalf: "Approved on the client's behalf",
  client_signoff_cleared_by_edit: "Option edited, client approval cleared",
  approval_undone: "Approval removed",
  change_requested: "Client asked for a change",
  change_request_declined: "Change request declined",
  procurement_changed: "Ordering updated",
  migrated: "Moved by a Morada update",
};

const VIA_LABEL: Record<string, string> = { portal: "client portal", link: "emailed link", on_behalf: "on client's behalf" };

const show = (field: string, v: unknown) =>
  v === null || v === undefined || v === "" ? "—"
    : field === "clientPrice" && typeof v === "number" ? formatCents(v)
    : field === "procurementStatus" ? PROCUREMENT_LABEL[v as keyof typeof PROCUREMENT_LABEL] ?? String(v)
    : typeof v === "object" ? JSON.stringify(v) : String(v);

function SignoffLine({ label, optionName, by, at }: { label: string; optionName?: string; by?: string | null; at?: string | Date | null }) {
  return (
    <div className="flex items-start gap-2 text-sm min-w-0">
      {optionName
        ? <Check className="w-4 h-4 mt-0.5 shrink-0 text-status-success" />
        : <Clock className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />}
      <div className="min-w-0">
        <span className="font-medium">{label}</span>{" "}
        {optionName ? `approved ${optionName}` : <span className="text-muted-foreground">hasn't approved an option</span>}
        {optionName && (by || at) && (
          <div className="text-xs text-muted-foreground">
            {[by, at ? format(new Date(at), "d MMM yyyy, h:mm a") : null].filter(Boolean).join(" · ")}
          </div>
        )}
      </div>
    </div>
  );
}

export function SelectionSignoffPanel({ selection, canEdit, canApprove, onChanged }: {
  selection: SelectionWithOptions;
  canEdit: boolean;
  canApprove: boolean;
  onChanged: () => void;
}) {
  const { toast } = useToast();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dialog, setDialog] = useState<"undo" | "decline" | null>(null);
  const historyKey = ["/api/selections", selection.id, "history"];

  const { data: events = [], isLoading } = useQuery<SelectionEvent[]>({
    queryKey: historyKey,
    queryFn: () => apiRequest(`/api/selections/${selection.id}/history`, "GET"),
    enabled: historyOpen,
  });

  const act = useMutation({
    mutationFn: ({ url, method, body }: { url: string; method: "POST" | "PATCH"; body?: any; done: string }) =>
      apiRequest(url, method, body ?? {}),
    onSuccess: (data: any, { done }) => {
      setDialog(null);
      onChanged();
      queryClient.invalidateQueries({ queryKey: historyKey });
      toast({
        title: done,
        description: data?.keptVariation
          ? `Variation ${data.keptVariation} has already been sent, so it was left in place. Check whether it still applies.` : undefined,
      });
    },
    onError: (err: any) =>
      toast({ title: "That didn't work", description: signoffError(err, "Please try again."), variant: "destructive" }),
  });

  const nameOf = (optionId?: string | null) =>
    optionId ? selection.options?.find((o) => o.id === optionId)?.name ?? "a removed option" : undefined;
  const base = `/api/selections/${selection.id}`;
  const signedOption = selection.options?.find((o) => o.approvedAt)
    ?? selection.options?.find((o) => o.id === (selection.clientSignedOptionId ?? selection.teamSignedOptionId));
  const canUndo = canApprove && !!signedOption && !["draft", "open"].includes(selection.status) && !isOrderedOrLater(selection);

  return (
    <div className="surface-panel p-3 space-y-3" data-testid="selection-signoff">
      {selection.changeRequestedAt && (
        <div className="rounded-md border border-status-warning/40 bg-status-warning-bg p-3 space-y-2" data-testid="change-request">
          <div className="text-sm">
            <span className="font-medium">{selection.changeRequestedBy || "The client"} asked for a change</span>
            <p className="mt-0.5 whitespace-pre-wrap">{selection.changeRequestReason}</p>
          </div>
          {canApprove && (
            <div className="flex gap-2">
              <Button size="sm" disabled={act.isPending} data-testid="button-accept-change"
                onClick={() => act.mutate({ url: `${base}/change-request/accept`, method: "POST", done: "Reopened for the client" })}>
                Accept and reopen
              </Button>
              <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => setDialog("decline")} data-testid="button-decline-change">
                Decline
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="flex items-start justify-between gap-4 flex-wrap">
        {selection.status === "draft" ? (
          <p className="text-sm text-muted-foreground">Draft. The client can't see this until you open it.</p>
        ) : (
          <div className="flex gap-6 flex-wrap">
            <SignoffLine label="Client" optionName={nameOf(selection.clientSignedOptionId)} by={selection.clientSignedBy} at={selection.clientSignedAt} />
            <SignoffLine label="Team" optionName={nameOf(selection.teamSignedOptionId)} by={selection.teamSignedBy} at={selection.teamSignedAt} />
          </div>
        )}
        <div className="flex gap-2">
          {canEdit && selection.status === "draft" && (
            <Button size="sm" disabled={act.isPending} data-testid="button-open-selection"
              onClick={() => act.mutate({ url: `${base}/open`, method: "POST", done: "Open to the client" })}>
              {act.isPending && <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />}
              Open to client
            </Button>
          )}
          {canEdit && selection.status === "open" && (
            <Button size="sm" variant="outline" disabled={act.isPending} data-testid="button-return-to-draft"
              onClick={() => act.mutate({ url: `${base}/return-to-draft`, method: "POST", done: "Moved back to draft" })}>
              Back to draft
            </Button>
          )}
          {canUndo && (
            <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => setDialog("undo")} data-testid="button-undo-approval">
              {selection.status === "approved" ? "Remove approval" : "Clear approvals"}
            </Button>
          )}
        </div>
      </div>

      <div>
        <button type="button" className="flex items-center gap-1 text-data uppercase tracking-wide text-muted-foreground"
          onClick={() => setHistoryOpen((v) => !v)} data-testid="button-toggle-history">
          {historyOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          History
        </button>
        {historyOpen && (
          <div className="mt-2 space-y-2" data-testid="selection-history">
            {isLoading && <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />}
            {!isLoading && events.length === 0 && <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>}
            {[...events].reverse().map((e) => (
              <div key={e.id} className="border-l-2 border-border pl-3 text-sm">
                <div>
                  <span className="font-medium">{EVENT_LABEL[e.type] ?? e.type}</span>
                  {e.optionName ? `: ${e.optionName}` : ""}
                  {e.priceCents != null ? ` (${formatCents(e.priceCents)} inc GST)` : ""}
                </div>
                {Array.isArray(e.changes) && (e.changes as any[]).map((c) => (
                  <div key={c.field} className="text-xs text-muted-foreground">
                    {c.field === "clientPrice" ? "Client price" : c.field === "procurementStatus" ? "Ordering" : c.field}: {show(c.field, c.from)} → {show(c.field, c.to)}
                  </div>
                ))}
                {e.note && <div className="text-xs whitespace-pre-wrap">{e.note}</div>}
                <div className="text-xs text-muted-foreground">
                  {[e.actorName, VIA_LABEL[e.via], format(new Date(e.createdAt), "d MMM yyyy, h:mm a")].filter(Boolean).join(" · ")}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ReasonDialog
        open={dialog === "undo"}
        onOpenChange={(o) => setDialog(o ? "undo" : null)}
        title={selection.status === "approved" ? "Remove approval?" : "Clear approvals?"}
        description="This goes back to open and both sides approve again. Any costing it added to an allowance comes back out."
        placeholder="Why is this being reopened?"
        confirmLabel={selection.status === "approved" ? "Remove approval" : "Clear approvals"}
        pending={act.isPending}
        onConfirm={(reason) => signedOption && act.mutate({
          url: `/api/selection-options/${signedOption.id}/unapprove`, method: "PATCH", body: { reason }, done: "Reopened",
        })}
      />
      <ReasonDialog
        open={dialog === "decline"}
        onOpenChange={(o) => setDialog(o ? "decline" : null)}
        title="Decline this change?"
        description="The approval stays as it is. The client will see your reason."
        placeholder="Why can't this change?"
        confirmLabel="Decline"
        pending={act.isPending}
        onConfirm={(reason) => act.mutate({ url: `${base}/change-request/decline`, method: "POST", body: { reason }, done: "Change request declined" })}
      />
    </div>
  );
}
