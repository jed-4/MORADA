import { useEffect, useState } from "react";
import { Lock, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { DELETE_BLOCKED_MESSAGE } from "@shared/estimateStatus";

/**
 * Delete confirm (revamp §1.4, Figma frame 8). Type DELETE to enable the
 * button. Admins only; approved and contract estimates never get here — the
 * menu item is disabled for them and the API answers 403.
 */
export function DeleteEstimateDialog({
  open,
  onOpenChange,
  name,
  revLabel,
  lineCount,
  contractRevLabel,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  name: string;
  /** "Rev C" */
  revLabel: string;
  lineCount: number | null;
  /** The project's contract revision, if one exists — "Rev D". */
  contractRevLabel: string | null;
  pending?: boolean;
  onConfirm: () => void;
}) {
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (open) setTyped("");
  }, [open]);
  const ok = typed.trim() === "DELETE";
  const lines = lineCount == null ? "" : ` and its ${lineCount} line${lineCount === 1 ? "" : "s"}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[440px] gap-0 overflow-hidden p-0" data-testid="dialog-delete-estimate">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ok && !pending) onConfirm();
          }}
        >
          <div className="flex flex-col gap-2.5 px-6 pb-[18px] pt-[22px]">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-status-danger-bg">
              <Trash2 className="h-3.5 w-3.5 text-destructive" />
            </div>
            <DialogTitle className="text-base font-semibold">
              Delete "{name} — {revLabel}"?
            </DialogTitle>
            <DialogDescription className="text-[13px] leading-[19px] text-muted-foreground">
              This removes {revLabel}
              {lines} for everyone. Linked RFQs and purchase orders keep their own copies. This can't be undone.
            </DialogDescription>
            <div className="flex items-start gap-2 rounded-md bg-background px-2.5 py-2 text-xs text-muted-foreground">
              <Lock className="mt-px h-3 w-3 shrink-0 text-status-success" />
              <span>
                {DELETE_BLOCKED_MESSAGE}
                {contractRevLabel ? ` ${contractRevLabel} is the contract and the project budget comes from it.` : ""}
              </span>
            </div>
            <div className="flex flex-col gap-1.5 pt-1">
              <label htmlFor="delete-confirm" className="text-[11.5px] font-medium text-muted-foreground">
                Type DELETE to confirm
              </label>
              <Input
                id="delete-confirm"
                autoFocus
                autoComplete="off"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="h-8 text-[13px] font-medium"
                data-testid="input-delete-confirm"
              />
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-[hsl(var(--sheet-border))] bg-muted/30 px-6 pb-3.5 pt-3">
            <span className="text-[11.5px] text-muted-foreground/70">Admins only</span>
            <span className="flex-1" />
            <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              size="sm"
              className="h-7"
              disabled={!ok || pending}
              data-testid="button-confirm-delete-estimate"
            >
              Delete revision
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
