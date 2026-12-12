/**
 * "Mark as Contract" pre-flight: which estimate lines have no cost code.
 *
 * The contract estimate is the original budget (shared/projectCost.ts), row by
 * row per cost code. A line with no cost code has no row of its own: it lands
 * on its category's row when it has a category, otherwise in Uncategorised.
 * The Budget and Forecast screens can only track a line against its own code,
 * so the estimator is warned before the contract is locked.
 *
 * Lines that carry no cost are left out: an assembly line ($0, its money is in
 * its components) or an empty line never shows on the Budget anyway.
 */
import { estimateItemBuilderCostExTax, type EstimateItemSummaryInput } from "./pricing";

export type PreflightLine = EstimateItemSummaryInput & {
  costCode?: string | null;
  costCategoryId?: string | null;
};

export interface ContractPreflight {
  /** Lines with cost and no cost code. */
  uncodedCount: number;
  /** Of those, how many have a category (they land on the category's row). */
  categoryOnlyCount: number;
  /** Builder cost of the uncoded lines, ex GST cents. */
  uncodedCostCents: number;
}

export function contractPreflight(items: readonly PreflightLine[]): ContractPreflight {
  let uncodedCount = 0;
  let categoryOnlyCount = 0;
  let uncodedCostCents = 0;
  for (const item of items) {
    if (item.costCode && item.costCode.trim()) continue;
    const cents = Math.round(estimateItemBuilderCostExTax(item) * 100);
    if (cents === 0) continue;
    uncodedCount += 1;
    uncodedCostCents += cents;
    if (item.costCategoryId) categoryOnlyCount += 1;
  }
  return { uncodedCount, categoryOnlyCount, uncodedCostCents };
}
