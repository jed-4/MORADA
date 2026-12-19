/**
 * The estimate's Client tab (proposals r2 §1): it reads the same model the
 * proposal PDF is drawn from. Run with:
 *   npx tsx server/__tests__/estimate-views.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatQty } from "../../shared/estimateViews";
import { estimateMoneyCents } from "../../shared/estimateMoney";
import {
  buildAllowancesDocument,
  buildEstimateDocument,
  DEFAULT_PREVIEW_ALLOWANCES,
  DEFAULT_PREVIEW_CONTENT,
  mirrorTotals,
  proposalsForEstimate,
  UNGROUPED_ID,
} from "../../shared/proposalEstimateModel";
import { applyShow, clientSettings, showFromSettings } from "../../client/src/components/estimates/useClientMirror";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const groups: any[] = [
  { id: "plumb", name: "Plumbing", order: 1, description: "Rough-in and fit-off" },
  { id: "hw", name: "Hot water", parentGroupId: "plumb", order: 0 },
  { id: "floor", name: "Flooring", order: 2 },
  { id: "secret", name: "Internal", order: 3, proposalVisible: false },
  { id: "prelim", name: "Preliminaries", order: 0 },
];
const line = (o: any) => ({
  name: o.id, quantity: 1, unitCostExTax: 0, markupPercent: 0, wastagePercent: 0, unitType: "each",
  allowance: "None", priceIncTax: 0, taxAmount: 0, ...o,
});
const items: any[] = [
  line({ id: "site", groupId: "prelim", unitCostExTax: 1000.33, quantity: 3 }),
  line({ id: "drain", groupId: "plumb", unitCostExTax: 5550, markupPercent: 10, description: "New PVC sewer" }),
  line({ id: "rain", groupId: "plumb", shownAs: "excluded" }),
  line({ id: "heater", groupId: "hw", unitCostExTax: 80, quantity: 40, unitType: "m2", allowance: "Prime Cost", markupPercent: 15 }),
  line({ id: "taps", groupId: "hw", allowance: "Provisional Sum", priceIncTax: 2107.5, taxAmount: 191.59, unitType: "set" }),
  line({ id: "carpet", groupId: "floor", unitCostExTax: 90.91, quantity: 19, unitType: "m2", markupPercent: 20 }),
  line({ id: "hidden-line", groupId: "floor", unitCostExTax: 333.33, proposalVisible: false }),
  line({ id: "internal", groupId: "secret", unitCostExTax: 777.77 }),
];
const estimate = { id: "e1", taxRate: 10, projectMarkupPercent: 17.5, status: "draft" };
const build = (o: any = {}) =>
  buildEstimateDocument<any, any>({ content: DEFAULT_PREVIEW_CONTENT, pricingMode: "itemised", showGst: true, estimate, groups, items, ...o });
const byId = (id: string) => items.find((i) => i.id === id);

test("formatQty", () => {
  assert.equal(formatQty(1, "each"), "1 each"); // round 5 §23: as typed
  assert.equal(formatQty(19, "m2"), "19 m²");
  assert.equal(formatQty(2.5, "hr"), "2.5 hrs");
});

test("a hidden group never becomes an 'Other items' row, and its money stays in the total", () => {
  const doc = build();
  assert.deepEqual(doc.groups.map((g) => g.label), ["Preliminaries", "Plumbing", "Flooring"]);
  const money = estimateMoneyCents(items, { projectMarkupPercent: 17.5, taxRate: 10 });
  assert.equal(Math.round(doc.totals.exTax * 100), money.exGstCents);
  assert.equal(Math.round(doc.totals.gst * 100), money.gstCents);
  assert.equal(Math.round(doc.totals.incTax * 100), money.totalCents);
});

test("lines in no group still print, without a made-up total", () => {
  const doc = build({ items: [...items, line({ id: "loose", unitCostExTax: 12 })] });
  const last = doc.groups[doc.groups.length - 1];
  assert.equal(last.id, UNGROUPED_ID);
  assert.deepEqual(last.rows.map((r: any) => r.id), ["loose"]);
  assert.equal(last.total, undefined);
});

test("defaults: lines itemised, descriptions on, allowances named and priced at the allowance", () => {
  const doc = build();
  const plumbing = doc.groups[1];
  assert.deepEqual(plumbing.rows.map((r: any) => r.id), ["drain", "rain"]);
  assert.deepEqual(plumbing.children[0].rows.map((r: any) => r.id), ["heater", "taps"]);
  assert.equal(doc.toggles.description, true);
  assert.equal(doc.badge(byId("heater")), "Prime Cost");
  assert.equal(doc.allowancePricing(byId("heater")), "40 m2 × $88.00 = $3,520.00"); // no markup, no margin
  assert.equal(doc.allowancePricing(byId("taps")), "$2,107.50");
  assert.equal(doc.status(byId("rain")), "Excluded");
  assert.deepEqual(doc.groups[2].rows.map((r: any) => r.id), ["carpet"], "the hidden line does not print");
});

test("section totals and lump sum print no lines", () => {
  const sections = build({ pricingMode: "section_totals" });
  assert.ok(sections.groups.every((g) => g.rows.length === 0 && !!g.total));
  const lump = build({ pricingMode: "lump_sum" });
  assert.ok(lump.groups.every((g) => g.rows.length === 0 && !g.total));
  assert.equal(lump.totals.incTax, sections.totals.incTax);
});

test("the allowances schedule counts hidden allowances in its total, and never prints private notes", () => {
  const withHidden = [...items, line({ id: "h", groupId: "secret", allowance: "Prime Cost", priceIncTax: 110, notes: "PRIVATE" })];
  const s = buildAllowancesDocument({ content: DEFAULT_PREVIEW_ALLOWANCES, estimateData: { estimate, groups, items: withHidden } });
  assert.deepEqual(s.rows.map((r) => r.name), ["heater", "taps"]);
  assert.equal(s.totalCents, 352000 + 210750 + 11000);
  assert.equal(s.columns.amountIncTax, true);
  assert.equal(s.columns.unitCostExTax, false);
  assert.ok(!JSON.stringify(s).includes("PRIVATE"));
});

test("which proposal: this estimate's, in front of the client first, never archived or superseded", () => {
  const p = (id: string, o: any) => ({ id, estimateId: "e1", status: "draft", version: 1, ...o });
  const list = proposalsForEstimate(
    [
      p("other", { estimateId: "e2", status: "sent" }),
      p("draft", { updatedAt: "2026-12-18" }),
      p("old", { status: "superseded" }),
      p("filed", { status: "sent", isArchived: true }),
      p("sent1", { status: "sent", sentDate: "2026-11-01" }),
      p("sent2", { status: "viewed", sentDate: "2026-12-01" }),
      p("no", { status: "rejected" }),
    ],
    "e1",
  );
  assert.deepEqual(list.map((x) => x.id), ["sent2", "sent1", "draft", "no"]);
  assert.deepEqual(proposalsForEstimate(undefined, "e1"), []);
});

test("a sent proposal's GST rounding is kept to the cent; a changed price is said, not hidden", () => {
  const live = { exTax: 1000, gst: 100, incTax: 1100, taxRate: 10 };
  const sent = { id: "p", status: "sent", subtotal: 100000, gstAmount: 10003, totalAmount: 110003 };
  assert.deepEqual(mirrorTotals(live, sent, 25), { ...live, gst: 100.03, incTax: 1100.03, sentTotal: null });
  assert.deepEqual(mirrorTotals(live, { ...sent, subtotal: 90000, totalAmount: 99000 }, 25), { ...live, sentTotal: 990 });
  assert.equal(mirrorTotals(live, { ...sent, status: "draft" }, 25).incTax, 1100);
  assert.equal(mirrorTotals(live, null, 25).incTax, 1100);
});

const sectionRows: any[] = [
  { id: "s1", sectionType: "estimate", order: 1, isEnabled: true, content: { columnToggles: { description: false, showSubtotals: true, allowancePricing: false } } },
  { id: "s2", sectionType: "allowances", order: 2, isEnabled: false, content: {} },
];
test("settings come from the linked proposal", () => {
  const s = clientSettings({ id: "p", estimateId: "e1", layoutSettings: { pricingMode: "section_totals", showGst: false } }, sectionRows, [], "e1");
  assert.equal(s.pricingMode, "section_totals");
  assert.equal(s.showGst, false);
  assert.equal(s.allowances, null, "a proposal with the Allowances page off shows no schedule");
  assert.equal(showFromSettings(s).lineItems, false);
  const d = clientSettings(null, [], [], "e1");
  assert.deepEqual(showFromSettings(d), { groupTotals: true, lineItems: true, descriptions: true, quantities: false, allowancePricing: true });
});

test("the Show chips change the preview and nothing else", () => {
  const d = clientSettings(null, [], [], "e1");
  assert.equal(applyShow(d, {}), d, "untouched settings are the proposal's own");
  const off = applyShow(d, { lineItems: false });
  assert.equal(off.pricingMode, "section_totals");
  const q = showFromSettings(applyShow(d, { quantities: true }));
  assert.deepEqual(q, { groupTotals: true, lineItems: true, descriptions: true, quantities: true, allowancePricing: true });
  const section = clientSettings({ id: "p", estimateId: "e1", layoutSettings: { pricingMode: "section_totals" } }, sectionRows, [], "e1");
  assert.equal(showFromSettings(applyShow(section, { lineItems: true })).lineItems, true);
  const src = readFileSync("client/src/components/estimates/useClientMirror.ts", "utf8") + readFileSync("client/src/components/estimates/EstimateViews.tsx", "utf8");
  assert.ok(!/localStorage|sessionStorage|apiRequest/.test(src), "nothing is saved");
});

test("empty estimate", () => {
  const doc = build({ groups: [], items: [] });
  assert.deepEqual(doc.groups, []);
  assert.equal(doc.totals.incTax, 0);
});

console.log(`estimate views: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
