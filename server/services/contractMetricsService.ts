/**
 * Contract value for a project — ONE server read path, used by the
 * contract-metrics endpoint, the Budget page's revised contract and the
 * contract price an invoice locks to.
 *
 * "The contract" is the estimate marked status "contract" (Jed, 2026-12-07).
 * Once the job is contracted the FROZEN sum on the project wins outright; the
 * contract estimate's lines only matter for a contract estimate that was never
 * frozen. A job with no contract estimate has no contract value: original = $0,
 * revised = approved variations only. Was: projects.selectedEstimateId — the
 * working estimate — so an unsigned job showed its draft as "the contract".
 */
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import * as schema from "@shared/schema";
import {
  CONTRACT_ESTIMATE_STATUS,
  computeContractMetrics,
  frozenContractTotalFrom,
  type ContractMetrics,
} from "@shared/projectMetrics";

export async function getContractEstimate(projectId: string): Promise<schema.Estimate | null> {
  const [row] = await db
    .select()
    .from(schema.estimates)
    .where(and(eq(schema.estimates.projectId, projectId), eq(schema.estimates.status, CONTRACT_ESTIMATE_STATUS)))
    .limit(1);
  return row ?? null;
}

export interface ProjectContractMetrics extends ContractMetrics {
  /** The estimate the contract comes from, or null when there is no contract yet. */
  contractEstimateId: string | null;
}

export async function loadContractMetrics(project: schema.Project): Promise<ProjectContractMetrics> {
  const { storage } = await import("../storage");
  const contractEstimate = await getContractEstimate(project.id);
  const [items, variations] = await Promise.all([
    contractEstimate ? storage.getEstimateItems(contractEstimate.id) : Promise.resolve([]),
    storage.getVariations(project.id),
  ]);
  const metrics = computeContractMetrics(
    (items as any[]).map((i) => ({
      priceIncTax: i.priceIncTax,
      taxAmount: i.taxAmount,
      unitCostExTax: i.unitCostExTax,
      quantity: i.quantity,
      markupPercent: i.markupPercent,
    })),
    (variations as any[]).map((v) => ({
      status: v.status ?? null,
      subtotal: v.subtotal ?? null,
      totalAmount: v.totalAmount ?? v.totalIncTax ?? null,
    })),
    (contractEstimate as any)?.projectMarkupPercent ?? 0,
    (contractEstimate as any)?.taxRate ?? 10,
    frozenContractTotalFrom(project as any),
  );
  return { ...metrics, contractEstimateId: contractEstimate?.id ?? null };
}
