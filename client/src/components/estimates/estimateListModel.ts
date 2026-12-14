/**
 * All Estimates list (revamp §1.8, Figma frame 4) — the pure parts: tabs,
 * lifecycle groups, group sums and the Total sort. No React, so it can be
 * tested with tsx.
 */
import { estimateLifecycle } from "../../../../shared/estimateStatus";
import { dollarsToCents } from "../../../../shared/money";

export type EstimateListTab = "all" | "active" | "contracted" | "archived";

export const ESTIMATE_LIST_TABS: { id: EstimateListTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "active", label: "Active" },
  { id: "contracted", label: "Contracted" },
  { id: "archived", label: "Archived" },
];

interface Row {
  id: string;
  status: string | null;
  projectId: string | null;
}

/**
 * Active = still being worked on or approved (the live, editable estimate —
 * Jed's two-stage ruling keeps Approved apart from Contract). Contracted = the
 * signed contract. Archived = archived. All = everything.
 */
export function matchesTab(tab: EstimateListTab, row: Pick<Row, "status">): boolean {
  const life = estimateLifecycle(row.status);
  switch (tab) {
    case "all":
      return true;
    case "active":
      return life === "draft" || life === "approved";
    case "contracted":
      return life === "contract";
    case "archived":
      return life === "archived";
  }
}

export function tabCounts(rows: Pick<Row, "status">[]): Record<EstimateListTab, number> {
  const out: Record<EstimateListTab, number> = { all: 0, active: 0, contracted: 0, archived: 0 };
  for (const r of rows) {
    for (const t of ESTIMATE_LIST_TABS) if (matchesTab(t.id, r)) out[t.id]++;
  }
  return out;
}

export type LifecycleGroupKey = "no-project" | "in-progress" | "approved" | "contracted" | "archived";

export const LIFECYCLE_GROUPS: { key: LifecycleGroupKey; label: string }[] = [
  { key: "no-project", label: "Needs a project" },
  { key: "in-progress", label: "In progress" },
  { key: "approved", label: "Approved" },
  { key: "contracted", label: "Contracted" },
  { key: "archived", label: "Archived" },
];

/**
 * Which group a row sits in. An estimate whose project can't be found (none
 * set, or one the viewer can't see / that was deleted) goes first, whatever
 * its status — it has to be fixed before it can be sent.
 */
export function lifecycleGroup(row: Row, projectExists: (id: string) => boolean): LifecycleGroupKey {
  if (!row.projectId || !projectExists(row.projectId)) return "no-project";
  const life = estimateLifecycle(row.status);
  if (life === "contract") return "contracted";
  if (life === "approved") return "approved";
  if (life === "archived") return "archived";
  return "in-progress";
}

/**
 * Sum of a group's totals, in cents. Totals arrive as dollars from the
 * summaries endpoint; each is rounded to cents first so the sum is exact
 * (no 0.1 + 0.2 drift). A row without a total yet counts as 0.
 */
export function sumTotalsCents(rows: { id: string }[], totalOf: (id: string) => number | null | undefined): number {
  let cents = 0;
  for (const r of rows) {
    const t = totalOf(r.id);
    if (typeof t === "number" && Number.isFinite(t)) cents += dollarsToCents(t);
  }
  return cents;
}

/**
 * Total sort, largest first. A row whose total hasn't loaded sorts last
 * either way, so a half-loaded list doesn't shuffle the known figures.
 */
export function compareByTotal(
  a: { id: string },
  b: { id: string },
  totalOf: (id: string) => number | null | undefined,
  direction: "desc" | "asc" = "desc",
): number {
  const ta = totalOf(a.id);
  const tb = totalOf(b.id);
  const ka = typeof ta === "number" && Number.isFinite(ta);
  const kb = typeof tb === "number" && Number.isFinite(tb);
  if (!ka && !kb) return 0;
  if (!ka) return 1;
  if (!kb) return -1;
  const diff = dollarsToCents(tb as number) - dollarsToCents(ta as number);
  return direction === "desc" ? diff : -diff;
}

/** Rev letter: version 1 → "A". */
export const revLetter = (version: number | null | undefined) => String.fromCharCode(64 + (version ?? 1));
