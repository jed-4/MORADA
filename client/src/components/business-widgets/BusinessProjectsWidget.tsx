import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import type { WidgetProps } from "@/types/widgets";
import type { Project } from "@shared/schema";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { ChevronRight } from "lucide-react";
import { WidgetSkeleton } from "@/components/ui/WidgetSkeleton";
import { WidgetEmpty } from "@/components/ui/WidgetEmpty";
import { WidgetError } from "@/components/ui/WidgetError";
import type { AttentionResponse } from "./attention";

// Same "live job" rule as the Job Map and the In Construction KPI. It used to
// read the legacy projects.status === "active", which disagreed with both.
const LIVE_PHASES = new Set(["construction", "post_construction"]);
const PHASE_LABEL: Record<string, string> = {
  construction: "Construction",
  post_construction: "Post-construction",
};

export default function BusinessProjectsWidget({}: WidgetProps) {
  const [, navigate] = useLocation();

  // /api/projects is already filtered to the jobs this user can open.
  const projectsQ = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  // Task counts come pre-added from the server (it used to download every task).
  const attentionQ = useQuery<AttentionResponse>({ queryKey: ["/api/business/attention"] });

  if (projectsQ.isLoading || attentionQ.isLoading) return <WidgetSkeleton rows={4} />;
  if (projectsQ.isError || attentionQ.isError)
    return (
      <WidgetError
        onRetry={() => {
          projectsQ.refetch();
          attentionQ.refetch();
        }}
        message="Couldn't load projects."
      />
    );

  const counts = new Map((attentionQ.data?.projects ?? []).map((c) => [c.projectId, c]));
  const activeProjects = (projectsQ.data ?? []).filter(
    (p) => !p.isArchived && !p.isBusiness && LIVE_PHASES.has(p.currentSystemPhase ?? ""),
  );

  if (activeProjects.length === 0) return <WidgetEmpty title="No jobs in construction" />;

  return (
    <ScrollArea className="h-[320px]" data-testid="business-projects-widget">
      <div className="space-y-2 pr-4">
        {activeProjects.map((project) => {
          const c = counts.get(project.id) ?? { total: 0, done: 0, overdue: 0 };
          const pct = c.total > 0 ? Math.round((c.done / c.total) * 100) : 0;

          return (
            <div
              key={project.id}
              className="p-3 rounded-md border hover-elevate cursor-pointer group"
              onClick={() => navigate(`/projects/${project.id}`)}
              data-testid={`project-card-${project.id}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-medium truncate">{project.name}</h4>
                    <Badge variant="outline" className="text-data px-1.5 py-0 shrink-0">
                      {PHASE_LABEL[project.currentSystemPhase ?? ""] ?? "Active"}
                    </Badge>
                  </div>
                  {project.location && (
                    <p className="text-xs text-muted-foreground truncate mt-0.5">{project.location}</p>
                  )}
                </div>
                <ChevronRight className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity" />
              </div>

              {c.total > 0 ? (
                <>
                  <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                    <span>
                      {c.done}/{c.total} tasks done
                    </span>
                    {c.overdue > 0 && (
                      <Badge variant="destructive" className="text-data px-1 py-0">
                        {c.overdue} overdue
                      </Badge>
                    )}
                  </div>
                  {/* Share of TASKS ticked off — not how far through the build the job is. */}
                  <div className="flex items-center gap-2 mt-2" title="Tasks done">
                    <Progress value={pct} className="h-1.5 flex-1" />
                    <span className="text-xs text-muted-foreground w-8 text-right">{pct}%</span>
                  </div>
                </>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">No tasks yet</p>
              )}
            </div>
          );
        })}
      </div>
    </ScrollArea>
  );
}
