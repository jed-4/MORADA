/**
 * Header actions beside Approve (revamp §4.1, frame 1):
 *  - "Saved" indicator — Saving… / Saved / Couldn't save, from the page's
 *    own mutations (every cell edit is one).
 *  - Export PDF — opens the linked proposal, whose builder shows the PDF
 *    preview first (download is there).
 *  - Send to client — a confirm step here, then the proposal's own send
 *    dialog over the rendered PDF. Nothing is ever sent from this header:
 *    the email goes only when someone presses Send in that dialog.
 * With no proposal yet, both explain that and offer to create one.
 */
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, FileDown, Loader2, Send } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatCents } from "@shared/money";
import {
  proposalHref, proposalLabel, saveStatus, sendState, totalMismatch, type ProposalLike,
} from "./headerActionsModel";

export function EstimateSaveIndicator() {
  const queryClient = useQueryClient();
  const pending = useIsMutating();
  const [last, setLast] = useState<"success" | "error" | null>(null);
  useEffect(() => {
    return queryClient.getMutationCache().subscribe((e) => {
      if (e.type !== "updated") return;
      const s = e.mutation.state.status;
      if (s === "success" || s === "error") setLast(s);
    });
  }, [queryClient]);
  const status = saveStatus(pending, last);
  const cls = status === "error" ? "text-status-danger" : "text-muted-foreground";
  return (
    <span
      className={`hidden md:inline-flex items-center gap-1 text-xs ${cls}`}
      aria-live="polite"
      data-testid="text-save-status"
      data-status={status}
      title={status === "error" ? "The last change didn't save. It's still on screen — try it again." : "Every change saves as you make it."}
    >
      {status === "saving" ? <Loader2 className="w-3 h-3 animate-spin" />
        : status === "error" ? <AlertCircle className="w-3 h-3" />
        : <Check className="w-3 h-3 text-status-success" />}
      {status === "saving" ? "Saving…" : status === "error" ? "Couldn't save" : "Saved"}
    </span>
  );
}

export function EstimateExportSend({
  projectId, proposal, clientName, totalCents, estimateName,
}: {
  projectId: string | null;
  proposal: ProposalLike | null;
  clientName: string | null;
  totalCents: number | null;
  estimateName: string;
}) {
  const [, setLocation] = useLocation();
  const [dialog, setDialog] = useState<null | "send" | "none">(null);
  const state = sendState(proposal);
  const mismatch = totalMismatch(proposal, totalCents);

  const exportPdf = () => {
    if (!projectId || !proposal) return setDialog("none");
    setLocation(proposalHref(projectId, proposal));
  };
  const send = () => setDialog(proposal ? "send" : "none");

  const btn = "h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-xs font-medium hover:bg-muted text-foreground disabled:opacity-50";
  return (
    <>
      <button className={btn} onClick={exportPdf} data-testid="button-export-pdf" title={proposal ? `Preview ${proposalLabel(proposal)} as a PDF` : "No proposal yet"}>
        <FileDown className="w-3.5 h-3.5" /> Export PDF
      </button>
      <button className={`${btn} border border-border`} onClick={send} data-testid="button-send-to-client">
        <Send className="w-3.5 h-3.5" /> Send to client
      </button>

      <Dialog open={dialog === "send"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-md" data-testid="dialog-send-confirm">
          <DialogHeader>
            <DialogTitle>{state.kind === "sent" ? "Already sent" : "Send to client"}</DialogTitle>
            <DialogDescription>
              {state.kind === "sent"
                ? "This proposal has already gone to the client. Sending a changed version means a new proposal revision — open the proposal to do that."
                : "Nothing is sent yet. Next you'll see the PDF and the email, and it only goes when you press Send there."}
            </DialogDescription>
          </DialogHeader>
          {proposal && (
            <dl className="grid grid-cols-[90px_1fr] gap-y-1.5 text-sm rounded-md border border-border p-3">
              <dt className="text-muted-foreground">Proposal</dt><dd data-testid="text-send-proposal">{proposalLabel(proposal)}</dd>
              <dt className="text-muted-foreground">Estimate</dt><dd>{estimateName}</dd>
              <dt className="text-muted-foreground">Client</dt><dd>{clientName ?? <span className="text-muted-foreground">Not set — choose in the proposal</span>}</dd>
              {proposal.totalAmount != null && (<><dt className="text-muted-foreground">Total</dt><dd className="tabular-nums" data-testid="text-send-total">{formatCents(Number(proposal.totalAmount), { alwaysShowDecimals: true })} inc GST</dd></>)}
              <dt className="text-muted-foreground">Status</dt><dd className="capitalize">{proposal.status ?? "draft"}</dd>
            </dl>
          )}
          {mismatch && (
            <div className="flex gap-2 rounded-md border border-status-warning/40 bg-status-warning-bg p-3 text-xs" data-testid="text-send-mismatch">
              <AlertCircle className="w-4 h-4 shrink-0 text-status-warning" />
              <span>
                The proposal's total is {formatCents(mismatch.proposalCents, { alwaysShowDecimals: true })}, but this estimate
                is {formatCents(mismatch.estimateCents, { alwaysShowDecimals: true })} inc GST. Check the proposal's pricing
                before it goes to the client.
              </span>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)} data-testid="button-send-cancel">Cancel</Button>
            {projectId && proposal && (
              <Button
                onClick={() => { setDialog(null); setLocation(proposalHref(projectId, proposal, { send: state.kind === "draft" })); }}
                data-testid="button-send-continue"
              >
                {state.kind === "sent" ? "Open proposal" : "Review PDF and email"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "none"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-md" data-testid="dialog-no-proposal">
          <DialogHeader>
            <DialogTitle>No proposal yet</DialogTitle>
            <DialogDescription>
              The PDF a client receives is a proposal built from this estimate. Create one, pick this estimate in its pricing section, then export or send it from there.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>Cancel</Button>
            {projectId && (
              <Button onClick={() => { setDialog(null); setLocation(`/projects/${projectId}/proposals/new`); }} data-testid="button-create-proposal">
                Create proposal
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
