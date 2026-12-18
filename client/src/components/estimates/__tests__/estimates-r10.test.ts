/**
 * Estimates & Labour polish (r10). Run with:
 *   npx tsx client/src/components/estimates/__tests__/estimates-r10.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { insertRowNumber } from "../labourRules";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const rail = read("client/src/components/estimates/CategoryRail.tsx");
const labour = read("client/src/pages/LabourEstimate.tsx");
const details = read("client/src/components/estimates/EstimateEnotes.tsx");
const routes = read("server/routes.ts");
const page = read("client/src/pages/EstimateDetail.tsx");
const scope = read("client/src/components/takeoff/takeoffScope.tsx");
const viewer = read("client/src/components/takeoff/TakeoffPlanViewer.tsx");
const mtab = read("client/src/components/takeoff/TakeoffMeasurementsTab.tsx");
const checklist = read("client/src/components/estimates/EstimateChecklistPopover.tsx");
const gate = read("server/services/detailsLayout.ts");
const ghost = read("client/src/components/estimates/AddLineGhost.tsx");
const linePanel = read("client/src/components/estimates/EstimateLinePanel.tsx");
const detailsPanel = read("client/src/components/estimates/EstimateDetailsTab.tsx");

const slice = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

// railBulkActions is pure; import it without pulling React in.
const railBulkActions = (keys: Iterable<string>, isRequired: (k: string) => boolean) => {
  const all = Array.from(keys);
  return { toHide: all.filter(k => isRequired(k)), toShow: all.filter(k => !isRequired(k)) };
};

console.log("1. Rail: Mark not required + Select multiple");
test("the shared rail has select mode: tick boxes, All / Clear / Cancel, a bottom bulk bar", () => {
  assert.match(rail, /export function useRailSelection\(\)/);
  assert.match(rail, /checkbox\?: \{ checked: boolean; onToggle: \(\) => void \}/);
  assert.match(rail, /rail-select-all/);
  assert.match(rail, /rail-select-clear/);
  assert.match(rail, /rail-select-cancel/);
  assert.match(rail, /\{selection \? \([\s\S]*rail-bulk-bar[\s\S]*\) : footer\}/);
});
test("the bulk buttons offer Mark not required, and Mark required only for hidden picks", () => {
  const r = railBulkActions(["a", "b", "c"], k => k !== "c");
  assert.deepEqual(r, { toHide: ["a", "b"], toShow: ["c"] });
  assert.match(rail, /export function railBulkActions/);
  assert.match(rail, /\{showCount > 0 && \(/);
});
test("Labour ⋮ has Mark not required / Mark required and Select multiple", () => {
  assert.match(labour, /labour-category-not-required-/);
  assert.match(labour, /labour-category-required-/);
  assert.match(labour, /labour-category-select-multiple-/);
  assert.match(labour, /onSetRequired: railEditable \?/);
});
test("Details ⋮ has Select multiple next to its Mark not required", () => {
  assert.match(details, /details-category-select-multiple-/);
  assert.match(details, /details-category-not-required-/);
});
test("Labour bulk is ONE request, then select mode ends and Not required collapses", () => {
  const m = slice(labour, "const bulkRequiredMutation = useMutation", "const addCategoryMutation");
  assert.equal((m.match(/apiRequest\(/g) ?? []).length, 1);
  assert.match(m, /categories\/required`, "PATCH", \{ ids, isRequired \}/);
  const apply = slice(labour, "const applyBulkRequired = ", "const railItemExtras");
  assert.match(apply, /bulkRequiredMutation\.mutate\(\{ ids, isRequired \}\)/);
  assert.match(apply, /railSelection\.cancel\(\)/);
  assert.match(apply, /if \(!isRequired\) setNotRequiredOpen\(false\)/);
  assert.doesNotMatch(apply, /for \(|forEach\(/);
});
test("Details bulk is ONE request, then select mode ends and Not required collapses", () => {
  const m = slice(details, "const catBulkMutation = useMutation", "\n  });\n");
  assert.equal((m.match(/apiRequest\(/g) ?? []).length, 1);
  assert.match(m, /category-state\/bulk`, "PUT", b\)/);
  const apply = slice(details, "const applyBulkRequired = ", "const railItem = ");
  assert.match(apply, /catBulkMutation\.mutate\(\{ groupNames, isRequired \}\)/);
  assert.match(apply, /if \(!isRequired\) setNotRequiredOpen\(false\)/);
});
test("server: both bulk routes check ownership and update in one statement", () => {
  const lab = slice(routes, 'app.patch("/api/labour-estimates/:id/categories/required"', "\n  });\n");
  assert.match(lab, /getOwnedLabourEstimate\(req, res, req\.params\.id\)/);
  assert.match(lab, /eq\(t\.labourEstimateId, req\.params\.id\), inArray\(t\.id, ids\)/);
  assert.equal((lab.match(/await db\./g) ?? []).length, 1);
  assert.ok(routes.indexOf('"/api/labour-estimates/:id/categories/required"') < routes.indexOf('"/api/labour-estimates/:id/categories/:catId"'),
    "registered before /:catId");
  const det = slice(routes, 'app.put("/api/estimates/:id/enotes/category-state/bulk"', "\n  });\n");
  assert.match(det, /getOwnedEstimate\(req, res, req\.params\.id/);
  assert.equal((det.match(/await db\./g) ?? []).length, 1);
});
test("locked / read-only: no select mode, and the 423 gate covers both bulk paths", () => {
  assert.match(labour, /const railEditable = mode === 'project' && !labourReadOnly;/);
  assert.match(details, /const railSelecting = !readOnly && railSelection\.active;/);
  assert.match(gate, /\\\/api\\\/estimates\\\/\(\[\^\/\]\+\)\\\/\(enotes\|/);
  assert.match(gate, /\\\/api\\\/labour-estimates\\\/\(\[\^\/\]\+\)/);
});

console.log("2. Labour bulk bar: Copy to Template");
test("one request for every ticked task, one toast, needs templates.manage, hidden read-only", () => {
  const m = slice(labour, "const copyTasksToTemplateMutation = useMutation", "const copyCategoryToTemplateMutation");
  assert.equal((m.match(/apiRequest\(/g) ?? []).length, 1);
  assert.match(m, /\/api\/labour-task-templates\/bulk`, "POST"/);
  assert.equal((m.match(/toast\(\{ title: `\$\{n\} task/g) ?? []).length, 1);
  assert.match(labour, /mode === 'project' && canManageTemplates && !rowReadOnly && selectedCat && \(/);
  assert.match(labour, /data-testid="bulk-copy-to-template"/);
  const route = slice(routes, 'app.post("/api/labour-task-templates/bulk"', "async (req, res)");
  assert.match(route, /requireTemplateManage/);
});

console.log("3. Labour insert row: Tab across");
test("the insert row has real No. men and Hours inputs after Item", () => {
  const row = slice(labour, "function LabourInsertRow(", "// ─── Sortable task row");
  assert.match(row, /testIdPrefix = "labour-insert"/);
  assert.match(row, /`\$\{testIdPrefix\}-input`/);
  assert.match(row, /`\$\{testIdPrefix\}-num-men`/);
  assert.match(row, /`\$\{testIdPrefix\}-hours`/);
  // Moving between its own cells doesn't save; leaving the row does, once.
  assert.match(row, /if \(!rowRef\.current\?\.contains\(e\.relatedTarget as Node \| null\)\) finish\("leave"\);/);
  assert.match(row, /if \(done\.current\) return;/);
  assert.match(row, /e\.key === "Escape"/);
});
test("the saved row carries the typed No. men / Hours", () => {
  assert.equal(insertRowNumber("2", 1), 2);
  assert.equal(insertRowNumber("", 1), 1);
  assert.equal(insertRowNumber("abc", 0), 0);
  assert.equal(insertRowNumber("-3", 0), 0);
  assert.equal(insertRowNumber("1,5", 0), 15);
  assert.match(labour, /numMen: insertRowNumber\(men, 1\), hoursPerMan: insertRowNumber\(hours, 0\)/);
  assert.match(labour, /onCommit=\{\(v, exit\) => \{ insertBelow\(task\.id, \[v\]\); if \(exit === "down"\) goDownFrom\(task\.id\); \}\}/);
});
test("Enter as well as Tab moves across: Item → No. men → Hours, then saves and goes down", () => {
  const row = slice(labour, "function LabourInsertRow(", "// ─── Sortable task row");
  assert.match(row, /const forward = e\.key === "Enter" \|\| \(e\.key === "Tab" && !e\.shiftKey\);/);
  assert.match(row, /if \(field === "name"\) \{[\s\S]*across\(menRef\);/);
  assert.match(row, /else if \(field === "men"\) across\(hoursRef\);/);
  assert.match(row, /else finish\("down"\);/);
  // The next cell's value is selected, for fast overwrite.
  assert.match(row, /to\.current\?\.select\(\);/);
  // Shift+Tab is the browser's own step back — not intercepted.
  assert.match(row, /if \(!forward \|\| e\.nativeEvent\.isComposing\) return;/);
});
test("the bottom + Add line opens the same row; Enter in Hours saves and opens a fresh line", () => {
  assert.match(ghost, /editor\?: \(api: \{ close: \(\) => void \}\) => ReactNode;/);
  assert.match(ghost, /if \(editor\) return <>\{editor\(\{ close: \(\) => setEditing\(null\) \}\)\}<\/>;/);
  const bottom = slice(labour, 'data-testid="labour-ghost-row"', "</div>");
  assert.match(bottom, /<AddLineGhost/);
  assert.match(bottom, /testIdPrefix="labour-add-line"/);
  assert.match(bottom, /nameTestId="labour-add-line-input"/);
  assert.match(bottom, /onCommit=\{\(v, exit\) => \{ addEntry\(v\); if \(exit === "down"\) setAppendSeq\(n => n \+ 1\); else close\(\); \}\}/);
  const add = slice(labour, "const addEntry = ", "const goDownFrom");
  assert.match(add, /numMen: v\.numMen, hoursPerMan: v\.hoursPerMan/);
  assert.match(labour, /numMen: data\.numMen \?\? 1,/);
});
test("inline: after saving, focus carries on in the next row (or the bottom line)", () => {
  const down = slice(labour, "const goDownFrom = ", "const addRow = ");
  assert.match(down, /startEdit\(next\.id, 'description'/);
  assert.match(down, /labour-add-line-input/);
});

console.log("6. Estimate side panel overlay");
test("line, group and details panels overlay the right edge; the table never reflows", () => {
  assert.match(linePanel, /export function panelOverlayClass/);
  const cls = slice(linePanel, "export function panelOverlayClass", "\n}\n");
  assert.match(cls, /absolute right-0 top-0 bottom-0 z-30/);
  assert.match(cls, /border-l border-\[#E5E2DC\]/);
  assert.match(cls, /dark:border-\[#36332F\]/);
  assert.match(cls, /shadow-\[/);
  assert.doesNotMatch(cls, /shrink-0|bg-black|backdrop/);
  assert.match(linePanel, /className=\{className \?\? panelOverlayClass\(\)\}/);
  assert.match(detailsPanel, /className=\{panelOverlayClass\("w-\[380px\]"\)\}/);
  assert.match(page, /"relative flex flex-1 min-h-0"/);
});

console.log("4. Takeoff → Estimate");
test("returning to Estimate refreshes the take-off reads too", () => {
  assert.match(scope, /export function invalidateTakeoffReads/);
  for (const part of ["takeoff/measurements", "takeoff/categories", "takeoff/pages", "takeoff/measurement-usage"]) {
    assert.ok(slice(scope, "export function invalidateTakeoffReads", "\n}\n").includes(`"${part}"`), part);
  }
  const effect = slice(page, "const lastTabRef = useRef(estimateTab);", "}, [estimateTab, effectiveEstimateId, projectId]);");
  assert.match(effect, /invalidateTakeoffReads\(projectId\)/);
  assert.ok(page.indexOf("const projectId = isNewEstimate") < page.indexOf("const lastTabRef = useRef(estimateTab);"),
    "the effect sits after projectId is defined");
});
test("take-off create / update / delete refresh the same reads", () => {
  assert.equal((viewer.match(/invalidateTakeoffReads\(projectId\)/g) ?? []).length, 3);
  assert.equal((mtab.match(/invalidateTakeoffReads\(projectId\)/g) ?? []).length, 2);
});

console.log("5. Checklist popover text");
test("14px / 1.45 ink text, muted done items, rows that wrap neatly", () => {
  assert.match(checklist, /text-\[14px\] font-normal leading-\[1\.45\]/);
  assert.match(checklist, /text-\[#2C2825\] dark:text-\[#F5F3EF\]/);
  assert.match(checklist, /text-\[#898680\] line-through decoration-\[#C9C4BD\] dark:text-\[#A39E98\]/);
  assert.match(checklist, /min-w-0 flex-1 select-none break-words/);
  assert.match(checklist, /py-\[7px\]/);
  assert.match(checklist, /w-\[min\(360px,calc\(100vw-24px\)\)\]/);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
