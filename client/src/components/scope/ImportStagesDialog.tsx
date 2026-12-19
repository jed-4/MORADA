import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { EmptyState } from "@/components/EmptyState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Estimate, ScopeStage } from "@shared/schema";

interface EstimateGroup {
  id: string;
  name: string;
  description?: string;
  order: number;
  parentGroupId?: string | null;
}

/** The stage a group's name already matches: the same, one inside the other, or two shared words. */
export function matchingStage(groupName: string, stages: { name: string }[]): string | null {
  const group = groupName.toLowerCase().trim();
  for (const stage of stages) {
    const name = stage.name.toLowerCase().trim();
    if (name === group || name.includes(group) || group.includes(name)) return stage.name;
    const words = group.split(/\s+/);
    const shared = words.filter((w) => name.split(/\s+/).some((s) => s === w || s.includes(w) || w.includes(s)));
    if (shared.length >= Math.min(2, words.length)) return stage.name;
  }
  return null;
}

/** Make stages from an estimate's groups. The estimates are only fetched when this opens. */
export function ImportStagesDialog({ projectId, stages, onClose }: { projectId: string; stages: ScopeStage[]; onClose: () => void }) {
  const { toast } = useToast();
  const [estimateId, setEstimateId] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const { data: estimates = [], isLoading } = useQuery<Estimate[]>({
    queryKey: ["/api/estimates"],
    select: (data) => data.filter((e) => e.projectId === projectId),
  });
  const { data: allGroups = [] } = useQuery<EstimateGroup[]>({
    queryKey: ["/api/estimates", estimateId, "groups"],
    queryFn: async () => {
      const res = await fetch(`/api/estimates/${estimateId}/groups`, { credentials: "include" });
      return res.ok ? res.json() : [];
    },
    enabled: !!estimateId,
  });
  const groups = allGroups.filter((g) => !g.parentGroupId).sort((a, b) => a.order - b.order);

  const toggle = (id: string) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const run = async () => {
    setBusy(true);
    const start = stages.length > 0 ? Math.max(...stages.map((s) => s.displayOrder)) + 1 : 0;
    const chosen = groups.filter((g) => picked.has(g.id));
    const failed: string[] = [];
    for (let i = 0; i < chosen.length; i++) {
      try {
        await apiRequest(`/api/projects/${projectId}/scope-stages`, "POST", { projectId, name: chosen[i].name, displayOrder: start + i });
      } catch (err) {
        console.error("Failed to import stage:", chosen[i].name, err);
        failed.push(chosen[i].name);
      }
    }
    queryClient.invalidateQueries({ queryKey: [`/api/projects/${projectId}/scope-stages`] });
    const n = chosen.length - failed.length;
    toast({
      title: `Imported ${n} stage${n === 1 ? "" : "s"} from estimate`,
      description: failed.length > 0 ? `Not imported: ${failed.join(", ")}` : undefined,
      variant: failed.length > 0 ? "destructive" : undefined,
    });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import Stages from Estimate</DialogTitle>
          <DialogDescription>Pick the estimate groups to make into scope stages. Groups that match a stage you already have are marked.</DialogDescription>
        </DialogHeader>
        {!isLoading && estimates.length === 0 ? (
          <EmptyState variant="inline" title="No estimates on this project" className="p-4" />
        ) : (
          <div className="space-y-4">
            <div>
              <Label>Estimate</Label>
              <Select value={estimateId ?? ""} onValueChange={(v) => { setEstimateId(v); setPicked(new Set()); }}>
                <SelectTrigger data-testid="select-estimate-for-import">
                  <SelectValue placeholder={isLoading ? "Loading estimates…" : "Choose an estimate"} />
                </SelectTrigger>
                <SelectContent>
                  {estimates.map((e) => <SelectItem key={e.id} value={e.id}>{e.name || "Untitled Estimate"}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {estimateId && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Estimate groups ({groups.length})</Label>
                  <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setPicked(new Set(groups.filter((g) => !matchingStage(g.name, stages)).map((g) => g.id)))}>
                    Select New Only
                  </Button>
                </div>
                <div className="max-h-[300px] overflow-y-auto rounded-md border">
                  {groups.length === 0 ? (
                    <EmptyState variant="inline" title="No groups found in this estimate" className="p-4" />
                  ) : groups.map((g) => {
                    const match = matchingStage(g.name, stages);
                    const on = picked.has(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        onClick={() => toggle(g.id)}
                        className={`flex w-full items-center gap-3 border-b p-3 text-left last:border-b-0 hover:bg-muted/50 ${on ? "bg-primary/10" : ""}`}
                        data-testid={`import-group-${g.id}`}
                      >
                        <Checkbox checked={on} tabIndex={-1} aria-hidden className="pointer-events-none h-4 w-4" />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium">{g.name}</div>
                          {g.description && <div className="truncate text-xs text-muted-foreground">{g.description}</div>}
                        </div>
                        <Badge variant="outline" className={`shrink-0 text-data ${match ? "border-status-warning/30 bg-status-warning-bg text-status-warning" : "border-status-success/30 bg-status-success-bg text-status-success"}`}>
                          {match ? `Matches: ${match}` : "New"}
                        </Badge>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={run} disabled={picked.size === 0 || busy} data-testid="button-confirm-import-stages">
            {busy ? "Importing…" : `Import ${picked.size} Stage${picked.size === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
