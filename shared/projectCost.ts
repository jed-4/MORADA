/**
 * Project cost — the ONE calculation behind the Budget page.
 *
 * Every cost figure on the page (the header, the cost-code table, the drill
 * downs, the dashboard widget) is built from the rows this returns, and the
 * header is the SUM of the rows. So the header and the table cannot disagree.
 *
 * All money is integer CENTS, EX GST, COST ONLY (no markup, no margin).
 *
 * Per cost-code row:
 *   original budget  = contract estimate lines (builder cost: qty × unit cost, wastage in)
 *   variations       = approved variation lines on that code (builder cost: qty × unit cost)
 *   revised budget   = original + variations
 *   bills            = bill lines on that code, GST stripped; credits negative
 *   labour           = approved timesheets on that code (staff only in practice —
 *                      subcontractor timesheets are forced to $0 when written, and
 *                      their cost arrives through their bill)
 *   spent            = bills + labour
 *   committed        = open PO value not yet billed + subbie hours awaiting a PO
 *   remaining        = revised − spent − committed
 *   fixed price      = accepted, open, fixed-price PO value on that code (ex GST)
 *   forecast final   = the larger of revised, and spent + committed — except
 *                      where accepted fixed-price POs come in UNDER the budget:
 *                      then their value stands in for the budget (a Day-1
 *                      saving), never below spent + committed
 *
 * Things that do NOT have a cost code land in fixed rows:
 *   "cat:<id>"         estimate lines coded to a category only
 *   "variations"       variation lines with no (or an unrecognised) cost code
 *   "uncategorised"    estimate lines, bill lines, labour and committed with no code,
 *                      plus bills with no line items at all (at their ex-GST subtotal)
 *
 * Vehicles and plant (asset recharges) are deliberately NOT part of project cost.
 */
import { estimateItemBuilderCostExTax, type EstimateItemSummaryInput } from "./pricing";
import { billLineExGstCents } from "./billTotals";
import { APPROVED_VARIATION_STATUS_LIST } from "./projectMetrics";

export const UNCATEGORISED_KEY = "uncategorised";

/**
 * Variation statuses whose builder cost joins the revised budget: the same
 * list as the contract side (isApprovedVariationStatus), so a variation is in
 * both the revised contract and the revised budget, or in neither.
 */
export const BUDGET_VARIATION_STATUSES: readonly string[] = APPROVED_VARIATION_STATUS_LIST;
export const VARIATIONS_KEY = "variations";
export const categoryKey = (categoryId: string) => `cat:${categoryId}`;

export type ProjectCostRowKind = "costCode" | "category" | "variations" | "uncategorised";

export interface ProjectCostRow {
  /** Stable key: a cost code id, "cat:<categoryId>", "variations" or "uncategorised". */
  key: string;
  kind: ProjectCostRowKind;
  costCodeId: string | null;
  /** "300 - Carpentry". Always built here, never on the client. */
  label: string;
  categoryId: string | null;
  /** "3 - Structure", or "" when the row has no category. */
  categoryLabel: string;
  originalBudgetCents: number;
  variationsCents: number;
  revisedBudgetCents: number;
  billsCents: number;
  labourCents: number;
  spentCents: number;
  committedCents: number;
  remainingCents: number;
  /**
   * Accepted, open, fixed-price PO value on this row, ex GST (0 = none). When
   * it is below the revised budget it replaces the budget in the forecast.
   */
  fixedPriceCents: number;
  /**
   * What this row is expected to cost in the end. Not complete: the larger of
   * its budget and spent + committed (work still to come is assumed to use the
   * budget). Complete: spent + committed — what it actually cost, so an
   * underspend on a finished code counts as a saving.
   */
  forecastFinalCents: number;
  /** Ticked Complete (Costs or Forecast tab — one shared status). */
  complete: boolean;
  /** When it was ticked Complete (ISO), or null. */
  completedAt: string | null;
  /**
   * open / complete / changed_after_complete. Derived, never stored: a
   * Complete row turns "changed" when a bill, PO or approved timesheet on it
   * was created or edited after completedAt. It never blocks anything — it
   * asks someone to look again and re-confirm.
   */
  completionStatus: CompletionStatus;
  /** The latest change after completedAt (only when changed_after_complete). */
  lastChange: { source: CostChangeSource; at: string } | null;
  /** Labour forecasting — only on cost codes flagged labour, else null. */
  labour: LabourForecast | null;
  /**
   * The code is archived: hidden from pickers for new lines, but lines on it
   * keep working and the row shows an "Archived" tag.
   */
  costCodeArchived?: boolean;
}

// ─── Labour costing status (Forecast setup) ─────────────────────────────────

export interface LabourCostingStatus {
  /** Labour codes on this job that need a rate. */
  total: number;
  /** …of which have one: the effective role (this job's Role column, else
   *  the code's role in Settings → Budget) has an hourly rate. */
  costed: number;
  /** The ones that don't, in row order. */
  missing: { costCodeId: string; label: string }[];
}

/**
 * Forecast setup's "labour codes costed" — the one place that decides it.
 * A labour code with no budget and no hours (estimated or spent) has nothing
 * to cost, so it neither counts nor blocks the step.
 */
export function labourCostingStatus(
  rows: Pick<ProjectCostRow, "costCodeId" | "label" | "labour" | "revisedBudgetCents">[],
): LabourCostingStatus {
  const out: LabourCostingStatus = { total: 0, costed: 0, missing: [] };
  for (const r of rows) {
    const l = r.labour;
    if (!l || !r.costCodeId) continue;
    if (r.revisedBudgetCents === 0 && l.budgetedHours === 0 && l.hoursSpent === 0) continue;
    out.total++;
    if (l.rateCents != null) out.costed++;
    else out.missing.push({ costCodeId: r.costCodeId, label: r.label });
  }
  return out;
}

// ─── Labour forecasting (Budget → Forecast) ────────────────────────────────
/**
 * not_started — no approved STAFF hours yet. Forecast = budgeted hours × the
 *               role's hourly cost rate (never below spent + committed).
 * active      — the first approved staff timesheet moves it here, on its own.
 *               Forecast = spent + committed + remaining hours × rate; with no
 *               % complete / remaining hours typed, max(not-started, spent +
 *               committed).
 * complete    — the shared Complete tick: spent + committed, as any code.
 * A code with no role (so no rate) keeps the ordinary budget-floor rule.
 */
export type LabourStatus = "not_started" | "active" | "complete";

export interface LabourForecastInput {
  costCodeId: string;
  /** Contract estimate quantity on this labour code. */
  budgetedHours: number;
  /** Approved staff hours (subcontractor / PO-costed timesheets left out). */
  hoursSpent: number;
  roleId: string | null;
  roleName: string | null;
  /** Where the role came from: this project's override, or the cost code. */
  roleSource: "project" | "code" | null;
  /** Hourly cost rate in cents ex GST; null = no role. */
  rateCents: number | null;
  /** What the forecaster typed — at most one is used, % first. */
  percentComplete: number | null;
  remainingHours: number | null;
}

export interface LabourForecast extends Omit<LabourForecastInput, "costCodeId" | "percentComplete" | "remainingHours"> {
  status: LabourStatus;
  /** Both derived when either was typed (they stay in step); else null. */
  percentComplete: number | null;
  remainingHours: number | null;
  /** Which one was typed. */
  inputMode: "percent" | "hours" | null;
  /** budgetedHours × rate, or null with no rate. */
  notStartedCents: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * % complete ⇄ remaining hours, from staff hours spent.
 *   %  → remaining = spent × (100 − %) / %   (no hours yet: budget × (100 − %) / 100)
 *   hrs → %        = spent / (spent + remaining) × 100
 * A % of 0 or less, or blanks, give nulls.
 */
export function labourProgress(
  hoursSpent: number,
  budgetedHours: number,
  typed: { percentComplete: number | null; remainingHours: number | null },
): { percentComplete: number | null; remainingHours: number | null; inputMode: "percent" | "hours" | null } {
  const p = typed.percentComplete;
  if (p != null && Number.isFinite(p) && p > 0) {
    const pc = Math.min(p, 100);
    const remaining = hoursSpent > 0 ? (hoursSpent * (100 - pc)) / pc : (budgetedHours * (100 - pc)) / 100;
    return { percentComplete: round2(pc), remainingHours: round2(Math.max(remaining, 0)), inputMode: "percent" };
  }
  const r = typed.remainingHours;
  if (r != null && Number.isFinite(r) && r >= 0) {
    const total = hoursSpent + r;
    return { percentComplete: total > 0 ? round2((hoursSpent / total) * 100) : 0, remainingHours: round2(r), inputMode: "hours" };
  }
  return { percentComplete: null, remainingHours: null, inputMode: null };
}

/** Status + progress for one labour code. `complete` is the shared tick. */
export function buildLabourForecast(input: LabourForecastInput, complete: boolean): LabourForecast {
  const { costCodeId: _id, percentComplete: _p, remainingHours: _r, ...rest } = input;
  const status: LabourStatus = complete ? "complete" : input.hoursSpent > 0 ? "active" : "not_started";
  const progress = status === "active"
    ? labourProgress(input.hoursSpent, input.budgetedHours, input)
    : { percentComplete: null, remainingHours: null, inputMode: null };
  return {
    ...rest,
    status,
    ...progress,
    notStartedCents: input.rateCents != null ? Math.round(input.budgetedHours * input.rateCents) : null,
  };
}

/** A labour code's forecast, or null to fall back to the ordinary rule. */
export function labourForecastCents(l: LabourForecast, toDateCents: number): number | null {
  if (l.status === "complete" || l.rateCents == null || l.notStartedCents == null) return null;
  if (l.status === "not_started") return Math.max(l.notStartedCents, toDateCents);
  if (l.remainingHours != null) return toDateCents + Math.round(l.remainingHours * l.rateCents);
  return Math.max(l.notStartedCents, toDateCents);
}

/**
 * Approved STAFF hours per cost code. Subcontractor (PO-costed) timesheets are
 * left out. Splits carry their own hours; without splits the timesheet's
 * hours go to its code, then its estimate line's code, then none.
 */
export function allocateStaffHours(input: {
  timesheets: { id: string; duration: string | number | null; costCodeId: string | null; workItemId: string | null; poStatus?: string | null }[];
  splits: { timesheetId: string; costCodeId: string; duration: string | number | null }[];
  workItemCostCode: Map<string, string>;
}): Map<string | null, number> {
  const splitsByTs = new Map<string, typeof input.splits>();
  for (const sp of input.splits) {
    const arr = splitsByTs.get(sp.timesheetId) || [];
    arr.push(sp);
    splitsByTs.set(sp.timesheetId, arr);
  }
  const out = new Map<string | null, number>();
  const add = (code: string | null, h: number) => out.set(code, (out.get(code) || 0) + h);
  for (const ts of input.timesheets) {
    if (isPoCostedTimesheet(ts)) continue;
    const hours = Number(ts.duration) || 0;
    const tsSplits = splitsByTs.get(ts.id) || [];
    const splitHours = tsSplits.reduce((a, sp) => a + (Number(sp.duration) || 0), 0);
    if (tsSplits.length > 0 && splitHours > 0) {
      for (const sp of tsSplits) add(sp.costCodeId, Number(sp.duration) || 0);
      continue;
    }
    if (hours <= 0) continue;
    if (tsSplits.length > 0) {
      // Splits with no hours of their own: share the timesheet's evenly.
      for (const sp of tsSplits) add(sp.costCodeId, hours / tsSplits.length);
      continue;
    }
    add(ts.costCodeId || (ts.workItemId ? input.workItemCostCode.get(ts.workItemId) : undefined) || null, hours);
  }
  return out;
}

export type CompletionStatus = "open" | "complete" | "changed_after_complete";
export type CostChangeSource = "bill" | "po" | "timesheet";

/** A bill, PO or approved timesheet touching a cost code, and when it last changed. */
export interface CostChange {
  costCodeId: string | null;
  at: Date | string;
  source: CostChangeSource;
}

const toMs = (d: Date | string) => (d instanceof Date ? d.getTime() : new Date(d).getTime());

/**
 * A row's completion status. `changes` are the changes on that row; any one
 * strictly after completedAt flips a Complete row to changed_after_complete.
 */
export function completionStatusOf(
  completedAt: Date | string | null | undefined,
  changes: { at: Date | string; source: CostChangeSource }[] = [],
): { status: CompletionStatus; lastChange: { source: CostChangeSource; at: string } | null } {
  if (!completedAt) return { status: "open", lastChange: null };
  const done = toMs(completedAt);
  let latest: { source: CostChangeSource; ms: number } | null = null;
  for (const c of changes) {
    const ms = toMs(c.at);
    if (!Number.isFinite(ms) || ms <= done) continue;
    if (!latest || ms > latest.ms) latest = { source: c.source, ms };
  }
  if (!latest) return { status: "complete", lastChange: null };
  return { status: "changed_after_complete", lastChange: { source: latest.source, at: new Date(latest.ms).toISOString() } };
}

export interface ProjectCostTotals {
  originalBudgetCents: number;
  variationsCents: number;
  revisedBudgetCents: number;
  billsCents: number;
  labourCents: number;
  spentCents: number;
  committedCents: number;
  remainingCents: number;
  forecastFinalCents: number;
}

export interface ProjectCost {
  rows: ProjectCostRow[];
  totals: ProjectCostTotals;
  /** Bills counted at their header subtotal because they have no line items yet. */
  billsWithoutLines: { billId: string; cents: number }[];
}

export interface ProjectCostInputs {
  costCodes: { id: string; code: string; title: string; categoryId: string | null; isArchived?: boolean }[];
  categories: { id: string; code: string; title: string }[];
  /** Lines of the project's Contract estimate. `costCode` holds a cost code ID. */
  estimateItems: (EstimateItemSummaryInput & { costCode?: string | null; costCategoryId?: string | null })[];
  /** Lines of APPROVED variations. `costCode` holds a cost code ID (older rows may hold the code text, e.g. "300"). */
  variationItems: { costCode: string | null; unitCostExTax: number | null; quantity: number | null }[];
  bills: { id: string; billType: string | null; taxMode: string | null; subtotal: number | null }[];
  billLines: { billId: string; costCodeId: string | null; total: number | null; tax: string | null }[];
  /** Labour cents per cost code (null = no code). */
  labour: { costCodeId: string | null; cents: number }[];
  /** Committed cents per cost code (null = no code). */
  committed: { costCodeId: string | null; cents: number }[];
  /** Accepted, open, fixed-price PO value per cost code, ex GST (null = no code). */
  fixedPrice?: { costCodeId: string | null; cents: number }[];
  /** Row keys ticked Complete (older callers; no completedAt, so never "changed"). */
  completeKeys?: Iterable<string>;
  /** Rows ticked Complete, with when. Used instead of completeKeys when given. */
  completions?: { key: string; completedAt: Date | string }[];
  /**
   * Bills, POs and approved timesheets per cost code and when each last
   * changed (null code = Uncategorized). Only needed after the earliest
   * completedAt.
   */
  changes?: CostChange[];
  /** Labour codes' forecasting inputs (codes flagged labour only). */
  labourCodes?: LabourForecastInput[];
}

const ZERO_TOTALS = (): ProjectCostTotals => ({
  originalBudgetCents: 0,
  variationsCents: 0,
  revisedBudgetCents: 0,
  billsCents: 0,
  labourCents: 0,
  spentCents: 0,
  committedCents: 0,
  remainingCents: 0,
  forecastFinalCents: 0,
});

/** Builder cost of one variation line in cents. A blank quantity means 1. */
export function variationLineCostCents(item: { unitCostExTax: number | null; quantity: number | null }): number {
  const unitCost = Number(item.unitCostExTax) || 0;
  const qty = item.quantity == null ? 1 : Number(item.quantity) || 0;
  return Math.round(unitCost * qty * 100);
}

/**
 * Which row a variation line belongs to: its cost code's id, or VARIATIONS_KEY.
 * Variation lines store a cost code ID; older ones stored the code TEXT ("300"),
 * which is matched only when it identifies exactly one code. Shared by the cost
 * calculation and the Variations drill-down so the two always agree.
 */
export function variationRowKeyResolver(costCodes: { id: string; code: string }[]): (costCode: string | null | undefined) => string {
  const ids = new Set(costCodes.map((c) => c.id));
  const codeIdByText = new Map<string, string | null>();
  for (const c of costCodes) {
    const t = c.code.trim().toLowerCase();
    codeIdByText.set(t, codeIdByText.has(t) ? null : c.id);
  }
  return (costCode) => {
    const raw = costCode?.trim() || "";
    if (!raw) return VARIATIONS_KEY;
    if (ids.has(raw)) return raw;
    return codeIdByText.get(raw.toLowerCase()) ?? VARIATIONS_KEY;
  };
}

type CostBill = { billType: string | null; taxMode: string | null; subtotal: number | null };
type CostBillLine = { total: number | null; tax: string | null };

/** One bill line's cost: ex GST, negative on a credit note. */
export function billLineCostExGstCents(bill: CostBill, line: CostBillLine): number {
  const sign = bill.billType === "credit" ? -1 : 1;
  return billLineExGstCents(line.total || 0, line.tax, bill.taxMode) * sign;
}

/** A bill with no line items yet costs its ex-GST subtotal (negative on a credit note). */
export function billWithoutLinesCostExGstCents(bill: CostBill): number {
  return (Number(bill.subtotal) || 0) * (bill.billType === "credit" ? -1 : 1);
}

/**
 * A whole bill's cost, ex GST, exactly as the Budget page counts it: the sum
 * of its lines, or its subtotal when it has none. Anything that totals cost
 * per bill (the company dashboard) goes through this so it agrees with the
 * Budget page to the cent.
 */
export function billCostExGstCents(bill: CostBill, lines: readonly CostBillLine[]): number {
  if (lines.length === 0) return billWithoutLinesCostExGstCents(bill);
  let cents = 0;
  for (const line of lines) cents += billLineCostExGstCents(bill, line);
  return cents;
}

/** An approved timesheet's labour cost in cents; 0 when it's costed through a PO and bill. */
export function timesheetLabourCents(ts: { total: string | number | null; poStatus?: string | null }): number {
  if (isPoCostedTimesheet(ts)) return 0;
  return Math.round((Number(ts.total) || 0) * 100);
}

/**
 * PO statuses at which a fixed-price quote counts as accepted: the supplier
 * has accepted it, or it has moved on to delivery / billing / payment.
 */
export const FIXED_PRICE_ACCEPTED_PO_STATUSES: readonly string[] = [
  "accepted", "partially_received", "completed", "billed", "invoiced", "partially_paid", "paid",
];

/**
 * One row's forecast final cost.
 *   Complete:   spent + committed (what it actually cost; savings count).
 *   Otherwise:  the larger of its floor and spent + committed, where the floor
 *               is the revised budget — or, when accepted fixed-price POs on
 *               the code total LESS than the budget, those POs' value.
 */
export function forecastFinalCents(r: {
  revisedBudgetCents: number;
  spentCents: number;
  committedCents: number;
  fixedPriceCents?: number;
  complete?: boolean;
}): number {
  const toDate = r.spentCents + r.committedCents;
  if (r.complete) return toDate;
  const fixed = r.fixedPriceCents ?? 0;
  const floor = fixed > 0 && fixed < r.revisedBudgetCents ? fixed : r.revisedBudgetCents;
  return Math.max(floor, toDate);
}

export function computeProjectCost(input: ProjectCostInputs): ProjectCost {
  const codeById = new Map(input.costCodes.map((c) => [c.id, c]));
  const variationKey = variationRowKeyResolver(input.costCodes);
  const catById = new Map(input.categories.map((c) => [c.id, c]));
  const catLabel = (id: string | null | undefined) => {
    const cat = id ? catById.get(id) : undefined;
    return cat ? `${cat.code} - ${cat.title}` : "";
  };

  type Acc = Omit<ProjectCostRow, "revisedBudgetCents" | "spentCents" | "remainingCents" | "forecastFinalCents" | "complete" | "completedAt" | "completionStatus" | "lastChange" | "labour">;
  const rows = new Map<string, Acc>();

  const blank = (key: string, kind: ProjectCostRowKind, costCodeId: string | null, label: string, categoryId: string | null): Acc => ({
    key, kind, costCodeId, label, categoryId, categoryLabel: catLabel(categoryId),
    originalBudgetCents: 0, variationsCents: 0, billsCents: 0, labourCents: 0, committedCents: 0, fixedPriceCents: 0,
  });

  const codeRow = (costCodeId: string): Acc => {
    let r = rows.get(costCodeId);
    if (!r) {
      const cc = codeById.get(costCodeId);
      r = blank(costCodeId, "costCode", costCodeId, cc ? `${cc.code} - ${cc.title}` : "Unknown cost code", cc?.categoryId ?? null);
      if (cc?.isArchived) r.costCodeArchived = true;
      rows.set(costCodeId, r);
    }
    return r;
  };
  const fixedRow = (key: string, kind: ProjectCostRowKind, label: string, categoryId: string | null = null): Acc => {
    let r = rows.get(key);
    if (!r) {
      r = blank(key, kind, null, label, categoryId);
      rows.set(key, r);
    }
    return r;
  };
  // Spelled as the rest of the app spells it.
  const uncategorised = () => fixedRow(UNCATEGORISED_KEY, "uncategorised", "Uncategorized");
  /** A cost-code id → its row; no id → Uncategorised. Unknown ids keep their own row. */
  const rowFor = (costCodeId: string | null | undefined) => (costCodeId ? codeRow(costCodeId) : uncategorised());

  // Original budget — the Contract estimate.
  for (const item of input.estimateItems) {
    const cents = Math.round(estimateItemBuilderCostExTax(item) * 100);
    if (item.costCode) codeRow(item.costCode).originalBudgetCents += cents;
    else if (item.costCategoryId) {
      fixedRow(categoryKey(item.costCategoryId), "category", catLabel(item.costCategoryId) || "Unknown category", item.costCategoryId)
        .originalBudgetCents += cents;
    } else uncategorised().originalBudgetCents += cents;
  }

  // Approved variations, on their own cost code where we can tell which.
  for (const item of input.variationItems) {
    const cents = variationLineCostCents(item);
    const key = variationKey(item.costCode);
    if (key !== VARIATIONS_KEY) codeRow(key).variationsCents += cents;
    else fixedRow(VARIATIONS_KEY, "variations", "Variations (no cost code)").variationsCents += cents;
  }

  // Bills — line items, GST stripped, credits negative.
  const billById = new Map(input.bills.map((b) => [b.id, b]));
  const billsWithLines = new Set<string>();
  for (const line of input.billLines) {
    const bill = billById.get(line.billId);
    if (!bill) continue;
    billsWithLines.add(line.billId);
    rowFor(line.costCodeId).billsCents += billLineCostExGstCents(bill, line);
  }
  // A bill with no lines yet (e.g. still in review) still costs money.
  const billsWithoutLines: { billId: string; cents: number }[] = [];
  for (const bill of input.bills) {
    if (billsWithLines.has(bill.id)) continue;
    const cents = billWithoutLinesCostExGstCents(bill);
    if (cents === 0) continue;
    billsWithoutLines.push({ billId: bill.id, cents });
    uncategorised().billsCents += cents;
  }

  for (const l of input.labour) rowFor(l.costCodeId).labourCents += l.cents;
  for (const c of input.committed) rowFor(c.costCodeId).committedCents += c.cents;
  for (const f of input.fixedPrice ?? []) rowFor(f.costCodeId).fixedPriceCents += f.cents;

  const completedAtByKey = new Map<string, Date | string | null>();
  if (input.completions) for (const c of input.completions) completedAtByKey.set(c.key, c.completedAt);
  else for (const k of Array.from(input.completeKeys ?? [])) completedAtByKey.set(k, null);
  // Changes per row key: a cost code id, or Uncategorized when there's none.
  const changesByKey = new Map<string, CostChange[]>();
  for (const c of input.changes ?? []) {
    const key = c.costCodeId || UNCATEGORISED_KEY;
    const arr = changesByKey.get(key) || [];
    arr.push(c);
    changesByKey.set(key, arr);
  }
  const labourByCode = new Map((input.labourCodes ?? []).map((l) => [l.costCodeId, l]));
  const totals = ZERO_TOTALS();
  const out: ProjectCostRow[] = [];
  for (const r of Array.from(rows.values())) {
    const revisedBudgetCents = r.originalBudgetCents + r.variationsCents;
    const spentCents = r.billsCents + r.labourCents;
    const isComplete = completedAtByKey.has(r.key);
    const completedAtRaw = completedAtByKey.get(r.key) ?? null;
    const completion = isComplete
      ? (completedAtRaw ? completionStatusOf(completedAtRaw, changesByKey.get(r.key)) : { status: "complete" as const, lastChange: null })
      : { status: "open" as const, lastChange: null };
    const labourIn = r.kind === "costCode" && r.costCodeId ? labourByCode.get(r.costCodeId) : undefined;
    const labour = labourIn ? buildLabourForecast(labourIn, isComplete) : null;
    const ordinary = forecastFinalCents({
      revisedBudgetCents, spentCents, committedCents: r.committedCents,
      fixedPriceCents: r.fixedPriceCents, complete: isComplete,
    });
    const row: ProjectCostRow = {
      ...r,
      revisedBudgetCents,
      spentCents,
      remainingCents: revisedBudgetCents - spentCents - r.committedCents,
      // A labour code with a role rate is forecast from hours; anything else
      // (or a labour code with no role) keeps the ordinary rule.
      forecastFinalCents: (labour && labourForecastCents(labour, spentCents + r.committedCents)) ?? ordinary,
      complete: isComplete,
      completedAt: completedAtRaw ? new Date(toMs(completedAtRaw)).toISOString() : null,
      completionStatus: completion.status,
      lastChange: completion.lastChange,
      labour,
    };
    // Drop rows with nothing in them at all.
    if (
      row.originalBudgetCents === 0 && row.variationsCents === 0 && row.billsCents === 0 &&
      row.labourCents === 0 && row.committedCents === 0 && row.fixedPriceCents === 0
    ) continue;
    out.push(row);
    for (const k of Object.keys(totals) as (keyof ProjectCostTotals)[]) totals[k] += row[k];
  }

  // Cost codes in code order; category rows, variations and uncategorised last.
  const order: Record<ProjectCostRowKind, number> = { costCode: 0, category: 1, variations: 2, uncategorised: 3 };
  out.sort((a, b) => order[a.kind] - order[b.kind] || a.label.localeCompare(b.label, undefined, { numeric: true }));

  return { rows: out, totals, billsWithoutLines };
}

/**
 * Split each approved timesheet's cost across its cost codes.
 *
 * The timesheet header total is the source of truth. With cost-code splits it is
 * shared out in proportion to each split's dollar total (then hours, then evenly),
 * the remainder going to the last split so the parts add up exactly. Without
 * splits, the timesheet's own cost code is used, then the cost code of the
 * estimate line it was logged against.
 *
 * Subcontractor timesheets are costed through their PO and bill, never here.
 * They are recognised by `poStatus` (awaiting_po / on_po / paid), which is
 * stamped when the timesheet is created — not by today's subcontractor flag,
 * which would wrongly drop a person's past staff timesheets. They used to be
 * assumed to be stored at $0, but older/mobile ones carry a rate (e.g. 8h ×
 * $60), which double-counted against the subbie's bill.
 */
export function isPoCostedTimesheet(ts: { poStatus?: string | null }): boolean {
  return ts.poStatus != null && ts.poStatus !== "";
}

export function allocateLabourCents(input: {
  timesheets: { id: string; total: string | number | null; costCodeId: string | null; workItemId: string | null; poStatus?: string | null }[];
  splits: { timesheetId: string; costCodeId: string; total: string | number | null; duration: string | number | null }[];
  workItemCostCode: Map<string, string>;
}): { timesheetId: string; costCodeId: string | null; cents: number }[] {
  const splitsByTs = new Map<string, typeof input.splits>();
  for (const s of input.splits) {
    const arr = splitsByTs.get(s.timesheetId) || [];
    arr.push(s);
    splitsByTs.set(s.timesheetId, arr);
  }
  const out: { timesheetId: string; costCodeId: string | null; cents: number }[] = [];
  for (const ts of input.timesheets) {
    const tsCents = timesheetLabourCents(ts);
    if (tsCents === 0) continue;
    const tsSplits = splitsByTs.get(ts.id) || [];
    if (tsSplits.length === 0) {
      const code = ts.costCodeId || (ts.workItemId ? input.workItemCostCode.get(ts.workItemId) : undefined) || null;
      out.push({ timesheetId: ts.id, costCodeId: code, cents: tsCents });
      continue;
    }
    let weights = tsSplits.map((s) => Number(s.total) || 0);
    let weightSum = weights.reduce((a, b) => a + b, 0);
    if (weightSum <= 0) {
      weights = tsSplits.map((s) => Number(s.duration) || 0);
      weightSum = weights.reduce((a, b) => a + b, 0);
    }
    if (weightSum <= 0) {
      weights = tsSplits.map(() => 1);
      weightSum = tsSplits.length;
    }
    let allocated = 0;
    tsSplits.forEach((s, idx) => {
      const cents = idx === tsSplits.length - 1 ? tsCents - allocated : Math.floor((tsCents * weights[idx]) / weightSum);
      allocated += cents;
      out.push({ timesheetId: ts.id, costCodeId: s.costCodeId, cents });
    });
  }
  return out;
}

// ── Summary only ────────────────────────────────────────────────────────────
// What a role with the Budget permission's "Summary Only" tick (and no View
// tick — View wins) may see: how far
// through its budget each category is, and a status. No dollar figures, no
// margin, no line-level rows, no drill-downs. Built on the server so the
// dollar figures never leave it.

/**
 * How much of a budget is used, banded:
 *   <95% under · 95–99% near · 100–105% at limit · >105% over.
 * Spend against no budget is "unbudgeted", not "over".
 */
export type BudgetTone = "under" | "near" | "at" | "over" | "unbudgeted" | "neutral";

export function budgetTone(budgetedCents: number, usedCents: number): BudgetTone {
  if (budgetedCents <= 0) return usedCents > 0 ? "unbudgeted" : "neutral";
  const percent = (usedCents / budgetedCents) * 100;
  if (percent < 95) return "under";
  if (percent < 100) return "near";
  if (percent <= 105) return "at";
  return "over";
}

export interface ProjectCostSummaryLine {
  /** Category id, or "other" for rows with no category. */
  key: string;
  label: string;
  /** (spent + committed) ÷ revised budget, whole percent; null with no budget. */
  usedPct: number | null;
  tone: BudgetTone;
}

export interface ProjectCostSummaryOnly {
  access: "summary";
  categories: ProjectCostSummaryLine[];
  total: { usedPct: number | null; tone: BudgetTone };
}

export const SUMMARY_OTHER_KEY = "other";

function usedPct(budgetedCents: number, usedCents: number): number | null {
  return budgetedCents > 0 ? Math.round((usedCents / budgetedCents) * 100) : null;
}

/** Reduce the full cost to the Summary Only view. Categories keep the row order; "Other" is last. */
export function summariseProjectCost(cost: Pick<ProjectCost, "rows" | "totals">): ProjectCostSummaryOnly {
  const groups = new Map<string, { label: string; revised: number; used: number }>();
  for (const r of cost.rows) {
    const key = r.categoryId ?? SUMMARY_OTHER_KEY;
    const label = r.categoryId ? (r.categoryLabel || "Unknown category") : "Other";
    const g = groups.get(key) ?? { label, revised: 0, used: 0 };
    g.revised += r.revisedBudgetCents;
    // Cost to date: spent only. Purchase orders (committed) belong to the
    // Forecast tab, not the simple budget.
    g.used += r.spentCents;
    groups.set(key, g);
  }
  const keys = Array.from(groups.keys()).filter((k) => k !== SUMMARY_OTHER_KEY);
  if (groups.has(SUMMARY_OTHER_KEY)) keys.push(SUMMARY_OTHER_KEY);
  const totalUsed = cost.totals.spentCents;
  return {
    access: "summary",
    categories: keys.map((key) => {
      const g = groups.get(key)!;
      return { key, label: g.label, usedPct: usedPct(g.revised, g.used), tone: budgetTone(g.revised, g.used) };
    }),
    total: {
      usedPct: usedPct(cost.totals.revisedBudgetCents, totalUsed),
      tone: budgetTone(cost.totals.revisedBudgetCents, totalUsed),
    },
  };
}
