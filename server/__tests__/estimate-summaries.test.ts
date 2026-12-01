/**
 * The list's batched totals equal each estimate's own (no database).
 *   npx tsx server/__tests__/estimate-summaries.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeEstimateSummary } from "../../shared/pricing";
import { summariseEstimates } from "../lib/estimateSummaries";

const root = new URL("../../", import.meta.url);

// A spread of every kind of line: priced, marked up, wasted, deducted, flat
// allowance, typed inc-GST, zero quantity.
const line = (estimateId: string, i: number) => ({
  estimateId,
  unitCostExTax: i % 7 === 0 ? 0 : 13.37 + i / 3,
  unitCostIncTax: i % 11 === 0 ? 60.01 : null,
  quantity: i % 13 === 0 ? 0 : i % 5 === 0 ? -2 : 1.25 * i,
  markupPercent: i % 3 === 0 ? 7.5 : null,
  wastagePercent: i % 4 === 0 ? 10 : 0,
  priceIncTax: i % 7 === 0 ? 5500 : 999,
  taxAmount: i % 7 === 0 ? 500 : 90,
});
const estimates = [
  { id: "a", projectMarkupPercent: 20, taxRate: 10 },
  { id: "b", projectMarkupPercent: null, taxRate: null },
  { id: "c", projectMarkupPercent: 7.5, taxRate: 10 },
  { id: "empty", projectMarkupPercent: 15, taxRate: 10 },
];
const own = {
  a: Array.from({ length: 1815 }, (_, i) => line("a", i)),
  b: Array.from({ length: 40 }, (_, i) => line("b", i)),
  c: [line("c", 1)],
  empty: [],
} as Record<string, ReturnType<typeof line>[]>;
// One read returns them interleaved.
const lines = [...own.a, ...own.b, ...own.c].sort((x, y) => x.quantity - y.quantity || (x.estimateId < y.estimateId ? -1 : 1));

const all = summariseEstimates({ estimates, lines: [...lines, line("someone-elses", 1)] });
assert.deepEqual(Object.keys(all), ["a", "b", "c", "empty"], "a line of an unlisted estimate adds nothing");
for (const e of estimates) {
  const inOrder = lines.filter((l) => l.estimateId === e.id);
  assert.deepEqual(all[e.id], computeEstimateSummary(inOrder, { ...e, estimateId: e.id }), e.id);
  assert.equal(all[e.id].total, computeEstimateSummary(own[e.id], { ...e }).total, `${e.id} total does not depend on row order`);
}
assert.equal(all.empty.total, 0);

// Totalling reads only these columns, so each must be one computeEstimateSummary
// takes — and all of them: a field added to its input must be added to the read.
const pricing = readFileSync(new URL("shared/pricing.ts", root), "utf8");
const input = /interface EstimateItemSummaryInput \{([\s\S]*?)\n\}/.exec(pricing)![1];
const needed = [...input.matchAll(/^\s+(\w+)\?:/gm)].map((m) => m[1]).sort();
const storage = readFileSync(new URL("server/storage.ts", root), "utf8");
const columns = /estimatePricingColumns = \{([\s\S]*?)\n\}/.exec(storage)![1];
assert.deepEqual([...columns.matchAll(/^\s+(\w+):/gm)].map((m) => m[1]).sort(), needed);

// The list asks once, not once per estimate.
const view = readFileSync(new URL("client/src/components/estimates/EstimatesView.tsx", root), "utf8");
assert.ok(!/estimate(\.id|Id), "summary"\]/.test(view), "EstimatesView must not fetch /:id/summary per row");
// "/summaries" has to be registered before "/:id", or Express reads it as an id.
const routes = readFileSync(new URL("server/routes.ts", root), "utf8");
assert.ok(routes.indexOf('app.get("/api/estimates/summaries"') < routes.indexOf('app.get("/api/estimates/:id"'));

console.log("estimate summaries: passed");
