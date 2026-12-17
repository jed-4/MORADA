/**
 * Assemblies round 1. Run with:
 *   npx tsx client/src/components/estimates/__tests__/assemblies-r1.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  assemblyPricingChanged,
  hasNumberOnlyInputName,
  qtyRuleText,
  shownInputLabel,
  type AssemblyPricingShape,
} from "../../../../../shared/assemblies";
import { assemblyInputSchema, assemblyComponentInputSchema } from "../../../../../shared/schema";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const picker = read("client/src/components/estimates/PriceListItemPicker.tsx");
const addLine = read("client/src/components/estimates/AddLineRow.tsx");
const page = read("client/src/pages/EstimateDetail.tsx");
const grid = read("client/src/components/estimates/estimateGridRow.tsx");
const detail = read("client/src/pages/AssemblyDetail.tsx");
const list = read("client/src/pages/Assemblies.tsx");
const serverAssemblies = read("server/assemblies.ts");
const storage = read("server/storage.ts");

const fnBody = (src: string, start: string, end: string) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `missing ${start}`);
  const j = src.indexOf(end, i + start.length);
  return src.slice(i, j < 0 ? undefined : j);
};

// ── §1 One search ────────────────────────────────────────────────────────
console.log("1. One search");
test("+ Add line searches assemblies first and inserts into its own group", () => {
  assert.match(addLine, /onSelectAssembly=\{onPickAssembly \? \(a\) => void pickAssembly\(a\) : undefined\}/);
  assert.match(addLine, /await onPickAssembly\(groupId, assembly\)/);
  assert.match(addLine, /footerNote=\{onPickAssembly && groupName \? `Inserts into \$\{groupName\}` : undefined\}/);
  // Assemblies are listed above the price list (the options list starts with them).
  assert.match(picker, /Assemblies\s*<\/li>/);
});
test("picking posts to the estimate with the row's group — never the first group", () => {
  const body = fnBody(page, "const handleAddLineAssembly", "const handleAssemblySelect");
  assert.match(body, /apiRequest\(`\/api\/estimates\/\$\{effectiveEstimateId\}\/assemblies`, "POST", \{\s*assemblyId: assembly\.id,\s*groupId,/);
  assert.match(page, /onPickAssembly=\{estimateReadOnly \? undefined : handleAddLineAssembly\}/);
});
test("a refused insert (locked / archived → 423) says why", () => {
  const body = fnBody(page, "const handleAddLineAssembly", "const handleAssemblySelect");
  assert.match(body, /toast\(\{ title: "Couldn't add the assembly", description: refusalText\(e\), variant: "destructive" \}\)/);
  assert.match(page, /const refusalText = \(e: unknown\): string => String\(\(e as Error\)\?\.message \?\? e\)\.replace\(\/\^\\d\{3\}:\\s\*\/, ""\)/);
  // The server route refuses writes to a read-only estimate.
  assert.match(serverAssemblies, /423/);
});
test("the More-menu Add assembly and its first-group dialog are gone", () => {
  assert.ok(!existsSync(join(process.cwd(), "client/src/components/estimates/AssemblyPickerDialog.tsx")));
  assert.ok(!/AssemblyPickerDialog|setIsCatalogOpen|button-open-catalog/.test(page));
});

// ── §2 Assembly line ─────────────────────────────────────────────────────
console.log("2. Assembly line");
test("sub-lines start collapsed: the assembly lines are closed unless opened", () => {
  assert.match(page, /assemblyLineIds\.forEach\(id => \{ if \(!openAssemblies\.has\(id\)\) closed\.add\(id\); \}\)/);
});
test("opening or closing sub-lines sends no writes", () => {
  const body = fnBody(page, "const handleToggleItemCollapse", "\n  };\n");
  assert.ok(!/apiRequest|mutate\(|fetch\(/.test(body), "toggle must be view state only");
});
test("the line shows its icon, a version tag and the hidden-on-proposal note", () => {
  assert.match(grid, /data-testid=\{`marker-assembly-\$\{item\.id\}`\}/);
  assert.match(grid, /v\{\(item as any\)\.assemblyVersion\}/);
  assert.match(grid, /sub-line\{subItems\.length === 1 \? "" : "s"\} · \{shown === 0 \? "hidden on proposal"/);
});
test("sub-lines are read-only and muted", () => {
  assert.match(grid, /const isLocked = estimate\?\.isLocked \|\| isAssemblyPart;/);
  assert.match(grid, /isAssemblyComponentLine\(subItem\) \? " text-muted-foreground" : ""/);
});
test("the updates chip is disabled on a locked or archived estimate, and says why", () => {
  const chip = fnBody(page, "{driftCount > 0 && (", "{/* Search Input */}");
  assert.match(chip, /disabled=\{estimateReadOnly\}/);
  assert.match(chip, /"Unlock the estimate to update assemblies"/);
});

// ── §3 Detail page ───────────────────────────────────────────────────────
console.log("3. Detail page");
test("opens in view mode; Edit gives Save / Cancel; leaving with edits asks", () => {
  assert.match(detail, /const \[editing, setEditing\] = useState\(\(\) => new URLSearchParams\(search\)\.get\("edit"\) === "1"\)/);
  assert.match(detail, /data-testid="button-edit-assembly"/);
  assert.match(detail, /data-testid="button-save-assembly"/);
  assert.match(detail, /data-testid="button-cancel-assembly"/);
  assert.match(detail, /useLeaveGuard\(editing && dirty, /);
  assert.match(detail, /title="Leave without saving\?"/);
});
test("the crumb names the assembly, never Details", () => {
  // r1b §3: no stand-in name while loading — the frame draws a skeleton.
  assert.match(detail, /usePageTitle\(assembly\?\.name \|\| fromList\?\.name \|\| \(!isLoading && !assembly \? "Not found" : null\)\)/);
});
test("qty rules read in words with the input's name", () => {
  const src = { mainLabel: "Length", inputs: [] };
  assert.equal(qtyRuleText({ qtyMode: "per_unit", qtyFactor: 1 }, src), "1 × Length");
  assert.equal(qtyRuleText({ qtyMode: "per_unit", qtyFactor: 4.5 }, src), "4.5 × Length");
  assert.equal(qtyRuleText({ qtyMode: "fixed", qtyFactor: 2 }, src), "2 fixed");
  assert.equal(qtyRuleText({ qtyMode: "formula", qtyFactor: 0, qtyFormula: "{input:qty} * 2" }, src).includes("Length"), true);
});
test("an input literally named 1 shows as Qty, never {1}", () => {
  assert.equal(shownInputLabel("1"), "Qty");
  assert.equal(qtyRuleText({ qtyMode: "per_unit", qtyFactor: 1 }, { mainLabel: "1", inputs: [] }), "1 × Qty");
  assert.ok(!qtyRuleText({ qtyMode: "formula", qtyFactor: 0, qtyFormula: "{input:qty} * 3" }, { mainLabel: "1", inputs: [] }).includes("{1}"));
  assert.equal(hasNumberOnlyInputName({ mainLabel: "1", inputs: [] }), true);
  assert.equal(hasNumberOnlyInputName({ mainLabel: "Length", inputs: [] }), false);
});
test("a blank cost code shows the assembly default with its tag; blank markup shows 0% in grey", () => {
  assert.match(detail, /<span className=\{cn\("flex-shrink-0 rounded px-1 text-\[10px\] leading-\[15px\]", TINT\)\}>default<\/span>/);
  assert.match(detail, /data-testid="text-markup-blank">0%<\/span>/);
  assert.match(detail, /const FAINT = "text-\[#898680\]"/);
});

// ── Versions ─────────────────────────────────────────────────────────────
console.log("4. Versions");
const base: AssemblyPricingShape = {
  unitType: "lm",
  costCodeId: "cc1",
  inputs: [],
  components: [
    { id: "a", type: "Material", unitType: "lm", unitCostCents: 430, qtyMode: "per_unit", qtyFactor: 1, wastagePercent: 0, markupPercent: null, costCodeId: null },
    { id: "b", type: "Material", unitType: "lm", unitCostCents: 430, qtyMode: "per_unit", qtyFactor: 4.5, wastagePercent: 0, markupPercent: null, costCodeId: null },
  ],
};
test("a rename, a description or a reorder is not a new version", () => {
  assert.equal(assemblyPricingChanged(base, {}), false);
  assert.equal(assemblyPricingChanged(base, { components: [...base.components].reverse() }), false);
  assert.equal(assemblyPricingChanged(base, { unitType: "lm", costCodeId: "cc1", inputs: [] }), false);
});
test("a price, quantity, unit, waste, markup or cost code change is", () => {
  const bump = (patch: Partial<AssemblyPricingShape["components"][number]>) =>
    assemblyPricingChanged(base, { components: [{ ...base.components[0], ...patch }, base.components[1]] });
  assert.equal(bump({ unitCostCents: 450 }), true);
  assert.equal(bump({ qtyFactor: 2 }), true);
  assert.equal(bump({ wastagePercent: 5 }), true);
  assert.equal(bump({ markupPercent: 10 }), true);
  assert.equal(bump({ costCodeId: "cc2" }), true);
  assert.equal(assemblyPricingChanged(base, { unitType: "m" }), true);
  assert.equal(assemblyPricingChanged(base, { costCodeId: null }), true);
  assert.equal(assemblyPricingChanged(base, { components: [base.components[0]] }), true);
});
test("the server bumps the version only on a pricing change", () => {
  assert.match(serverAssemblies, /const recipeChanged = assemblyPricingChanged\(/);
  assert.ok(!/Object\.keys\(input\)\.some\(\(k\) => k !== "isArchived"\)/.test(serverAssemblies));
});

// ── §4 Units ─────────────────────────────────────────────────────────────
console.log("5. Units");
test("no m2 / each defaults: the server uses the company's first estimate unit", () => {
  assert.equal(assemblyInputSchema.parse({ name: "X" }).unitType, undefined);
  assert.equal(assemblyComponentInputSchema.parse({ name: "Y" }).unitType, undefined);
  assert.ok(!/"m2"|unitType: "each"|\|\| "each"/.test(serverAssemblies + list + detail));
  assert.match(serverAssemblies, /export async function companyDefaultUnit\(companyId: string\)/);
  assert.match(serverAssemblies, /eq\(schema\.fieldCategories\.key, "estimate_item\.unit"\)/);
});
test("the unit list is Field Settings only, with (not in list) and Manage units…", () => {
  assert.match(detail, /\{!known && <option value=\{value\}>\{value\} \(not in list\)<\/option>\}/);
  assert.match(detail, /<option value=\{MANAGE_UNITS\}>Manage units…<\/option>/);
  assert.match(detail, /navigate\("\/field-settings\?category=estimate_item\.unit"\)/);
  assert.ok(!/\[value, \.\.\.units\]/.test(detail), "unknown units are not put at the top");
});
test("lm is seeded for new companies only", () => {
  const required = fnBody(storage, "getRequiredOptionsForCategory", "\n  }\n");
  assert.ok(!/'lm'|"lm"/.test(required), "the every-company list must not gain lm");
  assert.match(storage, /await this\.addNewCompanyUnitDefaults\(companyId, now\);/);
  const seed = fnBody(storage, "private async addNewCompanyUnitDefaults", "\n  }\n");
  assert.match(seed, /if \(options\.some\(\(o\) => o\.key === 'lm'\)\) return;/);
});

// ── §5 Speed ─────────────────────────────────────────────────────────────
console.log("6. Speed");
test("no price-list lookups until someone types, and the list never opens by itself", () => {
  assert.match(picker, /const enabled = typed && term\.length >= MIN_QUERY_LENGTH;/);
  assert.match(picker, /onChange=\{e => \{ setTyped\(true\); onChange\(e\.target\.value\); \}\}/);
  assert.match(picker, /onChange=\{e => \{ setTyped\(true\); onChange\(e\.target\.value\); growToFit\(e\.target\); \}\}/);
});
test("GET /api/assemblies is one query", () => {
  const body = fnBody(serverAssemblies, "export async function listAssemblies", "\n}\n");
  assert.equal((body.match(/await db/g) ?? []).length, 1);
  assert.match(body, /leftJoin\(schema\.assemblyComponents/);
});

// ── §8 Collapse all ──────────────────────────────────────────────────────
console.log("7. Collapse all");
test("collapse-all is one request, labelled", () => {
  const body = fnBody(page, "const handleToggleAllGroups", "\n  };\n");
  assert.equal((body.match(/apiRequest\(/g) ?? []).length, 1);
  assert.match(body, /\/groups\/collapse`, "PATCH", \{ isCollapsed: targetState \}/);
  assert.match(page, /aria-label=\{groups\.some\(group => !group\.isCollapsed\) \? 'Collapse all groups' : 'Expand all groups'\}/);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
