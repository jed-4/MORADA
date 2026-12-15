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
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { UNLOCK_REASON_MIN } from "@shared/estimateStatus";
import { HEADER_CHIP, HEADER_CHIP_DOT } from "./HeaderChip";

/**
 * The padlock next to the status pill (revamp §1.2). Anyone who can edit can
 * lock; unlocking takes an admin and a reason. Not shown on a contract — its
 * lock belongs to the lifecycle (Jed's ruling), and Revert to Approved is the
 * way out.
 */
export function EstimateLockToggle({
  locked,
  canUnlock,
  pending,
  disabledReason,
  onLock,
  onUnlockRequest,
}: {
  locked: boolean;
  canUnlock: boolean;
  pending?: boolean;
  /** Archived: the lock can't change until it's restored. */
  disabledReason?: string;
  onLock: () => void;
  onUnlockRequest: () => void;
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
          ? canUnlock
            ? "Locked — click to unlock (you'll be asked why)"
            : "Locked — only an admin can unlock it"
          : "Lock to freeze the pricing"}
      </TooltipContent>
    </Tooltip>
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
  /** "Main build — Rev C" */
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
          <DialogTitle>Unlock {label}?</DialogTitle>
          <DialogDescription>
            It becomes editable again. Your name, the time and the reason go to the project's activity log.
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
            autoFocus
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Client asked to swap the tiles before signing"
            data-testid="input-unlock-reason"
          />
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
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
