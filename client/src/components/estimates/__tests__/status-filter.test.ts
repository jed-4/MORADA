/**
 * Status filter checklist (estimates round 5 §28). Run with:
 *   npx tsx client/src/components/estimates/__tests__/status-filter.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  STATUS_FILTER_PREF_KEYS, clearAllStatuses, hiddenAmong, isStatusFiltered, isStatusShown,
  onlyStatus, parseHiddenStatuses, selectAllStatuses, statusFilterChipLabel, toggleStatus,
} from "../statusFilterModel";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

const keys = ["draft", "pricing", "review", "sent", "approved", "contract", "archived"];

test("everything ticked to start: nothing hidden, not filtered", () => {
  assert.equal(isStatusFiltered([], keys), false);
  assert.equal(isStatusShown([], "draft"), true);
});

test("untick hides; tick again shows", () => {
  const h = toggleStatus([], "review");
  assert.deepEqual(h, ["review"]);
  assert.equal(isStatusShown(h, "review"), false);
  assert.equal(isStatusShown(h, "draft"), true);
  assert.deepEqual(toggleStatus(h, "review"), []);
});

test("Only isolates one; Select all / Clear", () => {
  const h = onlyStatus(keys, "sent");
  assert.equal(h.length, 6);
  assert.equal(isStatusShown(h, "sent"), true);
  assert.deepEqual(selectAllStatuses(), []);
  assert.deepEqual(clearAllStatuses(keys), keys);
});

test('chip reads "3 of 7 statuses"', () => {
  assert.equal(statusFilterChipLabel(["draft", "pricing", "review", "sent"], keys), "3 of 7 statuses");
});

test("a stale saved key (status since removed) doesn't count as filtering", () => {
  assert.deepEqual(hiddenAmong(["gone"], keys), []);
  assert.equal(isStatusFiltered(["gone"], keys), false);
});

test("saved preference parses defensively", () => {
  assert.deepEqual(parseHiddenStatuses(["a", 3, null, "b"]), ["a", "b"]);
  assert.deepEqual(parseHiddenStatuses("draft"), []);
  assert.deepEqual(parseHiddenStatuses(undefined), []);
});

test("one preference key per page, separate from the page's other settings", () => {
  const vals = Object.values(STATUS_FILTER_PREF_KEYS);
  assert.equal(new Set(vals).size, 3);
  assert.ok(!vals.includes("estimate_detail" as any));
  assert.ok(!vals.includes("estimates_all" as any));
});

test("list: filter applies to the visible row, board hides unticked columns", () => {
  const src = read("client/src/components/estimates/EstimatesView.tsx");
  assert.match(src, /tabEstimates\.filter\(\(e\) => isStatusShown\(statusHidden, statusKeyOf\(e\.status\)\)\)/);
  assert.match(src, /\.filter\(status => isStatusShown\(statusHidden, status\.key\)\)/);
  assert.match(src, /<StatusFilterChip /);
  assert.doesNotMatch(src, /selectedStatus/);
});

test("estimate: hides lines by their effective status, narrows groups without a PATCH", () => {
  const src = read("client/src/pages/EstimateDetail.tsx");
  assert.match(src, /isStatusShown\(lineStatusHidden, effectiveStatusKey\(item\.status/);
  assert.match(src, /const narrowed = searchActive \|\| lineStatusFiltered;/);
  assert.match(src, /if \(narrowed\) \{\n\s+setSearchCollapsed/);
  assert.doesNotMatch(src, /setFilterStatus|useState<string>\(.all.\);\n.*filterStatus/);
});

test("phone: the checklist is a bottom sheet", () => {
  const src = read("client/src/components/estimates/StatusFilter.tsx");
  assert.match(src, /if \(isMobile\)[\s\S]*<Drawer /);
});

console.log(`\nstatus filter: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
