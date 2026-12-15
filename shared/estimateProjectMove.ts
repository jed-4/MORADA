/** Round 5 §30: when an estimate family can't move to another job. */
import { estimateLifecycle } from "./estimateStatus";

/** Pure: why a family can't move, or null. Exported for tests. */
export function estimateMoveBlocker(input: {
  statuses: (string | null | undefined)[];
  isSelectedOrContracted: boolean;
  proposals: number;
  invoices: number;
  purchaseOrders: number;
  takeoffMeasurements: number;
}): string | null {
  if (input.statuses.some((s) => estimateLifecycle(s) !== "draft")) {
    return "A revision of this estimate is Approved, Contracted or Archived, so it stays on its job.";
  }
  if (input.isSelectedOrContracted) return "This is the job's selected estimate, so it stays on its job.";
  const used: string[] = [];
  if (input.proposals) used.push("proposals");
  if (input.invoices) used.push("invoices");
  if (input.purchaseOrders) used.push("purchase orders");
  if (input.takeoffMeasurements) used.push("take-off");
  if (used.length) return `It already has ${used.join(", ")} on this job, so it stays on its job.`;
  return null;
}

