/** Money, dates, status and breadcrumbs, the same on every variations screen. */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import { usePageCrumbs, type PageCrumb } from "@/components/layout/PageFrame";
import { cn } from "@/lib/utils";
import { formatCents, type Cents } from "@shared/money";
import type { Project } from "@shared/schema";

/** Always to the cent: "$504.00". */
export const variationMoney = (cents: Cents | null | undefined) =>
  formatCents(cents ?? 0, { alwaysShowDecimals: true });

export const signedVariationMoney = (cents: Cents) => `${cents > 0 ? "+" : ""}${variationMoney(cents)}`;

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "03 Dec 2026" */
export const variationDate = (value: Date | string | null | undefined): string | null => {
  const d = toDate(value);
  return d && format(d, "dd MMM yyyy");
};

/** "03 Dec 2026, 7:02am" */
export const variationDateTime = (value: Date | string | null | undefined): string | null => {
  const d = toDate(value);
  return d && format(d, "dd MMM yyyy, h:mm") + format(d, "a").toLowerCase();
};

export const VARIATION_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  sent: "Sent",
  action: "Action",
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
};

const DOT: Record<string, string> = {
  draft: "bg-[hsl(var(--mdt-faint))]",
  sent: "bg-[#C99A4B]",
  action: "bg-[#5B8DB8]",
  pending: "bg-[#C99A4B]",
  approved: "bg-[hsl(var(--mdt-on))]",
  rejected: "bg-[hsl(var(--mdt-danger))]",
};

/** A quiet dot and the word, in place of a filled pill. */
export function VariationStatusDot({ status, className, testId }: { status: string; className?: string; testId?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-muted-foreground", className)} data-testid={testId}>
      <span className={cn("h-1.5 w-1.5 flex-shrink-0 rounded-full", DOT[status] ?? DOT.draft)} aria-hidden />
      {VARIATION_STATUS_LABEL[status] ?? status}
    </span>
  );
}

export const variationListPath = (projectId?: string | null) =>
  projectId ? `/projects/${projectId}/variations` : "/variations";

/** `<Project> › Variations › VAR-014`. Pass `null` for last on the list itself. */
export function useVariationCrumbs(inProject: string | undefined, last?: string | null, ofProject?: string | null) {
  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const crumbs = useMemo<PageCrumb[]>(() => [
    inProject
      ? { label: projects?.find((p) => p.id === inProject)?.name ?? "Project", href: `/projects/${inProject}` }
      : { label: "All projects", href: "/projects" },
    last ? { label: "Variations", href: variationListPath(inProject) } : { label: "Variations" },
    ...(last ? [{ label: last }] : []),
  ], [inProject, projects, last]);
  usePageCrumbs(crumbs, projects?.find((p) => p.id === (ofProject || inProject))?.name);
}
