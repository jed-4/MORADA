/**
 * What a proposal's Estimate and Allowances pages say, as plain data.
 *
 * The PDF (client/src/components/proposals/pdf/sections) and the estimate's
 * Client tab (components/estimates/EstimateViews.tsx) both draw from here, so
 * the preview cannot show a line, a price or a total the document would not.
 * They used to be two implementations, and they drifted: the tab invented an
 * "Other items" row out of groups the client was never shown, and left out
 * allowance pricing the document printed.
 *
 * Pure — no React and no PDF — so it is tested with tsx.
 *
 * Two different sets, and keeping them apart is the whole rule:
 *   ROWS honour the eye toggle: a hidden line, or a line in a hidden group,
 *   does not print.
 *   MONEY does not. The estimate is the source of truth for every figure, so
 *   hidden lines stay in their group's subtotal and in the grand total.
 */
import { computeEstimateItemPrice, computeEstimateSummary, gstRuleFor, orderQuantity, round2 } from "./pricing";
import {
  allowanceLineAmounts,
  clientLineAmounts,
  collectHiddenGroupIds,
  lineAppearsOnProposal,
} from "./proposalTotals";
import { computeClientLineValues, type HiddenMarginItemInput } from "./hiddenMargin";
import { centsToDollars } from "./money";
import { groupAssemblyComponents, isAssemblyLine, rollUpAssemblyLine, type AssemblyLineLike } from "./assemblies";
import { plainName } from "./notePreview";
import { compareTreeRows } from "./estimateTree";

export type PricingMode = "lump_sum" | "itemised" | "section_totals";

/** The estimate fields the document reads. */
export interface DocEstimate {
  id?: string;
  status?: string | null;
  legacyGst?: boolean | null;
  taxRate?: number | null;
  projectMarkupPercent?: number | null;
  hideAllowanceMargin?: boolean | null;
  roundRedistributedGroups?: boolean | null;
}

export interface DocGroupInput {
  id: string;
  name: string;
  description?: string | null;
  parentGroupId?: string | null;
  proposalVisible?: boolean | null;
  receivesMargin?: boolean | null;
  order: number;
}

export type DocItemInput = HiddenMarginItemInput &
  AssemblyLineLike & {
    name: string;
    description?: string | null;
    unitType?: string | null;
    shownAs?: string | null;
    proposalVisible?: boolean | null;
  };

export const docMoney = (amount: number) =>
  `$${amount.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const formatQuantity = (qty: number) => qty.toFixed(2).replace(/\.?0+$/, "");

// Spelled out, not "PC" / "PS". The client reading this has no reason to know
// the trade shorthand, and the whole point of the tag is that they can tell an
// allowance from a fixed price at a glance.
const ALLOWANCE_TYPES = new Set(["Prime Cost", "Provisional Sum"]);
export const allowanceKind = (item: { allowance?: string | null }): string | null => {
  const kind = String(item.allowance ?? "None");
  return ALLOWANCE_TYPES.has(kind) ? kind : null;
};

/** A line marked Included or Excluded says so in words instead of a price. */
export const isStatedLine = (item: { shownAs?: string | null }) =>
  item.shownAs === "included" || item.shownAs === "excluded";

// ───────────────────────────── settings ─────────────────────────────

/** The estimate section's switches, after the pricing mode has had its say. */
export function resolveEstimateToggles(
  content: Record<string, unknown>,
  pricingMode: PricingMode,
  showGst: boolean,
): { toggles: Record<string, boolean>; subtotalBasis: "ex" | "inc" | "both"; hideLineItems: boolean } {
  const visibleColumns = Array.isArray(content.visibleColumns) ? (content.visibleColumns as string[]) : undefined;
  const fallbackToggles = (content.columnToggles as Record<string, boolean>) || {
    description: true,
    quantity: false,
    unitCostExTax: false,
    unitCostIncTax: false,
    markup: false,
    amountExTax: false,
    amountIncTax: false,
    showSubtotals: true,
    showZeroLines: false,
    showColumnHeader: true,
    showAllowanceType: true,
    allowancePricing: false,
    descriptionUnderName: true,
    groupDescriptions: true,
  };
  const baseToggles: Record<string, boolean> = visibleColumns
    ? {
        description: visibleColumns.includes("description"),
        quantity: visibleColumns.includes("quantity"),
        unit: visibleColumns.includes("unit"),
        unitCostExTax: visibleColumns.includes("unitCostExTax"),
        unitCostIncTax: visibleColumns.includes("unitCostIncTax"),
        markup: visibleColumns.includes("markup"),
        amountExTax: visibleColumns.includes("amountExTax"),
        amountIncTax: visibleColumns.includes("amountIncTax"),
        showSubtotals: fallbackToggles.showSubtotals !== false,
        showZeroLines: fallbackToggles.showZeroLines === true,
        showColumnHeader: fallbackToggles.showColumnHeader !== false,
        showAllowanceType: fallbackToggles.showAllowanceType !== false,
        allowancePricing: fallbackToggles.allowancePricing === true,
        descriptionUnderName: fallbackToggles.descriptionUnderName !== false,
        groupDescriptions: fallbackToggles.groupDescriptions !== false,
      }
    : fallbackToggles;

  const toggles: Record<string, boolean> = (() => {
    if (pricingMode === "lump_sum") {
      // Lump sum prints a price and nothing that itemises it.
      return {
        description: false,
        quantity: false,
        unit: false,
        unitCostExTax: false,
        unitCostIncTax: false,
        markup: false,
        amountExTax: false,
        amountIncTax: false,
        showSubtotals: false,
        showZeroLines: false,
        showColumnHeader: false,
        showAllowanceType: false,
        allowancePricing: false,
        descriptionUnderName: false,
        groupDescriptions: false,
      };
    }
    const next = { ...baseToggles };
    if (pricingMode === "section_totals") {
      next.description = false;
      next.quantity = false;
      next.unit = false;
      next.unitCostExTax = false;
      next.unitCostIncTax = false;
      next.markup = false;
      next.amountExTax = false;
      next.amountIncTax = false;
      next.allowancePricing = false;
      next.showSubtotals = true;
    }
    if (!showGst) {
      next.unitCostIncTax = false;
      next.amountIncTax = false;
      if (!next.amountExTax && (baseToggles.amountIncTax || pricingMode === "itemised")) {
        next.amountExTax = true;
      }
    }
    return next;
  })();

  /* Which figure a subtotal shows. A deliberate choice, not inferred from the
     amount columns, and GST off forces ex. */
  const subtotalBasis = ((): "ex" | "inc" | "both" => {
    const stored = content.subtotalBasis;
    if (!showGst) return "ex";
    if (stored === "ex" || stored === "inc" || stored === "both") return stored;
    // Legacy rows: keep what the amount-column inference used to produce.
    if (baseToggles.amountExTax && baseToggles.amountIncTax) return "both";
    if (baseToggles.amountExTax) return "ex";
    return "inc";
  })();

  return { toggles, subtotalBasis, hideLineItems: pricingMode === "lump_sum" || pricingMode === "section_totals" };
}

/**
 * The estimate section as printed when no proposal is linked: every line with
 * its description, allowances named and priced, a total on each group.
 */
export const DEFAULT_PREVIEW_CONTENT: Record<string, unknown> = {
  columnToggles: {
    description: true,
    quantity: false,
    unit: false,
    unitCostExTax: false,
    unitCostIncTax: false,
    markup: false,
    amountExTax: false,
    amountIncTax: false,
    showSubtotals: true,
    showZeroLines: false,
    showColumnHeader: true,
    showAllowanceType: true,
    allowancePricing: true,
    descriptionUnderName: true,
    groupDescriptions: true,
  },
};

// ───────────────────────────── estimate ─────────────────────────────

export interface DocColumn<I> {
  key: string;
  label: string;
  width: number;
  align: "left" | "right";
  value: (item: I) => string;
}

export interface DocGroup<I, G> {
  id: string;
  label: string;
  /** The group it came from; null for the ungrouped lines. */
  group: G | null;
  /** Printed total, or undefined when it would add nothing. */
  total?: string;
  rows: I[];
  children: DocGroup<I, G>[];
}

export const UNGROUPED_ID = "__ungrouped__";

export interface EstimateDocModel<I, G> {
  toggles: Record<string, boolean>;
  columns: DocColumn<I>[];
  groups: DocGroup<I, G>[];
  /** "Prime Cost" / "Provisional Sum" beside the name, when that is switched on. */
  badge: (item: I) => string | null;
  /** "Included" / "Excluded", when no amount column is saying it already. */
  status: (item: I) => "Included" | "Excluded" | null;
  /** "40 m2 × $88.00 = $3,520.00" under an allowance's name. */
  allowancePricing: (item: I) => string | null;
  totals: { exTax: number; gst: number; incTax: number; taxRate: number };
}

export function buildEstimateDocument<I extends DocItemInput, G extends DocGroupInput>(args: {
  content: Record<string, unknown>;
  pricingMode: PricingMode;
  showGst: boolean;
  estimate: DocEstimate;
  groups: G[];
  items: I[];
}): EstimateDocModel<I, G> {
  const { content, pricingMode, showGst, estimate, groups, items: allItems } = args;
  const { toggles, subtotalBasis, hideLineItems } = resolveEstimateToggles(content, pricingMode, showGst);

  const hiddenGroupIds = collectHiddenGroupIds(groups);
  const printed = allItems.filter((it) => lineAppearsOnProposal(it, hiddenGroupIds));

  // Every line by group, hidden or not — the basis for subtotals.
  const allItemsByGroup: Record<string, I[]> = {};
  for (const item of allItems) if (item.groupId) (allItemsByGroup[item.groupId] ||= []).push(item);

  const itemsByGroup: Record<string, I[]> = {};
  const ungroupedItems: I[] = [];
  for (const item of printed) {
    if (item.groupId) (itemsByGroup[item.groupId] ||= []).push(item);
    else ungroupedItems.push(item);
  }

  // Only ROOT groups at the top level, each with its sub-groups nested, sorted
  // within their sibling set. Hidden sub-groups are dropped as the tree is
  // built; `allSubgroupsByParent` keeps them, for money only.
  const rootGroups = groups
    .filter((g) => !g.parentGroupId && !hiddenGroupIds.has(g.id))
    .sort((a, b) => a.order - b.order);
  const subgroupsByParent: Record<string, G[]> = {};
  const allSubgroupsByParent: Record<string, G[]> = {};
  for (const g of groups) {
    if (!g.parentGroupId) continue;
    (allSubgroupsByParent[g.parentGroupId] ||= []).push(g);
    if (!hiddenGroupIds.has(g.id)) (subgroupsByParent[g.parentGroupId] ||= []).push(g);
  }
  for (const list of Object.values(subgroupsByParent)) list.sort((a, b) => a.order - b.order);

  /* A group's money: every line under it, at any depth, whether or not it or
     its sub-group prints. */
  const moneyItemsOf = (groupId: string, seen = new Set<string>()): I[] => {
    if (seen.has(groupId)) return []; // guard against legacy corrupt parent cycles
    seen.add(groupId);
    return (allSubgroupsByParent[groupId] || []).reduce(
      (acc, k) => acc.concat(moneyItemsOf(k.id, seen)),
      [...(allItemsByGroup[groupId] || [])],
    );
  };

  /* Line amounts. Priced lines are RECOMPUTED from qty × unit cost × line
     markup, never the stored cache; the builder's margin is a flat percentage
     spread over every line, so the parts still sum to the estimate's total.

     Hidden margin on allowances (shared/hiddenMargin.ts): when the estimate's
     switch is on, margin-hiding lines print at cost + GST — the same figure as
     the Allowances table — and their margin is spread over the other lines. */
  const taxRate = Number(estimate.taxRate ?? 10);
  const gstRule = gstRuleFor(estimate);
  const amountOpts = { projectMarkupPercent: estimate.projectMarkupPercent, taxRate };
  const preMarginIncTax = (item: I) => clientLineAmounts(item, { projectMarkupPercent: 0, taxRate }).incTax;
  const hiddenMargin = computeClientLineValues(allItems, groups, {
    hideAllowanceMargin: estimate.hideAllowanceMargin,
    roundRedistributedGroups: estimate.roundRedistributedGroups,
    projectMarkupPercent: estimate.projectMarkupPercent,
    taxRate,
    estimateId: estimate.id,
    gstRule,
  });
  const lineIncTax = (item: I) => {
    const v = hiddenMargin.active ? hiddenMargin.lines.get(item.id) : undefined;
    return v ? centsToDollars(v.incTaxCents) : clientLineAmounts(item, amountOpts).incTax;
  };
  const lineExTax = (item: I) => {
    const v = hiddenMargin.active ? hiddenMargin.lines.get(item.id) : undefined;
    return v ? centsToDollars(v.exTaxCents) : clientLineAmounts(item, amountOpts).exTax;
  };

  /* Assemblies (shared/assemblies.ts). An assembly line carries no money of its
     own — its components do, and they are usually hidden from the client. So
     what a ROW prints is the components' total, while every SUM keeps using the
     plain per-line figures, where each component counts once. */
  const components = groupAssemblyComponents(allItems);
  const rowAmount = (item: I, perLine: (i: I) => number): number =>
    isAssemblyLine(item)
      ? rollUpAssemblyLine(item.quantity, components.get(item.id) ?? [], perLine).amount
      : perLine(item);
  /** An assembly row's unit cost: its components' builder cost per assembly unit. */
  const assemblyCostRate = (item: I, incTax: boolean): number => {
    const qty = Number(item.quantity) || 0;
    if (qty <= 0) return 0;
    const cost = (components.get(item.id) ?? []).reduce((sum, c) => {
      const p = computeEstimateItemPrice({
        unitCostExTax: c.unitCostExTax ?? 0,
        unitCostIncTax: c.unitCostIncTax,
        quantity: c.quantity ?? 0,
        markupPercent: 0,
        projectMarkupPercent: 0,
        taxRate,
        wastagePercent: c.wastagePercent,
      });
      return sum + (incTax ? p.builderCostIncTax : p.builderCost);
    }, 0);
    return round2(cost / qty);
  };

  /* "Included" and "Excluded" say in words what a figure cannot; "empty" blanks
     the cell for lines quoted elsewhere. The money is unchanged either way. */
  const amountCell = (item: I, value: number): string => {
    switch (item.shownAs ?? "price") {
      case "included": return "Included";
      case "excluded": return "Excluded";
      case "empty": return "";
      default: return docMoney(value);
    }
  };

  const columns: DocColumn<I>[] = [];
  if (toggles.quantity)
    columns.push({ key: "qty", label: "Qty", width: 34, align: "right",
      // The quantity ordered (measured + wastage), so Qty × Unit is the amount.
      value: (i) => formatQuantity(orderQuantity(i.quantity, i.wastagePercent)) });
  if (toggles.unit)
    columns.push({ key: "unit", label: "Unit", width: 32, align: "left", value: (i) => i.unitType || "" });
  if (toggles.unitCostExTax)
    columns.push({ key: "uex", label: "Unit (ex)", width: 56, align: "right",
      value: (i) => docMoney(isAssemblyLine(i) ? assemblyCostRate(i, false) : Number(i.unitCostExTax ?? 0)) });
  if (toggles.unitCostIncTax)
    columns.push({ key: "uinc", label: "Unit (inc)", width: 56, align: "right",
      value: (i) => {
        if (isAssemblyLine(i)) return docMoney(assemblyCostRate(i, true));
        const ex = Number(i.unitCostExTax ?? 0);
        const tax = Math.round(ex * (estimate.taxRate || 10)) / 100;
        return docMoney(Math.round((ex + tax) * 100) / 100);
      } });
  if (toggles.markup)
    columns.push({ key: "mkup", label: "Markup %", width: 38, align: "right",
      value: (i) =>
        isAssemblyLine(i) || (hiddenMargin.active && hiddenMargin.lines.get(i.id)?.hidesMargin)
          ? "" // a hidden-margin line prints at cost: its markup is not the client's business
          : `${i.markupPercent ?? 0}%` });
  if (toggles.amountExTax)
    columns.push({ key: "aex", label: "Amount (ex)", width: 60, align: "right",
      value: (i) => amountCell(i, rowAmount(i, lineExTax)) });
  if (toggles.amountIncTax)
    columns.push({ key: "ainc", label: "Amount (inc)", width: 64, align: "right",
      value: (i) => amountCell(i, rowAmount(i, lineIncTax)) });

  // A line marked Included or Excluded is a statement to the client, and an
  // excluded one is usually $0 — dropping it as an empty row would lose the
  // only place the document says so.
  const visibleItems = (rows: I[]) =>
    rows.filter((i) => toggles.showZeroLines || isStatedLine(i) || rowAmount(i, preMarginIncTax) !== 0);

  const groupTotal = (moneyItems: I[]): string => {
    const inc = docMoney(round2(moneyItems.reduce((sum, i) => sum + lineIncTax(i), 0)));
    const ex = docMoney(round2(moneyItems.reduce((sum, i) => sum + lineExTax(i), 0)));
    return subtotalBasis === "ex" ? ex : subtotalBasis === "both" ? `${ex} ex · ${inc} inc` : inc;
  };

  const printsAmounts = toggles.amountExTax || toggles.amountIncTax;
  const toDocGroup = (group: G): DocGroup<I, G> => {
    const rows = hideLineItems ? [] : visibleItems(itemsByGroup[group.id] || []);
    const children = (subgroupsByParent[group.id] || []).map(toDocGroup);
    /* Without an amount column, any group with money under it shows its total —
       otherwise a one-line group printed its price nowhere. With one, the total
       shows when it adds something: several rows, sub-groups, or cost in lines
       the client cannot see. */
    const moneyItems = moneyItemsOf(group.id);
    const earnsTotal = printsAmounts
      ? rows.length > 1 || children.length > 0 || moneyItems.some((i) => !lineAppearsOnProposal(i, hiddenGroupIds))
      : moneyItems.length > 0;
    return {
      id: group.id,
      label: plainName(group.name),
      group,
      total: toggles.showSubtotals && earnsTotal ? groupTotal(moneyItems) : undefined,
      rows,
      children,
    };
  };

  const docGroups = rootGroups.map(toDocGroup);
  // Lines that are in no group at all. Never a hidden group's lines: those do
  // not print, and their money is in the total below.
  if (ungroupedItems.length > 0 && !hideLineItems) {
    docGroups.push({ id: UNGROUPED_ID, label: "Other items", group: null, rows: visibleItems(ungroupedItems), children: [] });
  }

  /* The estimate's own figure, from the same function over the same lines as
     the header of the estimate page — not a re-sum of rounded lines. */
  const summary = computeEstimateSummary(allItems, {
    projectMarkupPercent: estimate.projectMarkupPercent,
    taxRate,
    estimateId: estimate.id,
    gstRule,
  });

  return {
    toggles,
    columns,
    groups: docGroups,
    badge: (item) => (toggles.showAllowanceType ? allowanceKind(item) : null),
    status: (item) => (printsAmounts || !isStatedLine(item) ? null : item.shownAs === "included" ? "Included" : "Excluded"),
    /* The ALLOWANCE as entered — qty × unit cost, or a fixed-price allowance's
       typed amount — with no line markup and no margin: what the Allowances
       page prints. The margin still sits in the contract price. A line whose
       Shown As is not a price is left alone. */
    allowancePricing: (item) => {
      if (!toggles.allowancePricing || !allowanceKind(item)) return null;
      if ((item.shownAs ?? "price") !== "price") return null;
      const a = allowanceLineAmounts(item, { taxRate });
      if (a.incTax === 0) return null;
      const qty = Number(item.quantity) || 0;
      // Both figures inc GST, or both ex when GST is off, so the arithmetic on
      // the line always works out.
      const amount = docMoney(showGst ? a.incTax : a.exTax);
      // A fixed-price allowance is a lump sum with no rate behind it.
      if (!(qty > 0) || a.unitIncTax === null || a.unitExTax === null) return amount;
      const unit = `${formatQuantity(qty)}${item.unitType ? ` ${item.unitType}` : ""}`;
      return `${unit} × ${docMoney(showGst ? a.unitIncTax : a.unitExTax)} = ${amount}`;
    },
    totals: {
      exTax: summary.totalExTax,
      gst: round2(summary.total - summary.totalExTax),
      incTax: summary.total,
      taxRate,
    },
  };
}

// ───────────────────────────── allowances ─────────────────────────────

export interface AllowanceRow {
  name: string;
  amountCents?: number | null;
  amountExCents?: number | null;
  /**
   * The line's DESCRIPTION, labelled "Description" in the builder. The field
   * keeps the name `notes` because legacy hand-typed rows and saved column
   * toggles use that key. `estimate_items.notes` is a DIFFERENT, private field
   * and is deliberately not printed in any client-facing document.
   */
  notes?: string | null;
  /** "Prime Cost" / "Provisional Sum" when the row came from the estimate. */
  kind?: string | null;
  quantity?: number | null;
  unit?: string | null;
  unitExCents?: number | null;
  unitIncCents?: number | null;
}

/**
 * Lines in the order the document prints the estimate: group by group down the
 * tree (a group's own lines, then its sub-groups), lines in no group last, and
 * an assembly's parts under their assembly.
 *
 * The API's `order` is a line's rank inside its own group, so a list sorted by
 * it alone reads first-of-every-group, then second-of-every-group. Every
 * schedule of lines that is not already grouped goes through this — the PDF's
 * Allowances page and the estimate's Client tab — so one estimate has one order.
 */
export function inDocumentOrder<
  I extends { id: string; groupId?: string | null; parentItemId?: string | null; position?: string | null; order?: number | null },
>(items: I[], groups: DocGroupInput[]): I[] {
  type G = DocGroupInput & { position?: string | null };
  const known = new Set(groups.map((g) => g.id));
  const groupsByParent = new Map<string, G[]>();
  for (const g of groups as G[]) {
    // A group whose parent is gone prints nowhere else, so treat it as a root.
    const key = g.parentGroupId && known.has(g.parentGroupId) ? g.parentGroupId : "";
    groupsByParent.set(key, [...(groupsByParent.get(key) ?? []), g]);
  }
  const groupRank = new Map<string, number>();
  const walk = (parent: string) => {
    for (const g of (groupsByParent.get(parent) ?? []).sort(compareTreeRows)) {
      if (groupRank.has(g.id)) continue; // a corrupt parent loop
      groupRank.set(g.id, groupRank.size);
      walk(g.id);
    }
  };
  walk("");

  const byId = new Map(items.map((i) => [i.id, i]));
  const parentOf = (i: I) => (i.parentItemId ? byId.get(i.parentItemId) : undefined);
  const rankOf = (i: I) => (i.groupId ? groupRank.get(i.groupId) : undefined) ?? Number.MAX_SAFE_INTEGER;
  return [...items].sort((a, b) => {
    const pa = parentOf(a);
    const pb = parentOf(b);
    const ta = pa ?? a;
    const tb = pb ?? b;
    if (ta.id !== tb.id) return rankOf(ta) - rankOf(tb) || compareTreeRows(ta, tb);
    if (!pa !== !pb) return pa ? 1 : -1; // the assembly line before its parts
    return compareTreeRows(a, b);
  });
}

/** Which columns the schedule prints. Mirrors the estimate's toggles. */
export const DEFAULT_ALLOWANCE_COLUMNS = {
  allowanceType: true,
  quantity: true,
  unit: true,
  unitCostExTax: true,
  unitCostIncTax: true,
  amountExTax: false,
  amountIncTax: false,
  notes: true,
};
export type AllowanceColumns = typeof DEFAULT_ALLOWANCE_COLUMNS;

/** The schedule as shown with no proposal linked: the figures inc GST. */
export const DEFAULT_PREVIEW_ALLOWANCES: Record<string, unknown> = {
  columnToggles: { ...DEFAULT_ALLOWANCE_COLUMNS, unitCostExTax: false, amountIncTax: true },
};

interface TypedAllowance {
  sectionId?: string | null;
  order: number;
  name: string;
  description?: string | null;
  totalPrice?: number | null;
  quantity?: number | null;
  unitType?: string | null;
  unitPrice?: number | null;
}

/**
 * The Allowances page: rows typed into the section win (a deliberate override),
 * then the estimate's Prime Cost and Provisional Sum lines, then legacy rows.
 *
 * A line hidden from the proposal does not print, but it still counts toward
 * the total, like every other hidden line's money.
 */
export function buildAllowancesDocument(args: {
  content: Record<string, unknown>;
  sectionId?: string;
  typed?: TypedAllowance[];
  estimateData?: { estimate: DocEstimate; groups: DocGroupInput[]; items: DocItemInput[] };
}): { rows: AllowanceRow[]; totalCents: number; columns: AllowanceColumns } {
  const { content, sectionId, typed = [], estimateData } = args;
  const columns: AllowanceColumns = {
    ...DEFAULT_ALLOWANCE_COLUMNS,
    ...((content.columnToggles as Partial<AllowanceColumns> | undefined) ?? {}),
  };

  const typedRows: AllowanceRow[] = typed
    .filter((it) => it.sectionId === sectionId)
    .sort((a, b) => a.order - b.order)
    .map((it) => ({
      name: it.name,
      amountCents: typeof it.totalPrice === "number" ? it.totalPrice : null,
      notes: it.description ?? null,
      quantity: typeof it.quantity === "number" ? it.quantity : null,
      unit: it.unitType ?? null,
      // proposal_items stores the client price; GST is the document's rate.
      unitIncCents: typeof it.unitPrice === "number" ? it.unitPrice : null,
      unitExCents: null,
    }));

  const cents = (dollars: number) => Math.round(dollars * 100);
  const opts = { taxRate: estimateData?.estimate?.taxRate };
  const allowanceLines = inDocumentOrder(estimateData?.items ?? [], estimateData?.groups ?? [])
    .filter((it) => allowanceKind(it));
  const hidden = collectHiddenGroupIds(estimateData?.groups ?? []);
  const estimateRows: AllowanceRow[] = allowanceLines
    .filter((it) => lineAppearsOnProposal(it, hidden))
    .map((it) => {
      const a = allowanceLineAmounts(it, opts);
      return {
        name: it.name || "Untitled",
        amountCents: cents(a.incTax),
        amountExCents: cents(a.exTax),
        notes: it.description ?? null,
        kind: allowanceKind(it),
        quantity: Number(it.quantity) || null,
        unit: it.unitType || null,
        // A fixed-price allowance has no unit cost; its amount is the figure.
        unitExCents: a.unitExTax === null ? null : cents(a.unitExTax),
        unitIncCents: a.unitIncTax === null ? null : cents(a.unitIncTax),
      };
    });

  if (typedRows.length === 0 && estimateRows.length > 0) {
    return {
      rows: estimateRows,
      totalCents: allowanceLines.reduce((sum, it) => sum + cents(allowanceLineAmounts(it, opts).incTax), 0),
      columns,
    };
  }
  const rows = typedRows.length > 0
    ? typedRows
    : Array.isArray(content.allowances) ? (content.allowances as AllowanceRow[]) : [];
  return {
    rows,
    totalCents: rows.reduce((sum, r) => sum + (typeof r.amountCents === "number" ? r.amountCents : 0), 0),
    columns,
  };
}

// ───────────────────────── which proposal to mirror ─────────────────────────

export interface MirrorProposal {
  id: string;
  proposalNumber?: string | null;
  estimateId?: string | null;
  status?: string | null;
  isArchived?: boolean | null;
  version?: number | null;
  updatedAt?: string | Date | null;
  sentDate?: string | Date | null;
  subtotal?: number | null;
  gstAmount?: number | null;
  totalAmount?: number | null;
}

/** In front of the client first, then being written, then finished with. */
const MIRROR_RANK: Record<string, number> = { sent: 0, viewed: 0, accepted: 0, ready: 1, draft: 1, expired: 2, rejected: 2 };

/** The live proposals quoting THIS estimate, the one to mirror by default first. */
export function proposalsForEstimate<P extends MirrorProposal>(proposals: P[] | null | undefined, estimateId: string | null | undefined): P[] {
  const time = (d: string | Date | null | undefined) => (d ? new Date(d).getTime() || 0 : 0);
  return (proposals ?? [])
    .filter((p) => !!estimateId && p.estimateId === estimateId && !p.isArchived && (p.status ?? "draft") in MIRROR_RANK)
    .sort(
      (a, b) =>
        MIRROR_RANK[a.status ?? "draft"] - MIRROR_RANK[b.status ?? "draft"] ||
        time(b.sentDate) - time(a.sentDate) ||
        (b.version ?? 1) - (a.version ?? 1) ||
        time(b.updatedAt) - time(a.updatedAt),
    );
}

/**
 * The totals the Client tab prints beside a linked proposal.
 *
 * Both price the job with computeEstimateSummary, so for a draft they are equal
 * by construction. A proposal that has gone out keeps the figures it went out
 * with, and the rule for rounding GST has changed since some were sent: the
 * same estimate, the same ex-GST price, GST a few cents apart. The client holds
 * the document, so its GST is the one to show. Any other difference means the
 * estimate has moved on, and `sentTotal` says what was sent instead.
 */
export function mirrorTotals(
  live: { exTax: number; gst: number; incTax: number; taxRate: number },
  proposal: MirrorProposal | null | undefined,
  lineCount: number,
): { exTax: number; gst: number; incTax: number; taxRate: number; sentTotal: number | null } {
  const isOut = !!proposal && !["draft", "ready"].includes(proposal.status ?? "draft");
  const sentInc = Number(proposal?.totalAmount) || 0;
  const liveInc = Math.round(live.incTax * 100);
  if (!isOut || sentInc <= 0 || sentInc === liveInc) return { ...live, sentTotal: null };
  const sentEx = Number(proposal?.subtotal) || 0;
  const roundingOnly = sentEx === Math.round(live.exTax * 100) && Math.abs(sentInc - liveInc) <= Math.max(1, lineCount);
  if (!roundingOnly) return { ...live, sentTotal: sentInc / 100 };
  return { ...live, gst: (sentInc - sentEx) / 100, incTax: sentInc / 100, sentTotal: null };
}
