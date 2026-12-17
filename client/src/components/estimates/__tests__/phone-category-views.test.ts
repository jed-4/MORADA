/**
 * Round 9 (Figma 4b): the phone's Details and Labour tabs. Run with:
 *   npx tsx client/src/components/estimates/__tests__/phone-category-views.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  defaultGroupKey,
  detailChipText,
  detailItemMuted,
  detailItemTicked,
  detailStatus,
  labourChipText,
  labourHoursText,
  labourRailStatus,
  labourTaskHoursText,
  phoneDetailGroups,
  phoneLabourItems,
} from "../phoneCategoryModel";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

const here = dirname(fileURLToPath(import.meta.url));
const src = (f: string) => readFileSync(join(here, "..", f), "utf8");

const rows = [
  { id: "1", groupName: "Demolition", categoryName: "Strip out", required: true, completed: true },
  { id: "2", groupName: "Demolition", categoryName: "Skip bins", required: null, completed: false },
  { id: "3", groupName: "Electrical", categoryName: "Switchboard", required: false, completed: false },
  { id: "4", groupName: "Plumbing", categoryName: "Hot water", required: true, completed: true },
  { id: "5", groupName: "Demolition", categoryName: "Asbestos", required: false, completed: false },
];

test("groups keep first-appearance order, then stored categories with no rows", () => {
  const { required, notRequired } = phoneDetailGroups(rows, [{ groupName: "Roofing", isRequired: true }]);
  assert.deepEqual(required.map((g) => g.name), ["Demolition", "Plumbing", "Roofing"]);
  assert.deepEqual(notRequired.map((g) => g.name), ["Electrical"]);
});

test("stored flag wins over the inferred rule", () => {
  const { required, notRequired } = phoneDetailGroups(rows, [{ groupName: "Plumbing", isRequired: false }, { groupName: "Electrical", isRequired: true }]);
  assert.deepEqual(required.map((g) => g.name), ["Demolition", "Electrical"]);
  assert.deepEqual(notRequired.map((g) => g.name), ["Plumbing"]);
});

test("status: not required / complete / open", () => {
  const { required, notRequired } = phoneDetailGroups(rows, []);
  const by = (n: string) => [...required, ...notRequired].find((g) => g.name === n)!;
  assert.equal(by("Demolition").status, "open");
  assert.equal(by("Plumbing").status, "complete");
  assert.equal(by("Electrical").status, "not_required");
  assert.equal(detailStatus(true, []), "open"); // no items is never complete
});

test("counts: done/total over required items, chip text", () => {
  const { required } = phoneDetailGroups(rows, []);
  const demo = required.find((g) => g.name === "Demolition")!;
  assert.equal(demo.done, 1);
  assert.equal(demo.total, 2);
  assert.equal(demo.right, "1/2");
  assert.equal(detailChipText(demo.done, demo.total), "1 / 2 done");
});

test("default selection = first required, else first", () => {
  const g = phoneDetailGroups(rows, []);
  assert.equal(defaultGroupKey(g.required, g.notRequired), "Demolition");
  const off = phoneDetailGroups([rows[2]], []);
  assert.equal(defaultGroupKey(off.required, off.notRequired), "Electrical");
  assert.equal(defaultGroupKey([], []), "");
});

test("item tick and muting", () => {
  assert.equal(detailItemTicked({ id: "a", groupName: "x", required: null }), true);
  assert.equal(detailItemTicked({ id: "a", groupName: "x", required: false }), false);
  assert.equal(detailItemMuted(true, { id: "a", groupName: "x", required: false }), true);
  assert.equal(detailItemMuted(false, { id: "a", groupName: "x", required: true }), true);
  assert.equal(detailItemMuted(true, { id: "a", groupName: "x", required: null }), false);
});

test("labour hours text", () => {
  assert.equal(labourHoursText(38), "38 h");
  assert.equal(labourHoursText(12.25), "12.3 h");
  assert.equal(labourHoursText(null), "0 h");
  assert.equal(labourChipText(15), "15 hrs");
  assert.equal(labourTaskHoursText({ description: "Frame", numMen: 2, hoursPerMan: 4 }), "8");
  assert.equal(labourTaskHoursText({ description: "Frame", numMen: 2, hoursPerMan: 0 }), "–");
  assert.equal(labourTaskHoursText({ description: "", numMen: 2, hoursPerMan: 4 }), "–");
});

test("labour split and status", () => {
  const cats = [
    { id: "a", name: "Framing", status: "complete", isRequired: true, totalHours: 40 },
    { id: "b", name: "Fit-off", status: "not_complete", isRequired: false, totalHours: 6 },
    { id: "c", name: "Prelims", status: "not_required", isRequired: true, totalHours: 0 },
    { id: "d", name: "Decking", status: "not_complete", isRequired: true, totalHours: 12 },
  ];
  const { required, notRequired } = phoneLabourItems(cats);
  assert.deepEqual(required.map((c) => c.key), ["a", "d"]);
  assert.deepEqual(notRequired.map((c) => c.key), ["b", "c"]);
  assert.equal(required[0].status, "complete");
  assert.equal(required[1].status, "open");
  assert.equal(required[1].right, "12 h");
  assert.equal(labourRailStatus(cats[1]), "not_required");
});

for (const f of ["PhoneDetailsList.tsx", "PhoneLabourList.tsx"]) {
  const s = src(f);
  test(`${f}: uses the shared picker + header from ./CategoryRail`, () => {
    assert.match(s, /import \{[^}]*CategoryHeader[^}]*\} from "\.\/CategoryRail"/);
    assert.match(s, /import \{[^}]*CategoryPhonePicker[^}]*\} from "\.\/CategoryRail"/);
    assert.match(s, /<CategoryPhonePicker/);
    assert.match(s, /<CategoryHeader/);
    assert.match(s, /<CategoryRequiredChip [^\n]*\breadOnly\b/);
  });
  test(`${f}: no add line on phone`, () => {
    assert.doesNotMatch(s, /AddLineGhost/);
    assert.doesNotMatch(s, /\+ Add line/);
  });
  test(`${f}: reads only (no apiRequest, no writes)`, () => {
    assert.doesNotMatch(s, /apiRequest/);
    assert.doesNotMatch(s, /useMutation/);
    assert.doesNotMatch(s, /["'](POST|PATCH|PUT|DELETE)["']/);
    assert.doesNotMatch(s, /method:/);
  });
}

test("Details shares EstimateEnotes' query keys", () => {
  const s = src("PhoneDetailsList.tsx");
  assert.match(s, /\["\/api\/estimates", estimateId, "enotes"\]/);
  assert.match(s, /\["\/api\/estimates", estimateId, "enotes", "category-state"\]/);
  const e = src("EstimateEnotes.tsx");
  assert.match(e, /const enotesKey = \["\/api\/estimates", estimateId, "enotes"\]/);
  assert.match(e, /const catStateKey = \["\/api\/estimates", estimateId, "enotes", "category-state"\]/);
});

test("Labour shares the Labour page's keys", () => {
  const s = src("PhoneLabourList.tsx");
  assert.match(s, /labourEstimateKey\(projectId\)/);
  assert.match(s, /prefetchLabour\(projectId\)/);
  assert.match(s, /\["\/api\/labour-estimates", estimate\?\.id, "categories"\]/);
  assert.match(s, /\["\/api\/labour-estimate-categories", current\?\.key \?\? null, "tasks"\]/);
});

test("phone view: three tabs, footer outside the tab content", () => {
  const s = src("EstimatePhoneView.tsx");
  assert.match(s, /label: "Estimate"[\s\S]*label: "Details"[\s\S]*label: "Labour"/);
  assert.match(s, /<PhoneDetailsList estimateId=\{estimateId\}/);
  assert.match(s, /<PhoneLabourList projectId=\{projectId\}/);
  const footer = s.indexOf('data-testid="text-phone-footer"');
  const lastTab = s.lastIndexOf('tab === "estimate" && (');
  assert.ok(footer > lastTab && lastTab > 0);
  // The estimate tab block is closed before the footer.
  assert.ok(s.slice(lastTab, footer).includes(")}"));
});

console.log(`phone category views: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
