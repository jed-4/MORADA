/**
 * Approve is deliberate (estimates round 3 §3). The figures the client will be
 * held to, in large type, what approving does, and a tick before the button
 * wakes up. Cancel has the focus, so Enter never approves by accident.
 *
 * Approving keeps the estimate editable (Jed's two-stage ruling): it becomes
 * the project's live estimate and syncs the budget; "Mark as Contract" is the
 * step that locks it.
 */
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { formatCents } from "@shared/money";
import type { EstimateMoneyCents } from "@shared/estimateMoney";

export const APPROVE_CONFIRM_TEXT = "I've reviewed this estimate and approve it as the contract basis";
export const APPROVE_WHAT_HAPPENS = [
  "Makes this revision the project's live estimate",
  "Syncs budget to the project",
  "Can only be reverted by an admin",
] as const;

export function ApproveEstimateDialog({
  open,
  onOpenChange,
  revLabel,
  estimateName,
  projectName,
  money,
  switchesLive,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Rev D" */
  revLabel: string;
  estimateName: string;
  projectName: string | null;
  money: EstimateMoneyCents | null;
  /** Another revision is the project's live estimate today. */
  switchesLive: boolean;
  pending: boolean;
  onConfirm: () => void;
}) {
  const [ticked, setTicked] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) setTicked(false);
  }, [open]);

  const money2 = (c: number) => formatCents(c, { alwaysShowDecimals: true });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md"
        data-testid="dialog-approve-estimate"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle data-testid="text-approve-title">Approve {revLabel}?</DialogTitle>
          <DialogDescription data-testid="text-approve-subject">
            {estimateName}{projectName ? ` · ${projectName}` : ""}
          </DialogDescription>
        </DialogHeader>

        {money && (
          <div className="rounded-lg border border-[#E5E2DC] dark:border-[#36332F] bg-[#F9F6F1] dark:bg-[#1C1A19] px-4 py-3">
            <div className="text-[11px] font-medium uppercase tracking-wide text-[#6B6561] dark:text-muted-foreground">Total inc GST</div>
            <div className="text-[28px] font-semibold leading-tight tabular-nums text-foreground" data-testid="text-approve-total">
              {money2(money.totalCents)}
            </div>
            <div className="mt-1 flex gap-4 text-[12.5px] text-[#6B6561] dark:text-muted-foreground tabular-nums">
              <span data-testid="text-approve-ex-gst">Ex GST {money2(money.exGstCents)}</span>
              <span data-testid="text-approve-gp">GP {money.gpPercent.toFixed(1)}%</span>
            </div>
          </div>
        )}

        <div>
          <div className="mb-1 text-[12px] font-medium text-foreground">What happens</div>
          <p className="text-[12.5px] text-[#6B6561] dark:text-muted-foreground" data-testid="text-approve-what-happens">
            {APPROVE_WHAT_HAPPENS.join(" · ")}
          </p>
          <p className="mt-1 text-[12px] text-[#898680]">
            {switchesLive ? "It replaces the revision that's live now. " : ""}It stays editable until you use “Mark as Contract”.
          </p>
        </div>

        <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[#E5E2DC] dark:border-[#36332F] p-3 text-[13px] text-foreground">
          <Checkbox
            checked={ticked}
            onCheckedChange={(v) => setTicked(v === true)}
            className="mt-0.5"
            data-testid="checkbox-approve-confirm"
          />
          <span>{APPROVE_CONFIRM_TEXT}</span>
        </label>

        <DialogFooter>
          <Button ref={cancelRef} variant="outline" onClick={() => onOpenChange(false)} disabled={pending} data-testid="button-approve-cancel">
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={!ticked || pending} data-testid="button-approve-confirm">
            {pending ? (<><Loader2 className="mr-2 h-4 w-4 animate-spin" />Approving…</>) : "Approve"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
