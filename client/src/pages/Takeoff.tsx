import { useMemo, useState } from "react";
import { Link, useParams } from "wouter";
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
import { ChevronRight, Copy, Lock } from "lucide-react";

const estimateLabel = (e: Estimate) => `${e.name}${e.version > 1 ? ` (v${e.version})` : ""}`;

const newestFirst = (a: Estimate, b: Estimate) =>
  new Date(b.createdAt as any).getTime() - new Date(a.createdAt as any).getTime();

/**
 * Take-off.
 *
 * Each estimate — and each revision of it — has its own take-off (migration
 * 0153), so the take-off is always opened FROM an estimate: its Takeoff tab
 * renders this with `estimateId`. The plans and their scales are the job's and
 * shared; the measurements are the estimate's.
 *
 * Reached without an estimate (the job's "Take off" tab), it lists the job's
 * estimates, each linking to its own take-off. A job with no estimate yet still
 * gets a working take-off: measurements made then belong to no estimate, and
 * the first estimate's take-off offers to take them over.
 */
export default function Takeoff({ projectId: projectIdProp, estimateId }: {
  projectId?: string;
  /** The estimate (revision) whose take-off this is. */
  estimateId?: string;
} = {}) {
  const params = useParams<{ projectId?: string }>();
  const projectId = projectIdProp ?? params.projectId;
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<"plans" | "measurements">("plans");
  const [viewingPlan, setViewingPlan] = useState<{ plan: TakeoffPlan; page: number } | null>(null);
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

  const sortedEstimates = useMemo(() => [...estimates].sort(newestFirst), [estimates]);
  const current = estimateId ? estimates.find((e) => e.id === estimateId) ?? null : null;
  const locked = !!current?.isLocked;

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
          ? `Moved ${r?.count ?? 0} measurement${r?.count === 1 ? "" : "s"} onto this estimate`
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

  // The job's Take off tab, once the job has estimates: pick one to work in.
  if (!estimateId && (estimatesLoading || estimates.length > 0)) {
    return (
      <div className="h-full overflow-auto bg-background">
        <div className="mx-auto max-w-3xl p-6">
          <h2 className="text-lg font-semibold">Take-off</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Each estimate and each revision has its own take-off. The plans are shared across
            the job. Open the estimate you're measuring for.
          </p>
          <div className="mt-4 divide-y divide-border rounded-lg border border-border bg-card">
            {estimatesLoading && (
              <div className="p-4 text-sm text-muted-foreground">Loading estimates…</div>
            )}
            {sortedEstimates.map((e) => (
              <Link
                key={e.id}
                href={`/estimates/${e.id}?tab=takeoff`}
                className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/50"
                data-testid={`link-estimate-takeoff-${e.id}`}
              >
                <span className="flex-1 font-medium">{estimateLabel(e)}</span>
                {e.isLocked && (
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                    <Lock className="h-3 w-3" /> Locked
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            ))}
          </div>
          {unassigned.length > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {unassigned.length} measurement{unassigned.length === 1 ? " was" : "s were"} taken off
              before this job had an estimate. Open an estimate's take-off to move them onto it.
            </p>
          )}
        </div>
      </div>
    );
  }

  const scope = { estimateId: estimateId ?? null, locked };

  const estimateBar = estimateId ? (
    <div className="flex flex-wrap items-center gap-2 border-b border-border bg-background px-4 py-2 min-h-[44px]">
      {!locked && estimates.length > 1 && (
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
      {!locked && unassigned.length > 0 && (
        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          {unassigned.length} measurement{unassigned.length === 1 ? " was" : "s were"} taken off before this job had an estimate.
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
    </div>
  ) : (
    <div className="border-b border-border bg-background px-4 py-2 text-xs text-muted-foreground">
      This job has no estimate yet. When it has one, this take-off can be moved onto it.
    </div>
  );
  // Nothing to say on an unlocked estimate with no other estimates to copy from.
  const showBar = !estimateId || locked || unassigned.length > 0 || estimates.length > 1;

  const copyDialog = estimateId ? (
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
  ) : null;

  if (viewingPlan) {
    return (
      <TakeoffScopeProvider scope={scope}>
        <div className="flex flex-col h-full min-h-0">
          {showBar && estimateBar}
          <div className="flex-1 min-h-0">
            <TakeoffPlanViewer
              /* A different plan is a different PDF. The viewer holds a page count
                 and an open-tabs list that belong to the file it loaded, and today
                 it can only be reached by closing this one first — so a swap in
                 place is impossible and nothing resets them. The key keeps that
                 true if a plan switcher is ever added inside the viewer, rather
                 than leaving the next person a stale-state bug to find. */
              key={viewingPlan.plan.id}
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
        {showBar && estimateBar}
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
            <TakeoffMeasurementsTab projectId={projectId} />
          )}
        </div>
        {copyDialog}
      </div>
    </TakeoffScopeProvider>
  );
}
