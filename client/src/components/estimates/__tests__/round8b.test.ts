/**
 * Estimates round 8b (Labour, Scope labour line, phone tabs). Run with:
 *   npx tsx client/src/components/estimates/__tests__/round8b.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { labourJobTotal, labourCategoryRequired, pastedItemLines } from "@shared/detailCategory";
import { matchLabourCodeForGroup, type ScopeLabourCode } from "@shared/scopeLabour";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const labour = read("client/src/pages/LabourEstimate.tsx");
const cells = read("client/src/components/estimates/InlineCells.tsx");
const enotes = read("client/src/components/estimates/EstimateEnotes.tsx");
const groupDesc = read("client/src/components/estimates/GroupDescriptionCell.tsx");
const scope = read("client/src/pages/ProjectScope.tsx");
const stage = read("client/src/components/scope/TrackLabourDialog.tsx");
const toolbar = read("client/src/components/layout/PageToolbar.tsx");
const storage = read("server/storage.ts");
const server = read("server/" + "routes.ts");

// ── 1. Not required ──────────────────────────────────────────────────────────
test("Not required groups are left out of the job total, with the count for the footnote", () => {
  const cats = [
    { totalHours: 200, isRequired: true },
    { totalHours: 38, isRequired: null }, // never touched = required
    { totalHours: 40, isRequired: false },
    { totalHours: 12, isRequired: false },
  ] as any[];
  assert.deepEqual(labourJobTotal(cats), { hours: 238, notRequired: 2 });
  assert.equal(labourCategoryRequired({ isRequired: null } as any), true);
});
test("Not required group: greyed, its hours struck through and labelled 'not counted'", () => {
  assert.ok(labour.includes('data-testid="labour-not-counted"') && labour.includes(">not counted<"));
  // r9: the struck-through hours now come from the shared header (chipStruck).
  assert.ok(labour.includes("chipStruck={mode === 'project' && catOff}"));
  assert.ok(labour.includes('catOff && "text-[#898680] [&_span]:!text-[#898680]"'));
  assert.ok(labour.includes("hrs · ") && labour.includes("not required"));
});

// ── 2. Edit in place ─────────────────────────────────────────────────────────
test("custom Labour columns edit in place: no boxed <Input>, the 1.5px plum ring", () => {
  const start = labour.indexOf("function LabourCustomCell");
  const body = labour.slice(start, labour.indexOf("\n}\n", start));
  assert.ok(!body.includes("<Input"), "no boxed shadcn Input in the custom cell");
  assert.ok(body.includes("shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]"));
  assert.ok(body.includes("border-0 bg-transparent p-0"));
});
test("Labour keys: Enter saves and moves down, Tab moves right, Esc cancels", () => {
  assert.ok(labour.includes("navigateCell(task.id, field, 'down')"));
  assert.ok(labour.includes("navigateCell(task.id, field, e.shiftKey ? 'prev' : 'next')"));
  assert.ok(labour.includes("if (e.key === 'Escape') { setEditingCell(null); return; }"));
});
test("ghost row: blanks never saved; pasting 5 lines gives 5 rows", () => {
  assert.ok(labour.includes("if (!desc) return;"));
  assert.equal(pastedItemLines("Strip\nFrame\n\n  \nSheet\nTape\nPaint\n").length, 5);
});

// ── 3. Insert row below ──────────────────────────────────────────────────────
test("hover + sits in the row, tooltip 'Insert row below', hidden when read-only or on phone", () => {
  assert.ok(labour.includes('aria-label="Insert row below"') && labour.includes(">Insert row below<"));
  assert.ok(labour.includes("text-[#6B6561] hover:text-[#87749A]"));
  assert.ok(labour.includes("onInsertBelow={mode === 'project' && !rowReadOnly && !isMobile"));
});
test("Cmd/Ctrl+Enter inserts below; Alt/Shift+Enter still add a line", () => {
  assert.ok(labour.includes("e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onInsertBelow"));
  assert.ok(labour.includes("(e.shiftKey || e.altKey)"));
});
test("the draft row renders directly under its anchor and saves nothing when left empty", () => {
  assert.ok(labour.includes("{insertAfterId === task.id && ("));
  // r10 §3: same rule, now on rows that carry No. men / Hours too.
  assert.ok(labour.includes("if (!rows.length || rowReadOnly) return;"));
  assert.ok(cells.includes("onLeave?: () => void") && cells.includes("autoFocus?: boolean"));
});
test("insert saves the order in one batched reorder, never per row", () => {
  const start = labour.indexOf("const insertBelowMutation");
  const body = labour.slice(start, labour.indexOf("const insertBelow = ", start));
  assert.equal((body.match(/tasks\/reorder/g) ?? []).length, 1);
  assert.equal((body.match(/tasks\/bulk/g) ?? []).length, 1);
  assert.ok(!/for \(|forEach\(/.test(body.split("onMutate")[0]), "no loop of requests");
});

// ── 4. Grip contrast ─────────────────────────────────────────────────────────
test("grip: #898680 on row hover, #6B6561 on its own hover, #A39E98 dark — Details and Labour", () => {
  for (const src of [labour, enotes]) {
    assert.ok(src.includes("hover:text-[#6B6561]"));
    assert.ok(src.includes("dark:text-[#A39E98]"));
  }
});

// ── 5. Scope labour line ─────────────────────────────────────────────────────
test("Scope uses the real schedule-items route (no 404)", () => {
  assert.ok(!scope.includes("/api/schedule-items?projectId="));
  const linked = read("client/src/components/scope/LinkedRecords.tsx");
  assert.ok(linked.includes("`/api/projects/${projectId}/schedule-items`"));
  assert.ok(!linked.includes("/api/schedule-items?projectId="));
  assert.ok(server.includes('"/api/projects/:projectId/schedule-items"'));
});
test("scope-labour is open to every team role and sends hours only", () => {
  const i = server.indexOf('"/api/projects/:projectId/scope-labour"');
  const line = server.slice(i, server.indexOf("\n", i));
  assert.ok(line.includes("requireTeamMember") && !line.includes("budget_labour"));
  const handler = server.slice(i, i + 2500);
  assert.ok(!/Cents|cost:|amount/.test(handler.slice(0, handler.indexOf("res.json") + 200)), "no dollars in the payload");
});
test("Track labour opens from the stage bar; nothing links until Done", () => {
  assert.ok(scope.includes("<TrackLabourDialog"));
  assert.ok(!scope.includes("stage-track-labour-hint"), "no leftover hint row");
  // Ticking only changes the draft; the save is in Done.
  assert.ok(stage.includes("labour-picker-"));
  assert.ok(stage.includes("setDraft((prev) =>") && stage.includes("onClick={save}"));
  assert.equal(stage.split("onSave(").length, 2, "one save, in Done");
});
const codes: ScopeLabourCode[] = [
  { costCodeId: "a", label: "126 Demolition", categoryId: null, hoursSpent: 0, budgetedHours: 0, percentComplete: null },
  { costCodeId: "b", label: "130 Framing", categoryId: null, hoursSpent: 0, budgetedHours: 0, percentComplete: null },
  { costCodeId: "c", label: "131 Roof Framing", categoryId: null, hoursSpent: 0, budgetedHours: 0, percentComplete: null },
  { costCodeId: "d", label: "140 Doors & Windows", categoryId: null, hoursSpent: 0, budgetedHours: 0, percentComplete: null },
];
test("picker pre-ticks the code whose name matches the group", () => {
  assert.equal(matchLabourCodeForGroup("Demolition", codes)?.costCodeId, "a");
  assert.equal(matchLabourCodeForGroup("demolition", codes)?.costCodeId, "a");
  assert.equal(matchLabourCodeForGroup("Framing", codes)?.costCodeId, "b", "exact beats 'Roof Framing'");
  assert.equal(matchLabourCodeForGroup("Doors and windows", codes)?.costCodeId, "d");
  assert.equal(matchLabourCodeForGroup("Demolition works", codes)?.costCodeId, "a");
});
test("picker pre-ticks nothing when there's no match or it's ambiguous", () => {
  assert.equal(matchLabourCodeForGroup("Electrical", codes), null);
  assert.equal(matchLabourCodeForGroup("", codes), null);
  assert.equal(matchLabourCodeForGroup("Fram", codes), null);
});

// ── 6. Phone tabs ────────────────────────────────────────────────────────────
test("phone: only the tab strip scrolls, with room past the last tab", () => {
  assert.ok(toolbar.includes("overflow-hidden [&>[role=tablist]]:flex-1"));
  assert.ok(toolbar.includes('<span aria-hidden className="w-2 shrink-0" />'));
  assert.ok(toolbar.includes("[scrollbar-width:none]"));
});

// ── 7. Labour first load ─────────────────────────────────────────────────────
test("Labour GET loads categories + tasks in the same trip as the estimate", () => {
  const i = server.indexOf('app.get("/api/projects/:projectId/labour-estimate"');
  const handler = server.slice(i, server.indexOf("\n  });", i));
  assert.ok(handler.includes("storage.getLabourEstimateBundleRowsByProject(req.params.projectId)"));
  const all = handler.slice(handler.indexOf("Promise.all(["), handler.indexOf("]);"));
  assert.ok(all.includes("getLabourEstimateBundleRowsByProject"), "inside the Promise.all");
  assert.ok(handler.includes("rows.bundleFor(estimate.id, wanted)"));
  assert.ok(storage.includes("function labourBundleFrom("));
});

// ── 8. Details group description edits in place ─────────────────────────────
test("Details group description edits in place with the same ring", () => {
  assert.ok(groupDesc.includes("shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]"));
  assert.ok(groupDesc.includes("rounded-none border-0"));
});

console.log(`round8b: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
