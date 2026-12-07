import { useEffect, useMemo, useState } from "react";
import { useParams } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { Estimate, TakeoffMeasurement, TakeoffPlan } from "@shared/schema";
import TakeoffPlansTab from "@/components/takeoff/TakeoffPlansTab";
import TakeoffMeasurementsTab from "@/components/takeoff/TakeoffMeasurementsTab";
import TakeoffPlanViewer from "@/components/takeoff/TakeoffPlanViewer";
import { TakeoffScopeProvider, measurementsKey } from "@/components/takeoff/takeoffScope";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Copy, Lock } from "lucide-react";

/** Radix Select can't hold "" — the job's unassigned measurements use this. */
const UNASSIGNED = "__unassigned__";

const storageKey = (projectId: string) => `takeoff-estimate:${projectId}`;

const estimateLabel = (e: Estimate) => `${e.name}${e.version > 1 ? ` (v${e.version})` : ""}`;

/**
 * The estimate whose take-off opens by default: the one in the address
 * (?estimate=, from an estimate's own Take-off link), else the last one opened
 * on this job, else the newest unlocked latest revision.
 */
function pickDefault(projectId: string, estimates: Estimate[]): string | null {
  const ids = new Set(estimates.map((e) => e.id));
  const fromUrl = new URLSearchParams(window.location.search).get("estimate");
  if (fromUrl && ids.has(fromUrl)) return fromUrl;
  const remembered = localStorage.getItem(storageKey(projectId));
  if (remembered && ids.has(remembered)) return remembered;
  const latest = new Map<string, Estimate>();
  for (const e of estimates) {
    const root = e.parentEstimateId || e.id;
    const cur = latest.get(root);
    if (!cur || e.version > cur.version) latest.set(root, e);
  }
  const byNewest = (a: Estimate, b: Estimate) =>
    new Date(b.createdAt as any).getTime() - new Date(a.createdAt as any).getTime();
  const candidates = Array.from(latest.values()).sort(byNewest);
  return (candidates.find((e) => !e.isLocked) ?? candidates[0] ?? null)?.id ?? null;
}

export default function Takeoff({ projectId: projectIdProp, estimateId: pinnedEstimateId }: {
  projectId?: string;
  /** Inside an estimate's own Take-off tab: that estimate's take-off, no picker. */
  estimateId?: string;
} = {}) {
  const params = useParams<{ projectId?: string }>();
  const projectId = projectIdProp ?? params.projectId;
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<"plans" | "measurements">("plans");
  const [viewingPlan, setViewingPlan] = useState<{ plan: TakeoffPlan; page: number } | null>(null);
  const [selected, setSelected] = useState<string | null | undefined>(undefined);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState<string>("");

  const { data: estimates = [], isLoading: estimatesLoading } = useQuery<Estimate[]>({
    queryKey: [`/api/estimates?projectId=${projectId}`],
    enabled: !!projectId,
  });
  // Measurements taken off before the job had an estimate belong to none.
  const { data: unassigned = [] } = useQuery<TakeoffMeasurement[]>({
    queryKey: measurementsKey(projectId ?? "", null),
    enabled: !!projectId,
  });

  const sortedEstimates = useMemo(
    () => [...estimates].sort((a, b) =>
      new Date(b.createdAt as any).getTime() - new Date(a.createdAt as any).getTime()),
    [estimates],
  );

  // Settle the default once the estimates arrive.
  useEffect(() => {
    if (pinnedEstimateId || !projectId || selected !== undefined || estimatesLoading) return;
    setSelected(pickDefault(projectId, estimates));
  }, [pinnedEstimateId, projectId, estimates, estimatesLoading, selected]);

  const estimateId = pinnedEstimateId ?? selected ?? null;
  const current = estimates.find((e) => e.id === estimateId) ?? null;
  const locked = !!current?.isLocked;

  const choose = (value: string) => {
    const id = value === UNASSIGNED ? null : value;
    setSelected(id);
    if (projectId && id) localStorage.setItem(storageKey(projectId), id);
  };

  const copyTakeoff = useMutation({
    mutationFn: async (fromEstimateId: string) =>
      apiRequest(`/api/projects/${projectId}/takeoff/copy`, "POST", { fromEstimateId, toEstimateId: estimateId }),
    onSuccess: (r: any, fromEstimateId) => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/measurements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/pages"] });
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "takeoff/measurement-usage"] });
      if (estimateId) queryClient.invalidateQueries({ queryKey: ["/api/estimates", estimateId] });
      const linked = r?.linkedItems?.length ?? 0;
      toast({
        title: fromEstimateId === "none"
          ? `Moved ${r?.count ?? 0} measurement${r?.count === 1 ? "" : "s"} onto ${current ? estimateLabel(current) : "this estimate"}`
          : (r?.count ?? 0) === 0
            ? "Nothing to copy: this estimate already has every item"
            : `Copied ${r.count} measurement${r.count === 1 ? "" : "s"}`,
        description: linked > 0 ? `${linked} estimate line${linked === 1 ? "" : "s"} linked to them.` : undefined,
      });
      setCopyOpen(false);
      setCopyFrom("");
    },
    onError: (err: any) =>
      toast({ title: "Couldn't copy the take-off", description: err?.message, variant: "destructive" }),
  });

  if (!projectId) {
    return (
      <div className="p-8 text-sm text-muted-foreground">
        Open Take-off from inside a project.
      </div>
    );
  }

  const scope = { estimateId, locked };
  const scopeKey = estimateId ?? UNASSIGNED;

  const estimateBar = (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-2">
      <span className="text-sm text-muted-foreground">Take-off for</span>
      {pinnedEstimateId ? (
        <span className="text-sm font-medium" data-testid="text-takeoff-estimate">
          {current ? estimateLabel(current) : "this estimate"}
        </span>
      ) : (
      <Select value={selected === undefined ? undefined : scopeKey} onValueChange={choose}>
        <SelectTrigger className="h-8 w-[280px]" data-testid="select-takeoff-estimate">
          <SelectValue placeholder={estimatesLoading ? "Loading…" : "Choose an estimate"} />
        </SelectTrigger>
        <SelectContent>
          {sortedEstimates.map((e) => (
            <SelectItem key={e.id} value={e.id}>
              {estimateLabel(e)}{e.isLocked ? " · locked" : ""}
            </SelectItem>
          ))}
          {(unassigned.length > 0 || estimates.length === 0) && (
            <SelectItem value={UNASSIGNED}>Not on an estimate ({unassigned.length})</SelectItem>
          )}
        </SelectContent>
      </Select>
      )}
      {estimateId && !locked && estimates.length > 1 && (
        <Button variant="outline" size="sm" className="h-8" onClick={() => setCopyOpen(true)} data-testid="button-takeoff-copy-from">
          <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy take-off from…
        </Button>
      )}
      {locked && (
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5" />
          This estimate is locked, so its take-off is read-only. Start a new revision to change it.
        </span>
      )}
      {estimateId && !locked && unassigned.length > 0 && (
        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          {unassigned.length} measurement{unassigned.length === 1 ? " isn't" : "s aren't"} on an estimate yet.
          <Button
            variant="ghost" size="sm" className="h-7 px-2"
            disabled={copyTakeoff.isPending}
            onClick={() => copyTakeoff.mutate("none")}
            data-testid="button-takeoff-move-unassigned"
          >
            Move to this estimate
          </Button>
        </span>
      )}
      {estimates.length === 0 && !estimatesLoading && (
        <span className="text-xs text-muted-foreground">
          This job has no estimate yet. Measurements go on the job until one is created.
        </span>
      )}
    </div>
  );

  const copyDialog = (
    <Dialog open={copyOpen} onOpenChange={(o) => { setCopyOpen(o); if (!o) setCopyFrom(""); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Copy take-off from another estimate</DialogTitle>
          <DialogDescription>
            {current ? estimateLabel(current) : "This estimate"} gets its own copy of every
            measurement it doesn't already have (matched by name). Changes to either
            estimate's take-off after this won't affect the other.
          </DialogDescription>
        </DialogHeader>
        <Select value={copyFrom || undefined} onValueChange={setCopyFrom}>
          <SelectTrigger data-testid="select-takeoff-copy-source">
            <SelectValue placeholder="Choose an estimate" />
          </SelectTrigger>
          <SelectContent>
            {sortedEstimates.filter((e) => e.id !== estimateId).map((e) => (
              <SelectItem key={e.id} value={e.id}>{estimateLabel(e)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <DialogFooter>
          <Button variant="outline" onClick={() => setCopyOpen(false)}>Cancel</Button>
          <Button
            disabled={!copyFrom || copyTakeoff.isPending}
            onClick={() => copyTakeoff.mutate(copyFrom)}
            data-testid="button-takeoff-copy-confirm"
          >
            {copyTakeoff.isPending ? "Copying…" : "Copy take-off"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  if (viewingPlan) {
    return (
      <TakeoffScopeProvider scope={scope}>
        <div className="flex flex-col h-full min-h-0">
          {estimateBar}
          <div className="flex-1 min-h-0">
            <TakeoffPlanViewer
              /* A different plan is a different PDF. The viewer holds a page count
                 and an open-tabs list that belong to the file it loaded, and today
                 it can only be reached by closing this one first — so a swap in
                 place is impossible and nothing resets them. The key keeps that
                 true if a plan switcher is ever added inside the viewer, rather
                 than leaving the next person a stale-state bug to find. The
                 estimate is in the key too: a selected or half-drawn item belongs
                 to the take-off it was started on. */
              key={`${viewingPlan.plan.id}:${scopeKey}`}
              plan={viewingPlan.plan}
              initialPage={viewingPlan.page}
              projectId={projectId}
              onClose={() => setViewingPlan(null)}
            />
          </div>
          {copyDialog}
        </div>
      </TakeoffScopeProvider>
    );
  }

  const tabs: Array<{ id: "plans" | "measurements"; label: string }> = [
    { id: "plans", label: "Plans" },
    { id: "measurements", label: "Measurements" },
  ];

  return (
    <TakeoffScopeProvider scope={scope}>
      <div className="flex flex-col h-full bg-background">
        {estimateBar}
        <div className="border-b border-border bg-background px-4 flex gap-1 pt-2">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                data-testid={`tab-takeoff-${tab.id}`}
                className={`px-4 py-2 text-sm font-medium rounded-t-md border-b-2 transition-colors ${
                  active
                    ? "border-primary text-primary bg-primary/5"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <div className="flex-1 overflow-auto">
          {activeTab === "plans" ? (
            <TakeoffPlansTab
              projectId={projectId}
              onOpenPlan={(plan, page) => setViewingPlan({ plan, page })}
            />
          ) : (
            <TakeoffMeasurementsTab key={scopeKey} projectId={projectId} />
          )}
        </div>
        {copyDialog}
      </div>
    </TakeoffScopeProvider>
  );
}
