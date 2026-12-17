/**
 * Assemblies polish + Details tab speed (r1b). Run with:
 *   npx tsx client/src/components/estimates/__tests__/assemblies-r1b.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const detail = read("client/src/pages/AssemblyDetail.tsx");
const frame = read("client/src/components/layout/PageFrame.tsx");
const crumbs = read("client/src/lib/pageCrumbs.ts");
const enotes = read("client/src/components/estimates/EstimateEnotes.tsx");
const cells = read("client/src/components/estimates/DetailsCells.tsx");

const slice = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

console.log("1. Page title");
test("the name is a 20–22px semibold h1 at the top of the sheet, Version chip beside it", () => {
  const header = slice(detail, "// ── Header (r1b §1)", "// ── Summary strip");
  assert.match(header, /<h1[\s\S]*data-testid="text-assembly-title"/);
  assert.match(header, /text-\[22px\]/);
  assert.match(header, /text-\[20px\]/);
  assert.match(header, /font-semibold/);
  assert.match(header, /text-\[#2C2825\] dark:text-\[#F5F3EF\]/);
  assert.match(header, /break-words/, "a long name wraps instead of overflowing");
  assert.ok(header.indexOf("text-assembly-title") < header.indexOf("chip-assembly-version"));
  assert.match(header, /button-edit-assembly/);
  assert.match(header, /button-assembly-menu/);
  assert.match(header, /flex-shrink-0 items-center gap-1\.5/, "Edit and ⋮ never shrink");
});
test("the header renders above the summary strip", () => {
  const body = slice(detail, 'data-testid="page-assembly-detail"', "assembly-edit-bar");
  assert.ok(body.indexOf("{toolbar}") < body.indexOf("{summary}"));
});

console.log("2. Empty component groups");
test("empty type groups are hidden in view and edit", () => {
  const groups = slice(detail, "const groups = useMemo", "const sorts");
  assert.match(groups, /keepEmpty: false/);
  assert.doesNotMatch(groups, /keepEmpty: true/);
});
test("phone cards skip empty types (no '— none' rows)", () => {
  const phone = slice(detail, "const phoneComponents", "return (\n    <div className=\"flex h-full");
  assert.match(phone, /if \(rows\.length === 0\) return null;/);
  assert.doesNotMatch(phone, /— none/);
});
test("Add component picks the type; a new type's group appears with its row", () => {
  const add = slice(detail, "const addComponent = ", "const noComponents");
  assert.match(add, /blankComponent\(x\.unitType, type\)/);
  assert.match(add, /COMPONENT_TYPES\.map/);
  assert.match(add, /menu-add-component-/);
});
test("zero components shows one empty state with Add component", () => {
  const empty = slice(detail, "const componentsEmpty", "// ── Phone components");
  assert.match(empty, /assembly-components-empty/);
  assert.match(empty, /No components yet/);
  assert.match(empty, /addComponentMenu\(true\)/);
  assert.match(detail, /isMobile \? phoneComponents : noComponents \? componentsEmpty :/);
  assert.match(detail, /const phoneComponents = noComponents \? componentsEmpty :/);
});

console.log("3. Breadcrumb while loading");
test("the assembly page never names its crumb with a stand-in while loading", () => {
  assert.match(detail, /usePageTitle\(assembly\?\.name \|\| fromList\?\.name \|\| \(!isLoading && !assembly \? "Not found" : null\)\)/);
  assert.doesNotMatch(detail, /usePageTitle\([^)]*"Assembly"\)/);
});
test("/assemblies/:id's default last crumb is a skeleton, not 'Details'", () => {
  assert.match(crumbs, /const NAMED_DETAIL = new Set\(\["assemblies"\]\)/);
  assert.match(crumbs, /NAMED_DETAIL\.has\(first\) \? \{ label: "", pending: true \} : \{ label: DETAIL \}/);
  assert.match(frame, /last && c\.pending \?/);
  assert.match(frame, /data-testid="crumb-skeleton"/);
});
test("/assemblies/new still says New", () => {
  assert.match(crumbs, /if \(second === "new"\) return \[\.\.\.parent, \{ label: label\(first\), href: `\/\$\{first\}` \}, \{ label: "New" \}\];/);
});

console.log("4. Details tab speed");
test("the people list is warmed with the Details rows", () => {
  const prefetch = slice(enotes, "export function prefetchDetails", "\n}\n");
  assert.match(prefetch, /prefetchQuery\(\{ queryKey: keys\.rows/);
  assert.match(prefetch, /prefetchQuery\(\{ queryKey: \[TEAM_KEY\], staleTime: TEAM_STALE_MS \}\)/);
});
test("the sheet never waits on the people list", () => {
  assert.match(cells, /export const TEAM_KEY = "\/api\/users\/assignable";/);
  // The only full-sheet gate is the Details rows.
  const gates = enotes.match(/if \((isLoading[^)]*)\) return <TableSkeleton/g) ?? [];
  assert.deepEqual(gates, ["if (isLoading) return <TableSkeleton"]);
  const hook = slice(cells, "export function useTeamMembers", "\n}\n");
  assert.doesNotMatch(hook, /isLoading|suspense/i);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
