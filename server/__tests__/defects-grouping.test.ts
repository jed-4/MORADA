/**
 * Defects "Group by" (shared/defectGrouping.ts): group keys, group order and
 * what a board drop changes.
 * Run with:  NODE_ENV=test npx tsx server/__tests__/defects-grouping.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import {
  NO_GROUP,
  defectGroupKey,
  defectGroups,
  groupDefects,
  patchForGroupDrop,
  topLocationId,
  type GroupableDefect,
} from "@shared/defectGrouping";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const base: GroupableDefect = {
  stage: "open", priority: "medium", trade: null, locationId: null, location: null,
  responsible: null, assignedContactId: null, assignedContactName: null, responsibleUserName: null,
  ownerUserId: null, ownerName: null,
};
const d = (over: Partial<GroupableDefect>): GroupableDefect => ({ ...base, ...over });

const locations = [
  { id: "L1", parentId: null, name: "Level 1" },
  { id: "K", parentId: "L1", name: "Kitchen" },
  { id: "I", parentId: "K", name: "Island" },
  { id: "L2", parentId: null, name: "Level 2" },
];

check("location: groups by the top-level area", () => {
  assert.strictEqual(topLocationId("I", locations), "L1");
  assert.strictEqual(topLocationId("L2", locations), "L2");
  assert.strictEqual(topLocationId(null, locations), null);
  assert.strictEqual(topLocationId("gone", locations), "gone");
  assert.strictEqual(defectGroupKey(d({ locationId: "I" }), "location", { locations }), "L1");
  assert.strictEqual(defectGroupKey(d({}), "location", { locations }), NO_GROUP);
});

check("location: a typed-only location groups by its text", () => {
  const a = d({ location: "Ensuite " }), b = d({ location: "ensuite" });
  assert.strictEqual(defectGroupKey(a, "location", { locations }), "t:ensuite");
  assert.strictEqual(defectGroupKey(b, "location", { locations }), "t:ensuite");
  assert.deepStrictEqual(defectGroups([a, b], "location", { locations }).map((g) => g.label), ["No location", "Ensuite"]);
  assert.strictEqual(patchForGroupDrop("location", "t:ensuite"), null);
});

check("location: a parent cycle can't loop forever", () => {
  const loop = [{ id: "a", parentId: "b", name: "A" }, { id: "b", parentId: "a", name: "B" }];
  assert.ok(["a", "b"].includes(topLocationId("a", loop)!));
});

check("responsible: trade company, unpicked trade, team, client, none", () => {
  assert.strictEqual(defectGroupKey(d({ responsible: "trade", assignedContactId: "c1" }), "responsible"), "c:c1");
  assert.strictEqual(defectGroupKey(d({ assignedContactId: "c1" }), "responsible"), "c:c1"); // old row
  assert.strictEqual(defectGroupKey(d({ responsible: "trade" }), "responsible"), "trade");
  assert.strictEqual(defectGroupKey(d({ responsible: "team" }), "responsible"), "team");
  assert.strictEqual(defectGroupKey(d({ responsible: "client" }), "responsible"), "client");
  assert.strictEqual(defectGroupKey(d({}), "responsible"), NO_GROUP);
});

check("responsible groups: Not set, Our team, trades A–Z, Client", () => {
  const g = defectGroups([
    d({ responsible: "trade", assignedContactId: "z", assignedContactName: "Zed Tiling" }),
    d({ responsible: "trade", assignedContactId: "a", assignedContactName: "Acme Plumbing" }),
  ], "responsible");
  assert.deepStrictEqual(g.map((x) => x.label), ["Not set", "Our team", "Acme Plumbing", "Zed Tiling", "Client"]);
});

check("stage groups are always every stage, in workflow order", () => {
  assert.deepStrictEqual(defectGroups([], "stage").map((g) => g.key), ["open", "sent", "accepted", "rejected", "fixed", "closed"]);
});

check("trade type groups follow the company's option order; unknown keys still show", () => {
  const tradeOptions = [{ key: "plumb", name: "Plumbing" }, { key: "elec", name: "Electrical" }];
  const g = defectGroups([d({ trade: "elec" }), d({ trade: "plumb" }), d({ trade: "old" })], "trade", { tradeOptions });
  assert.deepStrictEqual(g.map((x) => x.key), [NO_GROUP, "plumb", "elec", "old"]);
});

check("priority groups show every option; 'No priority' only when used", () => {
  const priorityOptions = [{ key: "high", name: "High" }, { key: "low", name: "Low" }];
  assert.deepStrictEqual(defectGroups([d({ priority: "low" })], "priority", { priorityOptions }).map((x) => x.key), ["high", "low"]);
});

check("groupDefects buckets every defect, none lost", () => {
  const items = [d({ ownerUserId: "u1", ownerName: "Sam" }), d({}), d({ ownerUserId: "u1", ownerName: "Sam" })];
  const g = groupDefects(items, "owner");
  assert.deepStrictEqual(g.map((x) => [x.label, x.items.length]), [["No one yet", 1], ["Sam", 2]]);
  assert.strictEqual(g.reduce((n, x) => n + x.items.length, 0), items.length);
});

check("location groups sort numerically (Level 2 before Level 10)", () => {
  const locs = [{ id: "a", parentId: null, name: "Level 10" }, { id: "b", parentId: null, name: "Level 2" }];
  const g = defectGroups([d({ locationId: "a" }), d({ locationId: "b" })], "location", { locations: locs });
  assert.deepStrictEqual(g.map((x) => x.label), ["No location", "Level 2", "Level 10"]);
});

check("drops: what each grouping PATCHes", () => {
  assert.deepStrictEqual(patchForGroupDrop("responsible", "c:c9"), { responsible: "trade", assignedContactId: "c9" });
  assert.deepStrictEqual(patchForGroupDrop("responsible", "team"), { responsible: "team" });
  assert.deepStrictEqual(patchForGroupDrop("responsible", "client"), { responsible: "client" });
  assert.deepStrictEqual(patchForGroupDrop("responsible", NO_GROUP), { responsible: null });
  assert.strictEqual(patchForGroupDrop("responsible", "trade"), null);
  assert.deepStrictEqual(patchForGroupDrop("trade", NO_GROUP), { trade: null });
  assert.deepStrictEqual(patchForGroupDrop("owner", "u1"), { ownerUserId: "u1" });
  assert.deepStrictEqual(patchForGroupDrop("location", "L1"), { locationId: "L1" });
  assert.deepStrictEqual(patchForGroupDrop("priority", "high"), { priority: "high" });
  assert.strictEqual(patchForGroupDrop("priority", NO_GROUP), null);
});

console.log(`\n${passed} passed`);
