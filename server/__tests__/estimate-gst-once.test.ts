/**
 * GST once on Ex GST (estimates round 3 §4, Jed 12-15).
 *
 * 7 Emperor (25ca5e84-…) showed GST $8,454.53 on Ex GST $84,545.11: lines
 * typed in inc GST kept their typed amount in the total and GST was the
 * remainder. Rule now: GST = round(Ex GST × 10%) once, in cents, half up;
 * Total = Ex GST + GST. Approved / Contract estimates flagged by 0174 keep the
 * old rule so their totals stay frozen.
 *
 * The fixture is RECONSTRUCTED (not exported from prod): one ex-GST line plus
 * three lines typed at $10.07 inc GST give exactly the screen's figures.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/estimate-gst-once.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { computeEstimateSummary, gstRuleFor } from "../../shared/pricing";
import { estimateMoneyCents } from "../../shared/estimateMoney";

let failed = 0;
let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

const typed = (inc: number) => ({ unitCostExTax: 0, unitCostIncTax: inc, quantity: 1, markupPercent: 0 });
const emperor = [
  { unitCostExTax: 84_517.66, quantity: 1, markupPercent: 0 },
  typed(10.07), typed(10.07), typed(10.07),
];
const opts = { projectMarkupPercent: 0, taxRate: 10 };

console.log("estimate GST once");

test("7 Emperor: Ex $84,545.11 · GST $8,454.51 · Total $92,999.62", () => {
  const s = computeEstimateSummary(emperor as any, { ...opts, gstRule: "once" });
  assert.equal(s.totalExTax, 84_545.11);
  assert.equal(s.taxAmount, 8_454.51);
  assert.equal(s.total, 92_999.62);
});

test("7 Emperor in cents (the summary bar's module): Total = Ex GST + GST", () => {
  const m = estimateMoneyCents(emperor as any, { ...opts, gstRule: "once" });
  assert.equal(m.exGstCents, 8_454_511);
  assert.equal(m.gstCents, 845_451);
  assert.equal(m.totalCents, 9_299_962);
  assert.equal(m.exGstCents + m.gstCents, m.totalCents);
});

test("the old rule reproduces the bug figures — kept only for frozen estimates", () => {
  const s = computeEstimateSummary(emperor as any, { ...opts, gstRule: "frozen" });
  assert.equal(s.totalExTax, 84_545.11);
  assert.equal(s.taxAmount, 8_454.53);
  assert.equal(s.total, 92_999.64);
});

test("no rule given = once", () => {
  const s = computeEstimateSummary(emperor as any, opts);
  assert.equal(s.taxAmount, 8_454.51);
});

test("half a cent of GST rounds up", () => {
  // Ex $0.05 → GST 0.005 → 0.01.
  const s = computeEstimateSummary([{ unitCostExTax: 0.05, quantity: 1, markupPercent: 0 }] as any, opts);
  assert.equal(s.taxAmount, 0.01);
  assert.equal(s.total, 0.06);
});

test("with a builder margin, GST is still once on the final Ex GST", () => {
  const s = computeEstimateSummary(emperor as any, { projectMarkupPercent: 12.5, taxRate: 10 });
  assert.equal(Math.round(s.taxAmount * 100), Math.round(s.totalExTax * 10));
  assert.equal(Math.round(s.total * 100), Math.round(s.totalExTax * 100) + Math.round(s.taxAmount * 100));
});

test("an estimate with no typed line is unchanged by the rule", () => {
  const items = [{ unitCostExTax: 1234.56, quantity: 3, markupPercent: 15 }];
  const a = computeEstimateSummary(items as any, { ...opts, gstRule: "frozen" });
  const b = computeEstimateSummary(items as any, { ...opts, gstRule: "once" });
  assert.deepEqual(a, b);
});

test("gstRuleFor: only flagged Approved / Contract are frozen", () => {
  for (const status of ["draft", "pricing", "review", "sent", "archived", "working", null]) {
    assert.equal(gstRuleFor({ status, legacyGst: true }), "once", String(status));
  }
  assert.equal(gstRuleFor({ status: "approved", legacyGst: true }), "frozen");
  assert.equal(gstRuleFor({ status: "contract", legacyGst: true }), "frozen");
  assert.equal(gstRuleFor({ status: "Contract", legacyGst: true }), "frozen");
  // Round 5 §20: older spellings of the contract stay frozen too.
  assert.equal(gstRuleFor({ status: "contracted", legacyGst: true }), "frozen");
  assert.equal(gstRuleFor({ status: " Contracted ", legacyGst: true }), "frozen");
  assert.equal(gstRuleFor({ status: "approved", legacyGst: false }), "once", "approved after round 3");
  assert.equal(gstRuleFor({ status: "contract" }), "once");
  assert.equal(gstRuleFor(null), "once");
});

test("migration 0176 flags the older 'contracted' spelling 0174 missed (round 5 §20)", () => {
  const sql = read("migrations/0176_estimate_legacy_gst_contracted.sql");
  assert.match(sql, /SET legacy_gst = true/);
  assert.match(sql, /lower\(trim\(status\)\) = 'contracted'/);
  assert.match(sql, /AND legacy_gst = false/);
  assert.doesNotMatch(sql, /DROP|DELETE|ALTER/i);
});

test("migration 0174 flags only approved and contract estimates, re-runnably", () => {
  const sql = read("migrations/0174_estimate_legacy_gst.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS legacy_gst boolean NOT NULL DEFAULT false/);
  assert.match(sql, /lower\(trim\(status\)\) IN \('approved', 'contract'\)/);
});

test("Approve and Revert to Draft clear the flag", () => {
  const routes = read("server/routes.ts");
  const approve = routes.slice(routes.indexOf('app.post("/api/estimates/:id/approve"'), routes.indexOf('app.post("/api/estimates/:id/contract"'));
  assert.match(approve, /legacyGst: false/);
  const revert = routes.slice(routes.indexOf('app.post("/api/estimates/:id/revert"'));
  assert.match(revert.slice(0, 4000), /status: "draft", isLocked: false, legacyGst: false/);
});

test("every caller that totals an estimate passes its GST rule", () => {
  const callers = [
    "client/src/pages/EstimateDetail.tsx",
    "client/src/pages/EstimateCompare.tsx",
    "client/src/components/estimates/HiddenMarginDialog.tsx",
    "client/src/components/proposals/pdf/proposalContext.ts",
    "server/lib/estimateSummaries.ts",
    "server/storage.ts",
  ];
  for (const f of callers) assert.match(read(f), /gstRule: gstRuleFor\(/, f);
  // The proposal page and the Client tab total in one place, rule resolved once.
  const model = read("shared/proposalEstimateModel.ts");
  assert.match(model, /const gstRule = gstRuleFor\(estimate\);/);
  assert.equal(model.match(/^    gstRule,$/gm)?.length, 2);
  // The pass-throughs keep it.
  for (const f of ["shared/estimateMoney.ts", "shared/hiddenMargin.ts", "shared/proposalTotals.ts", "shared/estimateCompare.ts"]) {
    assert.match(read(f), /gstRule/, f);
  }
  // The list summaries read the flag.
  assert.match(read("server/routes.ts"), /legacyGst: schema\.estimates\.legacyGst/);
});

console.log(failed ? `\n${failed} failed, ${passed} passed` : `\nestimate GST once: ${passed} checks passed`);
if (failed) process.exit(1);
