/**
 * Project cost — shared/projectCost.ts, the one calculation behind the Budget
 * page. Pins: the header (totals) is the sum of the rows; variations land on
 * their own cost code; bills with no lines still count; labour is split by
 * cost code, leaving out subcontractor (PO-costed) timesheets; everything is ex-GST cents.
 *
 * Run: npx tsx server/__tests__/project-cost.test.ts
 */
import assert from "node:assert";
import {
  allocateLabourCents,
  allocateStaffHours,
  labourProgress,
  budgetTone,
  completionStatusOf,
  computeProjectCost,
  forecastFinalCents,
  summariseProjectCost,
  UNCATEGORISED_KEY,
  VARIATIONS_KEY,
  variationRowKeyResolver,
  type ProjectCostInputs,
  type ProjectCostRow,
  type ProjectCostTotals,
} from "@shared/projectCost";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const CARP = "cc-carp";
const ELEC = "cc-elec";
const OLD = "cc-old"; // an inactive code — still has a name

function inputs(over: Partial<ProjectCostInputs> = {}): ProjectCostInputs {
  return {
    costCodes: [
      { id: CARP, code: "300", title: "Carpentry", categoryId: "cat-structure" },
      { id: ELEC, code: "410", title: "Electrical", categoryId: "cat-services" },
      { id: OLD, code: "999", title: "Old code", categoryId: null },
    ],
    categories: [
      { id: "cat-structure", code: "3", title: "Structure" },
      { id: "cat-services", code: "4", title: "Services" },
    ],
    estimateItems: [],
    variationItems: [],
    bills: [],
    billLines: [],
    labour: [],
    committed: [],
    ...over,
  };
}

const row = (cost: ReturnType<typeof computeProjectCost>, key: string) => {
  const r = cost.rows.find((x) => x.key === key);
  assert.ok(r, `row ${key} missing`);
  return r!;
};

function assertTotalsAreSumOfRows(cost: ReturnType<typeof computeProjectCost>) {
  for (const k of Object.keys(cost.totals) as (keyof ProjectCostTotals)[]) {
    const sum = cost.rows.reduce((s, r) => s + r[k], 0);
    assert.strictEqual(cost.totals[k], sum, `totals.${k} ≠ sum of rows`);
  }
}

console.log("project cost");

check("original budget is builder cost ex GST (qty × unit cost, wastage in, no markup)", () => {
  const cost = computeProjectCost(inputs({
    estimateItems: [
      { costCode: CARP, unitCostExTax: 50, quantity: 10, markupPercent: 25, wastagePercent: 10 },
      // Fixed-price allowance: cached inc price less its GST.
      { costCode: ELEC, unitCostExTax: 0, quantity: 1, priceIncTax: 1100, taxAmount: 100 },
    ],
  }));
  assert.strictEqual(row(cost, CARP).originalBudgetCents, 55000);
  assert.strictEqual(row(cost, ELEC).originalBudgetCents, 100000);
  assert.strictEqual(cost.totals.originalBudgetCents, 155000);
});

check("approved variations go on their own cost code; revised = original + variations", () => {
  const cost = computeProjectCost(inputs({
    estimateItems: [{ costCode: CARP, unitCostExTax: 100, quantity: 10 }],
    variationItems: [
      { costCode: CARP, unitCostExTax: 200, quantity: 2 },
      { costCode: CARP, unitCostExTax: -50, quantity: 1 }, // a credit line
      { costCode: ELEC, unitCostExTax: 300, quantity: null }, // blank qty = 1
    ],
  }));
  const carp = row(cost, CARP);
  assert.strictEqual(carp.originalBudgetCents, 100000);
  assert.strictEqual(carp.variationsCents, 35000);
  assert.strictEqual(carp.revisedBudgetCents, 135000);
  assert.strictEqual(row(cost, ELEC).variationsCents, 30000);
  assert.strictEqual(row(cost, ELEC).originalBudgetCents, 0);
  assert.strictEqual(cost.totals.revisedBudgetCents, 165000);
});

check("variation lines with the code TEXT map to that code; unknown or blank go to the Variations row", () => {
  const cost = computeProjectCost(inputs({
    variationItems: [
      { costCode: "300", unitCostExTax: 10, quantity: 1 }, // legacy text → Carpentry
      { costCode: "plumbing", unitCostExTax: 20, quantity: 1 }, // unrecognised
      { costCode: null, unitCostExTax: 30, quantity: 1 },
    ],
  }));
  assert.strictEqual(row(cost, CARP).variationsCents, 1000);
  assert.strictEqual(row(cost, VARIATIONS_KEY).variationsCents, 5000);
});

check("bills: GST stripped from inclusive taxable lines, credits negative, uncoded lines uncategorised", () => {
  const cost = computeProjectCost(inputs({
    bills: [
      { id: "b1", billType: "bill", taxMode: "inclusive", subtotal: 0 },
      { id: "b2", billType: "credit", taxMode: "exclusive", subtotal: 0 },
    ],
    billLines: [
      { billId: "b1", costCodeId: CARP, total: 11000, tax: "GST on expenses" },
      { billId: "b1", costCodeId: null, total: 5000, tax: "No GST" },
      { billId: "b2", costCodeId: CARP, total: 2000, tax: "GST on expenses" },
    ],
  }));
  assert.strictEqual(row(cost, CARP).billsCents, 10000 - 2000);
  assert.strictEqual(row(cost, UNCATEGORISED_KEY).billsCents, 5000);
});

check("a bill with no line items counts at its ex-GST subtotal under Uncategorised", () => {
  const cost = computeProjectCost(inputs({
    bills: [
      { id: "b1", billType: "bill", taxMode: "inclusive", subtotal: 500000 },
      { id: "b2", billType: "credit", taxMode: "exclusive", subtotal: 10000 },
      { id: "b3", billType: "bill", taxMode: "exclusive", subtotal: 99999 },
    ],
    billLines: [{ billId: "b3", costCodeId: CARP, total: 99999, tax: "No GST" }],
  }));
  assert.strictEqual(row(cost, UNCATEGORISED_KEY).billsCents, 500000 - 10000);
  assert.strictEqual(row(cost, CARP).billsCents, 99999); // b3 counted once, by its lines
  assert.deepStrictEqual(cost.billsWithoutLines.map((b) => b.billId).sort(), ["b1", "b2"]);
  assert.strictEqual(cost.totals.billsCents, 500000 - 10000 + 99999);
});

check("spent, committed, remaining and forecast final per row", () => {
  const cost = computeProjectCost(inputs({
    estimateItems: [
      { costCode: CARP, unitCostExTax: 1000, quantity: 10 }, // $10,000
      { costCode: ELEC, unitCostExTax: 1000, quantity: 5 }, // $5,000
    ],
    bills: [{ id: "b1", billType: "bill", taxMode: "exclusive", subtotal: 0 }],
    billLines: [
      { billId: "b1", costCodeId: CARP, total: 400000, tax: "No GST" },
      { billId: "b1", costCodeId: ELEC, total: 450000, tax: "No GST" },
    ],
    labour: [{ costCodeId: CARP, cents: 100000 }],
    committed: [{ costCodeId: CARP, cents: 200000 }, { costCodeId: ELEC, cents: 150000 }],
  }));
  const carp = row(cost, CARP);
  assert.strictEqual(carp.spentCents, 500000);
  assert.strictEqual(carp.remainingCents, 1000000 - 500000 - 200000);
  assert.strictEqual(carp.forecastFinalCents, 1000000); // still under budget → budget
  const elec = row(cost, ELEC);
  assert.strictEqual(elec.remainingCents, 500000 - 450000 - 150000); // −$1,000
  assert.strictEqual(elec.forecastFinalCents, 600000); // overrunning → spent + committed
  assert.strictEqual(cost.totals.forecastFinalCents, 1600000);
});

check("totals are always the sum of the rows", () => {
  const cost = computeProjectCost(inputs({
    estimateItems: [
      { costCode: CARP, unitCostExTax: 12.34, quantity: 3 },
      { costCategoryId: "cat-services", unitCostExTax: 7, quantity: 9 },
      { unitCostExTax: 5, quantity: 1 },
    ],
    variationItems: [{ costCode: null, unitCostExTax: 99.99, quantity: 1 }],
    bills: [{ id: "b1", billType: "bill", taxMode: "inclusive", subtotal: 0 }, { id: "b2", billType: "bill", taxMode: "inclusive", subtotal: 777 }],
    billLines: [{ billId: "b1", costCodeId: OLD, total: 1234, tax: "GST on expenses" }],
    labour: [{ costCodeId: null, cents: 4321 }, { costCodeId: ELEC, cents: 1000 }],
    committed: [{ costCodeId: "cc-from-elsewhere", cents: 50 }],
  }));
  assertTotalsAreSumOfRows(cost);
});

check("rows carry server-built labels and category, by id", () => {
  const cost = computeProjectCost(inputs({
    estimateItems: [
      { costCode: CARP, unitCostExTax: 1, quantity: 1 },
      { costCode: OLD, unitCostExTax: 1, quantity: 1 },
      { costCategoryId: "cat-services", unitCostExTax: 1, quantity: 1 },
    ],
    committed: [{ costCodeId: "cc-unknown", cents: 10 }],
  }));
  const carp = row(cost, CARP);
  assert.strictEqual(carp.label, "300 - Carpentry");
  assert.strictEqual(carp.categoryId, "cat-structure");
  assert.strictEqual(carp.categoryLabel, "3 - Structure");
  assert.strictEqual(row(cost, OLD).label, "999 - Old code"); // inactive code keeps its name
  const cat = row(cost, "cat:cat-services");
  assert.strictEqual(cat.kind, "category");
  assert.strictEqual(cat.categoryLabel, "4 - Services");
  assert.strictEqual(row(cost, "cc-unknown").label, "Unknown cost code");
});

check("variation drill-down key matches the row the cost landed in", () => {
  const keyOf = variationRowKeyResolver(inputs().costCodes);
  assert.strictEqual(keyOf(CARP), CARP);
  assert.strictEqual(keyOf(" 300 "), CARP);
  assert.strictEqual(keyOf("plumbing"), VARIATIONS_KEY);
  assert.strictEqual(keyOf(null), VARIATIONS_KEY);
  // Code text shared by two codes is ambiguous — never guessed.
  const dupe = variationRowKeyResolver([{ id: "a", code: "500" }, { id: "b", code: "500" }]);
  assert.strictEqual(dupe("500"), VARIATIONS_KEY);
});

check("empty project: no rows, zero totals", () => {
  const cost = computeProjectCost(inputs());
  assert.strictEqual(cost.rows.length, 0);
  assert.strictEqual(cost.totals.spentCents, 0);
});

console.log("labour allocation");

check("splits share the timesheet total by dollars, remainder on the last split", () => {
  const out = allocateLabourCents({
    timesheets: [{ id: "t1", total: "100.00", costCodeId: null, workItemId: null }],
    splits: [
      { timesheetId: "t1", costCodeId: CARP, total: "1", duration: "1" },
      { timesheetId: "t1", costCodeId: ELEC, total: "2", duration: "1" },
    ],
    workItemCostCode: new Map(),
  });
  assert.deepStrictEqual(out.map((o) => [o.costCodeId, o.cents]), [[CARP, 3333], [ELEC, 6667]]);
});

check("no splits: timesheet code, then the estimate line's code, then none", () => {
  const out = allocateLabourCents({
    timesheets: [
      { id: "t1", total: "10", costCodeId: CARP, workItemId: "w1" },
      { id: "t2", total: "20", costCodeId: null, workItemId: "w1" },
      { id: "t3", total: "30", costCodeId: null, workItemId: null },
    ],
    splits: [],
    workItemCostCode: new Map([["w1", ELEC]]),
  });
  assert.deepStrictEqual(out.map((o) => [o.costCodeId, o.cents]), [[CARP, 1000], [ELEC, 2000], [null, 3000]]);
});

check("$0 timesheets (subcontractors) add nothing — no flag check needed", () => {
  const out = allocateLabourCents({
    timesheets: [{ id: "t1", total: "0", costCodeId: CARP, workItemId: null }],
    splits: [{ timesheetId: "t1", costCodeId: CARP, total: "0", duration: "8" }],
    workItemCostCode: new Map(),
  });
  assert.deepStrictEqual(out, []);
});

check("subcontractor (PO-costed) timesheets add nothing even with a rate — their bill carries the cost", () => {
  const out = allocateLabourCents({
    timesheets: [
      { id: "sub", total: "480", costCodeId: CARP, workItemId: null, poStatus: "on_po" },
      { id: "await", total: "240", costCodeId: CARP, workItemId: null, poStatus: "awaiting_po" },
      { id: "staff", total: "75", costCodeId: CARP, workItemId: null, poStatus: null },
    ],
    splits: [{ timesheetId: "sub", costCodeId: CARP, total: "480", duration: "8" }],
    workItemCostCode: new Map(),
  });
  assert.deepStrictEqual(out.map((o) => [o.timesheetId, o.cents]), [["staff", 7500]]);
});

// ── Forecast: Complete ──────────────────────────────────────────────────────
check("forecast: not complete = max(budget, spent + committed); complete = spent + committed", () => {
  const base = {
    estimateItems: [
      { costCode: CARP, quantity: 1, unitCostExTax: 1000, wastagePercent: 0, priceIncTax: 0, taxAmount: 0 } as any,
      { costCode: ELEC, quantity: 1, unitCostExTax: 500, wastagePercent: 0, priceIncTax: 0, taxAmount: 0 } as any,
    ],
    labour: [{ costCodeId: CARP, cents: 60000 }, { costCodeId: ELEC, cents: 70000 }],
    committed: [{ costCodeId: CARP, cents: 10000 }],
  };
  const open = computeProjectCost(inputs(base));
  // Carpentry $1,000 budget, $700 spent+committed → still forecast at budget.
  assert.strictEqual(row(open, CARP).forecastFinalCents, 100000);
  assert.strictEqual(row(open, CARP).complete, false);
  // Electrical $500 budget, $700 spent → over: forecast at actual.
  assert.strictEqual(row(open, ELEC).forecastFinalCents, 70000);

  const done = computeProjectCost(inputs({ ...base, completeKeys: [CARP] }));
  // Carpentry ticked complete: the $300 underspend is now a saving.
  assert.strictEqual(row(done, CARP).forecastFinalCents, 70000);
  assert.strictEqual(row(done, CARP).complete, true);
  assert.strictEqual(done.totals.forecastFinalCents, 140000);
  assertTotalsAreSumOfRows(done);
});

// ── Summary Only ────────────────────────────────────────────────────────────
function summaryRow(over: Partial<ProjectCostRow>): ProjectCostRow {
  return {
    key: "k", kind: "costCode", costCodeId: "k", label: "L", categoryId: null, categoryLabel: "",
    originalBudgetCents: 0, variationsCents: 0, revisedBudgetCents: 0, billsCents: 0, labourCents: 0,
    spentCents: 0, committedCents: 0, remainingCents: 0, fixedPriceCents: 0, forecastFinalCents: 0, complete: false,
    completedAt: null, completionStatus: "open", lastChange: null, labour: null, ...over,
  };
}

check("budget tone bands: <95 under, <100 near, ≤105 at, >105 over; no budget is unbudgeted", () => {
  assert.strictEqual(budgetTone(10000, 9499), "under");
  assert.strictEqual(budgetTone(10000, 9500), "near");
  assert.strictEqual(budgetTone(10000, 10000), "at");
  assert.strictEqual(budgetTone(10000, 10500), "at");
  assert.strictEqual(budgetTone(10000, 10501), "over");
  assert.strictEqual(budgetTone(0, 1), "unbudgeted");
  assert.strictEqual(budgetTone(0, 0), "neutral");
});

check("summary only: % used by category (spent only — no POs), Other last, no dollar figures", () => {
  const rows = [
    summaryRow({ key: "a", categoryId: "c1", categoryLabel: "1 - Prelims", revisedBudgetCents: 10000, spentCents: 4000, committedCents: 1000 }),
    summaryRow({ key: "b", categoryId: "c1", categoryLabel: "1 - Prelims", revisedBudgetCents: 10000, spentCents: 5000 }),
    summaryRow({ key: "u", categoryId: null, revisedBudgetCents: 0, spentCents: 700 }),
    summaryRow({ key: "c", categoryId: "c2", categoryLabel: "2 - Structure", revisedBudgetCents: 20000, spentCents: 22000 }),
  ];
  const totals = {
    originalBudgetCents: 40000, variationsCents: 0, revisedBudgetCents: 40000, billsCents: 0, labourCents: 0,
    spentCents: 31700, committedCents: 1000, remainingCents: 0, forecastFinalCents: 0,
  };
  const out = summariseProjectCost({ rows, totals });
  assert.deepStrictEqual(out.categories, [
    { key: "c1", label: "1 - Prelims", usedPct: 45, tone: "under" },
    { key: "c2", label: "2 - Structure", usedPct: 110, tone: "over" },
    { key: "other", label: "Other", usedPct: null, tone: "unbudgeted" },
  ]);
  assert.deepStrictEqual(out.total, { usedPct: 79, tone: "under" });
  // Nothing in the summary is money: only keys, labels, whole percents, tones.
  const json = JSON.stringify(out);
  assert.ok(!/Cents/.test(json), "summary must not carry any cents field");
  assert.ok(!json.includes("31700") && !json.includes("40000"), "summary must not carry totals");
});

check("fixed price: an accepted fixed-price PO under budget replaces the budget in the forecast", () => {
  // Budget $10,000, fixed-price PO $8,000, nothing spent yet → forecast $8,000 (Day-1 saving).
  assert.strictEqual(forecastFinalCents({ revisedBudgetCents: 1_000_000, spentCents: 0, committedCents: 800_000, fixedPriceCents: 800_000 }), 800_000);
  // Same, before the PO is committed (e.g. matched bills already): floor is still the PO.
  assert.strictEqual(forecastFinalCents({ revisedBudgetCents: 1_000_000, spentCents: 300_000, committedCents: 0, fixedPriceCents: 800_000 }), 800_000);
  // Never below spent + committed: extras pushed it past the PO.
  assert.strictEqual(forecastFinalCents({ revisedBudgetCents: 1_000_000, spentCents: 700_000, committedCents: 200_000, fixedPriceCents: 800_000 }), 900_000);
  // A fixed price AT or OVER budget changes nothing: the budget stays the floor.
  assert.strictEqual(forecastFinalCents({ revisedBudgetCents: 1_000_000, spentCents: 0, committedCents: 0, fixedPriceCents: 1_200_000 }), 1_000_000);
  // Complete wins: what it actually cost.
  assert.strictEqual(forecastFinalCents({ revisedBudgetCents: 1_000_000, spentCents: 600_000, committedCents: 0, fixedPriceCents: 800_000, complete: true }), 600_000);
});

check("fixed price flows through computeProjectCost onto its cost code row", () => {
  const cost = computeProjectCost(inputs({
    estimateItems: [{ unitCostExTax: 10000, quantity: 1, wastagePercent: 0, priceIncTax: 0, taxAmount: 0, costCode: CARP }],
    variationItems: [], bills: [], billLines: [], labour: [],
    committed: [{ costCodeId: CARP, cents: 800_000 }],
    fixedPrice: [{ costCodeId: CARP, cents: 800_000 }],
  }));
  const carp = cost.rows.find((r) => r.key === CARP)!;
  assert.strictEqual(carp.fixedPriceCents, 800_000);
  assert.strictEqual(carp.forecastFinalCents, 800_000);
  assert.strictEqual(cost.totals.forecastFinalCents, 800_000);
});

check("completion status: open / complete / changed after complete (strictly later only)", () => {
  assert.deepStrictEqual(completionStatusOf(null, [{ at: "2026-12-01T00:00:00Z", source: "bill" }]), { status: "open", lastChange: null });
  const done = "2026-12-10T00:00:00.000Z";
  assert.strictEqual(completionStatusOf(done, []).status, "complete");
  // Saved before, or at the same instant as, the tick: still complete.
  assert.strictEqual(completionStatusOf(done, [{ at: "2026-12-09T23:59:59Z", source: "bill" }, { at: done, source: "po" }]).status, "complete");
  // Anything after: changed, reporting the latest one.
  const changed = completionStatusOf(done, [
    { at: "2026-12-11T00:00:00Z", source: "bill" },
    { at: new Date("2026-12-12T00:00:00Z"), source: "timesheet" },
  ]);
  assert.deepStrictEqual(changed, { status: "changed_after_complete", lastChange: { source: "timesheet", at: "2026-12-12T00:00:00.000Z" } });
});

check("changed after complete lands on the right row; forecast stays at actual", () => {
  const done = new Date("2026-12-10T00:00:00Z");
  const cost = computeProjectCost(inputs({
    estimateItems: [{ costCode: CARP, quantity: 1, unitCostExTax: 1000, wastagePercent: 0, priceIncTax: 0, taxAmount: 0 } as any],
    labour: [{ costCodeId: CARP, cents: 60000 }, { costCodeId: null, cents: 5000 }],
    completions: [{ key: CARP, completedAt: done }, { key: UNCATEGORISED_KEY, completedAt: done }],
    changes: [
      { costCodeId: CARP, at: "2026-12-09T00:00:00Z", source: "bill" },
      { costCodeId: null, at: "2026-12-11T00:00:00Z", source: "po" },
      { costCodeId: ELEC, at: "2026-12-11T00:00:00Z", source: "bill" },
    ],
  }));
  const carp = row(cost, CARP);
  assert.strictEqual(carp.completionStatus, "complete");
  assert.strictEqual(carp.completedAt, "2026-12-10T00:00:00.000Z");
  assert.strictEqual(carp.forecastFinalCents, 60000);
  const unc = row(cost, UNCATEGORISED_KEY);
  assert.strictEqual(unc.completionStatus, "changed_after_complete");
  assert.strictEqual(unc.lastChange?.source, "po");
  // Still complete for the money — the alert never changes a figure.
  assert.strictEqual(unc.complete, true);
  assert.strictEqual(unc.forecastFinalCents, 5000);
});

check("older callers passing completeKeys get complete, never changed", () => {
  const cost = computeProjectCost(inputs({
    labour: [{ costCodeId: CARP, cents: 100 }],
    completeKeys: [CARP],
    changes: [{ costCodeId: CARP, at: "2030-01-01T00:00:00Z", source: "bill" }],
  }));
  assert.strictEqual(row(cost, CARP).completionStatus, "complete");
  assert.strictEqual(row(cost, CARP).completedAt, null);
});

const RATE = 6000; // $60/h ex GST, in cents
const labourIn = (over: Partial<import("@shared/projectCost").LabourForecastInput> = {}) => ({
  costCodeId: CARP, budgetedHours: 100, hoursSpent: 0, roleId: "r1", roleName: "Carpenter",
  roleSource: "code" as const, rateCents: RATE, percentComplete: null, remainingHours: null, ...over,
});
// Carpentry: $10,000 budget at estimate charge-out.
const carpBudget = { estimateItems: [{ costCode: CARP, quantity: 1, unitCostExTax: 10000, wastagePercent: 0, priceIncTax: 0, taxAmount: 0 } as any] };

check("labour: % complete ⇄ remaining hours stay in step (from staff hours spent)", () => {
  // 40 h spent, 50 % complete → 40 h to go.
  assert.deepStrictEqual(labourProgress(40, 100, { percentComplete: 50, remainingHours: null }), { percentComplete: 50, remainingHours: 40, inputMode: "percent" });
  // 40 h spent, 60 h to go → 40 %.
  assert.deepStrictEqual(labourProgress(40, 100, { percentComplete: null, remainingHours: 60 }), { percentComplete: 40, remainingHours: 60, inputMode: "hours" });
  // % wins when both are present; 100 % → nothing left; 0 % / blanks → nulls.
  assert.strictEqual(labourProgress(40, 100, { percentComplete: 100, remainingHours: 999 }).remainingHours, 0);
  assert.strictEqual(labourProgress(40, 100, { percentComplete: 0, remainingHours: null }).inputMode, null);
  assert.strictEqual(labourProgress(40, 100, { percentComplete: null, remainingHours: null }).remainingHours, null);
});

check("labour: not started = budgeted hours × role rate (shows the Day-1 margin)", () => {
  const cost = computeProjectCost(inputs({ ...carpBudget, labourCodes: [labourIn()] }));
  const carp = row(cost, CARP);
  assert.strictEqual(carp.labour?.status, "not_started");
  assert.strictEqual(carp.labour?.notStartedCents, 600_000);
  // $10,000 charged, $6,000 to do it → forecast $6,000, not the $10,000 budget.
  assert.strictEqual(carp.forecastFinalCents, 600_000);
  assertTotalsAreSumOfRows(cost);
});

check("labour: active with remaining hours = spent + committed + remaining × rate", () => {
  const cost = computeProjectCost(inputs({
    ...carpBudget,
    labour: [{ costCodeId: CARP, cents: 240_000 }], // 40 h × $60
    labourCodes: [labourIn({ hoursSpent: 40, remainingHours: 30 })],
  }));
  const carp = row(cost, CARP);
  assert.strictEqual(carp.labour?.status, "active");
  assert.strictEqual(carp.labour?.percentComplete, 57.14);
  assert.strictEqual(carp.forecastFinalCents, 240_000 + 30 * RATE);
});

check("labour: active with nothing typed = max(not-started forecast, spent + committed)", () => {
  const under = computeProjectCost(inputs({ ...carpBudget, labour: [{ costCodeId: CARP, cents: 240_000 }], labourCodes: [labourIn({ hoursSpent: 40 })] }));
  assert.strictEqual(row(under, CARP).forecastFinalCents, 600_000);
  const over = computeProjectCost(inputs({ ...carpBudget, labour: [{ costCodeId: CARP, cents: 700_000 }], labourCodes: [labourIn({ hoursSpent: 110 })] }));
  assert.strictEqual(row(over, CARP).forecastFinalCents, 700_000);
});

check("labour: complete = spent + committed; no role = the ordinary budget rule", () => {
  const done = computeProjectCost(inputs({ ...carpBudget, labour: [{ costCodeId: CARP, cents: 240_000 }], labourCodes: [labourIn({ hoursSpent: 40, remainingHours: 30 })], completeKeys: [CARP] }));
  assert.strictEqual(row(done, CARP).labour?.status, "complete");
  assert.strictEqual(row(done, CARP).forecastFinalCents, 240_000);
  const noRole = computeProjectCost(inputs({ ...carpBudget, labourCodes: [labourIn({ rateCents: null, roleId: null, roleName: null, roleSource: null })] }));
  assert.strictEqual(row(noRole, CARP).forecastFinalCents, 1_000_000);
  // Not a labour code at all → no labour block.
  assert.strictEqual(row(noRole, CARP).labour?.notStartedCents, null);
});

check("staff hours: subcontractor timesheets left out; splits carry their own hours", () => {
  const hours = allocateStaffHours({
    timesheets: [
      { id: "t1", duration: "8", costCodeId: CARP, workItemId: null, poStatus: null },
      { id: "t2", duration: "6", costCodeId: CARP, workItemId: null, poStatus: "on_po" }, // subbie
      { id: "t3", duration: "5", costCodeId: null, workItemId: null, poStatus: null },
      { id: "t4", duration: "4", costCodeId: null, workItemId: "w1", poStatus: null },
    ],
    splits: [{ timesheetId: "t3", costCodeId: ELEC, duration: "3" }, { timesheetId: "t3", costCodeId: CARP, duration: "2" }],
    workItemCostCode: new Map([["w1", ELEC]]),
  });
  assert.strictEqual(hours.get(CARP), 10);
  assert.strictEqual(hours.get(ELEC), 7);
});

console.log(`\n${passed} passed`);
