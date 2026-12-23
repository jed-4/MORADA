/**
 * shared/scheduleVisibility.ts clientVisibleItems — what a client gets of a
 * schedule, and the palette a status draws in (client/src/lib/scheduleLook.ts).
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/schedule-client-visible.test.ts
 */
import assert from "node:assert/strict";
import { clientVisibleItems, withoutInvoiceItems } from "../../shared/scheduleVisibility";
import { clearedStatus, scheduleRange, scheduleItemLook, scheduleStatusLook, statusChange } from "../../client/src/lib/scheduleLook";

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
  { key: "s2", name: "Requested", color: "#E8C170" },
  { key: "s3", name: "Pencilled" },
  { key: "not_started", name: "Unknown", color: "#FF0000" },
  { key: "completed", name: "Complete", color: "#83C9A2" },
];
test("a status is the colour Field Settings gives it, bar and chip alike", () => {
  const look = scheduleStatusLook("s1", options);
  assert.equal(look.bar, "#111111");
  assert.notEqual(look.chipBg, scheduleStatusLook("s2", options).chipBg);
  assert.equal(scheduleStatusLook("s1", [{ key: "s1", name: "Booked", color: "#222222" }]).bar, "#222222");
  // Two with no colour set look the same, whatever they're called.
  assert.equal(scheduleStatusLook("s3", options).bar, scheduleStatusLook("b", [{ key: "b", name: "Booked" }]).bar);
});
test("a colour picked for one item wins on its bar, not its chip", () => {
  const look = scheduleItemLook({ status: "s1", color: "#ABCDEF" }, options);
  assert.equal(look.bar, "#ABCDEF");
  assert.equal(look.chipBg, scheduleStatusLook("s1", options).chipBg);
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
