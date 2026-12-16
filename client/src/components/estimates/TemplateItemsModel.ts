/**
 * Estimate items template ⇄ the live Pricing sheet (round 9, Figma 5c).
 *
 * The template editor draws the estimate page's own sheet — EstimateGroupCard
 * (floating), the shared row cells, AddLineRow resting, EstimateLinePanel and
 * EstimateSummaryBar. Those speak estimate_items: dollars as doubles, groups by
 * id. A template keeps its lines in one jsonb blob: CENTS, groups by NAME. This
 * module is the only place the two meet, and it is pure (no React), so the
 * round trip and the totals are tested with `npx tsx`.
 *
 * Money: never hand-rolled. Unit cost crosses the boundary through
 * shared/money.ts (dollarsToCents / centsToDollars); every total comes from
 * shared/estimateMoney.ts, which delegates to shared/pricing.ts — the same
 * functions the estimate page reads its figures from.
 */
import type { EstimateGroup, EstimateItem } from "@shared/schema";
import { centsToDollars, dollarsToCents } from "@shared/money";
import { estimateMoneyCents, groupRollupCents, showZeroMarkupHint, type EstimateMoneyCents } from "@shared/estimateMoney";
import { ESTIMATE_DEFAULT_COLUMNS } from "./estimateColumnModel";
import type { ColumnConfig } from "./estimateGridRow";
import type { AddLineFields } from "./AddLineRow";
import { UNGROUPED, templateGroupOrder, templateGroupParents } from "./templateGroupTree";
import type { TemplateAssemblyFields } from "./templateAssemblies";

// ─── The template's own row shape ────────────────────────────────────────────
// `isGroup` rows have been part of this array's contract from the start — the
// apply-to-estimate path already filters them out.

export interface TemplateItem extends TemplateAssemblyFields {
  id: string;
  groupName?: string;
  name: string;
  description?: string;
  costCodeId?: string;
  costCodeTitle?: string;
  unit?: string;
  quantity?: number;
  /**
   * The quantity as an expression over take-off items BY NAME —
   * `{Wall tiles} * 1.1`. Loading the template into an estimate swaps each
   * name for that project's item of the same name.
   */
  quantityFormula?: string | null;
  /** CENTS (x100) — not dollars like estimate_items. */
  unitPrice?: number;
  /** The catalogue item this line's cost came from. */
  priceListItemId?: string | null;
  markup?: number;
  /** "None" | "Prime Cost" | "Provisional Sum" */
  allowance?: string;
  wastagePercent?: number;
  /** "Material" | "Labour" | "Subcontractor" | "Equipment" | "Other" */
  type?: string;
  sortOrder: number;
  isGroup: boolean;
  parentGroupName?: string;
  /** Group rows only. */
  isCollapsed?: boolean;
  /** Pre-set proposal visibility; missing = visible. */
  proposalVisible?: boolean;
  shownAs?: string;
}

/** A template has no tax of its own; it is priced at the standard 10% GST. */
export const TEMPLATE_TAX_RATE = 10;

/** The types a template line can carry (what the grid's Type cell offers). */
export const TEMPLATE_LINE_TYPE_OPTIONS = [
  { value: "Material", label: "Material" },
  { value: "Labour", label: "Labour" },
  { value: "Subcontractor", label: "Subcontractor" },
  { value: "Equipment", label: "Equipment" },
  { value: "Other", label: "Other" },
];

/**
 * The rows as the page draws them: every row has an id, a sortOrder and the
 * defaults older blobs never wrote. The same normaliser feeds the screen and
 * every write, so a write never starts from a different list than you see.
 */
export function normaliseTemplateItems(raw: unknown): TemplateItem[] {
  const rows = Array.isArray(raw) ? (raw as TemplateItem[]) : [];
  return rows.map((item, idx) => ({
    ...item,
    id: item.id || `fallback-${idx}-${item.sortOrder ?? idx}`,
    sortOrder: item.sortOrder ?? idx,
    allowance: item.allowance || "None",
    wastagePercent: item.wastagePercent ?? 0,
    type: item.type || "Material",
  }));
}

// ─── Lines ───────────────────────────────────────────────────────────────────

/** A template line as the shared cells / panel / money helpers read it. */
export function templateLineToEstimateItem(t: TemplateItem): EstimateItem {
  return {
    id: t.id,
    name: t.name || "",
    description: t.description || "",
    costCode: t.costCodeId || "",
    unitType: t.unit || "",
    quantity: t.quantity ?? 0,
    quantityFormula: t.quantityFormula ?? null,
    unitCostExTax: centsToDollars(t.unitPrice ?? 0),
    markupPercent: t.markup ?? 0,
    allowance: t.allowance || "None",
    wastagePercent: t.wastagePercent ?? 0,
    type: t.type || "Material",
    groupId: t.groupName || UNGROUPED,
    // No per-line workflow state on a template. Proposal visibility and Shown
    // As are pre-set here, so they round-trip.
    status: "",
    shownAs: t.shownAs || "price",
    proposalVisible: t.proposalVisible ?? true,
    notes: "",
    // Templates hold one kind of sub-line: an assembly's components.
    parentItemId: t.parentItemId ?? null,
    isSelection: false,
    priceListItemId: t.priceListItemId ?? null,
    assemblyId: t.assemblyId ?? null,
    assemblyVersion: t.assemblyVersion ?? null,
    assemblyComponentId: t.assemblyComponentId ?? null,
    assemblyQtyMode: t.assemblyQtyMode ?? null,
    assemblyQtyFactor: t.assemblyQtyFactor ?? null,
    assemblyQtyFormula: t.assemblyQtyFormula ?? null,
    assemblyQtyOverridden: t.assemblyQtyOverridden ?? false,
    assemblyQtyLabel: t.assemblyQtyLabel ?? null,
    assemblyInputs: t.assemblyInputs ?? null,
  } as unknown as EstimateItem;
}

/**
 * The line as the side panel takes it. Same as the grid's, except Ungrouped is
 * `null` (the panel's "Ungrouped" choice) rather than the template's bucket key.
 */
export function templateLineToPanelLine(t: TemplateItem) {
  const e = templateLineToEstimateItem(t) as any;
  return { ...e, groupId: t.groupName && t.groupName !== UNGROUPED ? t.groupName : null };
}

/**
 * A new, blank template line in `groupName`. One factory for Add Item, the
 * group menu and the "+ Add line" row. Starts on the group's default cost code.
 */
export function newTemplateLine(items: TemplateItem[], groupName: string): TemplateItem {
  const groupRow = items.find((i) => i.isGroup && (i.name || UNGROUPED) === groupName);
  return {
    id: crypto.randomUUID(),
    name: "",
    groupName: groupName === UNGROUPED ? undefined : groupName,
    costCodeId: groupRow?.costCodeId,
    costCodeTitle: groupRow?.costCodeTitle,
    quantity: 1,
    unitPrice: 0,
    markup: 0,
    proposalVisible: false,
    shownAs: "price",
    wastagePercent: 0,
    allowance: "None",
    type: "Material",
    sortOrder: items.length,
    isGroup: false,
  } as TemplateItem;
}

/**
 * The line the "+ Add line" row typed (name · qty · unit · rate, or a
 * price-list pick). AddLineRow hands back estimate terms — rate in DOLLARS —
 * so the rate crosses to cents here, through shared/money.ts.
 */
export function templateLineFromAddRow(
  items: TemplateItem[],
  groupName: string,
  fields: AddLineFields,
  costCodes: Array<{ id: string; code: string; title: string }>,
): TemplateItem {
  const line = newTemplateLine(items, groupName);
  const cc = fields.costCode ? costCodes.find((c) => c.id === fields.costCode) : undefined;
  return {
    ...line,
    name: fields.name,
    quantity: fields.quantity,
    unit: fields.unit || undefined,
    unitPrice: dollarsToCents(fields.unitCostExTax),
    ...(fields.priceListItemId ? { priceListItemId: fields.priceListItemId } : {}),
    ...(cc ? { costCodeId: cc.id, costCodeTitle: `${cc.code} - ${cc.title}` } : {}),
  };
}

// ─── Groups ──────────────────────────────────────────────────────────────────

/**
 * The template's groups as EstimateGroupCard takes them. A group's identity is
 * its NAME (lines link to it by `groupName`), so the name is the id. Group
 * rows come first (they carry the author's order), then any group that only
 * exists as a name on a line — every template written before groups were rows.
 */
export function templateGroups(items: TemplateItem[]): EstimateGroup[] {
  const byName = new Map<string, TemplateItem>();
  items.filter((i) => i.isGroup).forEach((g) => byName.set(g.name || UNGROUPED, g));
  const order = templateGroupOrder(items);
  const parents = templateGroupParents(items);
  return order.map((name, idx) => ({
    id: name,
    parentGroupId: parents.get(name) ?? null,
    order: idx,
    name: name === UNGROUPED ? "General" : name,
    description: byName.get(name)?.description || null,
    isCollapsed: byName.get(name)?.isCollapsed ?? false,
    // A group row's costCodeId is the group's DEFAULT for new lines.
    defaultCostCode: byName.get(name)?.costCodeId || null,
  }) as unknown as EstimateGroup);
}

/** Lines (not group rows), as estimate items, in the template's order. */
export function templateEstimateLines(items: TemplateItem[]): EstimateItem[] {
  return items
    .filter((i) => !i.isGroup)
    .slice()
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map(templateLineToEstimateItem);
}

export interface TemplateGroupTotals {
  builderCostExTax: number;
  builderCostIncTax: number;
  clientAmountExTax: number;
  clientTax: number;
  clientAmountIncTax: number;
  allPricedLinesZeroMarkup: boolean;
  lineCount: number;
}

/**
 * Every group's figures, rolled up through every level, from groupRollupCents —
 * the one selector the estimate page's group header and Amount cell read. An
 * assembly's components count toward their group (their assembly line is $0).
 */
export function templateGroupTotals(lines: EstimateItem[], groups: EstimateGroup[]): Record<string, TemplateGroupTotals> {
  const rollup = groupRollupCents(lines as any, groups as any, TEMPLATE_TAX_RATE);
  const out: Record<string, TemplateGroupTotals> = {};
  for (const g of groups) {
    const t = rollup.get(g.id);
    out[g.id] = {
      builderCostExTax: centsToDollars(t?.costCents ?? 0),
      builderCostIncTax: centsToDollars(t?.costIncGstCents ?? 0),
      clientAmountExTax: centsToDollars(t?.amountCents ?? 0),
      clientTax: centsToDollars((t?.amountIncGstCents ?? 0) - (t?.amountCents ?? 0)),
      clientAmountIncTax: centsToDollars(t?.amountIncGstCents ?? 0),
      // A template has no builder margin: that is the estimate's.
      allPricedLinesZeroMarkup: showZeroMarkupHint(t, 0),
      lineCount: t?.lineCount ?? 0,
    };
  }
  return out;
}

/**
 * The summary bar's figures. A template carries no builder margin (that is set
 * on the estimate it becomes), so the bar reads Cost + Line markup = Subtotal
 * ex GST + GST = Total — the same computeEstimateSummary path as the estimate.
 */
export function templateMoney(lines: EstimateItem[]): EstimateMoneyCents {
  return estimateMoneyCents(lines as any, { projectMarkupPercent: 0, taxRate: TEMPLATE_TAX_RATE });
}

// ─── Columns ─────────────────────────────────────────────────────────────────

/**
 * The live Pricing sheet's columns (Item, Qty, Unit, Rate, Waste, Markup,
 * Allow., Amount; the rest a tick away), minus the ones a template has no use
 * for: no per-line workflow (Status), no notes thread (Notes), no hidden
 * margin, no outline numbers.
 */
const TEMPLATE_ONLY_HIDDEN = new Set(["status", "notes", "redistributedMargin", "outline"]);
export const TEMPLATE_ITEMS_DEFAULT_COLUMNS: ColumnConfig[] = ESTIMATE_DEFAULT_COLUMNS.filter(
  (c) => !TEMPLATE_ONLY_HIDDEN.has(c.id),
);

// ─── Search ──────────────────────────────────────────────────────────────────

/** Does a line match the toolbar's "Search items"? Name, description, cost code, unit. */
export function templateLineMatches(t: TemplateItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const plain = (s?: string | null) => (s ?? "").replace(/<[^>]*>/g, " ").toLowerCase();
  return [t.name, t.description, t.costCodeTitle, t.unit].some((s) => plain(s).includes(q));
}

/**
 * Groups to draw while searching: those holding a matching line, plus their
 * ancestors so a match deep in a subgroup keeps its path. Null = not searching.
 */
export function groupsWithMatches(items: TemplateItem[], query: string): Set<string> | null {
  if (!query.trim()) return null;
  const parents = templateGroupParents(items);
  const keep = new Set<string>();
  for (const i of items) {
    if (i.isGroup || !templateLineMatches(i, query)) continue;
    let g: string | null = i.groupName || UNGROUPED;
    const seen = new Set<string>();
    while (g && !seen.has(g)) { seen.add(g); keep.add(g); g = parents.get(g) ?? null; }
  }
  return keep;
}

/** "3 groups · 24 lines" counts for the meta line. */
export function templateCounts(items: TemplateItem[]) {
  const groupCount = templateGroupOrder(items).filter((n) => n !== UNGROUPED).length;
  const lineCount = items.filter((i) => !i.isGroup && !i.parentItemId).length;
  return { groupCount, lineCount };
}
