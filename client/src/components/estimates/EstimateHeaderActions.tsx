/**
 * Header actions beside Approve (revamp §4.1, frame 1):
 *  - "Saved" indicator — Saving… / Saved / Couldn't save, from the page's
 *    own mutations (every cell edit is one).
 *  - Export PDF — opens the linked proposal, whose builder shows the PDF
 *    preview first (download is there). No proposal yet: says so.
 * Nothing sends an estimate (round 3 §2): estimates are internal; only Proposals
 * are sent, from the proposal itself.
 */
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, FileDown, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  proposalHref, proposalLabel, saveStatus, type ProposalLike,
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

/**
 * Export PDF (round 3 §2). Estimates are internal — only a Proposal goes to a
 * client — so there is no Send here. Export opens the linked proposal, whose
 * builder previews the PDF; with no proposal yet it says so and offers one.
 */
export function EstimateExportPdf({
  projectId, proposal,
}: {
  projectId: string | null;
  proposal: ProposalLike | null;
}) {
  const [, setLocation] = useLocation();
  const [noProposal, setNoProposal] = useState(false);

  const exportPdf = () => {
    if (!projectId || !proposal) return setNoProposal(true);
    setLocation(proposalHref(projectId, proposal));
  };

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="h-7 gap-1.5 px-2.5 text-xs"
        onClick={exportPdf}
        data-testid="button-export-pdf"
        title={proposal ? `Preview ${proposalLabel(proposal)} as a PDF` : "No proposal yet"}
      >
        <FileDown className="w-3.5 h-3.5" /> Export PDF
      </Button>

      <Dialog open={noProposal} onOpenChange={setNoProposal}>
        <DialogContent className="sm:max-w-md" data-testid="dialog-no-proposal">
          <DialogHeader>
            <DialogTitle>No proposal yet</DialogTitle>
            <DialogDescription>
              The PDF a client receives is a proposal built from this estimate. Create one, pick this estimate in its pricing section, then export it from there.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNoProposal(false)}>Cancel</Button>
            {projectId && (
              <Button onClick={() => { setNoProposal(false); setLocation(`/projects/${projectId}/proposals/new`); }} data-testid="button-create-proposal">
                Create proposal
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
