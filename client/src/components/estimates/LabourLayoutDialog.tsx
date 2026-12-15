/**
 * Labour's company layout (estimates round 7, B7), for people who can manage
 * templates: rename the four columns, rename and reorder the three category
 * statuses, and add up to four custom columns. Total stays men × hours.
 */
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  DEFAULT_LABOUR_LABELS, MAX_LABOUR_CUSTOM, defaultLabourLayout, parseLabourLayout,
  type LabourColumnKey, type LabourCustomType, type LabourLayout,
} from "@shared/labourLayout";

const COLUMN_KEYS: LabourColumnKey[] = ["items", "men", "hours", "total"];
const TYPE_LABEL: Record<LabourCustomType, string> = { text: "Text", number: "Number", checkbox: "Tick box" };

export function LabourLayoutDialog({
  open,
  onOpenChange,
  layout,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  layout: LabourLayout;
  onSaved: (layout: LabourLayout) => void;
}) {
  const { toast } = useToast();
  const [draft, setDraft] = useState<LabourLayout>(layout);
  useEffect(() => { if (open) setDraft(layout); }, [open, layout]);

  const save = useMutation({
    mutationFn: (l: LabourLayout) => apiRequest("/api/labour-layout", "PUT", l) as Promise<unknown>,
    onSuccess: (res) => {
      const saved = parseLabourLayout(res ?? draft);
      onSaved(saved);
      queryClient.setQueryData(["/api/labour-layout"], saved);
      toast({ title: "Labour columns saved" });
      onOpenChange(false);
    },
    onError: (e) => toast({
      title: "Couldn't save",
      description: String((e as Error)?.message ?? "").startsWith("403") ? "Only people who can manage templates can change Labour's columns." : undefined,
      variant: "destructive",
    }),
  });

  const moveStatus = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= draft.statuses.length) return;
    const s = draft.statuses.slice();
    [s[i], s[j]] = [s[j], s[i]];
    setDraft({ ...draft, statuses: s });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="dialog-labour-layout">
        <DialogHeader>
          <DialogTitle>Labour columns</DialogTitle>
          <DialogDescription>For the whole company. Total is always No. men × Hours.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <section>
            <div className="mb-1.5 text-[11px] font-medium text-[#6B6561]">Column names</div>
            <div className="grid grid-cols-2 gap-2">
              {COLUMN_KEYS.map((k) => (
                <label key={k} className="space-y-0.5">
                  <span className="text-[11px] text-[#898680]">{DEFAULT_LABOUR_LABELS[k]}</span>
                  <Input
                    value={draft.labels[k]}
                    maxLength={40}
                    onChange={(e) => setDraft({ ...draft, labels: { ...draft.labels, [k]: e.target.value } })}
                    className="h-7 text-xs"
                    data-testid={`labour-layout-label-${k}`}
                  />
                </label>
              ))}
            </div>
          </section>

          <section>
            <div className="mb-1.5 text-[11px] font-medium text-[#6B6561]">Category statuses (click order)</div>
            <div className="space-y-1">
              {draft.statuses.map((s, i) => (
                <div key={s.key} className="flex items-center gap-1.5">
                  <Input
                    value={s.label}
                    maxLength={40}
                    onChange={(e) => setDraft({ ...draft, statuses: draft.statuses.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                    className="h-7 flex-1 text-xs"
                    data-testid={`labour-layout-status-${s.key}`}
                  />
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={i === 0} onClick={() => moveStatus(i, -1)} aria-label="Move up"><ArrowUp className="h-3.5 w-3.5" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" disabled={i === draft.statuses.length - 1} onClick={() => moveStatus(i, 1)} aria-label="Move down"><ArrowDown className="h-3.5 w-3.5" /></Button>
                </div>
              ))}
            </div>
          </section>

          <section>
            <div className="mb-1.5 text-[11px] font-medium text-[#6B6561]">Custom columns ({draft.custom.length} of {MAX_LABOUR_CUSTOM})</div>
            <div className="space-y-1">
              {draft.custom.map((c, i) => (
                <div key={c.id} className="flex items-center gap-1.5">
                  <Input
                    value={c.label}
                    maxLength={40}
                    placeholder="Column name"
                    onChange={(e) => setDraft({ ...draft, custom: draft.custom.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })}
                    className="h-7 flex-1 text-xs"
                    data-testid={`labour-layout-custom-${i}`}
                  />
                  <select
                    value={c.type}
                    onChange={(e) => setDraft({ ...draft, custom: draft.custom.map((x, j) => (j === i ? { ...x, type: e.target.value as LabourCustomType } : x)) })}
                    className="h-7 rounded-md border border-input bg-transparent px-1.5 text-xs"
                  >
                    {(Object.keys(TYPE_LABEL) as LabourCustomType[]).map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
                  </select>
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7" onClick={() => setDraft({ ...draft, custom: draft.custom.filter((_, j) => j !== i) })} aria-label={`Remove ${c.label}`}>
                    <X className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              {draft.custom.length < MAX_LABOUR_CUSTOM && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-1.5 text-xs text-primary"
                  onClick={() => setDraft({ ...draft, custom: [...draft.custom, { id: `c${Date.now().toString(36)}`, label: "", type: "text" }] })}
                  data-testid="labour-layout-add-custom"
                >
                  <Plus className="h-3.5 w-3.5" /> Add a column
                </Button>
              )}
              <p className="text-[11px] text-[#898680]">Removing a column hides it; what was typed in it is kept.</p>
            </div>
          </section>
        </div>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(defaultLabourLayout())} data-testid="labour-layout-reset">Reset to defaults</Button>
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="button" size="sm" disabled={save.isPending} onClick={() => save.mutate(parseLabourLayout(draft))} data-testid="labour-layout-save">Save</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
