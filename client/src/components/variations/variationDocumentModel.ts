// Shared shape of a client-facing variation document.
//
// The portal page and the PDF used to derive their own labels, grouping and
// per-line GST independently, which is how they drifted: the PDF lowercased
// the grouping key and the portal didn't (so the same line landed under
// "Materials" in one and "Material" in the other), and their status wording
// differed. Both now render from this one model.
//
// Every displayed amount is INC-GST cents, taken from the server-derived
// per-line totals rather than recomputed from qty × unit price — so the rows
// a client reads add up to the Total they're asked to approve, to the cent.

import { type Cents } from "@shared/money";
import { rollVariationMarkup } from "@shared/variationMarkupRollIn";

export const VARIATION_TYPE_LABELS: Record<string, string> = {
  material: "Materials",
  labour: "Labour",
  subcontractor: "Subcontractor",
  fee: "Fee / Overhead",
  equipment: "Equipment",
  allowance: "Allowances",
  other: "Other",
};

/** Grouping key for a line's type. Stored values are capitalised
 *  ("Material"), the label map is lower-cased — normalise once, here. */
export function normaliseVariationType(type: string | null | undefined): string {
  return (type || "other").toLowerCase();
}

export function variationTypeLabel(type: string | null | undefined): string {
  const key = normaliseVariationType(type);
  return VARIATION_TYPE_LABELS[key] ?? (type || "Other");
}

/** Client-facing status presentation. Deliberately worded for the person
 *  receiving the document, not for the builder's internal pipeline. */
export const VARIATION_STATUS_PRESENTATION: Record<
  string,
  { label: string; bg: string; text: string }
> = {
  draft: { label: "Draft", bg: "#e5e7eb", text: "#374151" },
  action: { label: "Action Required", bg: "#fef3c7", text: "#92400e" },
  pending: { label: "Awaiting Approval", bg: "#dbeafe", text: "#1e40af" },
  approved: { label: "Approved", bg: "#d1fae5", text: "#065f46" },
  rejected: { label: "Rejected", bg: "#fee2e2", text: "#991b1b" },
};

export function variationStatusPresentation(status: string | null | undefined) {
  return VARIATION_STATUS_PRESENTATION[status ?? "draft"] ?? VARIATION_STATUS_PRESENTATION.draft;
}

const GST_MULTIPLIER = 0.1;

export interface VariationDocLine {
  id: string;
  name?: string | null;
  description?: string | null;
  costCode?: string | null;
  quantity: number;
  unitType?: string | null;
  /** Builder's buy price per unit, ex GST. Only ever reaches the client when
   *  the document's column config explicitly asks for it. */
  unitCostExCents: Cents;
  unitPriceExCents: Cents;
  /**
   * Client price per unit, INC GST.
   *
   * Derived from the line's own inc-GST total rather than by multiplying the
   * ex-GST unit price by 1.1, for two reasons. It is automatically right for a
   * non-taxable line, which carries no GST at all. And it keeps the column
   * reconciling with Amount: a client who multiplies the unit price by the
   * quantity should land on the line total, and rounding a per-unit figure up
   * first is how you end up a few cents out on the page you are asking them to
   * sign.
   */
  unitPriceIncCents: Cents;
  markupPercent: number | null;
  /** Per-line markup in ex-GST cents: line total minus (cost x quantity). */
  markupAmountExCents: Cents;
  amountExCents: Cents;
  amountIncCents: Cents;
}

export interface VariationDocGroup {
  type: string;
  label: string;
  lines: VariationDocLine[];
  totalIncCents: Cents;
}

export interface VariationDocBill {
  id: string;
  billNumber?: string | null;
  supplierName?: string | null;
  invoiceDate?: string | Date | null;
  totalIncCents: Cents;
}

export interface VariationDocAttachment {
  index: number;
  name: string;
  size?: number | null;
  type?: string | null;
}

export interface VariationDocModel {
  costGroups: VariationDocGroup[];
  /**
   * Every cost line in the order the builder arranged them, ignoring type.
   *
   * What "Trade breakdown: off" is supposed to mean. Both renderers used to
   * walk costGroups and merely hide the headings, which left the lines still
   * clustered Materials-then-Labour-then-Subcontractor — so turning grouping
   * off silently reordered the document rather than flattening it.
   */
  costLines: VariationDocLine[];
  allowanceLines: Array<{ id: string; description: string; amountIncCents: Cents }>;
  bills: VariationDocBill[];
  labourIncCents: Cents;
  /** Value of lines the builder chose not to itemise, shown as one row so the
   *  visible breakdown still reconciles with the Total. */
  notItemisedIncCents: Cents;
  /** Document-level markup in EX-GST cents, as banked by the server. Already
   *  inside subtotalCents; surfaced separately so it can print as its own row.
   *  Read, never recomputed, so the document can't drift from the Total the
   *  client is asked to approve. */
  globalMarkupExCents: Cents;
  /** The same markup INC GST, derived so the visible rows sum to totalCents. */
  globalMarkupIncCents: Cents;
  globalMarkupPercent: number;
  subtotalCents: Cents;
  gstCents: Cents;
  totalCents: Cents;
}

/** A single line's client-facing inc-GST amount. Prefers the stored, server-
 *  derived totalPrice; falls back to qty × unitPrice for unsaved rows in the
 *  builder's live preview. */
function lineIncCents(item: any): Cents {
  // Set only when the markup was rolled into the line: this amount carries the
  // last cent that makes the page add up.
  if (typeof item?.totalIncCents === "number") return item.totalIncCents;
  const exCents =
    typeof item?.totalPrice === "number"
      ? item.totalPrice
      : Math.round((item?.quantity ?? 1) * (item?.unitPrice ?? 0));
  return item?.taxable !== false ? exCents + Math.round(exCents * GST_MULTIPLIER) : exCents;
}

export function buildVariationDocumentModel(input: {
  variation: any;
  items: any[];
  bills?: any[];
  /** Ex-GST cents; on-charged labour is a taxable supply so it is grossed up. */
  labourExCents?: number;
  /** Portal payloads arrive with hidden lines already stripped, so the value
   *  is supplied. Builder-side renders pass all items and let it be derived. */
  notItemisedIncCents?: number;
  /** cost-code id -> "code - title". variation_items.cost_code holds the id
   *  chosen in CostCodeSelect, NOT a label, despite the column comment saying
   *  otherwise — rendering it raw shows the client a UUID. Portal payloads
   *  arrive already resolved, so an unmatched value falls through unchanged
   *  and legacy free-text rows keep working. */
  costCodeLabels?: Record<string, string>;
  /** Inc-GST labour, when the server already rolled the markup in. */
  labourIncCents?: number;
  /** The document's columns. Builder-side renders pass them so a hidden markup
   *  line is rolled into the prices; a portal payload arrives already rolled. */
  columns?: { markupLine?: boolean; bills?: boolean };
}): VariationDocModel {
  const { costCodeLabels, columns } = input;
  let { variation, items = [], bills = [], labourExCents = 0 } = input;
  let givenLabourIncCents = input.labourIncCents;
  let hiddenBillsIncCents = 0;
  if (columns?.markupLine === false && (variation?.globalMarkupAmount ?? 0) !== 0) {
    const rolled = rollVariationMarkup({ variation, items, bills, labourExCents });
    ({ variation, items, bills, labourExCents } = rolled);
    givenLabourIncCents = rolled.labourIncCents;
    // With no markup row to take up the slack, bills the document doesn't list
    // are counted in "not itemised", or the rows wouldn't reach the Total.
    if (columns.bills === false) {
      hiddenBillsIncCents = bills.reduce((sum: number, b: any) => sum + (b.total ?? b.totalAmount ?? 0), 0);
      bills = [];
    }
  }
  const costCodeLabel = (raw: unknown): string | null => {
    if (typeof raw !== "string" || raw === "") return null;
    return costCodeLabels?.[raw] ?? raw;
  };

  const costItems = items.filter((i: any) => i?.itemType !== "allowance");
  const allowanceItems = items.filter((i: any) => i?.itemType === "allowance");
  const visibleCostItems = costItems.filter((i: any) => i?.showInPdf !== false);

  const groupsByType = new Map<string, VariationDocGroup>();
  const costLines: VariationDocLine[] = [];
  for (const item of visibleCostItems) {
    const type = normaliseVariationType(item?.type);
    let group = groupsByType.get(type);
    if (!group) {
      group = { type, label: variationTypeLabel(type), lines: [], totalIncCents: 0 };
      groupsByType.set(type, group);
    }
    const amountIncCents = lineIncCents(item);
    const quantity = item.quantity ?? 1;
    const amountExCents =
      typeof item.totalPrice === "number"
        ? item.totalPrice
        : Math.round(quantity * (item.unitPrice ?? 0));
    // unitCostExTax is DOLLARS (doublePrecision) while everything else here is
    // cents — convert once, at the boundary.
    const unitCostExCents = Math.round((Number(item.unitCostExTax) || 0) * 100);
    const line: VariationDocLine = {
      id: item.id,
      name: item.name,
      description: item.description,
      costCode: costCodeLabel(item.costCode),
      quantity,
      unitType: item.unitType,
      unitCostExCents,
      unitPriceExCents: item.unitPrice ?? 0,
      unitPriceIncCents:
        quantity > 0 ? Math.round(amountIncCents / quantity) : amountIncCents,
      markupPercent: item.markupPercent ?? null,
      markupAmountExCents: amountExCents - Math.round(unitCostExCents * quantity),
      amountExCents,
      amountIncCents,
    };
    // The same object in both shapes, so grouped and ungrouped can never carry
    // different figures for one line.
    group.lines.push(line);
    costLines.push(line);
    group.totalIncCents += amountIncCents;
  }

  const notItemisedIncCents =
    hiddenBillsIncCents +
    (input.notItemisedIncCents ??
      costItems
        .filter((i: any) => i?.showInPdf === false)
        .reduce((sum: number, i: any) => sum + lineIncCents(i), 0));

  const costGroups = Array.from(groupsByType.values());
  const allowanceLines = allowanceItems.map((item: any) => ({
    id: item.id,
    description: item.description,
    amountIncCents: lineIncCents(item),
  }));
  const docBills = bills.map((bill: any) => ({
    id: bill.id,
    billNumber: bill.billNumber,
    supplierName: bill.supplierName ?? null,
    invoiceDate: bill.invoiceDate ?? bill.billDate ?? null,
    totalIncCents: bill.totalAmountCents ?? bill.total ?? bill.totalAmount ?? 0,
  }));
  const labourIncCents = givenLabourIncCents ?? labourExCents + Math.round(labourExCents * GST_MULTIPLIER);
  const totalCents = variation?.totalAmount ?? 0;

  // The global markup shown to the client is INC GST and is DERIVED as the gap
  // between the rows on the page and the Total, rather than grossed up from the
  // banked ex-GST figure.
  //
  // Every row a client reads is inc-GST, and this document promises those rows
  // add up to the Total being approved. The banked markup is ex-GST, and its
  // GST is pro-rata across the taxable and non-taxable parts of the base — so
  // markupEx * 1.1 is simply wrong whenever a variation mixes both, and would
  // leave the page not adding up by exactly that error.
  //
  // Defining it as the remainder makes the arithmetic true by construction.
  const itemisedIncCents =
    costGroups.reduce((sum, g) => sum + g.totalIncCents, 0) +
    allowanceLines.reduce((sum, l) => sum + l.amountIncCents, 0) +
    docBills.reduce((sum, b) => sum + b.totalIncCents, 0) +
    labourIncCents +
    notItemisedIncCents;
  // Gated on the banked ex-GST flag so ordinary rounding noise on a variation
  // with no markup can never surface a phantom row.
  const hasGlobalMarkup = (variation?.globalMarkupAmount ?? 0) !== 0;
  const globalMarkupIncCents = hasGlobalMarkup ? totalCents - itemisedIncCents : 0;

  return {
    costGroups,
    costLines,
    allowanceLines,
    bills: docBills,
    labourIncCents,
    notItemisedIncCents,
    globalMarkupIncCents,
    globalMarkupExCents: variation?.globalMarkupAmount ?? 0,
    globalMarkupPercent: variation?.globalMarkupPercent ?? 0,
    subtotalCents: variation?.subtotal ?? 0,
    gstCents: variation?.gstAmount ?? 0,
    totalCents,
  };
}
