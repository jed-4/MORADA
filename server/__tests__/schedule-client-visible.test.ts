/**
 * shared/scheduleVisibility.ts clientVisibleItems — what a client gets of a
 * schedule, and the palette a status draws in (client/src/lib/scheduleLook.ts).
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/schedule-client-visible.test.ts
 */
import assert from "node:assert/strict";
import { clientVisibleItems, withoutInvoiceItems } from "../../shared/scheduleVisibility";
import { clearedStatus, scheduleRange, scheduleStatusLook, SCHEDULE_PALETTE, statusChange } from "../../client/src/lib/scheduleLook";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const item = (id: string, parentItemId: string | null = null, clientVisible?: boolean) => ({ id, parentItemId, clientVisible });
const ids = (items: { id: string }[]) => items.map((i) => i.id);

test("everything shows until something is hidden", () => {
  assert.deepEqual(ids(clientVisibleItems([item("a"), item("b", "a", true)])), ["a", "b"]);
});
test("a hidden item goes, its neighbours stay", () => {
  assert.deepEqual(ids(clientVisibleItems([item("a"), item("b", "a", false), item("c", "a", true)])), ["a", "c"]);
});
test("a hidden phase takes everything inside it, at any depth", () => {
  assert.deepEqual(ids(clientVisibleItems([item("c", "b", true), item("a", null, false), item("b", "a", true), item("d")])), ["d"]);
});
test("a parent loop ends", () => {
  assert.deepEqual(ids(clientVisibleItems([item("a", "b"), item("b", "a")])), ["a", "b"]);
});

test("without the invoice permission, claims go and nothing left names one", () => {
  const items = [
    { id: "a", type: "task", parentItemId: null, dependencies: [{ id: "claim", type: "FS", _name: "Claim 3 $174k" }] },
    { id: "claim", type: "invoice", parentItemId: null, dependencies: [] },
    { id: "b", type: "task", parentItemId: "claim", dependencies: [{ id: "a", type: "FS", _name: "A" }] },
  ];
  const seen = withoutInvoiceItems(items);
  assert.deepEqual(ids(seen), ["a", "b"]);
  assert.ok(!JSON.stringify(seen).includes("Claim 3"));
  assert.deepEqual(seen[0].dependencies, [{ id: "claim", type: "FS" }]);
  assert.equal(seen[1].parentItemId, null);
  assert.deepEqual(seen[1].dependencies, items[2].dependencies);
});

const options = [
  { key: "s1", name: "Booked", color: "#111111" },
  { key: "s2", name: "Requested" },
  { key: "s3", name: "Pencilled" },
  { key: "not_started", name: "Not Started" },
  { key: "ours", name: "Smith & Co" },
];
test("a status takes the colour of what it means", () => {
  assert.equal(scheduleStatusLook("s1", options).bar, SCHEDULE_PALETTE.booked.bar);
  assert.equal(scheduleStatusLook("s2", options).bar, SCHEDULE_PALETTE.requested.bar);
  assert.equal(scheduleStatusLook("s3", options).bar, SCHEDULE_PALETTE.pencilled.bar);
  assert.equal(scheduleStatusLook("ours", options, "ours").bar, SCHEDULE_PALETTE.inHouse.bar);
  assert.equal(scheduleStatusLook("completed", options).label, "Complete");
});
test("a renamed status goes by its name, not the key it was made with", () => {
  const renamed = [
    { key: "in_progress", name: "Booked" }, { key: "scheduled", name: "Pencilled" }, { key: "on_hold", name: "Requested" },
    { key: "confirmed", name: "Lighthouse" }, { key: "completed", name: "Handed over" }, { key: "in_house", name: "Smith & Co", color: "#112233" },
  ];
  const bars = renamed.map((o) => scheduleStatusLook(o.key, renamed).bar);
  assert.deepEqual(bars, [...(["booked", "pencilled", "requested", "inHouse", "complete"] as const).map((k) => SCHEDULE_PALETTE[k].bar), "#112233"]);
  // The schedule's own-crew status is plum only when its name doesn't say otherwise.
  assert.equal(scheduleStatusLook("in_progress", renamed, "in_progress").bar, SCHEDULE_PALETTE.booked.bar);
  assert.equal(scheduleStatusLook("in_house", renamed, "in_house").bar, SCHEDULE_PALETTE.inHouse.bar);
});
test("Complete ticks an item off, and leaving Complete unticks it", () => {
  assert.deepEqual(statusChange({ status: "s1", progressPercent: 40 }, "completed", options), { status: "completed", progressPercent: 100 });
  assert.deepEqual(statusChange({ status: "completed", progressPercent: 100 }, "s1", options), { status: "s1", progressPercent: 0 });
  assert.deepEqual(statusChange({ status: "s1", progressPercent: 40 }, "s2", options), { status: "s2" });
  assert.equal(clearedStatus(options), "not_started");
  assert.equal(clearedStatus([{ key: "k9", name: "To do" }]), "k9");
});
test("no status, and one the company doesn't have, are a dash", () => {
  for (const s of [null, "not_started", "made_up"]) assert.equal(scheduleStatusLook(s, options).label, null);
});
test("dates are written the Australian way, once for a single day", () => {
  assert.equal(scheduleRange("2026-11-09T00:00:00.000Z", "2026-11-18T00:00:00.000Z"), "9 Nov – 18 Nov 2026");
  assert.equal(scheduleRange("2026-12-15T00:00:00.000Z", "2026-12-15T00:00:00.000Z"), "15 Dec 2026");
});

console.log(`${passed} passed`);
