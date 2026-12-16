/**
 * All Estimates list (revamp §1.8, Figma frame 4) — the pure parts: tabs,
 * lifecycle groups, group sums and the Total sort. No React, so it can be
 * tested with tsx.
 */
import { ESTIMATE_STATUSES, canonicalEstimateStatus, estimateLifecycle, estimateLockState } from "../../../../shared/estimateStatus";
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
      // Archived ones live in the collapsed section at the bottom, not in All.
      return life !== "archived";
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
 * Which group a row sits in. An estimate with no project set goes first — it
 * has to be fixed before it can be sent. Round 5 §16: that's projectId
 * presence only (a project the viewer's list can't name is still a project),
 * and an archived estimate never needs the warning.
 */
export function lifecycleGroup(row: Row): LifecycleGroupKey {
  const life = estimateLifecycle(row.status);
  if (life === "archived") return "archived";
  if (!row.projectId) return "no-project";
  if (life === "contract") return "contracted";
  if (life === "approved") return "approved";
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

// ── Round 3 (§10–§13) ─────────────────────────────────────────────────────

/**
 * Read-only on the list — the padlock (round 5 §17): actually locked,
 * contracted (always locked) or archived (read-only until restored).
 */
export function isLockedEstimate(e: { isLocked?: boolean | null; status?: string | null }): boolean {
  // Round 6 §8: the header chip's own answer (shared/estimateStatus.ts).
  return estimateLockState(e) !== "unlocked";
}

/**
 * The status filter (§12): the real statuses, from the same list as the chips,
 * in their order. Legacy keys ("working", "locked", "archive") are matched by
 * what they mean now, never offered as options of their own.
 */
export const STATUS_FILTER_OPTIONS: { key: string; label: string }[] = ESTIMATE_STATUSES.map((s) => ({ key: s.key, label: s.label }));

export function matchesStatusFilter(filter: string, status: string | null | undefined): boolean {
  return filter === "All" || canonicalEstimateStatus(status) === filter;
}

export interface RevisionRow {
  id: string;
  projectId: string;
  rev: string;
  version: number;
  date: string;
  status: string;
  /** Cents inc GST, null while the summary loads. */
  totalCents: number | null;
  /** Against the revision before it; null for the first or when unknown. */
  changeCents: number | null;
}

/**
 * The Rev popover (§11): each revision of one estimate, oldest first, with its
 * date, total inc GST and the change against the revision before it.
 */
export function revisionRows<E extends { id: string; projectId: string; version?: number | null; createdAt?: string | Date | null; status?: string | null }>(
  family: E[],
  totalOf: (id: string) => number | null | undefined,
  formatDate: (d: string | Date | null | undefined) => string,
): RevisionRow[] {
  const ordered = [...family].sort((a, b) => (a.version ?? 1) - (b.version ?? 1));
  let prev: number | null = null;
  return ordered.map((e) => {
    const t = totalOf(e.id);
    const totalCents = typeof t === "number" && Number.isFinite(t) ? dollarsToCents(t) : null;
    const changeCents = totalCents !== null && prev !== null ? totalCents - prev : null;
    if (totalCents !== null) prev = totalCents;
    else prev = null;
    return {
      id: e.id,
      projectId: e.projectId,
      rev: `Rev ${revLetter(e.version)}`,
      version: e.version ?? 1,
      date: formatDate(e.createdAt),
      status: e.status ?? "draft",
      totalCents,
      changeCents,
    };
  });
}

/** "−$7,111.00" / "+$1,250.00" / "no change". */
export function formatChangeCents(c: number | null, format: (cents: number) => string): string {
  if (c === null) return "";
  if (c === 0) return "no change";
  return `${c < 0 ? "−" : "+"}${format(Math.abs(c))}`;
}

export type ListViewMode = "list" | "kanban";
export const ALL_ESTIMATES_VIEW_PREF_KEY = "estimates_all";

/**
 * Which view opens (§13). A project's estimates always open as the list (a
 * switch lasts the visit). All Estimates opens as the person left it: their
 * saved preference, else this browser's, else the list.
 */
export function initialListView(scoped: boolean, serverPref: unknown, localPref: unknown): ListViewMode {
  if (scoped) return "list";
  const ok = (v: unknown): v is ListViewMode => v === "list" || v === "kanban";
  if (ok(serverPref)) return serverPref;
  if (ok(localPref)) return localPref;
  return "list";
}

// ── Archived section (r7 follow-up) ─────────────────────────────────────────

/** The per-user view preference that remembers the Archived section open/closed, per scope. */
export const archivedOpenPrefKey = (scoped: boolean) => `estimates-archived-open:${scoped ? "project" : "all"}`;

/**
 * Archived rows show inline (as ordinary rows) only on the Archived tab, or
 * when the status filter is narrowed and Archived is one of the picks.
 * Otherwise they leave the list for the collapsed section at the bottom.
 */
export function archivedInline(tab: EstimateListTab, statusFiltered: boolean, archivedPicked: boolean): boolean {
  return tab === "archived" || (statusFiltered && archivedPicked);
}

/** Live rows + archived rows (newest archived first, by when it last changed: archived ones can't be edited). */
export function splitArchived<R extends Pick<Row, "status"> & { updatedAt?: string | Date | null }>(rows: R[]): { live: R[]; archived: R[] } {
  const live: R[] = [];
  const archived: R[] = [];
  for (const r of rows) (estimateLifecycle(r.status) === "archived" ? archived : live).push(r);
  const t = (r: R) => (r.updatedAt ? new Date(r.updatedAt).getTime() : 0);
  archived.sort((a, b) => t(b) - t(a));
  return { live, archived };
}

/** Open when the person opened it, or while a search matches something inside it. */
export function archivedSectionOpen(prefOpen: boolean, searching: boolean, archivedCount: number): boolean {
  return prefOpen || (searching && archivedCount > 0);
}
