/**
 * Estimates round 9. Run with:
 *   npx tsx client/src/components/estimates/__tests__/round9.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  detailCategoryRequired,
  groupFlagAfterItemTick,
  inferredDetailRequired,
  requiredProgress,
  templateItemStartsRequired,
} from "@shared/detailCategory";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const has = (p: string) => existsSync(join(process.cwd(), p));
const enotes = read("client/src/components/estimates/EstimateEnotes.tsx");
const storage = read("server/storage.ts");

const row = (name: string, required: boolean | null, completed = false) =>
  ({ categoryName: name, required, completed }) as any;

// ── 1. Details: Not required by default ─────────────────────────────────────
test("template items load Not required unless they Start as Required", () => {
  assert.equal(templateItemStartsRequired(true), true);
  assert.equal(templateItemStartsRequired(false), false);
  // Explicit false, never null: null reads as Required under the r8 rule.
  assert.equal(templateItemStartsRequired(null), false);
  assert.equal(templateItemStartsRequired(undefined), false);
});
test("a new estimate's rows are written with that rule, and only the rows the template adds", () => {
  assert.ok(storage.includes("required: templateItemStartsRequired(t.isRequired)"));
  assert.ok(!storage.includes("required: t.isRequired === true ? true : null"));
  // seedEstimateChecklist does nothing when the estimate already has rows.
  assert.match(storage, /seedEstimateChecklist[\s\S]{0,400}if \(Number\(n\) > 0\) return \[\];/);
});
test("a fresh group (all items Not required) is Not required; one Required item makes it Required", () => {
  const fresh = Array.from({ length: 12 }, (_, i) => row(`Item ${i}`, false));
  assert.equal(detailCategoryRequired(fresh, undefined), false);
  const two = fresh.map((r, i) => (i < 2 ? { ...r, required: true } : r));
  assert.equal(detailCategoryRequired(two, undefined), true);
});
test("existing estimates keep their saved state: a stored flag still wins on open", () => {
  const nullRows = [row("A", null), row("B", null)];
  assert.equal(inferredDetailRequired(nullRows), true); // r8: null = required
  assert.equal(detailCategoryRequired(nullRows, false), false);
  assert.equal(detailCategoryRequired([row("A", false)], true), true);
});
test("group moves up when an item is ticked Required, down when the last one is unticked", () => {
  // Up: stored Not required, an item ticked Required → store Required.
  assert.equal(groupFlagAfterItemTick([row("A", true), row("B", false)], false, true), true);
  // Down: stored Required, last Required item unticked → store Not required.
  assert.equal(groupFlagAfterItemTick([row("A", false), row("B", false)], true, false), false);
  // Another item still Required: no write.
  assert.equal(groupFlagAfterItemTick([row("A", false), row("B", true)], true, false), null);
  // A null (= required) item left: stays Required, no write.
  assert.equal(groupFlagAfterItemTick([row("A", false), row("B", null)], true, false), null);
  // No stored flag: the state is already derived from the items, nothing to write.
  assert.equal(groupFlagAfterItemTick([row("A", true)], undefined, true), null);
  assert.equal(groupFlagAfterItemTick([row("A", true)], null, true), null);
  // Already in line: no write.
  assert.equal(groupFlagAfterItemTick([row("A", true)], true, true), null);
});
test("Not required groups are left out of the done counts", () => {
  const m = new Map<string, any[]>([
    ["Demolition", [row("a", true, true), row("b", true), row("c", false)]],
    ["Preliminaries", [row("x", false), row("y", false)]],
  ]);
  const p = requiredProgress(m, c => detailCategoryRequired(m.get(c) ?? [], undefined));
  assert.deepEqual(p, { done: 1, total: 2 });
});
test("the Req tick stays live in a Not required group (so items can be ticked) but not when read-only", () => {
  assert.ok(enotes.includes("onChange={v => tickRequired(row, v)}"));
  assert.match(enotes, /testId=\{`button-required-\$\{row\.id\}`\}\s*disabled=\{readOnly\}/);
  assert.match(enotes, /const tickRequired = \(row: EnoteRow, on: boolean\) => \{\s*if \(readOnly\) return;/);
  assert.ok(enotes.includes("groupFlagAfterItemTick(after, catFlags.get(row.groupName), on)"));
});
test("rail note for the Not required section", () => {
  assert.ok(enotes.includes("notRequiredNote={`Groups with no ${requiredLabel} items. Open one to review or tick items.`}"));
});

// ── 4. Rename ───────────────────────────────────────────────────────────────
test("Details toolbar reads 'Details n/n done', not 'Estimate checklist'", () => {
  assert.ok(!enotes.includes("Estimate checklist <span"));
  assert.match(enotes, />\s*Details <span className="tabular-nums/);
});

// ── 2. "+ Add line" ─────────────────────────────────────────────────────────
const addLine = read("client/src/components/estimates/AddLineGhost.tsx");
const addRow = read("client/src/components/estimates/AddLineRow.tsx");
const labour = read("client/src/pages/LabourEstimate.tsx");
const estPage = read("client/src/pages/EstimateDetail.tsx");
test("one shared add-line: Details, Labour and the Pricing sheet all rest on AddLinePrompt", () => {
  assert.ok(addLine.includes("export function AddLineGhost") && addLine.includes("export function AddLinePrompt"));
  assert.ok(enotes.includes("<AddLineGhost") && labour.includes("<AddLineGhost"));
  assert.ok(addRow.includes("<AddLinePrompt") && addRow.includes("resting?: boolean"));
  assert.match(estPage, /onFocusRow=\{\(\) => setActiveCell\(null\)\}\s*resting/);
  // The old ghost hint is gone from both tabs.
  assert.ok(!enotes.includes('placeholder="Type an item and press Enter"'));
  assert.ok(!labour.includes('testId="labour-ghost-input"'));
});
test("+ Add line: muted label, hover, the primary ring and 'Item name' when clicked", () => {
  assert.ok(addLine.includes('export const ADD_LINE_LABEL = "Add line"'));
  assert.ok(addLine.includes('export const ADD_LINE_PLACEHOLDER = "Item name"'));
  assert.ok(addLine.includes("text-[#898680]") && addLine.includes("hover:text-[#6B6561]") && addLine.includes("dark:text-[#A39E98]"));
  assert.ok(addLine.includes("shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]"));
  assert.ok(addRow.includes("resting ? ADD_LINE_PLACEHOLDER"));
});
test("+ Add line keyboard: Enter keeps a fresh cell, paste = many, Esc/leave closes, blanks never saved", () => {
  assert.ok(addLine.includes("keepAfterCommit={false}"));
  assert.ok(addLine.includes('onNav={dir => { if (dir !== "down") onNav?.(dir); }}'));
  assert.ok(addLine.includes("onPasteLines={onPasteLines}"));
  assert.ok(addLine.includes("onLeave={() => setEditing(null)}"));
  // InlineText only calls onCommit for non-blank text.
  const cells = read("client/src/components/estimates/InlineCells.tsx");
  assert.match(cells, /if \(!next\) \{\s*setDraft\(value\);\s*onEmpty\?\.\(\);\s*return;/);
  // Pricing: leaving the row empty folds it back, nothing written.
  assert.ok(addRow.includes("if (!values.name.trim() && !values.quantity && !values.unitCostExTax && !busyRef.current) setOpen(false);"));
});
test("+ Add line is hidden on a phone and when read-only (locked / archived)", () => {
  assert.ok(addLine.includes("if (readOnly || isMobile) return null;"));
  assert.ok(addRow.includes("if (resting && isMobile) return null;"));
  assert.ok(enotes.includes("readOnly={sheetReadOnly}"));
  assert.ok(labour.includes("readOnly={rowReadOnly}"));
  // The estimate's group card leaves the row out when locked.
  const card = read("client/src/components/estimates/EstimateGroupCard.tsx");
  assert.ok(card.includes("renderBody && !isLocked && !hideAddLines && renderAddLineRow"));
});

// ── 5. Shared rail + header ─────────────────────────────────────────────────
const rail = read("client/src/components/estimates/CategoryRail.tsx");
test("Details and Labour both use the one rail, row and header", () => {
  for (const src of [enotes, labour]) {
    assert.ok(src.includes("<CategoryRail") && src.includes("<CategoryRailRow") && src.includes("<CategoryHeader"));
  }
  // No second hand-built rail row left behind.
  assert.ok(!labour.includes("line-clamp-2 break-words"));
  assert.ok(!enotes.includes("{/* Category rail (v6, 200px) */}"));
});
test("rail rows: one line with an ellipsis + tooltip, same height and selected state", () => {
  assert.ok(rail.includes("truncate whitespace-nowrap"));
  assert.ok(rail.includes("<TooltipContent side=\"right\""));
  assert.ok(rail.includes("export const RAIL_ROW_HEIGHT = 32") && rail.includes("style={{ height: RAIL_ROW_HEIGHT }}"));
  assert.ok(rail.includes("aria-current={selected ? \"true\" : undefined}"));
});
test("rail counts: Details shows done/total, Labour shows hours", () => {
  assert.ok(enotes.includes("right={`${done}/${total}`}"));
  assert.ok(labour.includes("right={cat.totalHours > 0 ? `${formatHours(cat.totalHours)} h` : \"\"}"));
  assert.ok(rail.includes("{requiredLabel} · {requiredCount}") && rail.includes("Not {requiredLabel.toLowerCase()} · {notRequiredCount}"));
});
test("'Shared across all revisions' is the header's info tooltip, not a line of text", () => {
  assert.ok(labour.includes('export const LABOUR_SHARED_INFO = "Shared across all revisions of this project"'));
  assert.ok(labour.includes("info={mode === 'project' ? LABOUR_SHARED_INFO : undefined}"));
  assert.ok(!labour.includes('data-testid="labour-shared-note"'));
  assert.ok(rail.includes("<Info className") && rail.includes("-header-info"));
});
test("phone picker: ☰ + name + count, opens the same Required / Not required list", () => {
  assert.ok(rail.includes("export function CategoryPhonePicker"));
  assert.ok(rail.includes("<ListIcon") && rail.includes("-phone-picker"));
});

export { has };

console.log(`round9: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
