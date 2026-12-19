import { useMemo } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import type { TaskTemplate } from "@shared/schema";
import type { LinkedPOForStage, LinkedScheduleItemForStage, ProjectChecklistForStage } from "./types";
import { LinkedChecklistsPanel } from "./panels/LinkedChecklistsPanel";
import { LinkedPOsPanel } from "./panels/LinkedPOsPanel";
import { LinkedSchedulePanel } from "./panels/LinkedSchedulePanel";
import { LinkedTasksPanel } from "./panels/LinkedTasksPanel";

export interface LinkHandlers {
  linkPO: (poId: string, stageId: string) => void;
  unlinkPO: (poId: string) => void;
  linkChecklist: (checklistId: string, stageId: string) => void;
  unlinkChecklist: (checklistId: string) => void;
  linkTask: (taskId: string, stageId: string) => void;
  unlinkTask: (taskId: string) => void;
}

const getList = async (url: string, pick: (data: any) => any) => {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`Couldn't load (${res.status})`);
  const list = pick(await res.json());
  return Array.isArray(list) ? list : [];
};

/** The project's checklists. Asked for when an item's drawer or a stage's links open, never with the page. */
export function useProjectChecklists(projectId: string, enabled = true) {
  return useQuery<ProjectChecklistForStage[]>({
    queryKey: ["/api/checklist-instances", { projectId }],
    queryFn: () => getList(`/api/checklist-instances?projectId=${projectId}`, (d) => d),
    enabled: enabled && !!projectId,
  });
}

const note = "py-2 text-xs text-muted-foreground";

export function StageChecklists({ projectId, stage, links }: { projectId: string; stage: { id: string; name: string }; links: LinkHandlers }) {
  const [, navigate] = useLocation();
  const { data: all = [], isLoading, isError } = useProjectChecklists(projectId);
  if (isLoading) return <p className={note}>Loading checklists…</p>;
  if (isError) return <p className={note}>Checklists didn't load. Refresh to try again.</p>;
  const linked = all.filter((c) => c.scopeStageId === stage.id);
  return (
    <>
      <LinkedChecklistsPanel
        stageId={stage.id}
        stageName={stage.name}
        linkedChecklists={linked}
        allProjectChecklists={all}
        onLinkChecklist={links.linkChecklist}
        onUnlinkChecklist={links.unlinkChecklist}
        onNavigateToChecklists={(id) => navigate(`/projects/${projectId}/checklists?scopeStageId=${id}`)}
      />
      {linked.length === 0 && <p className={note}>No checklists linked to this stage.</p>}
    </>
  );
}

/**
 * Everything linked to a stage: purchase orders, schedule items, checklists
 * and tasks. Mounted only when someone opens it, so the page itself never
 * asks for any of these.
 */
export function StageLinkedRecords({ projectId, stage, links }: { projectId: string; stage: { id: string; name: string }; links: LinkHandlers }) {
  const [, navigate] = useLocation();
  const pos = useQuery<LinkedPOForStage[]>({
    queryKey: ["/api/purchase-orders", { projectId }],
    queryFn: () => getList(`/api/purchase-orders?projectId=${projectId}`, (d) => d.purchaseOrders),
  });
  const schedule = useQuery<LinkedScheduleItemForStage[]>({
    queryKey: [`/api/projects/${projectId}/schedule-items`],
    queryFn: () => getList(`/api/projects/${projectId}/schedule-items`, (d) => d.items || d),
  });
  const tasks = useQuery<TaskTemplate[]>({ queryKey: ["/api/systems/task-templates"] });
  const projectTasks = useMemo(
    () => (tasks.data ?? []).filter((t) => t.scope === "project" && t.projectId === projectId),
    [tasks.data, projectId],
  );
  const loading = pos.isLoading || schedule.isLoading || tasks.isLoading;
  const failed = pos.isError || schedule.isError || tasks.isError;
  const allPOs = pos.data ?? [];

  return (
    <div className="max-w-[860px] pb-3" data-testid={`stage-linked-records-${stage.id}`}>
      <LinkedPOsPanel
        stageId={stage.id}
        stageName={stage.name}
        linkedPOs={allPOs.filter((p) => p.scopeStageId === stage.id)}
        allProjectPOs={allPOs}
        onViewPO={(id) => navigate(`/projects/${projectId}/purchase-orders/${id}`)}
        onLinkPO={links.linkPO}
        onUnlinkPO={links.unlinkPO}
      />
      <LinkedSchedulePanel
        stageId={stage.id}
        stageName={stage.name}
        linkedScheduleItems={(schedule.data ?? []).filter((s) => s.scopeStageId === stage.id)}
        onViewScheduleItem={() => navigate(`/projects/${projectId}/schedule`)}
      />
      <StageChecklists projectId={projectId} stage={stage} links={links} />
      <LinkedTasksPanel
        stageId={stage.id}
        stageName={stage.name}
        allProjectTasks={projectTasks}
        onLinkTask={links.linkTask}
        onUnlinkTask={links.unlinkTask}
      />
      {loading && <p className={note}>Loading linked records…</p>}
      {failed && <p className={note}>Some linked records didn't load. Refresh to try again.</p>}
    </div>
  );
}
