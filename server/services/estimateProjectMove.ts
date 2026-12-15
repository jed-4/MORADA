/**
 * Round 5 §30: the Details tab's Project picker. Moving an estimate to
 * another job moves the whole family (Rev A and every revision) so the
 * revisions never split across jobs.
 *
 * Refused (409, code ESTIMATE_MOVE_BLOCKED) when anything else on the old job
 * already points at the family, because moving would leave it pointing at the
 * wrong job:
 *  - a revision that is Approved, Contracted or Archived (read-only);
 *  - the job's selected or contracted estimate;
 *  - proposals, invoices or purchase orders made from it;
 *  - take-off measurements (they sit on the old job's plans).
 *
 * The caller checks both jobs belong to the session's company.
 */
import { and, eq, inArray, or, sql } from "drizzle-orm";
import * as schema from "@shared/schema";
import { estimateMoveBlocker } from "@shared/estimateProjectMove";
export { estimateMoveBlocker };
import { db } from "../db";

export class EstimateMoveError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

type EstimateRow = typeof schema.estimates.$inferSelect;

export async function moveEstimateFamilyToProject(estimate: EstimateRow, newProjectId: string) {
  if (estimate.projectId === newProjectId) return { moved: 0 };
  const rootId = estimate.parentEstimateId ?? estimate.id;
  const family = await db
    .select({ id: schema.estimates.id, status: schema.estimates.status })
    .from(schema.estimates)
    .where(and(
      eq(schema.estimates.projectId, estimate.projectId),
      or(eq(schema.estimates.id, rootId), eq(schema.estimates.parentEstimateId, rootId)),
    ));
  const ids = family.map((f) => f.id);
  if (!ids.length) throw new EstimateMoveError(404, "NOT_FOUND", "Estimate not found");

  const count = async (table: any, col: any) => {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(table).where(inArray(col, ids));
    return Number(r?.n ?? 0);
  };
  const [project] = await db
    .select({ s: schema.projects.selectedEstimateId, c: schema.projects.contractedEstimateId })
    .from(schema.projects)
    .where(eq(schema.projects.id, estimate.projectId));
  const [proposals, invoices, purchaseOrders, takeoffMeasurements] = await Promise.all([
    count(schema.proposals, schema.proposals.estimateId),
    count(schema.invoiceEstimates, schema.invoiceEstimates.estimateId),
    count(schema.purchaseOrders, schema.purchaseOrders.sourceEstimateId),
    count(schema.takeoffMeasurements, schema.takeoffMeasurements.estimateId),
  ]);
  const blocker = estimateMoveBlocker({
    statuses: family.map((f) => f.status),
    isSelectedOrContracted: ids.includes(project?.s ?? "") || ids.includes(project?.c ?? ""),
    proposals, invoices, purchaseOrders, takeoffMeasurements,
  });
  if (blocker) throw new EstimateMoveError(409, "ESTIMATE_MOVE_BLOCKED", blocker);

  await db
    .update(schema.estimates)
    .set({ projectId: newProjectId, updatedAt: new Date() })
    .where(inArray(schema.estimates.id, ids));
  return { moved: ids.length };
}
