import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePageCrumbs, usePageCrumbMeta, type PageCrumb, type PageCrumbMeta } from "@/components/layout/PageFrame";

type ProjectRow = {
  id: string;
  name: string;
  status?: string | null;
  currentSystemPhase?: string | null;
  constructionStage?: string | null;
  clientName?: string | null;
  location?: string | null;
};

function titleCase(s: string): string {
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The project a minute belongs to, from the cached project list. */
export function useMinuteProject(projectId: string | null | undefined) {
  const { data: projects, isLoading } = useQuery<ProjectRow[]>({ queryKey: ["/api/projects"] });
  const project = projectId ? projects?.find((p) => p.id === projectId) ?? null : null;
  return { project, projects: projects ?? [], isLoading };
}

/**
 * The breadcrumb strip for Minutes pages:
 *
 *   22 Boanyo › Minutes › <title>   ● Active  Construction        Client  Tim & Josh Lavery
 *
 * Business-level minutes read "Business › Minutes".
 */
export function useMinutesCrumbs(projectId: string | null | undefined, title?: string | null) {
  const { project } = useMinuteProject(projectId);

  const crumbs = useMemo<PageCrumb[] | null>(() => {
    if (projectId && !project) return null; // wait for the name rather than flash "Project"
    const base: PageCrumb[] = project
      ? [{ label: project.name, href: `/projects/${project.id}` }]
      : [{ label: "Business", href: "/business" }];
    const listHref = project ? `/projects/${project.id}/minutes` : "/business/minutes";
    if (title === undefined) return [...base, { label: "Minutes" }];
    return [...base, { label: "Minutes", href: listHref }, { label: title || "Untitled meeting" }];
  }, [projectId, project, title]);

  const meta = useMemo<PageCrumbMeta | null>(() => {
    if (!project) return null;
    const pills: PageCrumbMeta["pills"] = [];
    const active = (project.status ?? "active") === "active";
    pills.push(active
      ? { label: "Active", color: "hsl(151 48% 35%)", dot: true }
      : { label: "Inactive" });
    // The job's phase ("Construction"), as the project header shows it.
    const stage = project.currentSystemPhase;
    if (stage) pills.push({ label: titleCase(stage) });
    return {
      pills,
      aside: project.clientName ? { label: "Client", value: project.clientName } : undefined,
    };
  }, [project]);

  usePageCrumbs(crumbs);
  usePageCrumbMeta(meta);
  return project;
}
