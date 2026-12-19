/**
 * Scope overhaul r1: text, stage views, counts and lazy loading. Run with:
 *   npx tsx client/src/components/scope/__tests__/scopeOverhaul.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { descriptionLines, descriptionPreview, isExpandable, itemLineCount } from "../scopeText";
import { buildStageViews, countsLabel, isItemOpen, itemNeighbours, reorderItems, scopeSubtitle, scopeTotals, typeGroupsFor } from "../scopeView";
import { isItemVisibleToRole, visibleTypeDefsFor } from "../checklistCollapse";
import { planScopeTemplateLoad, scopeTemplateCounts } from "../../../../../shared/scopeTemplateLoad";
import { auDate } from "../../../../../shared/auDate";

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log(`✓ ${name}`); };
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// ── Text ────────────────────────────────────────────────────────────────────
test("preview keeps bullets and lines apart", () => {
  assert.equal(descriptionPreview("<ul><li>Jackhammer</li><li>Temporary lights</li></ul>"), "Jackhammer · Temporary lights");
  assert.equal(descriptionPreview("<p>One<br>Two</p><p>Three &amp; four</p>"), "One · Two · Three & four");
  assert.equal(descriptionPreview("First\nSecond"), "First · Second");
  assert.equal(descriptionPreview("<p></p>"), "");
  assert.equal(descriptionPreview(null), "");
});
test("line counts and which rows get a chevron", () => {
  assert.deepEqual(descriptionLines("<ul><li><p>A</p></li><li><p>B</p></li></ul>"), ["A", "B"]);
  assert.equal(itemLineCount({ itemType: "checklist", description: "<p>Intro</p>", checklistItems: [{ id: "1", text: "x" }, { id: "2", text: "y" }] }), 3);
  assert.equal(isExpandable({ itemType: "scope", description: "<p></p>" }), false);
  assert.equal(isExpandable({ itemType: "tool", description: "Saw" }), true);
  assert.equal(isExpandable({ itemType: "checklist" }), true);
});

// ── Stage views ─────────────────────────────────────────────────────────────
const stages = [
  { id: "demo", name: "Demolition", order: 0 },
  { id: "plumb", name: "Plumbing", order: 1 },
  { id: "files", name: "Files only", order: 2, hasExtras: true },
];
const items: Record<string, any[]> = {
  demo: [
    { id: "1", title: "Strip out", itemType: "scope", isCompleted: true },
    { id: "2", title: "Client words", itemType: "proposal", isCompleted: false },
    { id: "3", title: "Checks", itemType: "checklist", checklistItems: [{ id: "a", text: "Power off", completed: true }, { id: "b", text: "Water off", completed: false }] },
  ],
};
const types = ["scope", "note", "e-note", "tool", "material", "proposal", "checklist"];
const views = (over: Partial<Parameters<typeof buildStageViews>[1]> = {}) => buildStageViews(stages, {
  canSee: () => true, itemsOf: (id) => items[id] ?? [], search: "", types: new Set<string>(), typeGroups: typeGroupsFor(types), hideEmpty: true, ...over,
} as any);
const shown = (v: ReturnType<typeof views>) => v.filter((x) => x.visible).map((x) => x.stage.id);

test("empty stages hide; a stage holding files or labour isn't empty", () => {
  assert.deepEqual(shown(views()), ["demo", "files"]);
  assert.deepEqual(shown(views({ hideEmpty: false })), ["demo", "plumb", "files"]);
  assert.deepEqual(shown(views({ revealed: new Set(["plumb"]) })), ["demo", "plumb", "files"]);
  assert.equal(scopeTotals(views()).empty, 1);
});
test("search finds a hidden empty stage only when it matches, and checklist lines", () => {
  assert.deepEqual(shown(views({ search: "plumb" })), ["plumb"]);
  const hit = views({ search: "water off" });
  assert.deepEqual(shown(hit), ["demo"]);
  assert.deepEqual(hit[0].shown.map((r) => r.item.id), ["3"]);
  assert.deepEqual(shown(views({ search: "nothing like it" })), []);
});
test("type filter", () => {
  const v = views({ types: new Set(["checklists"]) });
  assert.deepEqual(shown(v), ["demo"]);
  assert.deepEqual(v[0].shown.map((r) => r.item.id), ["3"]);
});

// ── Counts as a team role ───────────────────────────────────────────────────
test("a team role's counts leave out items it can't see", () => {
  const defs = types.map((value) => ({ id: value, name: value, visibleToRoles: value === "proposal" ? ["role-office"] : [] })) as any[];
  const asRole = (roleId: string, isAdmin: boolean) => {
    const visible = visibleTypeDefsFor(defs, roleId);
    return views({ canSee: (i: any) => isItemVisibleToRole(i, defs, visible, isAdmin) } as any);
  };
  const site = asRole("role-site", false);
  assert.deepEqual(site[0].items.map((i: any) => i.id), ["1", "3"]);
  assert.equal(scopeTotals(site).items, 2);
  assert.equal(scopeTotals(site).percent, 50);
  assert.deepEqual(site[0].shown.map((r) => r.item.id), ["1", "3"], "count = rows on screen");
  assert.equal(scopeTotals(asRole("role-office", false)).items, 3);
  assert.equal(scopeTotals(asRole("role-site", true)).items, 3, "admins see all");
  assert.deepEqual(shown(buildStageViews(stages, {
    canSee: () => false, itemsOf: (id) => items[id] ?? [], search: "client words", types: new Set(), typeGroups: [], hideEmpty: true,
  })), [], "search can't reveal a hidden item");
});

// ── Opening items ───────────────────────────────────────────────────────────
test("a chevron changes only its own row; search opens matches", () => {
  const none = new Set<string>();
  const base = { overrides: new Map<string, boolean>(), savedOpen: none, searchOpened: none, closedDuringSearch: none };
  assert.equal(isItemOpen("1", base), false);
  const one = { ...base, overrides: new Map([["1", true]]) };
  assert.equal(isItemOpen("1", one), true);
  assert.equal(isItemOpen("2", one), false);
  assert.equal(isItemOpen("3", { ...base, savedOpen: new Set(["3"]) }), true);
  assert.equal(isItemOpen("3", { ...base, searchOpened: new Set(["3"]), closedDuringSearch: new Set(["3"]) }), false);
});
test("reorder sends the whole stage, and nothing when nothing moved", () => {
  const list = [{ id: "a" }, { id: "b" }, { id: "c" }];
  assert.deepEqual(reorderItems(list, "c", "a")?.map((i) => i.id + i.displayOrder), ["c0", "a1", "b2"]);
  assert.equal(reorderItems(list, "a", "a"), null);
  assert.equal(reorderItems(list, "a", "zz"), null);
});

// ── Load template ───────────────────────────────────────────────────────────
test("template counts read every stored shape", () => {
  const blob = { stages: [{ id: "s", name: "S" }], items: [{ id: "1", title: "x", stageId: "s" }, { id: "2", title: "y", stageId: "s" }] };
  assert.deepEqual(scopeTemplateCounts(blob), { stages: 1, items: 2 });
  assert.deepEqual(scopeTemplateCounts({ templateData: blob }), { stages: 1, items: 2 });
  assert.equal(scopeTemplateCounts([{ title: "x" }, { title: "y" }]).items, 2);
});
test("replace = planning against nothing: every item, lines unticked, Proposal kept", () => {
  const tpl = { stages: [{ id: "s", name: "S", sortOrder: 0 }], items: [
    { id: "1", title: "Checks", itemType: "checklist", stageId: "s", sortOrder: 0, checklistItems: [{ id: "l", text: "Line", completed: true }] },
    { id: "2", title: "Words", itemType: "proposal", stageId: "s", sortOrder: 1 },
  ] } as any;
  const plan = planScopeTemplateLoad(tpl, [], []) as any;
  const rows = Object.values(plan).filter(Array.isArray).flat() as any[];
  const checklist = rows.find((r) => r.title === "Checks");
  assert.equal(checklist.checklistItems[0].completed, false);
  assert.equal(rows.find((r) => r.title === "Words").itemType, "proposal");
});

// ── Page wiring ─────────────────────────────────────────────────────────────
const project = read("client/src/pages/ProjectScope.tsx");
const template = read("client/src/pages/ScopeTemplateDetail.tsx");
test("AU dates with a year, and no locale-dependent ones", () => {
  assert.equal(auDate("2026-12-16"), "16 Dec 2026");
  for (const f of [project, template, read("client/src/pages/ScopeTemplates.tsx"), read("client/src/components/scope/ScopeItemDrawer.tsx"), read("client/src/components/scope/LoadTemplateDialog.tsx")]) {
    assert.ok(!/MMM d, yyyy|toLocaleDateString|type="date"/.test(f));
  }
});
test("no made-up template, no duplicate underline", () => {
  assert.ok(!project.includes("Standard Slab"));
  const editor = read("client/src/components/scope/ScopeDescriptionEditor.tsx");
  assert.ok(!/extension-underline/.test(editor));
});
test("the Scope page itself asks for none of the six lazy endpoints", () => {
  for (const url of ["/api/systems/task-templates", "/schedule-items", "/api/purchase-orders", "/api/estimates", "/api/checklist-instances"]) {
    assert.ok(!project.includes(url), url);
  }
});
test("counts label", () => assert.equal(countsLabel(1, 393), "1 stage · 393 items"));

// ── r2 ──────────────────────────────────────────────────────────────────────
test("subtitle: no 0%, nothing for an empty scope", () => {
  const t = (over: object) => ({ stages: 45, withItems: 6, items: 10, done: 0, percent: 0, empty: 39, ...over }) as any;
  assert.equal(scopeSubtitle(t({})), "6 stages with items · 10 items");
  assert.equal(scopeSubtitle(t({ done: 5, percent: 50 })), "6 stages with items · 10 items · 50% complete");
  assert.equal(scopeSubtitle(t({ items: 393, done: 1 })), "6 stages with items · 393 items · <1% complete");
  assert.equal(scopeSubtitle(t({ withItems: 0, items: 0 })), "45 stages · no items yet");
  assert.equal(scopeSubtitle(t({ stages: 0, withItems: 0, items: 0 })), "");
});
test("↑ ↓ steps through what's listed, across stages, and stops at the ends", () => {
  const all = views({ hideEmpty: false, itemsOf: (id: string) => (id === "plumb" ? [{ id: "p1", title: "Rough in" }] : items[id] ?? []) } as any);
  assert.deepEqual(itemNeighbours(all as any, "1"), { prev: null, next: "2" });
  assert.deepEqual(itemNeighbours(all as any, "3"), { prev: "2", next: "p1" });
  assert.deepEqual(itemNeighbours(all as any, "p1"), { prev: "3", next: null });
  const lists = views({ types: new Set(["checklists"]) });
  assert.deepEqual(itemNeighbours(lists as any, "3"), { prev: null, next: null });
  assert.deepEqual(itemNeighbours(lists as any, "1"), { prev: null, next: null }, "filtered out");
});
test("PO items: built in for everyone until the company sets its own PO type", () => {
  const po = { itemType: "po" };
  const defs = [{ id: "s", name: "Scope", visibleToRoles: [] }] as any[];
  assert.equal(isItemVisibleToRole(po, defs, defs, false), true);
  const own = [...defs, { id: "p", name: "PO", visibleToRoles: ["office"] }] as any[];
  assert.equal(isItemVisibleToRole(po, own, visibleTypeDefsFor(own, "site"), false), false);
  assert.equal(isItemVisibleToRole(po, own, visibleTypeDefsFor(own, "office"), false), true);
  assert.equal(isItemVisibleToRole({ itemType: "proposal" }, defs, defs, false), false, "other unknown types still hide");
  assert.ok(typeGroupsFor(["scope", "po"]).some((g) => g.label === "PO"));
});
test("crew type and Expand items are off the Scope screens", () => {
  for (const f of [project, template]) assert.ok(!/StageCrewType|Our crew|Expand items|Click any item|text-scope-footer/.test(f));
});

console.log(`\n${passed} passed`);
