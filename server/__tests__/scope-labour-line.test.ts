/**
 * Scope page labour line (Part B). Run with:
 *   npx tsx server/__tests__/scope-labour-line.test.ts
 *
 *  - figures are the Forecast's own (computeProjectCost → row.labour), never recalculated
 *  - the API shape carries hours only: no cents at all
 *  - colour rule at its thresholds (one constant)
 *  - a TEAM role user limited to on-site labour categories: sees those codes'
 *    hours and % complete, never other categories' codes, never $
 */
import assert from "node:assert/strict";
import { computeProjectCost } from "@shared/projectCost";
import { filterLabourHoursRows, labourHoursCategoryScope } from "@shared/labourHoursScope";
import {
  SCOPE_LABOUR_THRESHOLDS,
  scopeLabourLabel,
  scopeLabourTone,
  summariseScopeLabour,
  toScopeLabourCodes,
  type ScopeLabourCode,
} from "@shared/scopeLabour";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✗ ${name}\n    ${(e as Error).message}`); }
};

const labourInput = (costCodeId: string, budgetedHours: number, hoursSpent: number, percentComplete: number | null) => ({
  costCodeId, budgetedHours, hoursSpent,
  roleId: "r1", roleName: "Carpenter", roleSource: "code" as const, rateCents: 9500,
  percentComplete, remainingHours: null,
});

// A project like 30 Golfers: 126 Demolition (on-site), 110 Supervision (management).
const cost = computeProjectCost({
  costCodes: [
    { id: "cc-126", code: "126", title: "Demolition", categoryId: "cat-onsite" },
    { id: "cc-110", code: "110", title: "Supervision", categoryId: "cat-mgmt" },
    { id: "cc-300", code: "300", title: "Carpentry materials", categoryId: "cat-onsite" },
  ],
  categories: [
    { id: "cat-onsite", code: "1", title: "Labour on-site" },
    { id: "cat-mgmt", code: "2", title: "Labour management" },
  ],
  estimateItems: [],
  variationItems: [],
  bills: [],
  billLines: [],
  labour: [{ costCodeId: "cc-126", cents: 916750 }, { costCodeId: "cc-110", cents: 120000 }],
  committed: [],
  labourCodes: [labourInput("cc-126", 337, 96.5, 30), labourInput("cc-110", 40, 12, null)],
});

console.log("scope labour line");

test("figures are the Forecast row's labour figures, exactly", () => {
  const codes = toScopeLabourCodes(cost.rows);
  const row = cost.rows.find((r) => r.costCodeId === "cc-126")!;
  const c = codes.find((x) => x.costCodeId === "cc-126")!;
  assert.equal(c.hoursSpent, row.labour!.hoursSpent);
  assert.equal(c.budgetedHours, row.labour!.budgetedHours);
  assert.equal(c.percentComplete, row.labour!.percentComplete);
  assert.deepEqual([c.label, c.hoursSpent, c.budgetedHours, c.percentComplete], ["126 Demolition", 96.5, 337, 30]);
});

test("only labour-flagged cost codes are offered", () => {
  assert.deepEqual(toScopeLabourCodes(cost.rows).map((c) => c.costCodeId).sort(), ["cc-110", "cc-126"]);
});

test("API shape carries no $ — no cents keys, no money values", () => {
  for (const c of toScopeLabourCodes(cost.rows)) {
    assert.deepEqual(Object.keys(c).sort(), ["budgetedHours", "categoryId", "costCodeId", "hoursSpent", "label", "percentComplete"]);
    assert.ok(!JSON.stringify(c).includes("916750"));
    assert.ok(!JSON.stringify(c).toLowerCase().includes("cents"));
  }
});

test("label drops the Forecast's dash", () => {
  assert.equal(scopeLabourLabel("126 - Demolition"), "126 Demolition");
  assert.equal(scopeLabourLabel("Demolition"), "Demolition");
});

test("thresholds live in one constant", () => {
  assert.deepEqual(SCOPE_LABOUR_THRESHOLDS, { amberPoints: 10, redPoints: 25 });
});

test("colour: neutral up to 10 points ahead, amber past 10, red past 25", () => {
  // 100 h budget: used % = hours used.
  assert.equal(scopeLabourTone(40, 100, 30), "neutral"); // exactly 10 ahead
  assert.equal(scopeLabourTone(40.5, 100, 30), "amber");
  assert.equal(scopeLabourTone(55, 100, 30), "amber"); // exactly 25 ahead
  assert.equal(scopeLabourTone(55.5, 100, 30), "red");
  assert.equal(scopeLabourTone(20, 100, 30), "neutral"); // behind is fine
});

test("colour: over budget is red, with or without % complete", () => {
  assert.equal(scopeLabourTone(101, 100, 99), "red");
  assert.equal(scopeLabourTone(101, 100, null), "red");
  assert.equal(scopeLabourTone(5, 0, null), "red");
});

test("colour: no % complete → only over-budget colours", () => {
  assert.equal(scopeLabourTone(99, 100, null), "neutral");
  assert.equal(scopeLabourTone(0, 0, null), "neutral");
});

test("30 Golfers example: 96.5 / 337 h at 30% complete is neutral", () => {
  const s = summariseScopeLabour(toScopeLabourCodes(cost.rows).filter((c) => c.costCodeId === "cc-126"))!;
  assert.equal(s.hoursSpent, 96.5);
  assert.equal(s.budgetedHours, 337);
  assert.equal(s.percentComplete, 30);
  assert.equal(s.tone, "neutral"); // 28.6% used vs 30% complete
});

test("several codes: hours summed; % complete only when every code has one", () => {
  const codes = toScopeLabourCodes(cost.rows);
  const s = summariseScopeLabour(codes)!;
  assert.equal(s.hoursSpent, 108.5);
  assert.equal(s.budgetedHours, 377);
  assert.equal(s.percentComplete, null); // 110 has none
  const both: ScopeLabourCode[] = codes.map((c) => ({ ...c, percentComplete: c.costCodeId === "cc-110" ? 50 : 30 }));
  assert.equal(summariseScopeLabour(both)!.percentComplete, Math.round(((30 * 337 + 50 * 40) / 377) * 100) / 100);
  assert.equal(summariseScopeLabour([]), null); // no link → no line
});

test("team role limited to on-site labour: sees 126's hours, not 110, never $", () => {
  const teamRole = [{ key: "financial.budget_labour", allowedActions: ["view"], viewScope: "cost_categories", viewableRoleIds: ["cat-onsite"] }];
  const categories = labourHoursCategoryScope(teamRole);
  const categoryOf = new Map<string, string | null>([["cc-126", "cat-onsite"], ["cc-110", "cat-mgmt"], ["cc-300", "cat-onsite"]]);
  // Exactly what GET /api/projects/:id/scope-labour sends this user.
  const sent = filterLabourHoursRows(toScopeLabourCodes(cost.rows), categories, categoryOf);
  assert.deepEqual(sent.map((c) => c.costCodeId), ["cc-126"]);
  assert.deepEqual([sent[0].hoursSpent, sent[0].budgetedHours, sent[0].percentComplete], [96.5, 337, 30]);
  assert.ok(!/cents|\$/i.test(JSON.stringify(sent)));
  // A group linked to both codes shows only what this user may see.
  assert.equal(summariseScopeLabour(sent)!.budgetedHours, 337);
});

test("team role WITHOUT budget_labour (hours for all, 12-16): gets every code's hours, no $", () => {
  // A site role with scope access but no Labour Hours / budget / cost ticks.
  const teamRole = [
    { key: "projects.view", allowedActions: ["view"] },
    { key: "financial.budget_actuals", allowedActions: [] },
  ];
  const categories = labourHoursCategoryScope(teamRole);
  assert.equal(categories, null); // no category limit to apply
  const categoryOf = new Map<string, string | null>([["cc-126", "cat-onsite"], ["cc-110", "cat-mgmt"]]);
  const sent = filterLabourHoursRows(toScopeLabourCodes(cost.rows), categories, categoryOf);
  assert.deepEqual(sent.map((c) => c.costCodeId).sort(), ["cc-110", "cc-126"]);
  const c126 = sent.find((c) => c.costCodeId === "cc-126")!;
  assert.deepEqual([c126.hoursSpent, c126.budgetedHours, c126.percentComplete], [96.5, 337, 30]);
  // Hours only: the shape has no money field for anyone, so no role can get $.
  for (const c of sent) {
    assert.deepEqual(Object.keys(c).sort(), ["budgetedHours", "categoryId", "costCodeId", "hoursSpent", "label", "percentComplete"]);
  }
  assert.ok(!/cents|amount|cost"|price|rate|\$/i.test(JSON.stringify(sent)));
});

console.log(`\n${passed} passed${failed ? `, ${failed} failed` : ""}`);
if (failed) process.exit(1);
