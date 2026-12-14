/**
 * Line side panel (§4.3): money, price-list badge, "Last edited by", typed
 * numbers, and which lines a history entry touched. Run with:
 *   npx tsx client/src/components/estimates/__tests__/line-panel.test.ts
 */
import assert from "node:assert/strict";
import { lastEditFor, panelMoney, parsePanelNumber, priceSourceState } from "../linePanelModel";
import { lineMoneyCents } from "@shared/estimateMoney";
import { historyLineIds } from "@shared/estimateHistory";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const carpet = { id: "c", quantity: 19, unitCostExTax: 90.91, markupPercent: 20, wastagePercent: 0 };

test("amount and markup match the grid's row (lineMoneyCents)", () => {
  const m = panelMoney(carpet, [carpet], 10);
  const row = lineMoneyCents(carpet, 10);
  assert.equal(m.amountCents, row.amountCents);
  assert.equal(m.markupCents, row.markupCents);
  assert.equal(m.amountCents, 207275); // 19 × 90.91 = 1727.29, +20% = 2072.75
  assert.equal(m.markupCents, 34546);
  assert.equal(m.rollup, false);
});

test("waste compounds before markup", () => {
  const m = panelMoney({ id: "w", quantity: 10, unitCostExTax: 100, markupPercent: 10, wastagePercent: 10 }, [], 10);
  assert.equal(m.amountCents, 121000); // 1000 × 1.1 waste × 1.1 markup
});

test("a parent line shows the sum of its sub-items", () => {
  const parent = { id: "p", quantity: 1, unitCostExTax: 0, priceIncTax: 0 };
  const a = { id: "a", parentItemId: "p", quantity: 2, unitCostExTax: 50, markupPercent: 0 };
  const b = { id: "b", parentItemId: "p", quantity: 1, unitCostExTax: 25, markupPercent: 20 };
  const m = panelMoney(parent, [parent, a, b], 10);
  assert.equal(m.amountCents, 10000 + 3000);
  assert.equal(m.markupCents, 500);
  assert.equal(m.rollup, true);
});

test("price-list badge: typed in / in sync / out of date / removed", () => {
  assert.equal(priceSourceState(null, false, false), "none");
  assert.equal(priceSourceState("pl1", true, false), "in_sync");
  assert.equal(priceSourceState("pl1", true, true), "out_of_date");
  assert.equal(priceSourceState("pl1", false, false), "missing");
});

test("last edited: newest change touching the line, skipping undone ones", () => {
  const history = [
    { actorName: "Sam", createdAt: "2026-12-14T03:00:00Z", undone: true, lineIds: ["c"] },
    { actorName: "Ailin", createdAt: "2026-12-14T02:00:00Z", undone: false, lineIds: ["x"] },
    { actorName: "Ailin Kianfar", createdAt: "2026-12-14T01:00:00Z", undone: false, lineIds: ["c", "x"] },
    { actorName: "Old", createdAt: "2026-12-13T01:00:00Z", undone: false, lineIds: ["c"] },
  ];
  assert.deepEqual(lastEditFor("c", history), { actorName: "Ailin Kianfar", createdAt: "2026-12-14T01:00:00Z" });
  assert.equal(lastEditFor("zzz", history), null);
  assert.equal(lastEditFor("c", undefined), null);
});

test("typed numbers: $, %, commas; blank markup means estimate default", () => {
  assert.deepEqual(parsePanelNumber("$1,234.50"), { ok: true, value: 1234.5 });
  assert.deepEqual(parsePanelNumber("12.5%"), { ok: true, value: 12.5 });
  assert.deepEqual(parsePanelNumber("", { blankIsNull: true }), { ok: true, value: null });
  assert.deepEqual(parsePanelNumber(""), { ok: false });
  assert.deepEqual(parsePanelNumber("abc"), { ok: false });
  assert.deepEqual(parsePanelNumber("-5"), { ok: false });
  assert.deepEqual(parsePanelNumber("-5", { allowNegative: true }), { ok: true, value: -5 });
});

test("history entries say which lines they touched", () => {
  assert.deepEqual(historyLineIds({ kind: "line_edit", changes: [{ id: "a", before: {}, after: {} }, { id: "b", before: {}, after: {} }] }), ["a", "b"]);
  assert.deepEqual(historyLineIds({ kind: "add", groups: [{ id: "g" }], lines: [{ id: "n1" }] }), ["n1"]);
  assert.deepEqual(historyLineIds({ kind: "delete", groups: [], lines: [{ id: "d1" }], ungrouped: [] }), ["d1"]);
  assert.deepEqual(historyLineIds({ kind: "move", itemType: "line", itemId: "m", name: "", toName: null, before: { parentId: null, position: null }, after: { parentId: null, position: null } }), ["m"]);
  assert.deepEqual(historyLineIds({ kind: "move", itemType: "group", itemId: "g", name: "", toName: null, before: { parentId: null, position: null }, after: { parentId: null, position: null } }), []);
  assert.deepEqual(historyLineIds({ kind: "group_edit", changes: [{ id: "g", before: {}, after: {} }] }), []);
  assert.deepEqual(historyLineIds({ kind: "estimate_edit", before: {}, after: {} }), []);
});

console.log(`line panel: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
