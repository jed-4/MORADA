import { estimateLifecycle, pickCurrentEstimate } from "@shared/estimateStatus";

// The Allowances page's view of a project, shared so every allowance picker
// shows exactly the same rows in the same order.
//
// The Allowances page lists the PC/PS lines of ONE estimate — the one picked
// in its estimate dropdown, remembered per project, defaulting to the contract
// estimate (else approved, else the latest working one). /api/projects/:id/allowances returns the lines of EVERY estimate,
// so a picker that doesn't scope shows each allowance once per revision.

export const ALLOWANCES_GROUP_ITEMS_KEY = "allowances-group-items";

export function selectedEstimateStorageKey(projectId: string): string {
  return `allowances-selected-estimate-${projectId}`;
}

/** The estimate the Allowances page is showing for this project. */
export function resolveAllowanceEstimateId(
  projectId: string | null | undefined,
  estimates: Array<{ id: string; status?: string | null; version?: number | null; updatedAt?: string | Date | null }>,
): string | null {
  if (!projectId || estimates.length === 0) return null;
  try {
    const stored = localStorage.getItem(selectedEstimateStorageKey(projectId));
    if (stored && estimates.some((e) => e.id === stored)) return stored;
  } catch {
    /* ignore */
  }
  // Round 9b §4.6: "working" is an old status nothing has any more, so this
  // always fell back to the first estimate. Now: contract, else approved, else
  // the latest working estimate — the client portal's order.
  return pickCurrentEstimate(estimates)?.id ?? null;
}

/**
 * The project's contracted estimate — the only one the Allowances page shows.
 *
 * Allowances are what the client signed up to, so a draft or approved-but-not-
 * contracted revision's PC/PS lines have no business here: showing them let
 * the page report spend against figures nobody agreed to. The project's
 * `contractedEstimateId` (set when a revision is contracted) wins; failing
 * that, the latest estimate whose status is contract. Null when nothing is
 * contracted yet, and the page says so rather than falling back to a draft.
 */
export function resolveContractedEstimateId(
  project: { contractedEstimateId?: string | null } | null | undefined,
  estimates: Array<{ id: string; status?: string | null; version?: number | null; updatedAt?: string | Date | null }>,
): string | null {
  const pointer = project?.contractedEstimateId;
  if (pointer && estimates.some((e) => e.id === pointer)) return pointer;
  const contracted = estimates.filter((e) => estimateLifecycle(e.status) === "contract");
  return contracted.length ? pickCurrentEstimate(contracted)?.id ?? null : null;
}

export function readGroupItemsPreference(): boolean {
  try {
    return localStorage.getItem(ALLOWANCES_GROUP_ITEMS_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeGroupItemsPreference(v: boolean): void {
  try {
    localStorage.setItem(ALLOWANCES_GROUP_ITEMS_KEY, String(v));
  } catch {
    /* ignore */
  }
}

type GroupedRow = { item: { name: string; groupName?: string | null; groupOrder?: number | null } };

/** The estimate group a row sits in, as the Allowances page names it. */
export function allowanceGroupKey(a: GroupedRow): string {
  return a.item.groupName?.trim() || "Ungrouped";
}

const byName = (x: GroupedRow, y: GroupedRow) =>
  x.item.name.localeCompare(y.item.name, undefined, { numeric: true, sensitivity: "base" });

/**
 * Rows as [groupName, rows][]: estimate groups in estimate order (Ungrouped
 * last) when grouped, else one unnamed group sorted A–Z. Rows inside a group
 * are A–Z too.
 */
export function groupAllowanceRows<T extends GroupedRow>(rows: T[], grouped: boolean): Array<[string, T[]]> {
  if (!grouped) return [["", [...rows].sort(byName)]];
  const groups = new Map<string, T[]>();
  const order = new Map<string, number>();
  for (const r of rows) {
    const k = allowanceGroupKey(r);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r);
    const o = r.item.groupOrder;
    if (typeof o === "number" && (!order.has(k) || o < order.get(k)!)) order.set(k, o);
  }
  return Array.from(groups.entries())
    .sort(([a], [b]) => {
      if (a === "Ungrouped") return 1;
      if (b === "Ungrouped") return -1;
      const oa = order.get(a);
      const ob = order.get(b);
      if (oa != null && ob != null && oa !== ob) return oa - ob;
      if (oa != null && ob == null) return -1;
      if (oa == null && ob != null) return 1;
      return a.localeCompare(b);
    })
    .map(([k, list]) => [k, list.sort(byName)]);
}
