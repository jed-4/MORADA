import { estimateLifecycle, pickCurrentEstimate } from "./estimateStatus";

/**
 * The project's contracted estimate — the only one allowances are tracked on.
 *
 * Allowances are what the client signed up to, so a draft or approved-but-not-
 * contracted revision's PC/PS lines have no business there. The project's
 * `contractedEstimateId` (set when a revision is contracted) wins; failing
 * that, the latest estimate whose status is contract. Null when nothing is
 * contracted yet — never a fallback to a draft.
 *
 * Shared so GET /api/projects/:id/allowances and the Allowances page apply the
 * one rule.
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

/** GET /api/projects/:projectId/allowances */
export interface ProjectAllowancesResponse<T = any> {
  items: T[];
  /** False = nothing is contracted, so `items` is empty by rule, not by chance. */
  hasContractedEstimate: boolean;
}

/** The rows of an allowances response (`select` for the pickers that only want the list). */
export function allowanceRows<T = any>(res: ProjectAllowancesResponse<T> | null | undefined): T[] {
  return Array.isArray(res?.items) ? res!.items : [];
}

/** The same rows flattened to their estimate item (name, type, priceIncTax in cents). */
export function allowanceItems(res: ProjectAllowancesResponse | null | undefined): any[] {
  return allowanceRows(res).map((r: any) => r?.item ?? r).filter(Boolean);
}
