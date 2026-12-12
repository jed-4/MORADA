// Project header extras (migration 0156):
//   • Lead-phase jobs: a "Lead details" chip — source, last contact, won/lost
//     and lost reason — which feed the dashboard's Leads widget.
// Other phases render nothing.
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronDown, Check } from "lucide-react";
import type { FieldCategoryWithOptions, Project } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

type ProjectPatch = Partial<
  Pick<Project, "leadSource" | "leadOutcome" | "leadLostReason">
> & { leadLastContactAt?: string | null };

/** Every dashboard figure that reads these fields. */
function invalidateJobQueries() {
  queryClient.invalidateQueries({
    predicate: (q) => {
      const k = String(q.queryKey[0] ?? "");
      return k.startsWith("/api/projects") || k.startsWith("/api/business/active-projects") || k.startsWith("/api/business/leads") || k.startsWith("/api/kpis");
    },
  });
}

function useProjectPatch(projectId: string) {
  const { toast } = useToast();
  return useMutation({
    mutationFn: (patch: ProjectPatch) => apiRequest(`/api/projects/${projectId}`, "PATCH", patch),
    onSuccess: invalidateJobQueries,
    onError: () => toast({ title: "Couldn't save", description: "Please try again.", variant: "destructive" }),
  });
}

const chip =
  "inline-flex items-center gap-1 h-6 rounded-md px-2 text-xs font-medium border border-border bg-card hover-elevate text-foreground";

export function ProjectJobStageControls({ project }: { project: Project }) {
  if (project.currentSystemPhase === "lead") return <LeadChip project={project} />;
  return null;
}

function toDateInput(v: unknown): string {
  if (!v) return "";
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function LeadChip({ project }: { project: Project }) {
  const patch = useProjectPatch(project.id);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(project.leadSource ?? "");
  const [reason, setReason] = useState(project.leadLostReason ?? "");

  const outcome = project.leadOutcome as "won" | "lost" | null;
  const label = outcome === "won" ? "Won" : outcome === "lost" ? "Lost" : project.leadSource ? project.leadSource : "Lead details";

  const saveSource = () => {
    const next = source.trim() || null;
    if (next !== (project.leadSource ?? null)) patch.mutate({ leadSource: next });
  };
  const saveReason = () => {
    const next = reason.trim() || null;
    if (next !== (project.leadLostReason ?? null)) patch.mutate({ leadLostReason: next });
  };

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setSource(project.leadSource ?? "");
          setReason(project.leadLostReason ?? "");
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={chip}
          style={
            outcome === "won"
              ? { color: "#3B8160" }
              : outcome === "lost"
                ? { color: "#AE3737" }
                : undefined
          }
          data-testid="chip-lead-details"
        >
          {label}
          <ChevronDown className="h-3 w-3 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-3 space-y-3" data-testid="popover-lead-details">
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground" htmlFor="lead-source">Source</label>
          <Input
            id="lead-source"
            value={source}
            placeholder="Website, Referral, Instagram…"
            onChange={(e) => setSource(e.target.value)}
            onBlur={saveSource}
            onKeyDown={(e) => e.key === "Enter" && saveSource()}
            className="h-8 text-sm"
            data-testid="input-lead-source"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground" htmlFor="lead-contact">Last contact</label>
          <div className="flex gap-2">
            <Input
              id="lead-contact"
              type="date"
              value={toDateInput(project.leadLastContactAt)}
              onChange={(e) =>
                patch.mutate({ leadLastContactAt: e.target.value ? new Date(`${e.target.value}T12:00:00`).toISOString() : null })
              }
              className="h-8 text-sm flex-1"
              data-testid="input-lead-last-contact"
            />
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => patch.mutate({ leadLastContactAt: new Date().toISOString() })}
              data-testid="button-contacted-today"
            >
              Today
            </Button>
          </div>
        </div>
        <div className="space-y-1">
          <div className="text-xs text-muted-foreground">Outcome</div>
          <div className="inline-flex rounded-md border border-border p-0.5" role="radiogroup">
            {([null, "won", "lost"] as const).map((o) => (
              <button
                key={String(o)}
                type="button"
                role="radio"
                aria-checked={outcome === o}
                onClick={() => patch.mutate({ leadOutcome: o })}
                className={`h-7 px-3 text-xs rounded ${outcome === o ? "bg-primary text-primary-foreground" : "text-muted-foreground hover-elevate"}`}
                data-testid={`lead-outcome-${o ?? "open"}`}
              >
                {o === null ? "Open" : o === "won" ? "Won" : "Lost"}
              </button>
            ))}
          </div>
        </div>
        {outcome === "lost" && (
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground" htmlFor="lead-lost-reason">Lost reason</label>
            <Input
              id="lead-lost-reason"
              value={reason}
              placeholder="Price, timing, went with another builder…"
              onChange={(e) => setReason(e.target.value)}
              onBlur={saveReason}
              onKeyDown={(e) => e.key === "Enter" && saveReason()}
              className="h-8 text-sm"
              data-testid="input-lead-lost-reason"
            />
          </div>
        )}
        <p className="text-[11px] text-muted-foreground leading-snug">
          A lost lead drops out of Leads and Pipeline Value. Moving the job to Pre-construction counts as won.
        </p>
      </PopoverContent>
    </Popover>
  );
}
