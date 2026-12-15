/**
 * Details + Labour tune-up: the pure rules.
 * Run with:  NODE_ENV=test npx tsx server/__tests__/details-labour-tuneup.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import { targetForLabel, asTick, asIsoDate, planMove } from "../../scripts/merge-duplicate-detail-columns";
import { enoteDoneStamp, normaliseIsoDate, initialsOf } from "@shared/enoteDone";
import {
  BUILT_IN_PROPERTIES, defaultViewsPref, parseViewsPref, visibleProperties, toggleInView,
  moveProperty, reorderProperty, addView, nextCategory, formatPropertyDate,
} from "../../client/src/components/estimates/detailsProperties";
import { labourRowCounts, labourHours, labourStatusOf, formatHours } from "../../client/src/components/estimates/labourRules";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log("Duplicate columns (§3)");
check("labels that duplicate a built-in, any case / punctuation", () => {
  assert.equal(targetForLabel("RFI", "checkbox"), "rfiRequired");
  assert.equal(targetForLabel(" rfi? ", "text"), "rfiRequired");
  assert.equal(targetForLabel("RFQ", "checkbox"), "rfqRequired");
  assert.equal(targetForLabel("RFQ  Sent", "text"), "rfqDate");
  assert.equal(targetForLabel("RFQ sent", "checkbox"), "rfqRequired");
  assert.equal(targetForLabel("Labour:", "checkbox"), "labourRequired");
  assert.equal(targetForLabel("Labor", "text"), "labourRequired");
  assert.equal(targetForLabel("Labour hours", "number"), null);
  assert.equal(targetForLabel("RFQ supplier", "text"), null);
});
check("tick-ish text", () => {
  assert.equal(asTick(true), true);
  assert.equal(asTick("Yes"), true);
  assert.equal(asTick("x"), true);
  assert.equal(asTick("no"), false);
  assert.equal(asTick(""), false);
  assert.equal(asTick("maybe"), null);
});
check("dates: dd/mm/yy, dd/mm/yyyy, ISO; nonsense is null", () => {
  assert.equal(asIsoDate("12/12/26"), "2026-12-12");
  assert.equal(asIsoDate("1/3/2026"), "2026-03-01");
  assert.equal(asIsoDate("2026-11-17"), "2026-11-17");
  assert.equal(asIsoDate("2026-11-17T00:00:00Z"), "2026-11-17");
  assert.equal(asIsoDate("31/02/2026"), null);
  assert.equal(asIsoDate("next week"), null);
});
const empty = { rfiRequired: false, rfqRequired: false, rfqDate: null, labourRequired: false };
check("copies only where the built-in is empty", () => {
  assert.deepEqual(planMove("rfiRequired", "RFI", true, empty), { kind: "set", field: "rfiRequired", value: true });
  assert.deepEqual(planMove("rfiRequired", "RFI", true, { ...empty, rfiRequired: true }), { kind: "skip-has-value" });
  assert.deepEqual(planMove("rfqDate", "RFQ sent", "12/12/26", empty), { kind: "set", field: "rfqDate", value: "2026-12-12" });
  assert.deepEqual(planMove("rfqDate", "RFQ sent", "1/1/27", { ...empty, rfqDate: "2026-12-01" }), { kind: "skip-has-value" });
});
check("a value that isn't a tick or date goes to notes, never lost", () => {
  assert.deepEqual(planMove("rfqDate", "RFQ sent", "asked Bob", empty), { kind: "note", text: "RFQ sent: asked Bob" });
  assert.deepEqual(planMove("labourRequired", "Labour", "2 days", empty), { kind: "note", text: "Labour: 2 days" });
  assert.deepEqual(planMove("labourRequired", "Labour", "", empty), { kind: "skip-empty" });
  assert.deepEqual(planMove("rfqDate", "RFQ sent", "yes", empty), { kind: "set", field: "rfqRequired", value: true });
});

console.log("Done stamp (§5)");
check("ticking done stamps who and when; unticking clears", () => {
  const on = enoteDoneStamp({ completed: true }, { completed: false }, "u1");
  assert.equal(on.completedBy, "u1");
  assert.ok(on.completedAt instanceof Date);
  assert.deepEqual(enoteDoneStamp({ completed: false }, { completed: true }, "u1"), { completedAt: null, completedBy: null });
  assert.deepEqual(enoteDoneStamp({ completed: true }, { completed: true }, "u2"), {}, "re-ticking keeps the first stamp");
  assert.deepEqual(enoteDoneStamp({ brainstormNotes: "x" }, { completed: false }, "u1"), {});
});
check("RFQ date accepts ISO only on the API", () => {
  assert.equal(normaliseIsoDate("2026-12-12"), "2026-12-12");
  assert.equal(normaliseIsoDate(""), null);
  assert.equal(normaliseIsoDate(null), null);
  assert.equal(normaliseIsoDate("12/12/26"), undefined);
  assert.equal(normaliseIsoDate("2026-02-31"), undefined);
});
check("initials", () => {
  assert.equal(initialsOf("Jed Smith"), "JS");
  assert.equal(initialsOf("cher"), "C");
});

console.log("Views (§7)");
const all = BUILT_IN_PROPERTIES;
check("defaults: Sweep / Estimating / Take-off, Item + Done always", () => {
  const p = defaultViewsPref();
  assert.deepEqual(p.views.map((v) => v.name), ["Sweep", "Estimating", "Take-off"]);
  assert.deepEqual(visibleProperties(all, p).map((x) => x.id), ["item", "required", "brainstorm", "rfi", "rfq", "rfqDate", "labour", "done"]);
  assert.deepEqual(visibleProperties(all, { ...p, active: "estimating" }).map((x) => x.id), ["item", "estimated", "estimatorNotes", "done"]);
  assert.deepEqual(visibleProperties(all, { ...p, active: "takeoff" }).map((x) => x.id), ["item", "takeOffReview", "revisit", "revisitReason", "done"]);
});
check("status is hidden by default and can be shown", () => {
  const p = defaultViewsPref();
  assert.ok(!visibleProperties(all, p).some((x) => x.id === "status"));
  const q = toggleInView(p, "sweep", "status");
  assert.ok(visibleProperties(all, q).some((x) => x.id === "status"));
});
check("Item and Done can't be hidden", () => {
  const p = defaultViewsPref();
  assert.equal(toggleInView(p, "sweep", "done"), p);
  assert.equal(toggleInView(p, "sweep", "item"), p);
});
check("move left/right and drag reorder; Item stays first", () => {
  const p = defaultViewsPref();
  const q = moveProperty(all, p, "rfi", -1);
  assert.deepEqual(visibleProperties(all, q).map((x) => x.id).slice(0, 4), ["item", "required", "rfi", "brainstorm"]);
  const r = reorderProperty(all, p, "labour", "required");
  assert.deepEqual(visibleProperties(all, r).map((x) => x.id).slice(0, 3), ["item", "labour", "required"]);
});
check("a new custom property goes before Done", () => {
  const withCustom = [...all, { id: "c1", label: "Allowance $", type: "number" as const, builtIn: false }];
  const p = toggleInView(defaultViewsPref(), "sweep", "c1", true);
  const ids = visibleProperties(withCustom, p).map((x) => x.id);
  assert.deepEqual(ids.slice(-2), ["c1", "done"]);
});
check("a broken saved pref falls back to defaults", () => {
  assert.deepEqual(parseViewsPref(null), defaultViewsPref());
  assert.deepEqual(parseViewsPref({ views: "x" }).views.length, 3);
  assert.equal(parseViewsPref({ views: [{ id: "a", name: "A", props: ["rfi"] }], active: "zz" }).active, "a");
});
check("+ View copies the current view", () => {
  const p = addView(defaultViewsPref(), "Mine", "v1");
  assert.equal(p.active, "v1");
  assert.deepEqual(p.views[3].props, p.views[0].props);
});
check("Next category skips not-required ones", () => {
  assert.equal(nextCategory(["A", "C", "D"], "A"), "C");
  assert.equal(nextCategory(["A", "C"], "C"), null);
  assert.equal(nextCategory(["A", "C"], "B"), "A");
});
check("dates in the company format, AU by default with the year", () => {
  assert.equal(formatPropertyDate("2026-11-17"), "17 Nov 2026");
  assert.equal(formatPropertyDate("2026-11-17", "DD/MM/YYYY"), "17 Nov 2026");
  assert.equal(formatPropertyDate("2026-11-17", "MM/DD/YYYY"), "Nov 17, 2026");
  assert.equal(formatPropertyDate("2026-11-17", "YYYY-MM-DD"), "2026-11-17");
  assert.equal(formatPropertyDate(null), "");
});

console.log("Labour (§11)");
check("a row counts only when item, men and hours are all filled", () => {
  assert.equal(labourRowCounts({ description: "Frame", numMen: 2, hoursPerMan: 8 }), true);
  assert.equal(labourRowCounts({ description: " ", numMen: 2, hoursPerMan: 8 }), false);
  assert.equal(labourRowCounts({ description: "Frame", numMen: 0, hoursPerMan: 8 }), false);
  assert.equal(labourRowCounts({ description: "Frame", numMen: 2, hoursPerMan: 0 }), false);
});
check("hours = men × hours over the rows that count", () => {
  assert.equal(labourHours([
    { description: "a", numMen: 2, hoursPerMan: 8 },
    { description: "", numMen: 3, hoursPerMan: 8 },
    { description: "b", numMen: 1, hoursPerMan: 0 },
    { description: "c", numMen: 1.5, hoursPerMan: 4 },
  ]), 22);
});
check("status dot reads the stored status safely", () => {
  assert.equal(labourStatusOf("not_required"), "not_required");
  assert.equal(labourStatusOf("complete"), "complete");
  assert.equal(labourStatusOf("???"), "not_complete");
  assert.equal(formatHours(1234.5), "1,234.5");
  assert.equal(formatHours(16), "16");
});

console.log(`\n${passed} passed`);
