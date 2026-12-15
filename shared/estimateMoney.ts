/**
 * Estimate money in integer CENTS — the one module every estimate screen reads
 * its totals from (detail grid group rows, summary bar, list, phone, compare).
 *
 * This is NOT a second calculation. Every figure here is derived from
 * shared/pricing.ts (computeEstimateItemPrice / computeEstimateSummary), the
 * confirmed pricing model (see morada-money-rules):
 *
 *   line amount   = qty × rate × (1 + waste) × (1 + line markup)   (per line)
 *   group total   = Σ child line amounts, markup included, every level
 *   line markup   = Σ (line amount − line cost)
 *   builder margin= (cost + line markup) × margin %               (once, header)
 *   Ex GST        = cost + line markup + builder margin
 *   GST           = round(Ex GST × 10%)                           (once, never per line)
 *   Total         = Ex GST + GST
 *
 * What this module adds: it converts each per-line result to cents ONCE and
 * then only ever adds integers, so a group header, the Amount column and the
 * summary bar can never disagree by a float cent. Storage is unchanged —
 * estimate_items keeps its dollar columns (Jed 12-14: cents in maths only).
 */
import {
  computeEstimateItemPrice,
  computeEstimateSummary,
  isFixedPriceLine,
  typedUnitCostIncTax,
  type EstimateItemSummaryInput,
} from "./pricing";
import { dollarsToCents, centsToDollars } from "./money";

/** Dollars → integer cents. The shared/money.ts helper, re-exported for callers here. */
export const toCents = dollarsToCents;

export const fromCents = centsToDollars;

export interface MoneyLine extends EstimateItemSummaryInput {
  id: string;
  groupId?: string | null;
}

export interface MoneyGroup {
  id: string;
  parentGroupId?: string | null;
}

export interface LineMoneyCents {
  /** Builder cost ex GST (qty × rate × waste). Flat PC/PS = its cached ex amount. */
  costCents: number;
  /** Line markup $ (amount − cost). 0 on flat allowances. */
  markupCents: number;
  /** The Amount column: cost + line markup, ex GST, before builder margin. */
  amountCents: number;
  /** GST on this line, display only. Totals never sum this — see header. */
  gstCents: number;
  /** amount + line GST, display only. */
  amountIncGstCents: number;
  /** cost + GST on cost, display only. */
  costIncGstCents: number;
  markupPercent: number;
  /** A line that carries a real per-unit price (not a flat allowance). */
  priced: boolean;
}

/**
 * One line's money, exactly as computeEstimateSummary counts it, so
 * Σ lineMoneyCents(...).amountCents over every line == summary cost + markup.
 */
export function lineMoneyCents(item: EstimateItemSummaryInput, taxRate: number | null | undefined = 10): LineMoneyCents {
  const rate = Number(taxRate ?? 10);
  const unitCost = Number(item.unitCostExTax ?? 0);
  const typedInc = typedUnitCostIncTax(item.unitCostIncTax) !== null;
  if (typedInc || !isFixedPriceLine(unitCost)) {
    const p = computeEstimateItemPrice({
      unitCostExTax: unitCost,
      unitCostIncTax: item.unitCostIncTax,
      quantity: Number(item.quantity ?? 0),
      markupPercent: item.markupPercent ?? null,
      projectMarkupPercent: 0,
      taxRate: rate,
      wastagePercent: item.wastagePercent ?? 0,
    });
    const costCents = toCents(p.builderCost);
    const markupCents = toCents(p.lineMarkupAmount);
    return {
      costCents,
      markupCents,
      amountCents: costCents + markupCents,
      gstCents: toCents(p.taxAmount),
      amountIncGstCents: toCents(p.lineIncTax),
      costIncGstCents: toCents(p.builderCostIncTax),
      markupPercent: p.effectiveMarkupPercent,
      priced: true,
    };
  }
  // Flat allowance (unit cost 0): the cached amount is authoritative.
  const incCents = toCents(item.priceIncTax ?? 0);
  const exCents = incCents - toCents(item.taxAmount ?? 0);
  return {
    costCents: exCents,
    markupCents: 0,
    amountCents: exCents,
    gstCents: incCents - exCents,
    amountIncGstCents: incCents,
    costIncGstCents: incCents,
    markupPercent: 0,
    priced: false,
  };
}

export interface GroupMoneyCents {
  costCents: number;
  markupCents: number;
  amountCents: number;
  amountIncGstCents: number;
  costIncGstCents: number;
  /** Lines anywhere under the group, sub-groups included. */
  lineCount: number;
  pricedLineCount: number;
  /** Every priced line under the group has 0% markup (and there is at least one). */
  allPricedLinesZeroMarkup: boolean;
}

const EMPTY_GROUP: GroupMoneyCents = {
  costCents: 0, markupCents: 0, amountCents: 0, amountIncGstCents: 0, costIncGstCents: 0,
  lineCount: 0, pricedLineCount: 0, allPricedLinesZeroMarkup: false,
};

/**
 * Totals for every group, rolled up through every level. The group header and
 * the group's Amount cell both read `amountCents` from here — one selector, so
 * Flooring can never show $13,025.45 beside the name and $13,370.90 in Amount.
 * Cycle-safe: a corrupt parent loop contributes nothing rather than hanging.
 */
export function groupRollupCents(
  items: MoneyLine[],
  groups: MoneyGroup[],
  taxRate: number | null | undefined = 10,
): Map<string, GroupMoneyCents> {
  const lines = new Map<string, LineMoneyCents[]>();
  for (const it of items) {
    if (!it.groupId) continue;
    const arr = lines.get(it.groupId) ?? [];
    arr.push(lineMoneyCents(it, taxRate));
    lines.set(it.groupId, arr);
  }
  const children = new Map<string, string[]>();
  for (const g of groups) {
    if (!g.parentGroupId) continue;
    const arr = children.get(g.parentGroupId) ?? [];
    arr.push(g.id);
    children.set(g.parentGroupId, arr);
  }

  const out = new Map<string, GroupMoneyCents>();
  const visiting = new Set<string>();
  // Tracks "any priced line with non-zero markup" separately from the output.
  const hasMarkedUp = new Map<string, boolean>();

  const visit = (id: string): GroupMoneyCents => {
    const done = out.get(id);
    if (done) return done;
    if (visiting.has(id)) return EMPTY_GROUP;
    visiting.add(id);
    const t = { ...EMPTY_GROUP };
    let markedUp = false;
    for (const l of lines.get(id) ?? []) {
      t.costCents += l.costCents;
      t.markupCents += l.markupCents;
      t.amountCents += l.amountCents;
      t.amountIncGstCents += l.amountIncGstCents;
      t.costIncGstCents += l.costIncGstCents;
      t.lineCount += 1;
      if (l.priced) {
        t.pricedLineCount += 1;
        if (l.markupPercent !== 0) markedUp = true;
      }
    }
    for (const c of children.get(id) ?? []) {
      const ct = visit(c);
      t.costCents += ct.costCents;
      t.markupCents += ct.markupCents;
      t.amountCents += ct.amountCents;
      t.amountIncGstCents += ct.amountIncGstCents;
      t.costIncGstCents += ct.costIncGstCents;
      t.lineCount += ct.lineCount;
      t.pricedLineCount += ct.pricedLineCount;
      if (hasMarkedUp.get(c)) markedUp = true;
    }
    t.allPricedLinesZeroMarkup = t.pricedLineCount > 0 && !markedUp;
    hasMarkedUp.set(id, markedUp);
    visiting.delete(id);
    out.set(id, t);
    return t;
  };
  for (const g of groups) visit(g.id);
  return out;
}

export interface EstimateMoneyCents {
  costCents: number;
  lineMarkupCents: number;
  /** cost + line markup — what the builder margin is applied to. */
  costPlusMarkupCents: number;
  builderMarginPercent: number;
  builderMarginCents: number;
  /** False when the builder margin is 0 — the summary bar hides that step. */
  showBuilderMargin: boolean;
  exGstCents: number;
  gstCents: number;
  totalCents: number;
  /** Gross profit = Ex GST − cost. */
  gpCents: number;
  /** GP as % of Ex GST, 1 dp. 0 when Ex GST is 0. */
  gpPercent: number;
  taxRate: number;
}

/**
 * The amber "Markup 0% · typical 10–15%" hint: every priced line in the group
 * has 0% markup AND the estimate has no builder margin either — i.e. nothing
 * is being earned on it. (Jed 12-14: a job priced through the builder margin
 * alone must not light up every group.)
 */
export function showZeroMarkupHint(group: GroupMoneyCents | undefined, builderMarginPercent: number | null | undefined): boolean {
  return !!group?.allPricedLinesZeroMarkup && !Number(builderMarginPercent ?? 0);
}

/** The header / summary-bar figures. Delegates to computeEstimateSummary. */
export function estimateMoneyCents(
  items: EstimateItemSummaryInput[],
  opts: { projectMarkupPercent: number | null | undefined; taxRate: number | null | undefined; estimateId?: string; gstRule?: "once" | "frozen" },
): EstimateMoneyCents {
  const s = computeEstimateSummary(items, opts);
  const costCents = toCents(s.builderCostTotal);
  const lineMarkupCents = toCents(s.lineItemMarkupAmount);
  const builderMarginCents = toCents(s.globalMarkupAmount);
  const exGstCents = toCents(s.totalExTax);
  const gstCents = toCents(s.taxAmount);
  const gpCents = exGstCents - costCents;
  return {
    costCents,
    lineMarkupCents,
    costPlusMarkupCents: costCents + lineMarkupCents,
    builderMarginPercent: Number(opts.projectMarkupPercent ?? 0),
    builderMarginCents,
    showBuilderMargin: builderMarginCents !== 0,
    exGstCents,
    gstCents,
    totalCents: toCents(s.total),
    gpCents,
    gpPercent: exGstCents === 0 ? 0 : Math.round((gpCents / exGstCents) * 1000) / 10,
    taxRate: Number(opts.taxRate ?? 10),
  };
}

/** Plain-English explainers for the summary bar's info icons. */
export const SUMMARY_STEP_HELP = {
  cost: "What the job costs you: quantity × rate, plus waste, across every line. No markup, no GST.",
  lineMarkup: "Markup set on individual lines, added on top of their cost.",
  builderMargin: "Your builder margin, applied once to cost + line markup.",
  hiddenMargin: "Margin is spread into line rates on client-facing views",
  exGst: "Cost + line markup + builder margin. The contract price before GST.",
  gst: "GST worked out once on the Ex GST total, never added up line by line.",
  total: "Ex GST + GST. What the client pays.",
  gp: "Gross profit: Ex GST minus cost. The % is of the Ex GST total.",
} as const;
