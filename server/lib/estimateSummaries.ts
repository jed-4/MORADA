import { computeEstimateSummary, type EstimateItemSummaryInput, gstRuleFor } from "@shared/pricing";

/** Every estimate, and the lines of all of them, each as ONE read. */
export interface EstimateSummaryReads {
  estimates: Array<{ id: string; projectMarkupPercent: number | null; taxRate: number | null; status?: string | null; legacyGst?: boolean | null }>;
  lines: Array<EstimateItemSummaryInput & { estimateId: string }>;
}

/**
 * The totals of many estimates at once, by estimate id. Same arithmetic as
 * GET /api/estimates/:id/summary (computeEstimateSummary) — an estimate with no
 * lines still gets a $0 summary.
 */
export function summariseEstimates({ estimates, lines }: EstimateSummaryReads) {
  const byEstimate = new Map<string, EstimateItemSummaryInput[]>(estimates.map((e) => [e.id, []]));
  for (const line of lines) byEstimate.get(line.estimateId)?.push(line);
  return Object.fromEntries(estimates.map((e) => [e.id, computeEstimateSummary(byEstimate.get(e.id)!, {
    projectMarkupPercent: e.projectMarkupPercent,
    taxRate: e.taxRate,
    estimateId: e.id,
    gstRule: gstRuleFor(e),
  })]));
}
