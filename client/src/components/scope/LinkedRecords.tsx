import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { Link2, X } from "lucide-react";
import { POStatusPill } from "@/components/purchase-orders/POStatusPill";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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

/** The project's purchase orders this person may see. Never asked for with the page. */
function useProjectPOs(projectId: string) {
  return useQuery<LinkedPOForStage[]>({
    queryKey: ["/api/purchase-orders", { projectId }],
    queryFn: () => getList(`/api/purchase-orders?projectId=${projectId}`, (d) => (Array.isArray(d) ? d : d.purchaseOrders)),
  });
}

/** The purchase order linked to one item: its number, supplier and status, or a way to pick one. */
export function ItemPO({ projectId, poId, onChange }: { projectId: string; poId: string | null | undefined; onChange: (poId: string | null) => void }) {
  const { data: pos = [], isLoading, isError } = useProjectPOs(projectId);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  if (isLoading) return <p className={note}>Loading purchase orders…</p>;
  if (isError) return <p className={note}>Purchase orders didn't load. Refresh to try again.</p>;

  if (poId) {
    const po = pos.find((p) => p.id === poId);
    return (
      <div className="flex min-h-[40px] items-center gap-2" data-testid="detail-linked-po">
        {po ? (
          <Link href={`/projects/${projectId}/purchase-orders/${po.id}`} className="group flex min-w-0 flex-1 items-center gap-2 py-1.5" data-testid={`link-detail-po-${po.id}`}>
            <span className="min-w-0 flex-1">
              <span className="block whitespace-nowrap tabular-nums text-[12.5px] font-medium text-foreground group-hover:underline">{po.poNumber}</span>
              <span className="block truncate text-[11.5px] text-muted-foreground">{po.supplierName || po.title || "No supplier yet"}</span>
            </span>
            <POStatusPill status={po.status} />
          </Link>
        ) : (
          <p className="min-w-0 flex-1 py-1.5 text-xs text-muted-foreground">This purchase order isn't available. It may have been deleted, or you may not have access to it.</p>
        )}
        <button type="button" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]" onClick={() => onChange(null)} aria-label={po ? `Unlink ${po.poNumber}` : "Unlink purchase order"} title="Unlink" data-testid="button-unlink-detail-po"><X className="h-3.5 w-3.5" /></button>
      </div>
    );
  }

  const choices = pos.filter((p) => p.status !== "cancelled");
  if (choices.length === 0) return <p className={note}>No purchase orders in this project yet.</p>;
  const q = search.trim().toLowerCase();
  const found = choices.filter((p) => `${p.poNumber} ${p.supplierName ?? ""} ${p.title ?? ""}`.toLowerCase().includes(q));
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); setSearch(""); }}>
      <PopoverTrigger asChild>
        <button type="button" className="inline-flex h-8 items-center gap-1.5 text-xs font-medium text-primary hover:underline" data-testid="button-link-detail-po"><Link2 className="h-3.5 w-3.5" />Link a PO</button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[320px] max-w-[calc(100vw-24px)] p-1" data-testid="popover-link-po">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search number or supplier" aria-label="Search purchase orders" className="h-9 w-full border-b border-border bg-transparent px-2 text-base outline-none md:text-xs" data-testid="input-link-po-search" />
        <div className="scope-scroll max-h-60 overflow-y-auto pt-1">
          {found.map((p) => (
            <button key={p.id} type="button" className="flex min-h-[44px] w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-[hsl(var(--mdt-hover))]" onClick={() => { setOpen(false); onChange(p.id); }} data-testid={`option-link-po-${p.id}`}>
              <span className="min-w-0 flex-1">
                <span className="block whitespace-nowrap tabular-nums text-xs font-medium">{p.poNumber}</span>
                <span className="block truncate text-[11.5px] text-muted-foreground">{[p.supplierName, p.title].filter(Boolean).join(" · ") || "No supplier yet"}</span>
              </span>
              <POStatusPill status={p.status} />
            </button>
          ))}
          {found.length === 0 && <p className="px-2 py-3 text-xs text-muted-foreground">No matching purchase orders.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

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
  const pos = useProjectPOs(projectId);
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
