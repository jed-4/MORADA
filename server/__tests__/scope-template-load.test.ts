/**
 * Load Template → project scope: adds only, never replaces or deletes,
 * skips items already in their group, copies checklist lines unticked.
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/scope-template-load.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

import assert from "node:assert";
import {
  parseScopeTemplateData,
  planScopeTemplateLoad,
  scopeLoadSummary,
  type ExistingItem,
  type ExistingStage,
} from "../../shared/scopeTemplateLoad";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    console.error(`  ✗ ${name}`);
    throw e;
  }
}

let n = 0;
const newId = () => `new-${++n}`;

// A "Lighthouse Delivery"-shaped template: two stages, six items each.
const SIX = (g: string, sid: string, base: number) => [
  { id: `${sid}-1`, stageId: sid, sortOrder: 0, title: `${g} - Proposal`, itemType: "proposal", description: "" },
  { id: `${sid}-2`, stageId: sid, sortOrder: 1, title: `${g} - Proposal scope`, itemType: "checklist", checklistItems: [] },
  { id: `${sid}-3`, stageId: sid, sortOrder: 2, title: `${g} - Purchase orders`, itemType: "checklist",
    checklistItems: [{ id: "l1", text: "Order frames" }, { id: "l2", text: "Order sheets" }] },
  { id: `${sid}-4`, stageId: sid, sortOrder: 3, title: `${g} - Prep`, itemType: "checklist",
    checklistItems: [{ id: "a", text: "First" }, { id: "b", text: "Second" }, { id: "c", text: "Third" }] },
  { id: `${sid}-5`, stageId: sid, sortOrder: 4, title: `${g} - Stage Start`, itemType: "checklist", checklistItems: [{ id: "s", text: "Toolbox talk" }] },
  { id: `${sid}-6`, stageId: sid, sortOrder: 5, title: `${g} - Hold points`, itemType: "note", description: "<p>Engineer</p>" },
].map((i, k) => ({ ...i, sortOrder: base + k }));

const template = parseScopeTemplateData({
  stages: [
    { id: "s-frame", name: "Frame", sortOrder: 1 },
    { id: "s-demo", name: "Demolition", sortOrder: 0 },
  ],
  items: [...SIX("Frame", "s-frame", 0), ...SIX("Demolition", "s-demo", 0)],
});

console.log("scope template load");

check("empty project: groups created in template order, every item added", () => {
  const plan = planScopeTemplateLoad(template, [], [], { newId });
  assert.deepStrictEqual(plan.stagesToCreate, [
    { name: "Demolition", displayOrder: 0, crewType: "both" },
    { name: "Frame", displayOrder: 1, crewType: "both" },
  ]);
  assert.strictEqual(plan.itemsToCreate.length, 12);
  assert.strictEqual(plan.skipped, 0);
  assert.strictEqual(plan.groupsTouched, 2);
  assert.deepStrictEqual(plan.itemsToCreate.slice(0, 6).map((i) => i.title), [
    "Demolition - Proposal", "Demolition - Proposal scope", "Demolition - Purchase orders",
    "Demolition - Prep", "Demolition - Stage Start", "Demolition - Hold points",
  ]);
  assert.deepStrictEqual(plan.itemsToCreate.slice(0, 6).map((i) => i.displayOrder), [0, 1, 2, 3, 4, 5]);
});

check("checklist lines copied in order, unticked, with fresh ids", () => {
  const plan = planScopeTemplateLoad(template, [], [], { newId });
  const prep = plan.itemsToCreate.find((i) => i.title === "Frame - Prep")!;
  assert.strictEqual(prep.itemType, "checklist");
  assert.deepStrictEqual(prep.checklistItems.map((l) => l.text), ["First", "Second", "Third"]);
  assert.ok(prep.checklistItems.every((l) => l.completed === false));
  assert.ok(prep.checklistItems.every((l) => l.id.startsWith("new-")));
  const empty = plan.itemsToCreate.find((i) => i.title === "Frame - Proposal scope")!;
  assert.deepStrictEqual(empty.checklistItems, []);
});

check("a ticked line in stored template data still lands unticked", () => {
  const t = parseScopeTemplateData({
    stages: [{ id: "x", name: "X", sortOrder: 0 }],
    items: [{ id: "i", stageId: "x", title: "C", itemType: "checklist", checklistItems: [{ id: "1", text: "Done?", completed: true }] }],
  });
  const plan = planScopeTemplateLoad(t, [], [], { newId });
  assert.strictEqual(plan.itemsToCreate[0].checklistItems[0].completed, false);
});

check("proposal copied as type proposal, empty text allowed", () => {
  const plan = planScopeTemplateLoad(template, [], [], { newId });
  const p = plan.itemsToCreate.find((i) => i.title === "Frame - Proposal")!;
  assert.strictEqual(p.itemType, "proposal");
  assert.strictEqual(p.description, null);
});

check("existing groups/items: nothing replaced, duplicates skipped, new items go after", () => {
  const stages: ExistingStage[] = [{ name: "frame ", displayOrder: 4 }, { name: "Site", displayOrder: 7 }];
  const items: ExistingItem[] = [
    { stage: "frame ", title: "FRAME - prep", displayOrder: 9 },
    { stage: "frame ", title: "Frame - Hold points", displayOrder: 2 },
    { stage: "Site", title: "Frame - Proposal", displayOrder: 0 }, // other group: does not count
  ];
  const plan = planScopeTemplateLoad(template, stages, items, { newId });
  // Only Demolition is new, placed after the highest existing group.
  assert.deepStrictEqual(plan.stagesToCreate, [{ name: "Demolition", displayOrder: 8, crewType: "both" }]);
  assert.strictEqual(plan.skipped, 2);
  assert.strictEqual(plan.itemsToCreate.length, 10);
  const frame = plan.itemsToCreate.filter((i) => i.stage === "frame ");
  // Frame items keep the project's own spelling of the group, and sit after item 9.
  assert.deepStrictEqual(frame.map((i) => i.displayOrder), [10, 11, 12, 13]);
  assert.ok(!frame.some((i) => i.title === "Frame - Prep" || i.title === "Frame - Hold points"));
});

check("loading the same template twice adds nothing the second time", () => {
  const first = planScopeTemplateLoad(template, [], [], { newId });
  const stages = first.stagesToCreate;
  const items = first.itemsToCreate.map((i) => ({ stage: i.stage, title: i.title, displayOrder: i.displayOrder }));
  const second = planScopeTemplateLoad(template, stages, items, { newId });
  assert.strictEqual(second.stagesToCreate.length, 0);
  assert.strictEqual(second.itemsToCreate.length, 0);
  assert.strictEqual(second.skipped, 12);
  assert.strictEqual(scopeLoadSummary({ added: 0, groups: 0, groupsCreated: 0, skipped: 12 }), "Nothing new to add · 12 skipped (already there)");
});

check("one stage only", () => {
  const plan = planScopeTemplateLoad(template, [], [], { newId, stageName: " frame" });
  assert.deepStrictEqual(plan.stagesToCreate.map((s) => s.name), ["Frame"]);
  assert.strictEqual(plan.itemsToCreate.length, 6);
});

check("selected items only", () => {
  const plan = planScopeTemplateLoad(template, [], [], { newId, itemIds: ["s-demo-4", "s-frame-6"] });
  assert.deepStrictEqual(plan.stagesToCreate.map((s) => s.name), ["Demolition", "Frame"]);
  assert.deepStrictEqual(plan.itemsToCreate.map((i) => i.title), ["Demolition - Prep", "Frame - Hold points"]);
});

check("legacy array templates still load", () => {
  const t = parseScopeTemplateData([
    { title: "A", stage: "Prelim" },
    { title: "B", stage: "prelim" },
    { title: "C" },
  ]);
  const plan = planScopeTemplateLoad(t, [], [], { newId });
  assert.deepStrictEqual(plan.stagesToCreate.map((s) => s.name), ["Prelim", "General"]);
  assert.deepStrictEqual(plan.itemsToCreate.map((i) => [i.stage, i.title]), [["Prelim", "A"], ["Prelim", "B"], ["General", "C"]]);
});

check("summary wording", () => {
  assert.strictEqual(
    scopeLoadSummary({ added: 34, groups: 6, groupsCreated: 2, skipped: 5 }),
    "Added 34 items to 6 groups · 2 groups created · 5 skipped (already there)",
  );
  assert.strictEqual(scopeLoadSummary({ added: 1, groups: 1, groupsCreated: 0, skipped: 0 }), "Added 1 item to 1 group");
});

// ── Stage type (part C) ────────────────────────────────────────────────────
// One template group holding both versions of Prep and Stage Start, each
// tagged; Proposal and Hold points untagged (for everyone).
const crewTemplate = parseScopeTemplateData({
  stages: [
    { id: "g-frame", name: "Frame", sortOrder: 0, type: "our_crew" },
    { id: "g-roof", name: "Roof", sortOrder: 1, type: "subcontractor" },
    { id: "g-tile", name: "Tiling", sortOrder: 2 }, // no type = Both
  ],
  items: ["g-frame", "g-roof", "g-tile"].flatMap((sid) => [
    { id: `${sid}-p`, stageId: sid, sortOrder: 0, title: "Proposal", itemType: "proposal" },
    { id: `${sid}-prep-o`, stageId: sid, sortOrder: 1, title: "Prep (our crew)", itemType: "checklist", crewType: "our_crew",
      checklistItems: [{ id: "o1", text: "Book crew" }] },
    { id: `${sid}-prep-s`, stageId: sid, sortOrder: 2, title: "Prep (subcontractor)", itemType: "checklist", crewType: "subcontractor",
      checklistItems: [{ id: "s1", text: "Issue PO" }] },
    { id: `${sid}-start-o`, stageId: sid, sortOrder: 3, title: "Stage Start (our crew)", itemType: "checklist", crewType: "our_crew" },
    { id: `${sid}-start-s`, stageId: sid, sortOrder: 4, title: "Stage Start (subcontractor)", itemType: "checklist", crewType: "subcontractor" },
    { id: `${sid}-hold`, stageId: sid, sortOrder: 5, title: "Hold points", itemType: "note" },
  ]),
});
const titlesIn = (plan: ReturnType<typeof planScopeTemplateLoad>, stage: string) =>
  plan.itemsToCreate.filter((i) => i.stage === stage).map((i) => i.title);

check("created groups take the template group's type (missing = Both)", () => {
  const plan = planScopeTemplateLoad(crewTemplate, [], [], { newId });
  assert.deepStrictEqual(plan.stagesToCreate.map((s) => [s.name, s.crewType]), [
    ["Frame", "our_crew"], ["Roof", "subcontractor"], ["Tiling", "both"],
  ]);
});

check("Our crew group gets only the Our crew Prep / Stage Start (+ untagged)", () => {
  const plan = planScopeTemplateLoad(crewTemplate, [], [], { newId });
  assert.deepStrictEqual(titlesIn(plan, "Frame"), ["Proposal", "Prep (our crew)", "Stage Start (our crew)", "Hold points"]);
  assert.deepStrictEqual(titlesIn(plan, "Roof"), ["Proposal", "Prep (subcontractor)", "Stage Start (subcontractor)", "Hold points"]);
  assert.strictEqual(plan.leftOut, 4);
  assert.strictEqual(plan.skipped, 0);
});

check("Both group gets both versions", () => {
  const plan = planScopeTemplateLoad(crewTemplate, [], [], { newId });
  assert.deepStrictEqual(titlesIn(plan, "Tiling"), [
    "Proposal", "Prep (our crew)", "Prep (subcontractor)", "Stage Start (our crew)", "Stage Start (subcontractor)", "Hold points",
  ]);
  const prepS = plan.itemsToCreate.find((i) => i.stage === "Tiling" && i.title === "Prep (subcontractor)")!;
  assert.deepStrictEqual(prepS.checklistItems.map((l) => l.text), ["Issue PO"]);
});

check("an existing project group keeps its own type, not the template's", () => {
  // Project already has Frame set to Both, and Roof set to Our crew.
  const stages: ExistingStage[] = [
    { name: "Frame", displayOrder: 0, crewType: "both" },
    { name: "roof", displayOrder: 1, crewType: "our_crew" },
  ];
  const plan = planScopeTemplateLoad(crewTemplate, stages, [], { newId, stageName: "Frame" });
  assert.strictEqual(plan.stagesToCreate.length, 0);
  assert.strictEqual(titlesIn(plan, "Frame").length, 6);
  const roof = planScopeTemplateLoad(crewTemplate, stages, [], { newId, stageName: "Roof" });
  assert.deepStrictEqual(titlesIn(roof, "roof"), ["Proposal", "Prep (our crew)", "Stage Start (our crew)", "Hold points"]);
});

check("changing a group to Both then reloading adds only the other version", () => {
  const first = planScopeTemplateLoad(crewTemplate, [], [], { newId, stageName: "Frame" });
  const items = first.itemsToCreate.map((i) => ({ stage: i.stage, title: i.title, displayOrder: i.displayOrder }));
  const again = planScopeTemplateLoad(crewTemplate, [{ name: "Frame", displayOrder: 0, crewType: "both" }], items, { newId, stageName: "Frame" });
  assert.deepStrictEqual(titlesIn(again, "Frame"), ["Prep (subcontractor)", "Stage Start (subcontractor)"]);
  assert.strictEqual(again.skipped, 4);
  assert.strictEqual(again.leftOut, 0);
});

check("untyped stages and untagged items: everything copies, as before", () => {
  const plan = planScopeTemplateLoad(template, [{ name: "Frame", displayOrder: 0 }], [], { newId });
  assert.strictEqual(plan.itemsToCreate.length, 12);
  assert.strictEqual(plan.leftOut, 0);
});

check("summary mentions items left out for the other crew type", () => {
  assert.strictEqual(
    scopeLoadSummary({ added: 8, groups: 2, groupsCreated: 2, skipped: 0, leftOut: 4 }),
    "Added 8 items to 2 groups · 2 groups created · 4 left out (other crew type)",
  );
});

console.log(`\n${passed} passed`);
