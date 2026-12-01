/**
 * The one price a project shows, on the Projects list and on its own page:
 * the contract plus approved variations, inc GST cents. Same rule as the web
 * board (client ProjectBoard + shared/projectMetrics).
 *
 *  - Base: the sum frozen when the job was contracted, else the stamped
 *    contract price. No base → no price, whatever variations exist; a client
 *    budget is never passed off as a price.
 *  - Variations: status approved or released only.
 *  - null variations means "not known" (not loaded, or the request failed), so
 *    no price: the bare contract must never read as the revised one.
 */
export interface PricedProject {
  contractPrice?: number | null;
  /** Set once the job is contracted; the totals below are then frozen. */
  contractedAt?: string | null;
  contractedTotalExGstCents?: number | null;
  contractedTotalIncGstCents?: number | null;
}

export interface PricedVariation {
  projectId?: string | null;
  status?: string | null;
  /** Inc GST cents. */
  totalAmount?: number | null;
}

/** shared/projectMetrics isApprovedVariationStatus. */
export const isApprovedVariation = (status?: string | null) => status === 'approved' || status === 'released';

/** Contract before variations, inc GST cents. null = no contract. */
export function contractBaseCents(p: PricedProject): number | null {
  // A half-written freeze (either total null) falls back, as frozenContractTotalFrom does.
  if (p.contractedAt && p.contractedTotalIncGstCents != null && p.contractedTotalExGstCents !== null) {
    return Number(p.contractedTotalIncGstCents);
  }
  return p.contractPrice ? Number(p.contractPrice) : null;
}

export const approvedVariationsTotalCents = (variations: PricedVariation[]) =>
  variations.reduce((sum, v) => (isApprovedVariation(v.status) ? sum + (Number(v.totalAmount) || 0) : sum), 0);

/** Approved totals per project, from one company-wide list. */
export function approvedVariationsByProject(variations: PricedVariation[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const v of variations) {
    if (!v.projectId || !isApprovedVariation(v.status)) continue;
    out[v.projectId] = (out[v.projectId] ?? 0) + (Number(v.totalAmount) || 0);
  }
  return out;
}

export function revisedPriceCents(p: PricedProject, approvedCents: number | null): number | null {
  const base = contractBaseCents(p);
  if (base === null || approvedCents === null) return null;
  return base + approvedCents;
}
