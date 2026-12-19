import { useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/EmptyState";
import type { ScopeStage } from "@shared/schema";
import { matchLabourCodeForGroup, type ScopeLabourCode } from "@shared/scopeLabour";
import type { StageLabourTracker } from "./types";

export const stageTrackers = (stage: Pick<ScopeStage, "labourTrackers">): StageLabourTracker[] =>
  Array.isArray(stage.labourTrackers) ? (stage.labourTrackers as StageLabourTracker[]) : [];

/**
 * Track labour: link a stage to the project's labour cost codes. Nothing is
 * linked until Done. Mount it when it opens, so the ticks start fresh.
 */
export function TrackLabourDialog({ stage, codes, onSave, onClose }: {
  stage: ScopeStage;
  codes: ScopeLabourCode[];
  onSave: (stageId: string, trackers: StageLabourTracker[]) => void;
  onClose: () => void;
}) {
  const linked = stageTrackers(stage);
  // The stage's links ticked or, with none, the code whose name matches the
  // stage ("Demolition" → "126 Demolition") so it's one click to confirm.
  const [draft, setDraft] = useState<Set<string>>(() => {
    const ids = linked.map((t) => t.costCodeId);
    const suggested = ids.length === 0 ? matchLabourCodeForGroup(stage.name, codes) : null;
    return new Set(suggested ? [suggested.costCodeId] : ids);
  });
  const save = () => {
    const visible = new Set(codes.map((c) => c.costCodeId));
    // Links to codes this user can't see are kept as they are.
    const kept = linked.filter((t) => !visible.has(t.costCodeId) || draft.has(t.costCodeId));
    const added = Array.from(draft)
      .filter((id) => !linked.some((t) => t.costCodeId === id))
      .map((costCodeId) => ({ costCodeId }));
    const next = [...kept, ...added];
    const same = next.length === linked.length && next.every((t) => linked.some((o) => o.costCodeId === t.costCodeId));
    if (!same) onSave(stage.id, next);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Track labour</DialogTitle>
          <DialogDescription>
            Show labour hours for "{stage.name}" under its header. Hours are the same as Budget → Forecast.
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-80 space-y-1 overflow-y-auto">
          {codes.length === 0 ? (
            <EmptyState
              variant="inline"
              title="No labour cost codes on this project"
              description="Labour codes appear once they're on the Contract estimate or have timesheets."
              className="py-8"
            />
          ) : codes.map((code) => {
            const on = draft.has(code.costCodeId);
            return (
              <button
                key={code.costCodeId}
                type="button"
                className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left hover-elevate active-elevate-2"
                onClick={() => setDraft((prev) => {
                  const next = new Set(prev);
                  if (next.has(code.costCodeId)) next.delete(code.costCodeId); else next.add(code.costCodeId);
                  return next;
                })}
                aria-pressed={on}
                data-testid={`labour-picker-${code.costCodeId}`}
              >
                <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/40"}`}>
                  {on && <Check className="h-3 w-3" />}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm">{code.label}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                  {(Math.round(code.budgetedHours * 10) / 10).toLocaleString("en-AU")} h
                </span>
              </button>
            );
          })}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} data-testid={`button-track-labour-cancel-${stage.id}`}>Cancel</Button>
          <Button onClick={save} data-testid={`button-track-labour-done-${stage.id}`}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
