/**
 * Business dashboard widgets rebuilt to the "Morada UI Review" Figma:
 *   shared/dashboardVariations.ts — Variations Pending (server-side $ strip)
 *   shared/dashboardTimesheets.ts — Timesheets Summary (hours = Timesheets page)
 *   shared/dashboardRetired.ts    — retired widgets swapped in saved layouts
 *
 * Run: npx tsx server/__tests__/business-dashboard-widgets.test.ts
 */
import assert from "node:assert";
import { buildVariationsPending, variationWidgetStatus } from "@shared/dashboardVariations";
import { summariseWeek, missingBreak } from "@shared/dashboardTimesheets";
import { migrateRetiredWidgets } from "@shared/dashboardRetired";
import { buildAlerts, filterAlerts, labelFor, type AlertItem } from "@shared/dashboardAlerts";
import { boardStagesFromStatuses } from "@shared/dashboardJobs";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

check("Active Projects columns are the project statuses, in Field Settings order", () => {
  const opts = [
    { id: "p-con", key: "construction", name: "Construction", sortOrder: 2 },
    { id: "p-lead", key: "lead", name: "Lead", sortOrder: 0 },
    { id: "p-pre", key: "pre_construction", name: "Pre-Construction", sortOrder: 1 },
    { id: "p-post", key: "post_construction", name: "Post Construction", sortOrder: 3 },
    { id: "a", parentId: "p-con", key: "frame", name: "Frame", sortOrder: 1 },
    { id: "b", parentId: "p-con", key: "slab", name: "Slab", sortOrder: 0 },
    { id: "c", parentId: "p-pre", key: "fdp", name: "FDP", sortOrder: 0 },
    { id: "d", parentId: "p-lead", key: "lead_new", name: "New", sortOrder: 0 },
    { id: "e", parentId: "p-post", key: "defects", name: "Defects", sortOrder: 0 },
    { id: "f", parentId: "p-con", key: "old", name: "Old", sortOrder: 2, isActive: false },
    // Renamed parent key: its own systemPhase still places it.
    { id: "g", parentId: "p-con", key: "lockup", name: "Lock-up", sortOrder: 3, systemPhase: "construction" },
  ];
  const cols = boardStagesFromStatuses(opts);
  assert.deepStrictEqual(cols.map((c) => `${c.phase}:${c.key}`), [
    "pre_construction:fdp",
    "construction:slab",
    "construction:frame",
    "construction:lockup",
  ]);
  // An inactive status stays a column while a job still holds it.
  assert.ok(boardStagesFromStatuses(opts, new Set(["old"])).some((c) => c.key === "old"));
});


const now = new Date("2026-12-11T10:00:00Z");
const rows = [
  { id: "a", variationNumber: "VO-1", name: "Tiles", projectId: "p1", status: "action", subtotal: 100000, totalAmount: 110000, portalSentAt: null, createdAt: "2026-12-08T00:00:00Z" },
  { id: "b", variationNumber: "VO-2", name: "Deck", projectId: "p1", status: "pending", subtotal: 50000, totalAmount: 55000, portalSentAt: "2026-11-25T00:00:00Z", createdAt: "2026-11-20T00:00:00Z" },
  { id: "c", variationNumber: "VO-3", name: "Idea", projectId: "p2", status: "draft", subtotal: 1000, totalAmount: 1100, portalSentAt: null, createdAt: "2026-12-10T00:00:00Z" },
];
const base = { projectNames: new Map([["p1", "10 Wilson St"], ["p2", "Bay Rd"]]), lastSentAt: new Map<string, string>(), now };

check("Pricing = action not sent, Sent = pending or anything sent", () => {
  assert.equal(variationWidgetStatus("action", null), "pricing");
  assert.equal(variationWidgetStatus("action", "2026-12-01"), "sent");
  assert.equal(variationWidgetStatus("pending", null), "sent");
  assert.equal(variationWidgetStatus("approved", null), null);
});

check("Financial users get values, totals and oldest first", () => {
  const r = buildVariationsPending(rows, { ...base, canMoney: true, includeDraft: false });
  assert.deepStrictEqual(r.variations.map((v) => v.id), ["b", "a"]);
  assert.equal(r.variations[0].days, 16);
  assert.equal(r.variations[1].amountEx, 1000);
  assert.equal(r.totals!.inc, 1650);
  assert.equal(r.totals!.sentEx, 500);
  assert.deepStrictEqual(r.counts, { all: 2, pricing: 1, sent: 1, draft: 0 });
});

check("Non-financial users get NO dollar keys at all", () => {
  const r = buildVariationsPending(rows, { ...base, canMoney: false, includeDraft: true });
  const json = JSON.stringify(r);
  assert.ok(!("totals" in r));
  for (const v of r.variations) assert.ok(!("amountEx" in v) && !("amountInc" in v));
  assert.ok(!/amount|total/i.test(json), json);
  assert.equal(r.counts.draft, 1);
});

check("Timesheets: hours = duration, each entry counted once, rejected left out", () => {
  const keys = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"];
  const e = (id: string, userId: string, date: string, duration: string, status: string, breakDuration = "0.5") =>
    ({ id, userId, projectId: "p1", date, duration, breakDuration, status });
  const s = summariseWeek(
    [
      e("1", "u1", "2026-12-07", "8", "approved"),
      e("2", "u1", "2026-12-08", "7.5", "submitted"),
      e("3", "u2", "2026-12-08", "6", "submitted", "0"),
      e("4", "u2", "2026-12-09", "4", "rejected"),
      e("5", "u3", "2026-12-14", "8", "submitted"), // next week
    ],
    keys,
    { groupBy: "person", awaitingOnly: true },
  );
  assert.equal(s.logged, 21.5);
  assert.equal(s.approved, 8);
  assert.equal(s.awaitingCount, 2);
  assert.equal(s.awaitingHours, 13.5);
  assert.equal(s.awaitingPeople, 2);
  assert.deepStrictEqual(s.queue.map((q) => [q.key, q.status]), [["u2", "review"], ["u1", "submitted"]]);
  assert.equal(s.days[1].hours, 13.5);
});

check("A 5h+ shift with no break needs review", () => {
  assert.ok(missingBreak({ id: "x", userId: "u", projectId: null, date: "2026-12-08", duration: "6", breakDuration: "0", status: "submitted" }));
  assert.ok(!missingBreak({ id: "x", userId: "u", projectId: null, date: "2026-12-08", duration: "4.5", breakDuration: "0", status: "submitted" }));
});

check("Retired widgets swap in place, or drop when the replacement is there", () => {
  const m = migrateRetiredWidgets([
    { id: "1", type: "businessKPIs" },
    { id: "2", type: "businessPnL", title: "P&L" },
    { id: "3", type: "businessCashFlow" },
    { id: "4", type: "businessFleetDue" },
  ]);
  assert.deepStrictEqual(m.widgets.map((w) => [w.id, w.type]), [["1", "businessKPIs"], ["2", "businessFinancials"], ["4", "businessAlerts"]]);
  assert.equal(m.notes.length, 3);
  const unchanged = migrateRetiredWidgets([{ id: "1", type: "businessKPIs" }]);
  assert.equal(unchanged.changed, false);
});

const A = (key: string, due: string | null, extra: Partial<AlertItem> = {}): AlertItem => ({
  key, category: "assets", source: "asset_compliance", title: key, context: "Hilux", due, verb: "expires", href: "/x", ...extra,
});
const aNow = new Date("2026-12-11T01:00:00Z");

check("Alerts: overdue = urgent, within 30d = coming up, beyond = left out", () => {
  const r = buildAlerts(
    [A("rego:1", "2026-12-09", { amountCents: 85000 }), A("rego:2", "2026-12-20"), A("rego:3", "2027-03-01"), A("var:1", null, { verb: "waiting", waitingDays: 16, urgent: true, category: "variations" })],
    { today: "2026-12-11", now: aNow, canMoney: true, states: [] },
  );
  assert.deepStrictEqual(r.rows.map((x) => [x.key, x.urgent, x.label]), [
    ["var:1", true, "Waiting 16d"],
    ["rego:1", true, "Expired 2d ago"],
    ["rego:2", false, "Expires in 9d"],
  ]);
  assert.equal(r.rows[1].amountCents, 85000);
});

check("Alerts: no amounts without the financial permission", () => {
  const r = buildAlerts([A("rego:1", "2026-12-09", { amountCents: 85000 })], { today: "2026-12-11", now: aNow, canMoney: false, states: [] });
  assert.ok(!("amountCents" in r.rows[0]));
});

check("Alerts: snooze hides until it ends; dismiss holds until the date changes", () => {
  const items = [A("a:1", "2026-12-12"), A("a:2", "2026-12-13"), A("a:3", "2026-12-14")];
  const r = buildAlerts(items, {
    today: "2026-12-11", now: aNow, canMoney: true,
    states: [
      { alertKey: "a:1", fingerprint: null, snoozedUntil: "2026-12-18T00:00:00Z", dismissedAt: null },
      { alertKey: "a:2", fingerprint: "2026-12-13", snoozedUntil: null, dismissedAt: "2026-12-10T00:00:00Z" },
      { alertKey: "a:3", fingerprint: "2026-11-14", snoozedUntil: null, dismissedAt: "2026-11-01T00:00:00Z" }, // renewed since
    ],
  });
  assert.deepStrictEqual(r.rows.map((x) => x.key), ["a:3"]);
});

check("Alerts: the widget's lookahead and categories filter", () => {
  const r = buildAlerts([A("a:1", "2026-12-20"), A("t:1", "2026-12-12", { category: "tasks", verb: "due" })], { today: "2026-12-11", now: aNow, canMoney: true, states: [] });
  const cats = { assets: true, money: true, variations: true, compliance: true, tasks: false };
  assert.deepStrictEqual(filterAlerts(r.rows, cats, 7).map((x) => x.key), []);
  assert.deepStrictEqual(filterAlerts(r.rows, cats, 14).map((x) => x.key), ["a:1"]);
  assert.equal(labelFor("due", -3), "3d overdue");
});

console.log(`\nbusiness-dashboard-widgets: ${passed} passed`);
