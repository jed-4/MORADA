/**
 * Business dashboard + Business Tasks blockers (12-13):
 *   shared/taskStatusLabel.ts — never show a raw status key
 *   shared/dashboardAlerts.ts — alert amounts follow the dashboard's GST switch
 *
 * Run: npx tsx server/__tests__/business-blockers-1213.test.ts
 */
import assert from "node:assert";
import { taskStatusLabel, isGeneratedStatusKey, UNKNOWN_STATUS_LABEL, NO_STATUS_LABEL } from "@shared/taskStatusLabel";
import { alertAmount, buildAlerts, type AlertItem } from "@shared/dashboardAlerts";

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

console.log("taskStatusLabel");
const options = [
  { key: "todo", id: "a1", name: "To Do" },
  { key: "New_option_1759127717846", id: "b2", name: "Waiting on client" },
];
test("custom option key → its name", () => {
  assert.equal(taskStatusLabel("New_option_1759127717846", options), "Waiting on client");
});
test("matches an option by id too", () => {
  assert.equal(taskStatusLabel("b2", options), "Waiting on client");
});
test("orphaned generated key → Unknown status, never the key", () => {
  const s = taskStatusLabel("New_option_1759999999999", options);
  assert.equal(s, UNKNOWN_STATUS_LABEL);
  assert.ok(!s.includes("option"));
});
test("orphaned uuid → Unknown status", () => {
  assert.equal(taskStatusLabel("3f2504e0-4f89-11d3-9a0c-0305e82c3301", []), UNKNOWN_STATUS_LABEL);
});
test("built-in keys without options read properly", () => {
  assert.equal(taskStatusLabel("in-progress", []), "In Progress");
  assert.equal(taskStatusLabel("done", []), "Done");
});
test("plain unknown key is tidied", () => {
  assert.equal(taskStatusLabel("on_hold", []), "On hold");
});
test("empty → No status", () => {
  assert.equal(taskStatusLabel("", options), NO_STATUS_LABEL);
  assert.equal(taskStatusLabel(null, options), NO_STATUS_LABEL);
});
test("isGeneratedStatusKey", () => {
  assert.ok(isGeneratedStatusKey("New_option_1759127717846"));
  assert.ok(!isGeneratedStatusKey("in-progress"));
});

console.log("alert amounts");
const variation: AlertItem = {
  key: "variation:v1", category: "variations", source: "variation", title: "VAR-001 · Deck", context: "Job",
  due: null, verb: "waiting", waitingDays: 12, urgent: true, amountCents: 687500, amountExCents: 625000, href: "/x",
};
const invoice: AlertItem = {
  key: "client_invoice:i1", category: "money", source: "client_invoice", title: "INV-1 unpaid", context: "Job",
  due: "2026-12-01", verb: "due", amountCents: 110000, href: "/y",
};
const opts = { today: "2026-12-13", now: new Date("2026-12-13T00:00:00Z"), states: [] };
test("VAR-001 shows ex GST on ex basis — same figure as Variations Pending", () => {
  const { rows } = buildAlerts([variation], { ...opts, canMoney: true });
  assert.deepEqual(alertAmount(rows[0], "ex"), { cents: 625000, basis: "ex" });
  assert.deepEqual(alertAmount(rows[0], "inc"), { cents: 687500, basis: "inc" });
});
test("no ex figure (invoice balance) → inc, labelled inc", () => {
  const { rows } = buildAlerts([invoice], { ...opts, canMoney: true });
  assert.deepEqual(alertAmount(rows[0], "ex"), { cents: 110000, basis: "inc" });
});
test("no money permission → neither amount sent", () => {
  const { rows } = buildAlerts([variation], { ...opts, canMoney: false });
  assert.equal(rows[0].amountCents, undefined);
  assert.equal(rows[0].amountExCents, undefined);
  assert.equal(alertAmount(rows[0], "ex"), null);
});

console.log(`\n${passed} passed`);
