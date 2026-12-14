/**
 * Estimates revamp round 2: group counts, the amount cell, the summary bar
 * (order, separators, margin hidden at 0, chip rule, 0% default), default
 * columns + persistence, and the retired centre edit modal (every entry point
 * opens the side panel). Run with:
 *   npx tsx client/src/components/estimates/__tests__/estimates-r2.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { groupCountLabel, groupOptionTree, panelSaveLabel } from "../panelModel";
import { showZeroMarkupChip, summaryTerms } from "../summaryBarModel";
import {
  ALWAYS_VISIBLE_COLUMN_IDS,
  ESTIMATE_DEFAULT_COLUMNS,
  MONEY_MIN_WIDTH,
  floatingGridLayout,
  mergeSavedColumns,
} from "../estimateColumnModel";
import type { EstimateMoneyCents } from "@shared/estimateMoney";
import { formatCents } from "@shared/money";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ── §3 group counts ───────────────────────────────────────────────────────

test("count: direct items and direct subgroups, singular/plural", () => {
  assert.equal(groupCountLabel(4, 1), "4 items · 1 subgroup");
  assert.equal(groupCountLabel(1, 2), "1 item · 2 subgroups");
  assert.equal(groupCountLabel(1, 0), "1 item");
  assert.equal(groupCountLabel(3, 0), "3 items");
});

test("count: subgroup part omitted at zero; a group of only subgroups says so", () => {
  assert.equal(groupCountLabel(0, 2), "2 subgroups");
  assert.equal(groupCountLabel(0, 0), "0 items");
});

test("group card counts its OWN lines (no sub-items) and its OWN subgroups", () => {
  const src = read("client/src/components/estimates/EstimateGroupCard.tsx");
  assert.match(src, /groupItems\.filter\(\(i\) => !\(i as any\)\.parentItemId\)\.length/);
  assert.match(src, /groupCountLabel\(directLineCount, childSubgroups\.length\)/);
});

test("the zero-markup chip is gone from group rows", () => {
  const src = read("client/src/components/estimates/EstimateGroupCard.tsx");
  assert.doesNotMatch(src, /group-zero-markup-/);
});

// ── §3 amount cell ────────────────────────────────────────────────────────

test("amount: money columns never narrower than a $1M figure, never clipped", () => {
  const cols = ESTIMATE_DEFAULT_COLUMNS.map((c) => (c.id === "clientPriceExTax" ? { ...c, widthPx: 60 } : c));
  const { visibleCols } = floatingGridLayout(cols);
  assert.equal(visibleCols.find((c) => c.id === "clientPriceExTax")!.widthPx, MONEY_MIN_WIDTH);
  // $1,234,567.89 at 13px tabular ≈ 7.2px a glyph + padding.
  const widest = formatCents(123456789, { alwaysShowDecimals: true });
  assert.ok(widest.length * 7.2 + 16 <= MONEY_MIN_WIDTH, `${widest} won't fit in ${MONEY_MIN_WIDTH}px`);
  const card = read("client/src/components/estimates/EstimateGroupCard.tsx");
  assert.match(card, /NUMERIC_COLUMNS\.has\(columnId\) \? ' overflow-visible whitespace-nowrap'/);
});

test("amount: includes markup — the group's Amount is clientPriceExTax (after line markup)", () => {
  const def = ESTIMATE_DEFAULT_COLUMNS.find((c) => c.id === "clientPriceExTax")!;
  assert.equal(def.label, "Amount");
  assert.equal(def.visible, true);
});

// ── §7 columns ────────────────────────────────────────────────────────────

test("defaults: Item, Qty, Unit, Rate, Waste, Markup, Allow., Amount — nothing else on", () => {
  const on = ESTIMATE_DEFAULT_COLUMNS.filter((c) => c.visible).map((c) => c.label);
  assert.deepEqual(on, ["Item", "Qty", "Unit", "Rate", "Waste", "Markup", "Allow.", "Amount"]);
  for (const id of ["costCode", "outline", "status", "description"]) {
    assert.equal(ESTIMATE_DEFAULT_COLUMNS.find((c) => c.id === id)!.visible, false, id);
  }
});

test("persistence: a user's saved choice is kept, not reset to the new defaults", () => {
  const saved = [
    { id: "costCode", visible: true, widthPx: 140 },
    { id: "item", visible: true, widthPx: 300 },
    { id: "status", visible: true, widthPx: 90 },
    { id: "wastage", visible: false, widthPx: 64 },
  ];
  const out = mergeSavedColumns(saved, ESTIMATE_DEFAULT_COLUMNS);
  const byId = new Map(out.map((c) => [c.id, c]));
  assert.equal(byId.get("costCode")!.visible, true);
  assert.equal(byId.get("costCode")!.widthPx, 140);
  assert.equal(byId.get("status")!.visible, true);
  assert.equal(byId.get("wastage")!.visible, false);
  // Order of the saved ones is kept.
  const order = out.map((c) => c.id).filter((id) => saved.some((s) => s.id === id));
  assert.deepEqual(order, ["costCode", "item", "status", "wastage"]);
});

test("persistence: nobody saved → the round-2 defaults", () => {
  assert.deepEqual(mergeSavedColumns(null, ESTIMATE_DEFAULT_COLUMNS), ESTIMATE_DEFAULT_COLUMNS);
});

test("the page loads saved columns through mergeSavedColumns", () => {
  const src = read("client/src/pages/EstimateDetail.tsx");
  assert.match(src, /setColumns\(mergeSavedColumns\(prefs\.columns, DEFAULT_COLUMNS\)\)/);
});

test("Item and Amount can't be hidden; Item stretches", () => {
  assert.ok(ALWAYS_VISIBLE_COLUMN_IDS.has("item") && ALWAYS_VISIBLE_COLUMN_IDS.has("clientPriceExTax"));
  const cols = ESTIMATE_DEFAULT_COLUMNS.map((c) => (c.id === "clientPriceExTax" ? { ...c, visible: false } : c));
  const { visibleCols, gridTemplate } = floatingGridLayout(cols);
  assert.ok(visibleCols.some((c) => c.id === "clientPriceExTax"));
  assert.match(gridTemplate, /^40px minmax\(320px, 1fr\) /);
});

// ── §8 summary bar ────────────────────────────────────────────────────────

function money(over: Partial<EstimateMoneyCents> = {}): EstimateMoneyCents {
  return {
    costCents: 100000, lineMarkupCents: 10000, costPlusMarkupCents: 110000,
    builderMarginPercent: 0, builderMarginCents: 0, showBuilderMargin: false,
    exGstCents: 110000, gstCents: 11000, totalCents: 121000,
    gpCents: 10000, gpPercent: 9.1, taxRate: 10, ...over,
  };
}

test("summary: Cost → Line markup → Builder margin → Ex GST → GST → Total", () => {
  const m = money({ builderMarginPercent: 5, builderMarginCents: 5500, showBuilderMargin: true, exGstCents: 115500, gstCents: 11550, totalCents: 127050 });
  assert.deepEqual(summaryTerms(m).map((t) => t.key), ["cost", "line-markup", "builder-margin", "ex-gst", "gst", "total"]);
});

test("summary: separators are + before additions and = before subtotals", () => {
  const m = money({ builderMarginPercent: 5, builderMarginCents: 5500, showBuilderMargin: true });
  assert.deepEqual(summaryTerms(m).map((t) => t.glyph), [null, "+", "+", "=", "+", "="]);
});

test("summary: kinds — Cost and Ex GST primary, adjustments quiet, Total its own", () => {
  assert.deepEqual(summaryTerms(money()).map((t) => t.kind), ["primary", "adjust", "primary", "adjust", "total"]);
});

test("summary: Builder margin hidden when 0", () => {
  assert.ok(!summaryTerms(money()).some((t) => t.key === "builder-margin"));
  assert.ok(!summaryTerms(money({ showBuilderMargin: true, builderMarginCents: 0 })).some((t) => t.key === "builder-margin"));
});

test("summary: figures pass straight through (no maths in the bar)", () => {
  const m = money();
  const t = Object.fromEntries(summaryTerms(m).map((x) => [x.key, x.cents]));
  assert.equal(t.cost, m.costCents);
  assert.equal(t["ex-gst"], m.exGstCents);
  assert.equal(t.total, m.totalCents);
});

test("summary: markup chip only when line markup AND builder margin are both 0", () => {
  assert.equal(showZeroMarkupChip(money({ lineMarkupCents: 0, builderMarginCents: 0 })), true);
  assert.equal(showZeroMarkupChip(money({ lineMarkupCents: 1, builderMarginCents: 0 })), false);
  assert.equal(showZeroMarkupChip(money({ lineMarkupCents: 0, builderMarginCents: 1, showBuilderMargin: true })), false);
  assert.equal(showZeroMarkupChip(money({ costCents: 0, lineMarkupCents: 0 })), false, "an empty estimate isn't nagged");
});

test("summary: new estimates default to 0% markup", () => {
  const schema = read("shared/schema.ts");
  assert.match(schema, /projectMarkupPercent: doublePrecision\("project_markup_percent"\)\.default\(0\)/);
  const page = read("client/src/pages/EstimateDetail.tsx");
  assert.match(page, /markupPercent: 0,/);
});

// ── §6 the side panel is the only editor ──────────────────────────────────

test("modal gone: no centre edit dialog state is left", () => {
  const src = read("client/src/pages/EstimateDetail.tsx");
  for (const gone of ["isEditDialogOpen", "setEditingItemId", "submitEditItem", "editItemDialogDismiss", "Edit Item Dialog"]) {
    assert.ok(!src.includes(gone), `${gone} is still in EstimateDetail`);
  }
});

test("every entry point opens the panel", () => {
  const page = read("client/src/pages/EstimateDetail.tsx");
  const row = read("client/src/components/estimates/estimateGridRow.tsx");
  // Row double click + row ⋮ Edit (line and sub-item).
  assert.match(row, /onDoubleClick=\{\(\) => openLinePanel\(item\.id\)\}/);
  assert.ok((row.match(/openLinePanel\(/g) ?? []).length >= 3);
  assert.ok(!row.includes("setIsEditDialogOpen"));
  // Enter on a row, ⋮ Edit Group, deep link, Scope + Client views.
  assert.match(page, /openLinePanelRef\.current\(/);
  assert.match(page, /const handleEditGroup = [^\n]*openGroupPanel|openGroupPanel\(groupId\)/);
  assert.match(page, /searchParams?\.get\(['"]line['"]\)|get\('line'\)|get\("line"\)/);
  assert.match(page, /<EstimateScopeView[^>]*onOpenLine=\{openLinePanel\}/);
  assert.match(page, /<EstimateClientView\s+onOpenLine=\{openLinePanel\}/);
});

test("panel: save states and the group Parent picker", () => {
  assert.equal(panelSaveLabel("idle"), null);
  assert.equal(panelSaveLabel("saved"), "Saved");
  assert.match(panelSaveLabel("error")!, /kept/);
  const tree = groupOptionTree([
    { id: "a", name: "A", position: "a" },
    { id: "b", name: "B", position: "b" },
    { id: "a1", name: "A1", parentGroupId: "a", position: "a" },
    { id: "a1x", name: "A1x", parentGroupId: "a1", position: "a" },
  ], "a1");
  assert.deepEqual(tree.map((o) => [o.id, o.depth]), [["a", 0], ["b", 0]]);
});

console.log(`estimates-r2: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
