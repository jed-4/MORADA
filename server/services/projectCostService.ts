/**
 * Loads a project's cost inputs and runs the one cost calculation
 * (shared/projectCost.ts), plus saving its snapshot to budgets /
 * budget_line_items for the readers that still use the stored rows (cash flow
 * forecast, company KPIs).
 *
 * Reads are batched: one query for the project, then every other input in
 * parallel. Pass `exec` (a transaction) when called from inside a write so the
 * calculation sees that write's uncommitted rows.
 */
import { and, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "../db";
import type { CommittedPo, DraftPo } from "@shared/cashflow/jobCosts";
import { NOT_COMMITTED_PO_STATUSES } from "@shared/poStatus";
import * as schema from "@shared/schema";
import { poLineExCents } from "@shared/poTotals";
import {
  BUDGET_VARIATION_STATUSES,
  FIXED_PRICE_ACCEPTED_PO_STATUSES,
  UNCATEGORISED_KEY,
  allocateLabourCents,
  allocateStaffHours,
  isPoCostedTimesheet,
  computeProjectCost,
  variationLineCostCents,
  variationRowKeyResolver,
  type CostChange,
  type LabourForecastInput,
  type ProjectCost,
  type ProjectCostRow,
} from "@shared/projectCost";

type Exec = typeof db | any;

export interface LoadedProjectCost extends ProjectCost {
  projectId: string;
  companyId: string;
  /** The open POs behind `committed` (only when includeCommitted). */
  committedPos: CommittedPo[];
  /** Draft POs — never in any figure; shown as "Draft POs (not in forecast)". Only when includeCommitted. */
  draftPos: DraftPo[];
}

export async function loadProjectCost(
  projectId: string,
  opts: { exec?: Exec; includeCommitted?: boolean } = {},
): Promise<LoadedProjectCost | null> {
  const exec: Exec = opts.exec ?? db;
  const [project] = await exec
    .select({ id: schema.projects.id, companyId: schema.projects.companyId })
    .from(schema.projects)
    .where(eq(schema.projects.id, projectId))
    .limit(1);
  if (!project?.companyId) return null;
  const companyId: string = project.companyId;

  const approvedTs = and(eq(schema.timesheets.projectId, projectId), eq(schema.timesheets.status, "approved"));

  const [costCodes, categories, estimateItems, variationItems, bills, billLines, timesheets, splits, committedData, completions, fixedPrice, recordChanges, labourRoles, labourInputs] =
    await Promise.all([
      // ALL of the company's codes, inactive included, so old lines still get a name.
      exec
        .select({
          id: schema.costCodes.id,
          code: schema.costCodes.code,
          title: schema.costCodes.title,
          categoryId: schema.costCodes.categoryId,
          isLabour: schema.costCodes.isLabour,
          labourRoleId: schema.costCodes.labourRoleId,
          // Archive sets is_active=false (and is_archived=true); either means archived.
          isArchived: sql<boolean>`(${schema.costCodes.isArchived} OR NOT ${schema.costCodes.isActive})`,
        })
        .from(schema.costCodes)
        .where(eq(schema.costCodes.companyId, companyId)),
      exec
        .select({ id: schema.costCategories.id, code: schema.costCategories.code, title: schema.costCategories.title })
        .from(schema.costCategories)
        .where(eq(schema.costCategories.companyId, companyId)),
      exec
        .select({
          unitCostExTax: schema.estimateItems.unitCostExTax,
          quantity: schema.estimateItems.quantity,
          wastagePercent: schema.estimateItems.wastagePercent,
          priceIncTax: schema.estimateItems.priceIncTax,
          taxAmount: schema.estimateItems.taxAmount,
          costCode: schema.estimateItems.costCode,
          costCategoryId: schema.estimateItems.costCategoryId,
        })
        .from(schema.estimateItems)
        .innerJoin(schema.estimates, eq(schema.estimateItems.estimateId, schema.estimates.id))
        .where(and(eq(schema.estimates.projectId, projectId), eq(schema.estimates.status, "contract"))),
      exec
        .select({
          costCode: schema.variationItems.costCode,
          unitCostExTax: schema.variationItems.unitCostExTax,
          quantity: schema.variationItems.quantity,
        })
        .from(schema.variationItems)
        .innerJoin(schema.variations, eq(schema.variationItems.variationId, schema.variations.id))
        .where(and(eq(schema.variations.projectId, projectId), inArray(schema.variations.status, BUDGET_VARIATION_STATUSES as string[]))),
      exec
        .select({
          id: schema.bills.id,
          billType: schema.bills.billType,
          taxMode: schema.bills.taxMode,
          subtotal: schema.bills.subtotal,
        })
        .from(schema.bills)
        .where(eq(schema.bills.projectId, projectId)),
      exec
        .select({
          billId: schema.billLineItems.billId,
          costCodeId: schema.billLineItems.costCodeId,
          total: schema.billLineItems.total,
          tax: schema.billLineItems.tax,
        })
        .from(schema.billLineItems)
        .innerJoin(schema.bills, eq(schema.billLineItems.billId, schema.bills.id))
        .where(eq(schema.bills.projectId, projectId)),
      exec
        .select({
          id: schema.timesheets.id,
          total: schema.timesheets.total,
          costCodeId: schema.timesheets.costCodeId,
          workItemId: schema.timesheets.workItemId,
          poStatus: schema.timesheets.poStatus,
          updatedAt: schema.timesheets.updatedAt,
          duration: schema.timesheets.duration,
        })
        .from(schema.timesheets)
        .where(approvedTs),
      exec
        .select({
          timesheetId: schema.timesheetCostCodes.timesheetId,
          costCodeId: schema.timesheetCostCodes.costCodeId,
          total: schema.timesheetCostCodes.total,
          duration: schema.timesheetCostCodes.duration,
        })
        .from(schema.timesheetCostCodes)
        .innerJoin(schema.timesheets, eq(schema.timesheetCostCodes.timesheetId, schema.timesheets.id))
        .where(approvedTs),
      opts.includeCommitted ? loadCommitted(companyId, projectId) : Promise.resolve({ lines: [], pos: [], drafts: [] as DraftPo[] }),
      exec
        .select({ rowKey: schema.projectCostCompletions.rowKey, completedAt: schema.projectCostCompletions.completedAt })
        .from(schema.projectCostCompletions)
        .where(eq(schema.projectCostCompletions.projectId, projectId)),
      loadFixedPrice(exec, companyId, projectId),
      loadCostChanges(exec, companyId, projectId),
      // Archived roles too: a code may still point at one.
      exec
        .select({ id: schema.labourCostRoles.id, name: schema.labourCostRoles.name, hourlyRateCents: schema.labourCostRoles.hourlyRateCents })
        .from(schema.labourCostRoles)
        .where(eq(schema.labourCostRoles.companyId, companyId)),
      exec
        .select({
          costCodeId: schema.projectLabourForecasts.costCodeId,
          labourRoleId: schema.projectLabourForecasts.labourRoleId,
          percentComplete: schema.projectLabourForecasts.percentComplete,
          remainingHours: schema.projectLabourForecasts.remainingHours,
        })
        .from(schema.projectLabourForecasts)
        .where(eq(schema.projectLabourForecasts.projectId, projectId)),
    ]);
  const committed = committedData.lines;

  // Timesheets logged against an estimate line, with no cost code of their own.
  const workItemIds = Array.from(new Set(
    (timesheets as { costCodeId: string | null; workItemId: string | null; poStatus: string | null }[])
      .filter((t) => !isPoCostedTimesheet(t))
      .filter((t) => !t.costCodeId && t.workItemId)
      .map((t) => t.workItemId as string),
  ));
  const workItemCostCode = new Map<string, string>();
  if (workItemIds.length > 0) {
    const items = await exec
      .select({ id: schema.estimateItems.id, costCode: schema.estimateItems.costCode })
      .from(schema.estimateItems)
      .where(inArray(schema.estimateItems.id, workItemIds));
    for (const it of items) if (it.costCode) workItemCostCode.set(it.id, it.costCode);
  }

  const labourAlloc = allocateLabourCents({ timesheets, splits, workItemCostCode });
  const labourCodes = buildLabourInputs({
    costCodes, estimateItems, labourRoles, labourInputs,
    staffHours: allocateStaffHours({ timesheets, splits, workItemCostCode }),
  });
  const labour = labourAlloc.map((l) => ({ costCodeId: l.costCodeId, cents: l.cents }));

  // Changed-after-complete: only look for changes when something is Complete,
  // and only after the earliest completedAt.
  const completionRows = completions as { rowKey: string; completedAt: Date }[];
  let changes: CostChange[] = [];
  if (completionRows.length > 0) {
    const since = new Date(Math.min(...completionRows.map((c) => new Date(c.completedAt).getTime())));
    const tsUpdated = new Map((timesheets as { id: string; updatedAt: Date }[]).map((t) => [t.id, t.updatedAt]));
    const labourChanges: CostChange[] = labourAlloc
      .map((l) => ({ costCodeId: l.costCodeId, at: tsUpdated.get(l.timesheetId) as Date, source: "timesheet" as const }))
      .filter((c) => c.at && new Date(c.at) > since);
    changes = [...labourChanges, ...recordChanges];
  }

  const cost = computeProjectCost({
    costCodes,
    categories,
    estimateItems,
    variationItems,
    bills,
    billLines,
    labour,
    committed,
    fixedPrice,
    completions: completionRows.map((c) => ({ key: c.rowKey, completedAt: c.completedAt })),
    changes,
    labourCodes,
  });
  return { ...cost, projectId, companyId, committedPos: committedData.pos, draftPos: committedData.drafts };
}

/**
 * Each labour-flagged cost code's forecasting inputs: budgeted hours (Contract
 * estimate quantity), approved staff hours, and its role — this project's
 * override, else the code's own — with that role's hourly cost rate.
 */
function buildLabourInputs(input: {
  costCodes: { id: string; isLabour: boolean; labourRoleId: string | null }[];
  estimateItems: { costCode?: string | null; quantity?: number | null }[];
  labourRoles: { id: string; name: string; hourlyRateCents: number }[];
  labourInputs: { costCodeId: string; labourRoleId: string | null; percentComplete: string | null; remainingHours: string | null }[];
  staffHours: Map<string | null, number>;
}): LabourForecastInput[] {
  const roleById = new Map(input.labourRoles.map((r) => [r.id, r]));
  const inputByCode = new Map(input.labourInputs.map((i) => [i.costCodeId, i]));
  const budgetHours = new Map<string, number>();
  for (const it of input.estimateItems) {
    if (it.costCode) budgetHours.set(it.costCode, (budgetHours.get(it.costCode) || 0) + (Number(it.quantity) || 0));
  }
  const num = (v: string | null | undefined) => (v == null || v === "" ? null : Number(v));
  return input.costCodes.filter((c) => c.isLabour).map((c) => {
    const typed = inputByCode.get(c.id);
    const roleId = typed?.labourRoleId ?? c.labourRoleId ?? null;
    const role = roleId ? roleById.get(roleId) : undefined;
    return {
      costCodeId: c.id,
      budgetedHours: Math.round((budgetHours.get(c.id) || 0) * 100) / 100,
      hoursSpent: Math.round((input.staffHours.get(c.id) || 0) * 100) / 100,
      roleId: role?.id ?? null,
      roleName: role?.name ?? null,
      roleSource: role ? (typed?.labourRoleId ? "project" : "code") : null,
      // A role with no rate yet ($0) can't forecast anything — ordinary rule.
      rateCents: role && role.hourlyRateCents > 0 ? role.hourlyRateCents : null,
      percentComplete: num(typed?.percentComplete),
      remainingHours: num(typed?.remainingHours),
    };
  });
}

/**
 * Bills and POs on a project changed after its earliest Complete tick, per cost code, for the
 * Complete → "Changed — re-confirm" alert. A bill counts when it or one of
 * its lines was saved after that (every status, as cost does); a PO when
 * it or a line was, unless it is still a draft / awaiting approval. Lines with
 * no code, and records with no lines, land on Uncategorized (null).
 */
async function loadCostChanges(exec: Exec, companyId: string, projectId: string): Promise<CostChange[]> {
  // Runs alongside the other cost reads, so the cutoff — the project's
  // earliest completedAt — is worked out in SQL. No completions → NULL → no rows.
  // timestamp columns hold UTC wall-clock time with no zone: read them back
  // through the column's own mapping.
  const billAt = sql<Date>`GREATEST(${schema.bills.updatedAt}, COALESCE(${schema.billLineItems.createdAt}, ${schema.bills.updatedAt}))`.mapWith(schema.bills.updatedAt);
  const poAt = sql<Date>`GREATEST(${schema.purchaseOrders.updatedAt}, COALESCE(${schema.purchaseOrderItems.updatedAt}, ${schema.purchaseOrders.updatedAt}))`.mapWith(schema.purchaseOrders.updatedAt);
  const since = sql`(SELECT MIN(${schema.projectCostCompletions.completedAt}) FROM ${schema.projectCostCompletions} WHERE ${schema.projectCostCompletions.projectId} = ${projectId})`;
  const [billRows, poRows] = await Promise.all([
    exec
      .select({ costCodeId: schema.billLineItems.costCodeId, at: billAt })
      .from(schema.bills)
      .leftJoin(schema.billLineItems, eq(schema.billLineItems.billId, schema.bills.id))
      .where(and(eq(schema.bills.projectId, projectId), eq(schema.bills.companyId, companyId), sql`${billAt} > ${since}`)),
    exec
      .select({
        costCodeId: sql<string | null>`COALESCE(${schema.purchaseOrderItems.costCodeId}, ${schema.purchaseOrders.costCodeId})`,
        at: poAt,
      })
      .from(schema.purchaseOrders)
      .leftJoin(schema.purchaseOrderItems, eq(schema.purchaseOrderItems.purchaseOrderId, schema.purchaseOrders.id))
      .where(and(
        eq(schema.purchaseOrders.projectId, projectId),
        eq(schema.purchaseOrders.companyId, companyId),
        notInArray(schema.purchaseOrders.status, ["draft", "pending_approval"]), // drafts aren't a cost change yet
        sql`${poAt} > ${since}`,
      )),
  ]);
  return [
    ...(billRows as { costCodeId: string | null; at: Date }[]).map((r) => ({ costCodeId: r.costCodeId, at: r.at, source: "bill" as const })),
    ...(poRows as { costCodeId: string | null; at: Date }[]).map((r) => ({ costCodeId: r.costCodeId, at: r.at, source: "po" as const })),
  ];
}

/**
 * The approved variation lines behind one cost row's Variations figure — the
 * drill-down. `rowKey` is a ProjectCostRow.key (a cost code id, or "variations").
 */
export async function loadVariationLinesForRow(projectId: string, companyId: string, rowKey: string) {
  const [costCodes, lines] = await Promise.all([
    db.select({ id: schema.costCodes.id, code: schema.costCodes.code })
      .from(schema.costCodes)
      .where(eq(schema.costCodes.companyId, companyId)),
    db.select({
      id: schema.variationItems.id,
      variationId: schema.variations.id,
      variationNumber: schema.variations.variationNumber,
      variationName: schema.variations.name,
      name: schema.variationItems.name,
      description: schema.variationItems.description,
      quantity: schema.variationItems.quantity,
      unitType: schema.variationItems.unitType,
      unitCostExTax: schema.variationItems.unitCostExTax,
      costCode: schema.variationItems.costCode,
    })
      .from(schema.variationItems)
      .innerJoin(schema.variations, eq(schema.variationItems.variationId, schema.variations.id))
      .where(and(eq(schema.variations.projectId, projectId), inArray(schema.variations.status, BUDGET_VARIATION_STATUSES as string[])))
      .orderBy(schema.variations.variationNumber, schema.variationItems.sortOrder),
  ]);
  const keyOf = variationRowKeyResolver(costCodes);
  const matched = lines
    .filter((l) => keyOf(l.costCode) === rowKey)
    .map(({ costCode: _c, ...l }) => ({ ...l, costCents: variationLineCostCents(l) }));
  return { total: matched.reduce((s, l) => s + l.costCents, 0), lines: matched };
}

/**
 * Accepted, open (not closed) fixed-price POs: their full ex-GST value per
 * cost code, split by line like committed cost. A PO with no lines counts
 * against no code, the same as its committed value.
 */
async function loadFixedPrice(exec: Exec, companyId: string, projectId: string): Promise<{ costCodeId: string | null; cents: number }[]> {
  const pos: { id: string; total: number; gstAmount: number; gstMode: string }[] = await exec
    .select({
      id: schema.purchaseOrders.id,
      total: schema.purchaseOrders.total,
      gstAmount: schema.purchaseOrders.gstAmount,
      gstMode: schema.purchaseOrders.gstMode,
    })
    .from(schema.purchaseOrders)
    .where(and(
      eq(schema.purchaseOrders.companyId, companyId),
      eq(schema.purchaseOrders.projectId, projectId),
      eq(schema.purchaseOrders.isFixedPrice, true),
      isNull(schema.purchaseOrders.closedAt),
      inArray(schema.purchaseOrders.status, FIXED_PRICE_ACCEPTED_PO_STATUSES as any),
    ));
  if (pos.length === 0) return [];
  const items: { purchaseOrderId: string; costCodeId: string | null; total: number; quantity: string; unitPrice: number; isGstFree: boolean }[] = await exec
    .select({
      purchaseOrderId: schema.purchaseOrderItems.purchaseOrderId,
      costCodeId: schema.purchaseOrderItems.costCodeId,
      total: schema.purchaseOrderItems.total,
      quantity: schema.purchaseOrderItems.quantity,
      unitPrice: schema.purchaseOrderItems.unitPrice,
      isGstFree: schema.purchaseOrderItems.isGstFree,
    })
    .from(schema.purchaseOrderItems)
    .where(inArray(schema.purchaseOrderItems.purchaseOrderId, pos.map((p) => p.id)));
  const out: { costCodeId: string | null; cents: number }[] = [];
  for (const po of pos) {
    const lines = items.filter((i) => i.purchaseOrderId === po.id);
    if (lines.length === 0) {
      out.push({ costCodeId: null, cents: (po.total || 0) - (po.gstAmount || 0) });
      continue;
    }
    for (const l of lines) out.push({ costCodeId: l.costCodeId, cents: poLineExCents(l as any, po.gstMode) });
  }
  return out;
}

/** Open PO value not yet billed, plus subbie hours awaiting a PO — per cost code. */
async function loadCommitted(
  companyId: string,
  projectId: string,
): Promise<{ lines: { costCodeId: string | null; cents: number }[]; pos: CommittedPo[]; drafts: DraftPo[] }> {
  const { loadJobCostInputs } = await import("./cashflowService");
  const data = (await loadJobCostInputs(companyId, projectId)).get(projectId);
  if (!data) return { lines: [], pos: [], drafts: [] };
  const toCode = (key: string) => (key.startsWith("other:") ? null : key);
  const out: { costCodeId: string | null; cents: number }[] = [];
  for (const po of data.committedPos) for (const k of po.byKey) out.push({ costCodeId: toCode(k.key), cents: k.exCents });
  for (const [key, cents] of Object.entries(data.awaitingPoLabourExByKey)) out.push({ costCodeId: toCode(key), cents });
  return { lines: out, pos: data.committedPos, drafts: data.draftPos };
}

/** The stored line-item columns for one cost row. `actualAmount` stays BILLS ONLY — the cash flow forecast adds labour itself. */
function storedLineValues(budgetId: string, row: ProjectCostRow, sortOrder: number) {
  const forecast = Math.max(row.revisedBudgetCents, row.billsCents + row.labourCents);
  const variance = row.revisedBudgetCents - forecast;
  return {
    budgetId,
    costCodeId: row.costCodeId,
    costCodeTitle: row.label,
    categoryTitle: row.categoryLabel,
    budgetedAmount: row.revisedBudgetCents,
    actualAmount: row.billsCents,
    variationAmount: row.variationsCents,
    forecastAmount: forecast,
    variance,
    variancePercent: row.revisedBudgetCents > 0 ? Math.round((variance / row.revisedBudgetCents) * 100) : 0,
    profitAmount: variance,
    sortOrder,
  };
}

const sameStored = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  ["costCodeId", "costCodeTitle", "categoryTitle", "budgetedAmount", "actualAmount", "variationAmount", "forecastAmount", "variance", "sortOrder"]
    .every((k) => (a[k] ?? null) === (b[k] ?? null));

/**
 * Save the snapshot. Runs in one transaction holding a per-project lock, so two
 * saves at once cannot interleave and duplicate rows. Writes nothing when the
 * stored snapshot already matches (`onlyIfChanged`), which makes it cheap to
 * call from a page load.
 */
export async function saveProjectCostSnapshot(
  cost: LoadedProjectCost,
  opts: { exec?: Exec; onlyIfChanged?: boolean } = {},
): Promise<schema.Budget> {
  const run = async (tx: Exec): Promise<schema.Budget> => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(43, hashtext(${cost.projectId}))`);
    const t = cost.totals;
    const header = {
      baselineAmount: t.originalBudgetCents,
      revisedAmount: t.revisedBudgetCents,
      actualAmount: t.spentCents,
      forecastAmount: Math.max(t.revisedBudgetCents, t.spentCents),
      varianceAmount: t.revisedBudgetCents - Math.max(t.revisedBudgetCents, t.spentCents),
    };

    let [budget] = await tx.select().from(schema.budgets).where(eq(schema.budgets.projectId, cost.projectId)).limit(1);
    if (!budget) {
      [budget] = await tx.insert(schema.budgets).values({ projectId: cost.projectId, name: "Project Budget", ...header }).returning();
    }

    const wanted = cost.rows.map((r, i) => storedLineValues(budget.id, r, i));
    if (opts.onlyIfChanged) {
      const headerSame = (Object.keys(header) as (keyof typeof header)[]).every((k) => budget[k] === header[k]);
      if (headerSame) {
        const stored = await tx.select().from(schema.budgetLineItems)
          .where(eq(schema.budgetLineItems.budgetId, budget.id))
          .orderBy(schema.budgetLineItems.sortOrder);
        if (stored.length === wanted.length && stored.every((s: any, i: number) => sameStored(s, wanted[i]))) {
          return budget;
        }
      }
    }

    [budget] = await tx.update(schema.budgets)
      .set({ ...header, updatedAt: new Date() })
      .where(eq(schema.budgets.id, budget.id))
      .returning();
    await tx.delete(schema.budgetLineItems).where(eq(schema.budgetLineItems.budgetId, budget.id));
    if (wanted.length > 0) await tx.insert(schema.budgetLineItems).values(wanted);
    return budget;
  };
  return opts.exec ? run(opts.exec) : db.transaction(run);
}

// ── Forecast tab ─────────────────────────────────────────────────────────────

/** PO statuses never listed on the Forecast: nothing promised yet, or withdrawn. */
const UNLISTED_PO_STATUSES = NOT_COMMITTED_PO_STATUSES as unknown as string[];

export interface ForecastReviewView {
  reviewedAt: string;
  reviewedByName: string | null;
  contractCents: number;
  forecastCostCents: number;
  forecastMarginCents: number;
  note: string | null;
}

export interface PossibleDoubleCount {
  billId: string;
  billNumber: string;
  billTotalIncCents: number;
  poId: string;
  poLabel: string;
}

/**
 * The revised contract price, ex GST cents — the same figure the
 * contract-metrics endpoint serves (frozen contract + approved variations).
 */
export async function loadRevisedContractExCents(projectId: string): Promise<number | null> {
  const { storage } = await import("../storage");
  const { loadContractMetrics } = await import("./contractMetricsService");
  const project: any = await storage.getProject(projectId);
  if (!project) return null;
  return (await loadContractMetrics(project)).revisedContractPriceExGstCents;
}

/**
 * Everything the Forecast tab needs beyond the cost rows: the complete
 * ticks (already applied to the rows), the latest review stamp, and bills
 * that look like the same cost as an open PO.
 *
 * "Possible double count": a bill on this project that is NOT matched to any
 * PO, whose inc-GST total equals (±$1) what an open PO still has unbilled.
 * The bill counts as spent and the PO as committed, so the forecast holds the
 * same money twice until someone matches them. (22 Boanyo: BILL-1966 and
 * PO-2026-102, both $2,112.50.)
 */
export async function loadForecastMeta(cost: LoadedProjectCost): Promise<{
  completeKeys: string[];
  lastReview: ForecastReviewView | null;
  possibleDoubleCounts: PossibleDoubleCount[];
  /** Row keys with any listed PO, open or closed — their Committed cell opens the Close POs modal even at $0. */
  purchaseOrderRowKeys: string[];
  /**
   * Draft POs, NOT in the forecast: ex GST by row key, the total, and the list
   * (the Forecast setup popover names the ones waiting to be approved).
   */
  draftPurchaseOrders: {
    totalExCents: number;
    byRowKey: Record<string, number>;
    list: { id: string; label: string; totalExCents: number }[];
  };
}> {
  const [reviews, unmatchedBills, poLines] = await Promise.all([
    db
      .select({
        reviewedAt: schema.projectForecastReviews.reviewedAt,
        contractCents: schema.projectForecastReviews.contractCents,
        forecastCostCents: schema.projectForecastReviews.forecastCostCents,
        forecastMarginCents: schema.projectForecastReviews.forecastMarginCents,
        note: schema.projectForecastReviews.note,
        firstName: schema.users.firstName,
        lastName: schema.users.lastName,
      })
      .from(schema.projectForecastReviews)
      .leftJoin(schema.users, eq(schema.projectForecastReviews.reviewedById, schema.users.id))
      .where(eq(schema.projectForecastReviews.projectId, cost.projectId))
      .orderBy(sql`${schema.projectForecastReviews.reviewedAt} DESC`)
      .limit(1),
    cost.committedPos.length === 0
      ? Promise.resolve([])
      : db
          .select({ id: schema.bills.id, billNumber: schema.bills.billNumber, total: schema.bills.total, billType: schema.bills.billType })
          .from(schema.bills)
          .where(and(eq(schema.bills.projectId, cost.projectId), sql`${schema.bills.matchedSitePOId} IS NULL`)),
    db
      .select({ costCodeId: schema.purchaseOrderItems.costCodeId })
      .from(schema.purchaseOrders)
      .leftJoin(schema.purchaseOrderItems, eq(schema.purchaseOrderItems.purchaseOrderId, schema.purchaseOrders.id))
      .where(and(
        eq(schema.purchaseOrders.companyId, cost.companyId),
        eq(schema.purchaseOrders.projectId, cost.projectId),
        notInArray(schema.purchaseOrders.status, UNLISTED_PO_STATUSES as any),
      )),
  ]);
  const purchaseOrderRowKeys = Array.from(new Set(
    (poLines as { costCodeId: string | null }[]).map((l) => l.costCodeId ?? UNCATEGORISED_KEY),
  ));

  const possibleDoubleCounts: PossibleDoubleCount[] = [];
  const usedPos = new Set<string>();
  for (const b of unmatchedBills as { id: string; billNumber: string; total: number; billType: string | null }[]) {
    if (b.billType === "credit" || !b.total) continue;
    const po = cost.committedPos.find((p) => !usedPos.has(p.id) && Math.abs(p.unbilledIncCents - b.total) <= 100);
    if (!po) continue;
    usedPos.add(po.id);
    possibleDoubleCounts.push({ billId: b.id, billNumber: b.billNumber, billTotalIncCents: b.total, poId: po.id, poLabel: po.label });
  }

  const r = (reviews as any[])[0];
  return {
    completeKeys: cost.rows.filter((row) => row.complete).map((row) => row.key),
    lastReview: r
      ? {
          reviewedAt: new Date(r.reviewedAt).toISOString(),
          reviewedByName: [r.firstName, r.lastName].filter(Boolean).join(" ") || null,
          contractCents: r.contractCents,
          forecastCostCents: r.forecastCostCents,
          forecastMarginCents: r.forecastMarginCents,
          note: r.note ?? null,
        }
      : null,
    possibleDoubleCounts,
    purchaseOrderRowKeys,
    draftPurchaseOrders: summariseDraftPos(cost.draftPos ?? []),
  };
}

/** Draft POs by Forecast row key (an "other:" key is the Uncategorised row). */
export function summariseDraftPos(drafts: DraftPo[]) {
  const byRowKey: Record<string, number> = {};
  let totalExCents = 0;
  for (const d of drafts) {
    totalExCents += d.totalExCents;
    for (const k of d.byKey) {
      const key = k.key.startsWith("other:") ? UNCATEGORISED_KEY : k.key;
      byRowKey[key] = (byRowKey[key] ?? 0) + k.exCents;
    }
  }
  return { totalExCents, byRowKey, list: drafts.map(({ id, label, totalExCents }) => ({ id, label, totalExCents })) };
}

// ── Forecast tab: Close POs modal ───────────────────────────────────────────

export interface CostRowPurchaseOrder {
  id: string;
  poNumber: string;
  supplierName: string | null;
  status: string;
  isFixedPrice: boolean;
  closedAt: string | null;
  closedByName: string | null;
  /** The whole PO, ex GST. */
  totalExCents: number;
  /** Bills matched to it so far (credits excluded, as committed does), ex GST. */
  billedExCents: number;
  /** Its lines on THIS cost row, ex GST. */
  rowExCents: number;
  /** What it still commits on THIS row — exactly the Forecast's Committed share. 0 when closed. */
  committedRowCents: number;
}


/**
 * The POs behind one Forecast row (a cost code id, or "uncategorised" for
 * lines with no code and POs with no lines), open and closed, with what each
 * still commits on that row. The committed share comes from the same loader
 * as the Forecast's Committed column, so the modal and the table agree.
 */
export async function loadPurchaseOrdersForCostRow(projectId: string, companyId: string, rowKey: string): Promise<CostRowPurchaseOrder[]> {
  const isUncategorised = rowKey === UNCATEGORISED_KEY;
  const pos = await db
    .select({
      id: schema.purchaseOrders.id,
      poNumber: schema.purchaseOrders.poNumber,
      supplierName: schema.purchaseOrders.supplierName,
      status: schema.purchaseOrders.status,
      isFixedPrice: schema.purchaseOrders.isFixedPrice,
      closedAt: schema.purchaseOrders.closedAt,
      total: schema.purchaseOrders.total,
      gstAmount: schema.purchaseOrders.gstAmount,
      gstMode: schema.purchaseOrders.gstMode,
      closedByFirst: schema.users.firstName,
      closedByLast: schema.users.lastName,
    })
    .from(schema.purchaseOrders)
    .leftJoin(schema.users, eq(schema.purchaseOrders.closedById, schema.users.id))
    .where(and(
      eq(schema.purchaseOrders.companyId, companyId),
      eq(schema.purchaseOrders.projectId, projectId),
      notInArray(schema.purchaseOrders.status, UNLISTED_PO_STATUSES as any),
    ))
    .orderBy(schema.purchaseOrders.poNumber);
  if (pos.length === 0) return [];
  const ids = pos.map((p) => p.id);

  const [items, bills, committed] = await Promise.all([
    db.select({
      purchaseOrderId: schema.purchaseOrderItems.purchaseOrderId,
      costCodeId: schema.purchaseOrderItems.costCodeId,
      total: schema.purchaseOrderItems.total,
      quantity: schema.purchaseOrderItems.quantity,
      unitPrice: schema.purchaseOrderItems.unitPrice,
      isGstFree: schema.purchaseOrderItems.isGstFree,
    })
      .from(schema.purchaseOrderItems)
      .where(inArray(schema.purchaseOrderItems.purchaseOrderId, ids)),
    db.select({ poId: schema.bills.matchedSitePOId, total: schema.bills.total, tax: schema.bills.tax, billType: schema.bills.billType })
      .from(schema.bills)
      .where(and(eq(schema.bills.companyId, companyId), inArray(schema.bills.matchedSitePOId, ids))),
    loadCommitted(companyId, projectId),
  ]);

  const committedById = new Map(committed.pos.map((p) => [p.id, p]));
  const onRow = (costCodeId: string | null) => (isUncategorised ? !costCodeId : costCodeId === rowKey);
  const out: CostRowPurchaseOrder[] = [];
  for (const po of pos) {
    const lines = items.filter((i) => i.purchaseOrderId === po.id);
    const touches = lines.length === 0 ? isUncategorised : lines.some((l) => onRow(l.costCodeId));
    if (!touches) continue;
    const rowExCents = lines.length === 0
      ? (po.total || 0) - (po.gstAmount || 0)
      : lines.filter((l) => onRow(l.costCodeId)).reduce((s, l) => s + poLineExCents(l as any, po.gstMode), 0);
    let billedExCents = 0;
    for (const b of bills) {
      if (b.poId !== po.id || b.billType === "credit") continue;
      billedExCents += (b.total || 0) - (b.tax || 0);
    }
    const c = committedById.get(po.id);
    const committedRowCents = c
      ? c.byKey.filter((k) => onRow(k.key.startsWith("other:") ? null : k.key)).reduce((s, k) => s + k.exCents, 0)
      : 0;
    out.push({
      id: po.id,
      poNumber: po.poNumber,
      supplierName: po.supplierName ?? null,
      status: po.status,
      isFixedPrice: !!po.isFixedPrice,
      closedAt: po.closedAt ? new Date(po.closedAt).toISOString() : null,
      closedByName: [po.closedByFirst, po.closedByLast].filter(Boolean).join(" ") || null,
      totalExCents: (po.total || 0) - (po.gstAmount || 0),
      billedExCents,
      rowExCents,
      committedRowCents,
    });
  }
  return out;
}
