/**
 * The column list for an estimate grid, and the pure helpers around it.
 * No React here, so it can be tested with `npx tsx`. The picker and resize
 * hook live in estimateColumns.tsx, which re-exports all of this.
 */
import type { ColumnConfig } from "./estimateGridRow";

/**
 * The column list before revamp round 2 — what the estimate grid showed by
 * default until 12-15, and what the template page still starts from.
 */
export const LEGACY_ESTIMATE_COLUMNS: ColumnConfig[] = [
  // Item leads. The leftmost column is the most valuable space on the row and
  // it was holding a cost code that is often blank; the thing that identifies
  // the line belongs there.
  // Outline number (1 / 1.2 / 1.2.1) for groups — off by default, ticked
  // under Columns and saved per user (revamp PR 2).
  { id: "outline", label: "#", visible: false, widthPx: 52 },
  { id: "item", label: "Item", visible: true, widthPx: 200 },
  { id: "costCode", label: "Cost Code", visible: true, widthPx: 90 },
  { id: "type", label: "Type", visible: true, widthPx: 80 },
  { id: "description", label: "Description", visible: true, widthPx: 160 },
  { id: "status", label: "Status", visible: true, widthPx: 85 },
  { id: "proposalVisible", label: "Proposal", visible: true, widthPx: 56 },
  { id: "shownAs", label: "Shown As", visible: true, widthPx: 85 },
  { id: "allowance", label: "Allowance", visible: true, widthPx: 70 },
  { id: "quantity", label: "Qty", visible: true, widthPx: 60 },
  { id: "wastage", label: "Waste", visible: true, widthPx: 55 },
  { id: "unitType", label: "Unit", visible: true, widthPx: 55 },
  { id: "unitCostExTax", label: "Unit Cost ex", visible: true, widthPx: 90 },
  { id: "unitCostIncTax", label: "Unit Cost inc", visible: false, widthPx: 85 },
  { id: "builderCost", label: "Builder Cost", visible: false, widthPx: 100 },
  { id: "builderCostIncTax", label: "Builder Inc", visible: false, widthPx: 95 },
  { id: "markup", label: "Markup", visible: true, widthPx: 65 },
  { id: "markupDollarAmount", label: "Markup $", visible: false, widthPx: 90 },
  { id: "clientPriceExTax", label: "Amount", visible: true, widthPx: 90 },
  { id: "clientTax", label: "Tax", visible: false, widthPx: 70 },
  { id: "clientPriceIncTax", label: "Amount Inc", visible: true, widthPx: 95 },
  // Hidden margin on allowances (shared/hiddenMargin.ts): what the client-facing
  // split moved onto (+) or off (−) this line, inc GST, margin included. Off by
  // default — it only means something on an estimate with the switch on.
  { id: "redistributedMargin", label: "Redistributed", visible: false, widthPx: 105 },
  { id: "notes", label: "Notes", visible: true, widthPx: 60 },
];

/**
 * The estimate page's default columns (revamp round 2 §7, frame 168-2812):
 * Item, Qty, Unit, Rate, Waste, Markup, Allow., Amount. Everything else is a
 * tick away under Columns. Only a user with NO saved layout gets this; a
 * saved layout keeps its own choice (mergeSavedColumns).
 */
export const ESTIMATE_DEFAULT_COLUMNS: ColumnConfig[] = [
  { id: "outline", label: "Outline numbers (1.1.1)", visible: false, widthPx: 52 },
  { id: "item", label: "Item", visible: true, widthPx: 320 },
  { id: "quantity", label: "Qty", visible: true, widthPx: 72 },
  { id: "unitType", label: "Unit", visible: true, widthPx: 60 },
  { id: "unitCostExTax", label: "Rate", visible: true, widthPx: 104 },
  { id: "wastage", label: "Waste", visible: true, widthPx: 64 },
  { id: "markup", label: "Markup", visible: true, widthPx: 72 },
  { id: "allowance", label: "Allow.", visible: true, widthPx: 84 },
  { id: "clientPriceExTax", label: "Amount", visible: true, widthPx: 124 },
  // Off by default — Columns menu.
  { id: "costCode", label: "Cost code", visible: false, widthPx: 120 },
  { id: "type", label: "Type", visible: false, widthPx: 80 },
  { id: "description", label: "Description", visible: false, widthPx: 160 },
  { id: "status", label: "Status", visible: false, widthPx: 85 },
  { id: "proposalVisible", label: "Proposal", visible: false, widthPx: 56 },
  { id: "shownAs", label: "Shown as", visible: false, widthPx: 85 },
  { id: "unitCostIncTax", label: "Rate inc GST", visible: false, widthPx: 104 },
  { id: "builderCost", label: "Builder cost", visible: false, widthPx: 112 },
  { id: "builderCostIncTax", label: "Builder inc", visible: false, widthPx: 112 },
  { id: "markupDollarAmount", label: "Markup $", visible: false, widthPx: 100 },
  { id: "clientTax", label: "Tax", visible: false, widthPx: 90 },
  { id: "clientPriceIncTax", label: "Amount inc", visible: false, widthPx: 124 },
  // Hidden margin on allowances (shared/hiddenMargin.ts): what the client-facing
  // split moved onto (+) or off (−) this line, inc GST, margin included.
  { id: "redistributedMargin", label: "Redistributed", visible: false, widthPx: 112 },
  { id: "notes", label: "Notes", visible: false, widthPx: 60 },
];

/** The eight the Columns menu lists first; Item and Amount can't be hidden. */
export const CORE_COLUMN_IDS = ["item", "quantity", "unitType", "unitCostExTax", "wastage", "markup", "allowance", "clientPriceExTax"] as const;
export const ALWAYS_VISIBLE_COLUMN_IDS = new Set<string>(["item", "clientPriceExTax"]);

/**
 * A template has no per-line workflow (Status) and no per-line notes thread
 * (Notes); every other column is the estimate's, in the estimate's order.
 */
const ESTIMATE_ONLY_COLUMNS = new Set(["status", "notes", "redistributedMargin", "outline"]);
export const TEMPLATE_DEFAULT_COLUMNS: ColumnConfig[] = LEGACY_ESTIMATE_COLUMNS.filter(
  (c) => !ESTIMATE_ONLY_COLUMNS.has(c.id),
);

/**
 * Lay a saved column list over the defaults.
 *
 * A saved list is a snapshot of the columns that existed when it was saved.
 * Taken as-is, a column added later never appears and its toggle seems dead.
 * So: saved columns keep their order, width and visibility; columns the save
 * doesn't know are appended with their defaults; columns that no longer exist
 * are dropped.
 */
const LEADING_COLUMNS = new Set(["outline"]);

/**
 * Icon-only columns (round 5 §13) keep one width whatever was saved: the
 * Proposal eye is 56px, its header an eye icon, header and cells centred.
 */
export const FIXED_WIDTH_COLUMNS: Record<string, number> = { proposalVisible: 56 };
export const ICON_HEADER_COLUMNS = new Set(["proposalVisible"]);

export function mergeSavedColumns(saved: unknown, defaults: ColumnConfig[]): ColumnConfig[] {
  if (!Array.isArray(saved)) return defaults.map((c) => ({ ...c }));
  const byId = new Map(defaults.map((c) => [c.id, c]));
  const out: ColumnConfig[] = [];
  const seen = new Set<string>();
  for (const s of saved as Partial<ColumnConfig>[]) {
    const def = s && typeof s.id === "string" ? byId.get(s.id) : undefined;
    if (!def || seen.has(def.id)) continue;
    seen.add(def.id);
    out.push({
      ...def,
      visible: typeof s.visible === "boolean" ? s.visible : def.visible,
      widthPx: FIXED_WIDTH_COLUMNS[def.id] ?? (typeof s.widthPx === "number" && s.widthPx > 0 ? s.widthPx : def.widthPx),
    });
  }
  for (const def of defaults) {
    if (seen.has(def.id)) continue;
    // The outline number belongs at the front even for a save that predates it.
    if (LEADING_COLUMNS.has(def.id)) out.unshift({ ...def });
    else out.push({ ...def });
  }
  return out;
}

/** The grid template and table width every row and the heading share. */
export function gridLayout(columns: ColumnConfig[]) {
  const visibleCols = columns.filter((c) => c.visible);
  return {
    visibleCols,
    gridTemplate: `40px ${visibleCols.map((c) => `${c.widthPx}px`).join(" ")} 80px`,
    tableWidth: visibleCols.reduce((sum, c) => sum + c.widthPx, 0) + 40 + 80,
  };
}


/** Money columns never go narrower than this — a $1M+ figure must fit. */
export const MONEY_MIN_WIDTH = 112;
const MONEY_COLUMNS = new Set([
  "unitCostExTax", "unitCostIncTax", "builderCost", "builderCostIncTax",
  "markupDollarAmount", "clientPriceExTax", "clientTax", "clientPriceIncTax", "redistributedMargin",
]);

/**
 * The estimate page's floating-card layout (round 2 §2): Item stretches to
 * fill the width (never below its set width), money columns never go below
 * MONEY_MIN_WIDTH, and a 40px actions lane. `tableWidth` is the minimum —
 * below it the header and cards scroll sideways together.
 */
export function floatingGridLayout(columns: ColumnConfig[]) {
  const visibleCols = columns
    .filter((c) => c.visible || ALWAYS_VISIBLE_COLUMN_IDS.has(c.id))
    .map((c) => (MONEY_COLUMNS.has(c.id) && c.widthPx < MONEY_MIN_WIDTH ? { ...c, widthPx: MONEY_MIN_WIDTH } : c));
  const track = (c: ColumnConfig) => (c.id === "item" ? `minmax(${c.widthPx}px, 1fr)` : `${c.widthPx}px`);
  return {
    visibleCols,
    gridTemplate: `40px ${visibleCols.map(track).join(" ")} 40px`,
    tableWidth: visibleCols.reduce((sum, c) => sum + c.widthPx, 0) + 40 + 40,
  };
}
