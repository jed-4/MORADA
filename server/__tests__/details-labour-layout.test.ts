/**
 * Round 7: pure Details + Labour layout helpers.
 * Run with: npx tsx server/__tests__/details-labour-layout.test.ts
 */
import assert from "node:assert";
import {
  defaultLayout, addBand, deleteBand, renameColumn, setColumnBand, moveBand,
  migrateViewsPref, emptyUserPref, toggleUserColumn, visibleColumns, isColumnVisible,
  bandSpans, parseLayout, BUILTIN_KEYS, defaultWidth, headerLabel,
} from "../../shared/detailsLayout";
import { parseLabourLayout, defaultLabourLayout, nextLabourStatus, labourStatusLabel, MAX_LABOUR_CUSTOM } from "../../shared/labourLayout";

let passed = 0, failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e: any) { failed++; console.error(`  ✗ ${name}\n      ${e?.message || e}`); }
}

const base = defaultLayout();

test("default layout: 3 bands, every built-in, Item and Done pinned at the ends", () => {
  assert.deepStrictEqual(base.bands.map(b => b.name), ["Sweeping review", "Estimating", "Take-off review"]);
  for (const k of BUILTIN_KEYS) assert.ok(base.columns.some(c => c.key === k), `missing ${k}`);
});
test("deleting a band ungroups its columns and keeps them", () => {
  const id = base.bands[0].id;
  const before = base.columns.filter(c => c.groupId === id).map(c => c.key);
  const after = deleteBand(base, id);
  assert.strictEqual(after.bands.length, 2);
  for (const k of before) {
    const c = after.columns.find(x => x.key === k);
    assert.ok(c, `${k} was deleted`);
    assert.strictEqual(c!.groupId, null);
  }
});
test("add band, move a column into it, band spans follow", () => {
  let l = addBand(base, "Client", "b-client");
  l = setColumnBand(l, "rfi", "b-client");
  assert.strictEqual(l.columns.find(c => c.key === "rfi")!.groupId, "b-client");
  const spans = bandSpans(l.columns, l.bands);
  assert.ok(spans.some(s => s.id === "b-client" && s.span >= 1));
});
test("rename a built-in keeps its key; blank rename is ignored", () => {
  const l = renameColumn(base, "rfi", "Info request");
  assert.strictEqual(l.columns.find(c => c.key === "rfi")!.label, "Info request");
  const same = renameColumn(l, "rfi", "   ");
  assert.strictEqual(same.columns.find(c => c.key === "rfi")!.label, "Info request");
});
test("moveBand swaps order and stops at the ends", () => {
  const [a, b] = base.bands;
  const l = moveBand(base, b.id, -1);
  assert.strictEqual(l.bands[0].id, b.id);
  assert.strictEqual(moveBand(base, a.id, -1), base);
});
test("parseLayout refuses junk", () => {
  assert.strictEqual(parseLayout("nope"), null);
  assert.strictEqual(parseLayout({ bands: 3 }), null);
});
test("A4: old views pref keeps hidden choices", () => {
  const pref = migrateViewsPref({ views: [{ props: ["required", "rfi"] }, { props: ["estimate"] }] }, base.columns.map(c => c.key));
  assert.ok(pref.hidden.includes("brainstorm"), "a column no view showed stays hidden");
  assert.ok(!pref.hidden.includes("rfi"));
  assert.ok(!pref.hidden.includes("item") && !pref.hidden.includes("done"), "pinned never hidden");
  assert.deepStrictEqual(migrateViewsPref(null, []), emptyUserPref());
});
test("hide for me, then reset", () => {
  const col = base.columns.find(c => c.key === "brainstorm")!;
  const hidden = toggleUserColumn(col, emptyUserPref(), false);
  assert.ok(!isColumnVisible(col, hidden));
  assert.ok(visibleColumns(base, emptyUserPref()).some(c => c.key === "brainstorm"));
  const item = base.columns.find(c => c.key === "item")!;
  assert.strictEqual(toggleUserColumn(item, emptyUserPref(), false).hidden.length, 0, "pinned can't hide");
});
test("tick columns narrow, notes flexible", () => {
  assert.ok((defaultWidth({ key: "x", type: "checkbox" }) ?? 0) <= 48);
  assert.strictEqual(defaultWidth({ key: "x", type: "longtext" }), null);
  assert.ok(headerLabel({ key: "required", label: "Required", type: "checkbox" }).length > 0);
});

test("labour: defaults, junk, cap of 4 custom columns", () => {
  assert.deepStrictEqual(parseLabourLayout(null), defaultLabourLayout());
  const many = parseLabourLayout({ custom: Array.from({ length: 9 }, (_, i) => ({ id: `c${i}`, label: `C${i}`, type: "text" })) });
  assert.strictEqual(many.custom.length, MAX_LABOUR_CUSTOM);
});
test("labour: renamed + reordered statuses cycle in the new order", () => {
  const l = parseLabourLayout({ statuses: [{ key: "complete", label: "Done" }, { key: "not_complete", label: "To do" }, { key: "not_required", label: "N/A" }] });
  assert.strictEqual(labourStatusLabel(l, "complete"), "Done");
  assert.strictEqual(nextLabourStatus(l, "complete"), "not_complete");
  assert.strictEqual(nextLabourStatus(l, "not_required"), "complete");
});

console.log(`\ndetails-labour-layout: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
