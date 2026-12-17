/**
 * Estimates round 9 §6 (Figma frame 5): the Details + Labour template editors
 * on /estimate-templates use the shared rail / header / add line / template
 * chrome, and their inline saves are reliable. Run with:
 *   npx tsx client/src/components/estimates/__tests__/templates-details-labour.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { templateMetaLine, templateCsv } from "../TemplateChrome";
import { templateItemStartsRequired } from "@shared/detailCategory";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const src = read("client/src/pages/EstimateTemplates.tsx");

/** The source of one JSX block, from its marker comment to the next tab block. */
const between = (from: string, to: string) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  assert.ok(a >= 0 && b > a, `block ${from} … ${to}`);
  return src.slice(a, b);
};
const labourEditor = between("{/* Labour Hours Tab — the template editor", "{/* Deleting a group takes its tasks with it");
const detailsEditor = between("{/* Details Tab — the template editor", "{/* Estimate Items Tab */}");
/** A useMutation / useTemplateRowSave call's body, by the const it's assigned to. */
const mutationBody = (name: string) => {
  const a = src.indexOf(`const ${name} = `);
  assert.ok(a >= 0, name);
  const b = src.indexOf("\n  });", a);
  return src.slice(a, b);
};

// ── Shared components, not forks ───────────────────────────────────────────
test("imports the shared rail, header, add line and template chrome", () => {
  assert.match(src, /import \{ CategoryRail, CategoryRailRow, CategoryHeader[^}]*\} from "@\/components\/estimates\/CategoryRail";/);
  assert.match(src, /import \{ AddLineGhost \} from "@\/components\/estimates\/AddLineGhost";/);
  assert.match(src, /import \{ TemplateBadge, TemplateMoreMenu, templateMetaLine, downloadTemplateCsv \} from "@\/components\/estimates\/TemplateChrome";/);
});
test("both open editors use CategoryRail + CategoryHeader + AddLineGhost", () => {
  for (const [name, block, prefix] of [["labour", labourEditor, "labour-template"], ["details", detailsEditor, "details-template"]] as const) {
    assert.ok(block.includes("<CategoryRail"), `${name}: CategoryRail`);
    assert.ok(block.includes(`testIdPrefix="${prefix}"`), `${name}: rail/header prefix`);
    assert.ok(block.includes("<CategoryHeader"), `${name}: CategoryHeader`);
    assert.ok(block.includes("<AddLineGhost"), `${name}: AddLineGhost`);
    assert.ok(block.includes(`testId="${prefix}-add-line"`), `${name}: add-line test id`);
    assert.ok(block.includes("readOnly={!canEdit}"), `${name}: add line read-only without permission`);
    assert.ok(block.includes("templateTitleBar("), `${name}: title bar`);
    // No hand-built groups panel or "Type an item…" add row left.
    assert.ok(!block.includes('placeholder="Description…"') && !block.includes('placeholder="Category name…"'), `${name}: old add row gone`);
    assert.ok(!block.includes("Type an item"), `${name}: old ghost text gone`);
  }
  // Rail rows are the shared CategoryRailRow.
  assert.match(src, /const labourRailRow = [\s\S]{0,900}<CategoryRailRow/);
  assert.match(src, /const detailsRailRow = [\s\S]{0,900}<CategoryRailRow/);
  // Rename / delete sit in the row's menu slot; drag reorder kept.
  assert.match(src, /menu=\{canEdit \? railMenu\(group, "labour-group"/);
  assert.match(src, /menu=\{canEdit \? railMenu\(group, "details-group"/);
  assert.ok(labourEditor.includes("onDragEnd={handleGroupDragEnd}") && detailsEditor.includes("onDragEnd={handleGroupDragEnd}"));
});
test("rail right-hand: Details = item count, Labour = hours when there are any, else count", () => {
  assert.ok(src.includes("right={String(detailsCountOf(group))}"));
  assert.ok(src.includes("right={hrs > 0 ? `${formatHours(hrs)} h` : String(labourCountOf(group))}"));
});
test("category header chips: Details '{n} items', Labour '{hours} hrs'; no info icon, no status chips", () => {
  assert.ok(detailsEditor.includes('chip={`${detailsVisibleItems.length} item${detailsVisibleItems.length === 1 ? "" : "s"}`}'));
  assert.ok(labourEditor.includes("`${formatHours(labourHours(labourGroupTasks))} hrs`"));
  for (const block of [labourEditor, detailsEditor]) {
    const header = block.slice(block.indexOf("<CategoryHeader"), block.indexOf("/>", block.indexOf("<CategoryHeader")));
    assert.ok(!/\binfo=/.test(header), "no info icon");
    assert.ok(!/\bright=/.test(header), "no status / Required chips");
  }
});
test("title bar: name + TemplateBadge + muted 12px meta line from templateMetaLine", () => {
  const bar = src.slice(src.indexOf("const templateTitleBar = "), src.indexOf("const railMenu = "));
  assert.ok(bar.includes("<TemplateBadge"));
  assert.ok(bar.includes('text-[12px] text-[#898680]'));
  assert.ok(bar.includes('kind: "Estimate template"'));
  assert.ok(bar.includes('counts: [[categories, "category", "categories"], [items, "item"]]'));
});
test("breadcrumbs: Templates › Estimate templates › <name>, middle crumb back to the list", () => {
  assert.ok(src.includes('[{ label: "Templates", href: "/templates" }, { label: "Estimate templates", href: listHref(activeTab) }]'));
  assert.ok(src.includes('title={openEditorSet ? openEditorSet.name : "Estimate templates"}'));
  assert.match(src, /if \(!hasSetParam && \(openLabourSet \|\| openDetailsSet\)\)/);
});

// ── Toolbar: Search + ⋮, none of the estimate chrome ───────────────────────
test("no Next category, Saved, Lock, Comments, Approve or Send to client in the page", () => {
  assert.ok(!src.includes("Next category"));
  for (const block of [labourEditor, detailsEditor]) {
    for (const word of ["Saved", "Comments", "Approve", "Send to client", "Lock", "CategoryStatusChip", "Not complete"]) {
      assert.ok(!block.includes(word), `editor shows ${word}`);
    }
  }
});
test("toolbar keeps Search items and puts Properties / Hide not required in TemplateMoreMenu", () => {
  assert.ok(src.includes('placeholder="Search items…"'));
  assert.ok(src.includes('testIdPrefix="details-template"\n                          // Opened after the menu has closed'));
  assert.match(src, /<TemplateMoreMenu\s+testIdPrefix="labour-template"\s+hideNotRequired=\{hideNotRequired\}\s+onToggleHideNotRequired=\{toggleHideNotRequired\}/);
  assert.ok(src.includes("onProperties={() => setTimeout(() => setDetailsColumnsOpen(true), 0)}"));
  // The old visible Columns button is gone (it's the Properties panel now).
  assert.ok(!src.includes('data-testid="button-details-template-columns"'));
});

// ── Starts as Required ──────────────────────────────────────────────────────
test("Details grid has a 'Starts as Required' column that PATCHes isRequired", () => {
  assert.ok(detailsEditor.includes(">Starts as Required</span>"));
  assert.ok(detailsEditor.includes("checked={templateItemStartsRequired(t.isRequired)}"));
  assert.ok(detailsEditor.includes("updateEnoteTemplateMutation.mutate({ id: t.id, data: { isRequired: x === true } })"));
  assert.match(mutationBody("updateEnoteTemplateMutation"), /url: id => `\/api\/enote-templates\/\$\{id\}`/);
  assert.ok(src.includes('return apiRequest(url(p.id), "PATCH", body);'));
  // Starts as Required reads true only for an explicit true.
  assert.equal(templateItemStartsRequired(true), true);
  assert.equal(templateItemStartsRequired(null), false);
});
test("Details rail: Required = a group with a Starts as Required item, else Not required", () => {
  assert.match(src, /function detailsTemplateGroupStatus[\s\S]{0,300}r\.categoryName && templateItemStartsRequired\(r\.isRequired\)\) \? "open" : "not_required"/);
});
test("new Details template rows are created with isRequired: false (add line, new category, paste)", () => {
  const add = mutationBody("addEnoteTemplateMutation");
  assert.ok(add.includes('apiRequest("/api/enote-templates", "POST", {'));
  assert.ok(add.includes("isRequired: false,"));
  const paste = mutationBody("pasteDetailsRowsMutation");
  assert.ok(paste.includes("rows: rows.map(r => ({ ...r, isRequired: false }))"));
  assert.ok(detailsEditor.includes("isRequired: false"));
});
test("Labour templates have no Required flag, so no invented column", () => {
  const schema = read("shared/schema.ts");
  const labourTable = schema.slice(schema.indexOf('export const labourTaskTemplates = pgTable('), schema.indexOf("export const insertLabourTaskTemplateSchema"));
  assert.ok(!/required/i.test(labourTable));
  assert.ok(!labourEditor.includes("Starts as Required"));
});

// ── Save reliability ────────────────────────────────────────────────────────
test("row saves patch + cancel the OPEN template's rows key, not just the company list", () => {
  assert.match(src, /const enoteRowCacheKeys = \(\) => \[\s*\["\/api\/enote-templates"\],\s*\["\/api\/enote-template-sets", openDetailsSetRef\.current, "rows"\],/);
  assert.match(src, /const labourRowCacheKeys = \(\) => \[\s*\["\/api\/labour-task-templates"\],\s*\["\/api\/labour-template-sets", openLabourSetRef\.current, "rows"\],/);
  assert.ok(mutationBody("updateEnoteTemplateMutation").includes("cacheKeys: enoteRowCacheKeys"));
  assert.ok(mutationBody("updateLabourTemplateMutation").includes("cacheKeys: labourRowCacheKeys"));
  const hook = src.slice(src.indexOf("function useTemplateRowSave("), src.indexOf("export default function EstimateTemplates"));
  assert.ok(hook.includes("await Promise.all(cacheKeys().map(key => queryClient.cancelQueries({ queryKey: key })));"));
  assert.ok(hook.includes("patchCaches(p);"));
});
test("a failed save says so (destructive toast) and never rolls back to a list snapshot", () => {
  const hook = src.slice(src.indexOf("function useTemplateRowSave("), src.indexOf("export default function EstimateTemplates"));
  const onError = hook.slice(hook.indexOf("onError:"), hook.indexOf("onSettled:"));
  assert.ok(onError.includes("title: SAVE_FAILED_TITLE") && onError.includes('variant: "destructive"'));
  assert.ok(src.includes(`const SAVE_FAILED_TITLE = "Couldn't save — your change is kept, try again";`));
  assert.ok(onError.includes("Try again"));
  assert.ok(!hook.includes("ctx?.prev") && !hook.includes("restoreLabourCaches"));
  // Refetch, then put the unsaved value back on top for the retry.
  assert.ok(hook.includes("await invalidate();\n      failed.current.forEach(patchCaches);"));
  assert.ok(!mutationBody("deleteEnoteTemplateMutation").includes("ctx?.prev"));
  assert.ok(!mutationBody("deleteLabourTemplateMutation").includes("restoreLabourCaches"));
});
test("saves are serialised per row (scope enote-template-row-<id> / labour-template-row-<id>)", () => {
  assert.ok(src.includes("const enoteRowScope = (id: string) => `enote-template-row-${id}`;"));
  assert.ok(src.includes("const labourRowScope = (id: string) => `labour-template-row-${id}`;"));
  assert.ok(mutationBody("updateEnoteTemplateMutation").includes("scopeOf: enoteRowScope"));
  assert.ok(mutationBody("updateLabourTemplateMutation").includes("scopeOf: labourRowScope"));
  assert.ok(src.includes("mutationFn: (p: RowPatch) => queueForRow(scopeOf(p.id), () => {"));
});
test("customFields are built from the latest cached row at send time, one key per save", () => {
  assert.ok(src.includes("const row = latestRow(p.id);\n        body.customFields = { ...(row?.customFields ?? {}), [p.customField.key]: p.customField.value };"));
  assert.ok(detailsEditor.includes("updateEnoteTemplateMutation.mutate({ id: t.id, data: {}, customField: { key: d.id, value: next } })"));
  assert.ok(!detailsEditor.includes("customFields: { ...vals"));
});
test("group rename / delete are one bulk-action request, not Promise.all of per-row calls", () => {
  for (const name of ["renameLabourGroupMutation", "deleteLabourGroupMutation", "renameDetailsGroupMutation", "deleteDetailsGroupMutation"]) {
    const body = mutationBody(name);
    assert.ok(body.includes("/bulk-action"), `${name}: bulk-action`);
    assert.ok(!body.includes("Promise.all(rows.map"), `${name}: no per-row fan-out`);
  }
  assert.ok(mutationBody("renameLabourGroupMutation").includes('{ action: "move", ids, categoryName: to }'));
  assert.ok(mutationBody("deleteLabourGroupMutation").includes('{ action: "delete", ids }'));
  assert.ok(mutationBody("renameDetailsGroupMutation").includes('{ action: "move", ids, groupName: to }'));
  assert.ok(mutationBody("deleteDetailsGroupMutation").includes('{ action: "delete", ids }'));
  assert.ok(!/Promise\.all\(\w+\.map\(\(t: any\) =>\s*apiRequest\(`\/api\/(labour-task|enote)-templates\/\$\{t\.id\}`/.test(src));
  // Sub-heading rename: one bulk update, not a forEach of PATCHes.
  assert.ok(mutationBody("renameSubHeadingMutation").includes('{ action: "update", ids, changes: { subHeading: to || null } }'));
});
test("inline cells commit a pending value on unmount", () => {
  const fn = (name: string) => {
    const a = src.indexOf(`function ${name}(`);
    assert.ok(a >= 0, name);
    return src.slice(a, src.indexOf("\n}\n", a));
  };
  const cell = fn("EditCell");
  assert.match(cell, /return \(\) => \{[\s\S]{0,200}if \(latest\.current !== initialRef\.current\) commitRef\.current\(latest\.current\);/);
  const blur = fn("BlurTextCell");
  assert.match(blur, /useEffect\(\(\) => \(\) => \{\s*if \(focused\.current && draftRef\.current !== valueRef\.current\) commitRef\.current\(draftRef\.current\);/);
  // The editors use them instead of raw <Input autoFocus …> cells.
  assert.ok(!labourEditor.includes("<Input autoFocus") && !detailsEditor.includes("<Input autoFocus"));
  assert.ok(labourEditor.includes("<EditCell") && detailsEditor.includes("<EditCell") && detailsEditor.includes("<BlurTextCell"));
});
test("no Saved indicator anywhere in the editors", () => {
  assert.ok(!/\bSaved\b/.test(labourEditor) && !/\bSaved\b/.test(detailsEditor));
});

// ── The meta line ───────────────────────────────────────────────────────────
test("templateMetaLine: 'Estimate template · 66 categories · 236 items · Created 17 Nov 2026'", () => {
  const now = new Date(2026, 11, 17, 12, 0);
  assert.equal(
    templateMetaLine({ kind: "Estimate template", counts: [[66, "category", "categories"], [236, "item"]], createdAt: new Date(2026, 10, 17, 9, 30), now }),
    "Estimate template · 66 categories · 236 items · Created 17 Nov 2026",
  );
  assert.equal(
    templateMetaLine({ kind: "Estimate template", counts: [[1, "category", "categories"], [1, "item"]], createdAt: null, now }),
    "Estimate template · 1 category · 1 item",
  );
});

// ── r9 review fixes ─────────────────────────────────────────────────────────
test("Export template: both editors pass onExport; CSV cells are quoted when needed", () => {
  assert.equal((src.match(/onExport=\{\(\) => downloadTemplateCsv\(/g) ?? []).length, 2);
  assert.equal(templateCsv(["A", "B"], [["x, y", 'say "hi"'], [1, null]]), 'A,B\n"x, y","say ""hi"""\n1,');
});
test("a ?set= link (refresh, Back, shared link) reopens that template", () => {
  assert.match(src, /const setParam = new URLSearchParams\(urlSearch\)\.get\("set"\);/);
  assert.match(src, /if \(s\) setOpenDetailsSet\(\{ id: s\.id, name: s\.name \}\);/);
  assert.match(src, /if \(s\) setOpenLabourSet\(\{ id: s\.id, name: s\.name \}\);/);
});
test("an open template always shows a category: first Required, else first Not required (section opened)", () => {
  const i = src.indexOf("An open template always shows a category");
  assert.ok(i > 0);
  const eff = src.slice(i, i + 1200);
  assert.match(eff, /const firstRequired = detailsRequiredGroups\[0\];/);
  assert.match(eff, /setSelectedGroup\(detailsNotRequiredGroups\[0\] \?\? groups\[0\]\);\s*setNotRequiredOpen\(true\);/);
  assert.ok(!/apiRequest|mutate\(/.test(eff), "selection only, no writes");
});
test("bulk move keeps each row's own Starts as Required", () => {
  const routes = read("server/routes.ts");
  const a = routes.indexOf('app.post("/api/enote-templates/bulk-action"');
  const body = routes.slice(a, routes.indexOf('app.post("/api/labour-task-templates/bulk-action"', a));
  assert.ok(a > 0 && !/isRequired: peer/.test(body) && !/select\(\{ isRequired/.test(body));
});
test("⋮ menu: 8px radius, #E5E2DC border, 13px", () => {
  const chrome = read("client/src/components/estimates/TemplateChrome.tsx");
  assert.match(chrome, /rounded-\[8px\] border border-\[#E5E2DC\] bg-card p-1 font-sans text-\[13px\]/);
});

console.log(`templates-details-labour: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
