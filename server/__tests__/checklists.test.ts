/**
 * Checklist rules: status, numbering, sub-items, results, views, activity words.
 *   npx tsx server/__tests__/checklists.test.ts
 */
import assert from "node:assert/strict";
import {
  auStamp, buildItemTree, describeActivity, effectiveStatus, hasOwnNumber, inChecklistView, isPastDue, itemNumber, itemProgress, itemResult, itemsNewToTemplate, parseNotes, personNotes, statusFromProgress,
} from "@shared/checklists";
import { insertRow } from "../../client/src/components/checklists/insertRow";
import { placeItems } from "../services/checklists";

// Status follows the ticks until someone picks one by hand.
assert.equal(statusFromProgress(0, 5), "active");
assert.equal(statusFromProgress(2, 5), "in_progress");
assert.equal(statusFromProgress(5, 5), "completed");
assert.equal(statusFromProgress(0, 0), null);
assert.equal(effectiveStatus({ status: "active", statusManual: false }, 5, 5), "completed");
assert.equal(effectiveStatus({ status: "in_progress", statusManual: true }, 5, 5), "in_progress");
assert.equal(effectiveStatus({ status: "completed", statusManual: false }, 0, 0), "completed");

// A title with its own number doesn't get a second one.
for (const t of ["07. Send Deposit", "3) Frame", "1.2 Footings", "01 - Pre-start", "4: Slab", "05 Confirm HCBF Approval", "12.Order trusses", "3 coats of paint", "7"]) assert.ok(hasOwnNumber(t), t);
for (const t of ["Check slab", "90mm studs", "10-12mm gap", "1.5m clearance"]) assert.ok(!hasOwnNumber(t), t);
assert.equal(itemNumber("Check slab", 27), "28.");
assert.equal(itemNumber("07. Send Deposit", 3), null);
assert.equal(itemNumber("05 Confirm HCBF Approval", 29), null);

// Sub-items nest one level and don't count towards the checklist.
const item = (id: string, order: number, parentItemId: string | null = null, status = "pending") => ({ id, order, parentItemId, status, description: id });
const items = [item("b", 1), item("a", 0, null, "completed"), item("b2", 1, "b", "completed"), item("b1", 0, "b"), item("lost", 2, "gone")];
assert.deepEqual(buildItemTree(items).map((n) => [n.id, n.children.map((c) => c.id)]), [["a", []], ["b", ["b1", "b2"]], ["lost", []]]);
assert.deepEqual(itemProgress([item("a", 0, null, "completed"), item("n", 1, null, "na"), item("b", 2), item("b1", 0, "b", "completed")]), { done: 2, total: 3 });

// Moving rows: strangers are dropped, a sub-item can't hold sub-items.
assert.deepEqual(placeItems([{ id: "a" }, { id: "b" }, { id: "c" }], [
  { id: "a", parentItemId: null }, { id: "b", parentItemId: "a" }, { id: "other", parentItemId: null }, { id: "c", parentItemId: "b" }, { id: "a", parentItemId: null },
]), [{ id: "a", parentItemId: null, order: 0 }, { id: "b", parentItemId: "a", order: 0 }, { id: "c", parentItemId: null, order: 1 }]);

// A typed row lands under the one it was typed below, even when all orders are 0.
const rows = ["1. a", "2. b", "3. c"].map((d) => ({ id: d, description: d, groupId: "g", parentItemId: null, order: 0 }));
const placed = insertRow(rows, "g", { id: "new", description: "typed", parentItemId: null, afterItemId: "1. a" }, {});
assert.deepEqual(buildItemTree(placed).map((n) => n.id), ["1. a", "new", "2. b", "3. c"]);

// Results, dates and views.
assert.equal(itemResult({ status: "na", qaResult: "pass" }), "na");
assert.equal(itemResult({ status: "pending", qaResult: "fail" }), "fail");
const noon = new Date(2026, 11, 24, 12);
assert.equal(isPastDue(new Date(2026, 11, 24, 0), false, noon), false);
assert.equal(isPastDue(new Date(2026, 11, 23, 23), false, noon), true);
assert.equal(isPastDue(new Date(2026, 11, 23), true, noon), false);
assert.equal(auStamp(new Date(2026, 11, 8, 10, 28)), "08 Dec 2026, 10:28 AM");
assert.equal(auStamp(new Date(2026, 11, 8, 0, 5)), "08 Dec 2026, 12:05 AM");
const c = { status: "in_progress", assigneeId: "me", itemAssigneeIds: ["you"], failedCount: 1 };
assert.ok(inChecklistView(c, "open", "me") && inChecklistView(c, "mine", "you") && inChecklistView(c, "attention", "me"));
assert.ok(!inChecklistView(c, "mine", undefined) && !inChecklistView({ status: "completed", dueDate: new Date(2020, 0, 1) }, "attention", "me"));

// Notes, activity and the template badge.
assert.equal(parseNotes("old plain note")[0].text, "old plain note");
assert.equal(personNotes(JSON.stringify([{ author: "A", date: "x", text: "hi" }, { text: "assigned", system: true }])).length, 1);
assert.deepEqual(describeActivity({ action: "item_status_changed", details: 'Item "Pour slab" status changed', previousValue: "pending", newValue: "completed" }), { text: 'changed "Pour slab"', change: "Upcoming → Done" });
assert.deepEqual(itemsNewToTemplate(
  [{ id: "1", description: "Renamed here", sourceTemplateItemId: "t1" }, { id: "2", description: " pour  SLAB " }, { id: "3", description: "Brand new" }],
  [{ id: "t1", description: "Original" }, { id: "t2", description: "Pour slab" }],
).map((i) => i.id), ["3"]);

console.log("checklists: all passed");
process.exit(0);
