/**
 * Client side of shared/featureScope.ts: the scope a page is showing, and the
 * breadcrumb strip for it. Every view of a feature (project, business, All
 * Items) is the same page component reading its scope from here.
 */
import { useMemo } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { usePageCrumbs, usePageCrumbMeta, type PageCrumb, type PageCrumbMeta } from "@/components/layout/PageFrame";
import { scopeFromPath, type FeatureScope } from "@shared/featureScope";

export * from "@shared/featureScope";

/** A feature as the URLs name it: `/projects/:id/<segment>`, `/business/<segment>`, `/<segment>`. */
export interface FeatureDef {
  label: string;
  segment: string;
}

export const MINUTES_FEATURE: FeatureDef = { label: "Minutes", segment: "minutes" };
export const NOTES_FEATURE: FeatureDef = { label: "Notes", segment: "notes" };

/**
 * The scope this page shows, from the URL alone. A page embedded under a
 * project or the Business tab gets its scope from that URL too, so the header's
 * All Items link (`/minutes`, `/notes`) is always "all" — whatever project the
 * sidebar last had open.
 */
export function useFeatureScope(): FeatureScope {
  const [location] = useLocation();
  return useMemo(() => scopeFromPath(location), [location]);
}

/** The list page for a feature in a scope. */
export function scopeListPath(scope: FeatureScope, feature: FeatureDef): string {
  if (scope.kind === "project") return `/projects/${scope.projectId}/${feature.segment}`;
  if (scope.kind === "business") return `/business/${feature.segment}`;
  return `/${feature.segment}`;
}

/** Where an item opens from a list in this scope (All Items keeps its own URLs). */
export function scopeItemPath(scope: FeatureScope, feature: FeatureDef, item: { id: string; projectId?: string | null }): string {
  if (scope.kind === "all") return `/${feature.segment}/${item.id}`;
  return item.projectId
    ? `/projects/${item.projectId}/${feature.segment}/${item.id}`
    : `/business/${feature.segment}/${item.id}`;
}

export type ScopeProject = {
  id: string;
  name: string;
  status?: string | null;
  isArchived?: boolean | null;
  currentSystemPhase?: string | null;
  clientName?: string | null;
  location?: string | null;
  icon?: string | null;
  color?: string | null;
};

/** Every project the user can see (cached), and a lookup by id. */
export function useScopeProjects() {
  const { data: projects = [], isLoading } = useQuery<ScopeProject[]>({ queryKey: ["/api/projects"] });
  const byId = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  return { projects, byId, isLoading };
}

function titleCase(s: string): string {
  return s.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * The breadcrumb strip for a feature page in a scope:
 *
 *   22 Boanyo › Minutes › <title>   ● Active  Construction    Client Tim & Josh
 *   Business › Minutes
 *   All items › Minutes › <title>
 *
 * Pass `title` on a detail page (undefined on a list).
 */
export function useScopeCrumbs(scope: FeatureScope, feature: FeatureDef, title?: string | null) {
  const { byId } = useScopeProjects();
  const project = scope.kind === "project" ? byId.get(scope.projectId) ?? null : null;

  const crumbs = useMemo<PageCrumb[] | null>(() => {
    let base: PageCrumb[];
    if (scope.kind === "project") {
      if (!project) return null; // wait for the name rather than flash "Project"
      base = [{ label: project.name, href: `/projects/${project.id}` }];
    } else if (scope.kind === "business") {
      base = [{ label: "Business", href: "/business" }];
    } else {
      base = [{ label: "All items" }];
    }
    if (title === undefined) return [...base, { label: feature.label }];
    return [...base, { label: feature.label, href: scopeListPath(scope, feature) }, { label: title || "Untitled" }];
  }, [scope, project, feature, title]);

  const meta = useMemo<PageCrumbMeta | null>(() => {
    if (!project) return null;
    const archived = !!project.isArchived || (project.status ?? "active") !== "active";
    const pills: NonNullable<PageCrumbMeta["pills"]> = [
      archived ? { label: "Inactive" } : { label: "Active", color: "hsl(151 48% 35%)", dot: true },
    ];
    if (project.currentSystemPhase && !archived) pills.push({ label: titleCase(project.currentSystemPhase) });
    return {
      pills,
      aside: project.clientName ? { label: "Client", value: project.clientName } : undefined,
    };
  }, [project]);

  usePageCrumbs(crumbs, project?.name);
  usePageCrumbMeta(meta);
  return project;
}
