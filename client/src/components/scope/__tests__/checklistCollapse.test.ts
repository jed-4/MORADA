/**
 * Scope page — collapsible checklists.
 *  - a TEAM role user: Proposal items stay hidden, Checklist items stay visible,
 *    and the "ticked / total" count only covers items that user can see
 *  - admin still sees everything (unchanged)
 *  - open/closed is a user view preference; toggling never writes the item
 *  - search opens checklists whose lines match, and lets go after
 *
 * Run with:  npx tsx client/src/components/scope/__tests__/checklistCollapse.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ScopeItem, ScopeItemTypeDefinition } from "../../../../../shared/schema";
import {
  checklistLineMatches,
  checklistProgress,
  isChecklistItem,
  isChecklistOpen,
  isItemVisibleToRole,
  itemMatchesSearch,
  parseScopeChecklistPref,
  scopeChecklistPrefKey,
  reorderChecklistLines,
  toggleOpen,
  visibleTypeDefsFor,
} from "../checklistCollapse";

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

const ADMIN_ROLE = "role-admin";
const TEAM_ROLE = "role-site-team";

const def = (name: string, visibleToRoles: string[]): ScopeItemTypeDefinition =>
  ({ id: `def-${name}`, name, visibleToRoles, displayOrder: 0, companyId: "c1", createdAt: new Date() }) as unknown as ScopeItemTypeDefinition;

// Company set-up like 30 Golfers: Proposal restricted to admin, Checklist open to all.
const defs = [def("Scope", []), def("Proposal", [ADMIN_ROLE]), def("Checklist", [])];

const lines = (n: number, ticked = 0) =>
  Array.from({ length: n }, (_, i) => ({ id: `l${i}`, text: `Line ${i + 1}${i === 3 ? " remove skirting" : ""}`, completed: i < ticked }));

const item = (id: string, itemType: string, extra: Partial<ScopeItem> = {}): ScopeItem =>
  ({ id, itemType, title: id, description: null, checklistItems: [], stage: "Demolition", ...extra }) as unknown as ScopeItem;

const items = [
  item("demo-proposal-scope", "checklist", { title: "Demolition - Proposal scope", checklistItems: lines(27) as any }),
  item("demo-proposal-text", "proposal", { title: "Proposal wording", checklistItems: lines(5, 5) as any }),
  item("demo-scope", "scope"),
  item("site-checklist", "Checklist", { checklistItems: [{ id: "s1", text: "Fence up", completed: true }, { id: "s2", text: "Toilet on site", completed: true }, { id: "s3", text: "Signage", completed: true }, { id: "s4", text: "Bins", completed: true }] as any }),
];

const visibleFor = (roleId: string | null, isAdmin: boolean) => {
  const visibleDefs = visibleTypeDefsFor(defs, roleId);
  return items.filter((i) => isItemVisibleToRole(i, defs, visibleDefs, isAdmin));
};

console.log("Scope checklist collapse");

test("team role: Proposal items hidden, Checklist items visible", () => {
  const ids = visibleFor(TEAM_ROLE, false).map((i) => i.id);
  assert.deepEqual(ids, ["demo-proposal-scope", "demo-scope", "site-checklist"]);
  assert.ok(!ids.includes("demo-proposal-text"));
});

test("team role: counts only cover checklists they can see", () => {
  const seen = visibleFor(TEAM_ROLE, false).filter(isChecklistItem);
  assert.deepEqual(seen.map((i) => [i.id, checklistProgress(i).done, checklistProgress(i).total]), [
    ["demo-proposal-scope", 0, 27],
    ["site-checklist", 4, 4],
  ]);
});

test("admin still sees everything (rule unchanged)", () => {
  assert.equal(visibleFor(ADMIN_ROLE, true).length, items.length);
  // Admin flag alone also passes a restricted type, as before.
  assert.equal(visibleFor("role-other", true).length, items.length);
});

test("no type definitions = no role filter (unchanged)", () => {
  assert.ok(isItemVisibleToRole(items[1], [], [], false));
});

test("count: 0 / 27, complete only when every line ticked", () => {
  assert.deepEqual(checklistProgress(items[0]), { done: 0, total: 27, complete: false });
  assert.deepEqual(checklistProgress(items[3]), { done: 4, total: 4, complete: true });
  assert.equal(checklistProgress(item("empty", "checklist")).complete, false);
});

test("ticking a line moves the count straight away", () => {
  const ticked = { ...items[0], checklistItems: (items[0].checklistItems as any[]).map((l, i) => (i < 3 ? { ...l, completed: true } : l)) };
  assert.equal(checklistProgress(ticked as ScopeItem).done, 3);
});

test("collapsed by default; preference is per project and tolerant", () => {
  assert.equal(scopeChecklistPrefKey("p1"), "scope-checklists:p1");
  assert.deepEqual(parseScopeChecklistPref(null), { open: [] });
  assert.deepEqual(parseScopeChecklistPref({ open: ["a", 3, "b"] }), { open: ["a", "b"] });
  assert.equal(isChecklistOpen("a", new Set(), new Set(), new Set()), false);
  assert.deepEqual(toggleOpen([], "a"), ["a"]);
  assert.deepEqual(toggleOpen(["a", "b"], "a"), ["b"]);
});

test("search opens a matching checklist, then hands back the saved state", () => {
  assert.ok(checklistLineMatches(items[0], "SKIRTING"));
  assert.ok(itemMatchesSearch(items[0], "skirting"));
  assert.ok(!checklistLineMatches(items[3], "skirting"));
  const saved = new Set<string>();
  const opened = new Set(["demo-proposal-scope"]);
  assert.equal(isChecklistOpen("demo-proposal-scope", saved, opened, new Set()), true);
  assert.equal(isChecklistOpen("demo-proposal-scope", saved, opened, new Set(["demo-proposal-scope"])), false);
  assert.equal(isChecklistOpen("demo-proposal-scope", saved, new Set(), new Set()), false);
});

test("toggling never writes the scope item (source check)", () => {
  const row = readFileSync(join(process.cwd(), "client/src/components/scope/ScopeItemRow.tsx"), "utf8");
  // The chevron and the count call only the view toggle, never the drawer or a save.
  const blocks = row.split("<button").filter((b) => /button-checklist-toggle-|checklist-count-/.test(b.split("</button>")[0]));
  assert.equal(blocks.length, 2);
  for (const b of blocks) {
    const head = b.split("</button>")[0];
    assert.ok(head.includes("actions.toggle(item.id)"));
    assert.ok(!/changeLines|actions\.open|complete/.test(head.replace(/progress\.complete/g, "")));
  }
  for (const file of ["ProjectScope", "ScopeTemplateDetail"]) {
    const page = readFileSync(join(process.cwd(), `client/src/pages/${file}.tsx`), "utf8");
    const at = page.indexOf("const toggleItem = ");
    assert.ok(at > 0, file);
    const body = page.slice(at, page.indexOf("\n  };\n", at));
    assert.ok(!/updateItem|updateTemplateData|commitTemplate|\/api\/scope\//.test(body), file);
  }
  const hook = readFileSync(join(process.cwd(), "client/src/components/scope/useItemExpansion.ts"), "utf8");
  assert.ok(!/apiRequest|fetch\(|useMutation/.test(hook));
});

test("drag reorder: moves a line down, up, and keeps every line once", () => {
  const lines = [
    { id: "a", text: "A", completed: false },
    { id: "b", text: "B", completed: true },
    { id: "c", text: "C", completed: false },
    { id: "d", text: "D", completed: false },
  ];
  assert.deepEqual(reorderChecklistLines(lines, "a", "c").map((l) => l.id), ["b", "c", "a", "d"]);
  assert.deepEqual(reorderChecklistLines(lines, "d", "a").map((l) => l.id), ["d", "a", "b", "c"]);
  const moved = reorderChecklistLines(lines, "b", "d");
  assert.equal(moved.length, 4);
  assert.deepEqual([...moved].sort((x, y) => x.id.localeCompare(y.id)), lines); // ticks + text kept
  assert.deepEqual(lines.map((l) => l.id), ["a", "b", "c", "d"]); // input untouched
});

test("drag reorder: dropped on itself / nowhere / unknown id = same array (no save)", () => {
  const lines = [{ id: "a" }, { id: "b" }];
  assert.equal(reorderChecklistLines(lines, "a", "a"), lines);
  assert.equal(reorderChecklistLines(lines, "a", null), lines);
  assert.equal(reorderChecklistLines(lines, "a", undefined), lines);
  assert.equal(reorderChecklistLines(lines, "x", "b"), lines);
});

test("drag reorder: one PATCH of the scope item's checklistItems, own DndContext", () => {
  const comp = readFileSync(join(process.cwd(), "client/src/components/scope/ChecklistLines.tsx"), "utf8");
  assert.ok(comp.includes("<DndContext")); // separate from the page's item/group drag
  assert.ok(comp.includes("if (next !== lines) onReorder("));
  // The shared editor hands the reordered list straight back; the project row
  // saves it as one PATCH of checklistItems.
  const editor = readFileSync(join(process.cwd(), "client/src/components/scope/ChecklistEditor.tsx"), "utf8");
  assert.ok(editor.includes("onReorder={onChange}"));
  const row = readFileSync(join(process.cwd(), "client/src/components/scope/ScopeItemRow.tsx"), "utf8");
  assert.ok(/<ChecklistEditor[\s\S]*?scope=\{mode\}[\s\S]*?onChange=\{\(next\) => actions\.changeLines\(item\.id, next\)\}/.test(row));
});

test("template checklists: same component, no tick box", () => {
  const comp = readFileSync(join(process.cwd(), "client/src/components/scope/ChecklistLines.tsx"), "utf8");
  assert.ok(/scope === "project" \? \(\s*<ScopeTick/.test(comp));
  const tpl = readFileSync(join(process.cwd(), "client/src/pages/ScopeTemplateDetail.tsx"), "utf8");
  assert.ok(tpl.includes('scope="template"'));
  assert.ok(!tpl.includes("ChecklistLines")); // uses the shared editor, not a fork
});

console.log(`\n${passed} passed`);
