/**
 * Scope + Client views (revamp §4.2). Run with:
 *   npx tsx server/__tests__/estimate-views.test.ts
 */
import assert from "node:assert/strict";
import { buildClientDocument, buildScopeRows, formatQty, scopeTags, type ViewGroup, type ViewLine } from "../../shared/estimateViews";
import { estimateMoneyCents } from "../../shared/estimateMoney";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const groups: ViewGroup[] = [
  { id: "plumb", name: "Plumbing", position: "a1", description: "Rough-in and fit-off" },
  { id: "hw", name: "Hot water", parentGroupId: "plumb", position: "a0" },
  { id: "floor", name: "Flooring", position: "a2" },
  { id: "secret", name: "Internal", position: "a3", proposalVisible: false },
  { id: "prelim", name: "Preliminaries", position: "a0" },
];
const line = (o: Partial<ViewLine> & { id: string }): ViewLine => ({
  name: o.id, quantity: 1, unitCostExTax: 0, markupPercent: 0, wastagePercent: 0, unitType: "each",
  allowance: "None", priceIncTax: 0, taxAmount: 0, ...o,
});
const lines: ViewLine[] = [
  line({ id: "site", groupId: "prelim", unitCostExTax: 1000.33, quantity: 3 }),
  line({ id: "drain", groupId: "plumb", unitCostExTax: 5550, markupPercent: 10, position: "a0", description: "New PVC sewer" }),
  line({ id: "rain", groupId: "plumb", unitCostExTax: 0, shownAs: "excluded", position: "a1" }),
  line({ id: "heater", groupId: "hw", unitCostExTax: 3200.07, allowance: "Prime Cost", markupPercent: 15 }),
  line({ id: "taps", groupId: "hw", unitCostExTax: 0, allowance: "Provisional Sum", priceIncTax: 2107.5, taxAmount: 191.59, unitType: "set" }),
  line({ id: "carpet", groupId: "floor", unitCostExTax: 90.91, quantity: 19, unitType: "m2", markupPercent: 20 }),
  line({ id: "hidden-line", groupId: "floor", unitCostExTax: 333.33, proposalVisible: false }),
  line({ id: "internal", groupId: "secret", unitCostExTax: 777.77 }),
  line({ id: "loose", unitCostExTax: 12.34, quantity: 7 }),
];
const opts = { projectMarkupPercent: 17.5, taxRate: 10 };

test("formatQty", () => {
  assert.equal(formatQty(1, "each"), "1 each"); // round 5 §23: as typed
  assert.equal(formatQty(19, "m2"), "19 m²");
  assert.equal(formatQty(2.5, "hr"), "2.5 hrs");
  assert.equal(formatQty(1, "set"), "1 set");
  assert.equal(formatQty(3, "bags"), "3 bags");
});

test("scope tags", () => {
  assert.deepEqual(scopeTags({ shownAs: "excluded", allowance: "Prime Cost" }), ["excluded"]);
  assert.deepEqual(scopeTags({ allowance: "Provisional Sum" }), ["ps"]);
  assert.deepEqual(scopeTags({ allowance: "Prime Cost" }), ["included", "pc"]);
  assert.deepEqual(scopeTags({ shownAs: "price" }), ["included"]);
});

test("scope rows: tree order with outline numbers", () => {
  const { rows, summary } = buildScopeRows(groups, lines);
  const flat = rows.map((r) => `${r.kind}:${r.number}:${r.kind === "section" || r.kind === "subgroup" ? r.name : r.id}`);
  assert.deepEqual(flat, [
    "section:1:Preliminaries", "line:1.1:site",
    "section:2:Plumbing", "line:2.1:drain", "line:2.2:rain", "subgroup:2.3:Hot water", "line:2.3.1:heater", "line:2.3.2:taps",
    "section:3:Flooring", "line:3.1:carpet", "line:3.2:hidden-line",
    "section:4:Internal", "line:4.1:internal",
    "section:—:Other items", "line:1:loose",
  ]);
  const plumbing = rows.find((r) => r.id === "plumb");
  assert.equal(plumbing && plumbing.kind === "section" && plumbing.itemCount, 4);
  const rain = rows.find((r) => r.id === "rain");
  assert.equal(rain && rain.kind === "line" && rain.qty, "—");
  assert.deepEqual(summary, { lineCount: 9, exclusionCount: 1, allowanceCount: 2 });
});

test("scope rows carry no money", () => {
  const { rows } = buildScopeRows(groups, lines);
  for (const r of rows) assert.ok(!JSON.stringify(r).match(/Cents|\$/), JSON.stringify(r));
});

test("client: sections sum EXACTLY to Ex GST, and Ex GST matches the summary bar", () => {
  const doc = buildClientDocument(groups, lines, opts);
  const money = estimateMoneyCents(lines, opts);
  assert.equal(doc.subtotalExTaxCents, money.exGstCents);
  assert.equal(doc.totalCents, money.totalCents);
  assert.equal(doc.gstCents, money.gstCents);
  assert.equal(doc.sections.reduce((s, x) => s + x.exTaxCents, 0), doc.subtotalExTaxCents);
});

test("client: hidden group's money goes to Other items, not dropped", () => {
  const doc = buildClientDocument(groups, lines, opts);
  assert.deepEqual(doc.sections.map((s) => s.name), ["Preliminaries", "Plumbing", "Flooring", "Other items"]);
  const other = doc.sections.find((s) => s.name === "Other items")!;
  assert.ok(other.exTaxCents > 777_77, "internal + loose money is in Other items");
  assert.deepEqual(other.lines.map((l) => l.id), ["loose"], "the hidden group's line is not printed");
});

test("client: a hidden line is not printed but stays in its section total", () => {
  const doc = buildClientDocument(groups, lines, opts);
  const floor = doc.sections.find((s) => s.id === "floor")!;
  assert.deepEqual(floor.lines.map((l) => l.id), ["carpet"]);
  assert.ok(floor.exTaxCents > floor.lines[0].exTaxCents);
});

test("client: sub-group money rolls into its top-level section", () => {
  const doc = buildClientDocument(groups, lines, opts);
  const plumb = doc.sections.find((s) => s.id === "plumb")!;
  assert.deepEqual(plumb.lines.map((l) => l.id).sort(), ["drain", "heater", "rain", "taps"]);
  assert.equal(plumb.description, "Rough-in and fit-off");
  assert.equal(plumb.lines.find((l) => l.id === "rain")!.priceLabel, "Excluded");
});

test("client: exact with hidden allowance margin on, too", () => {
  const o = { ...opts, hideAllowanceMargin: true };
  const doc = buildClientDocument(groups, lines, o);
  assert.equal(doc.sections.reduce((s, x) => s + x.exTaxCents, 0), doc.subtotalExTaxCents);
  assert.equal(doc.subtotalExTaxCents, estimateMoneyCents(lines, o).exGstCents);
});

test("client: zero margin is still exact", () => {
  const o = { projectMarkupPercent: 0, taxRate: 10 };
  const doc = buildClientDocument(groups, lines, o);
  assert.equal(doc.sections.reduce((s, x) => s + x.exTaxCents, 0), doc.subtotalExTaxCents);
});

test("client: allowances note counts PC + PS at the allowance value", () => {
  const doc = buildClientDocument(groups, lines, opts);
  assert.equal(doc.allowances.count, 2);
  assert.equal(doc.allowances.psIncTaxCents, 210750);
  assert.equal(doc.allowances.pcIncTaxCents, 352008); // 3200.07 × 1.1
});

test("client: empty estimate", () => {
  const doc = buildClientDocument([], [], opts);
  assert.deepEqual(doc.sections, []);
  assert.equal(doc.totalCents, 0);
});

console.log(`estimate views: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
