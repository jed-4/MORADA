import { useEffect, useState } from "react";
import { Lock, LockOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UNLOCK_REASON_MIN } from "@shared/estimateStatus";
import { lockedByLine } from "./estimateDetailsModel";
export { lockedByLine };
import { HEADER_CHIP, HEADER_CHIP_DOT } from "./HeaderChip";

/**
 * The padlock next to the status pill (revamp §1.2). Anyone who can edit can
 * lock; unlocking takes an admin and a reason. Not shown on a contract — its
 * lock belongs to the lifecycle (Jed's ruling), and Revert to Approved is the
 * way out.
 *
 * Round 5 §31: a click never locks on the spot — `onLock` / `onUnlockRequest`
 * open a confirm (LockEstimateDialog / UnlockEstimateDialog). Hover says who
 * locked it and when.
 */
export function EstimateLockToggle({
  locked,
  canUnlock,
  pending,
  disabledReason,
  onLock,
  onUnlockRequest,
  lockedBy,
  lockedAt,
}: {
  locked: boolean;
  canUnlock: boolean;
  pending?: boolean;
  /** Archived: the lock can't change until it's restored. */
  disabledReason?: string;
  /** Opens the lock confirm; never locks by itself. */
  onLock: () => void;
  onUnlockRequest: () => void;
  /** From GET /api/estimates/:id/lock-info. */
  lockedBy?: string | null;
  lockedAt?: string | Date | null;
}) {
  const button = (
    <button
      type="button"
      onClick={() => (locked ? canUnlock && onUnlockRequest() : onLock())}
      disabled={pending || !!disabledReason || (locked && !canUnlock)}
      aria-pressed={locked}
      className={cn(HEADER_CHIP, "transition-colors hover:bg-[#E9E6E0] dark:hover:bg-[#3F3B37] disabled:cursor-not-allowed disabled:hover:bg-[#F1EFEA] dark:disabled:hover:bg-[#36332F]")}
      data-testid="toggle-estimate-lock"
      data-locked={locked ? "true" : "false"}
    >
      <span aria-hidden className={cn(HEADER_CHIP_DOT, locked ? "bg-[#3B8160]" : "bg-[#898680]")} />
      {locked ? <Lock className="h-3 w-3 text-[#6B6561] dark:text-muted-foreground" /> : <LockOpen className="h-3 w-3 text-[#6B6561] dark:text-muted-foreground" />}
      {locked ? "Locked" : "Unlocked"}
    </button>
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0">{button}</span>
      </TooltipTrigger>
      <TooltipContent side="bottom">
        {disabledReason
          ? disabledReason
          : locked
          ? <span className="block text-left">
              {lockedByLine(lockedBy, lockedAt)}
              <span className="block text-muted-foreground">
                {canUnlock ? "Click to unlock (you'll be asked why)" : "Only an admin can unlock it"}
              </span>
            </span>
          : "Lock to freeze the pricing"}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Round 5 §31: locking is deliberate. Cancel has focus, so Enter or a stray
 * click on the chip never freezes the pricing.
 */
export function LockEstimateDialog({
  open,
  onOpenChange,
  revLabel,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Rev B" */
  revLabel: string;
  pending?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-md" data-testid="dialog-lock-estimate">
        <AlertDialogHeader>
          <AlertDialogTitle>Lock pricing on {revLabel}?</AlertDialogTitle>
          <AlertDialogDescription>
            Lines, rates and markup will be frozen. Only an admin can unlock.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus data-testid="button-cancel-lock">Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
            }}
            data-testid="button-confirm-lock"
          >
            Lock
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The lock slot on an estimate whose lock isn't a toggle (round 5 §3): a
 * contract ("Locked" — the lifecycle owns it) or an archived estimate
 * ("Read-only" — never "Unlocked"; Restore is the way back). Same chip, same
 * place: right before the Comments button and ⋮.
 */
export function EstimateReadOnlyChip({ label, tooltip, testId, dotClass = "bg-[#3B8160]" }: { label: string; tooltip: string; testId: string; dotClass?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex shrink-0" data-testid={testId}>
          <span className={HEADER_CHIP} data-locked="true">
            <span aria-hidden className={cn(HEADER_CHIP_DOT, dotClass)} />
            <Lock className="h-3 w-3 text-[#6B6561] dark:text-muted-foreground" />
            {label}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/** Unlock needs a reason; it goes to the activity log with who and when. */
export function UnlockEstimateDialog({
  open,
  onOpenChange,
  label,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** "Rev C" */
  label: string;
  pending?: boolean;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (open) setReason("");
  }, [open]);
  const ok = reason.trim().length >= UNLOCK_REASON_MIN;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="dialog-unlock-estimate">
        <DialogHeader>
          <DialogTitle>Unlock pricing on {label}?</DialogTitle>
          <DialogDescription>
            Lines, rates and markup become editable again. Your name, the time and the reason go to the project's activity log.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ok && !pending) onConfirm(reason.trim());
          }}
          className="space-y-3"
        >
          <label className="block text-xs font-medium text-muted-foreground" htmlFor="unlock-reason">
            Reason
          </label>
          <Textarea
            id="unlock-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Client asked to swap the tiles before signing"
            data-testid="input-unlock-reason"
          />
          <DialogFooter>
            {/* Round 5 §31: Cancel has focus, as on Lock. */}
            <Button type="button" variant="outline" size="sm" autoFocus onClick={() => onOpenChange(false)} data-testid="button-cancel-unlock">
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!ok || pending} data-testid="button-confirm-unlock">
              Unlock
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
