/**
 * Estimates round 3 — client side.
 *  §1  read-only grid: no inline edit, paste, typed Add line or drag
 *  §3  approve dialog: deliberate (checkbox, Cancel focused), Review-only
 *  §6  HTML entities decoded in Scope / Client / PDF
 *  §9  ⌘Z vs Ctrl+Z; empty History on an older estimate
 *  §10–§13 lock icon, Rev popover rows, status filter, list/board preference
 *  §19 Scope qty: 0 → "—", labour keeps its unit
 *  §21 phone group count text = desktop's
 *
 * Run with:  npx tsx client/src/components/estimates/__tests__/round3.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ALL_ESTIMATES_VIEW_PREF_KEY,
  STATUS_FILTER_OPTIONS,
  formatChangeCents,
  initialListView,
  isLockedEstimate,
  matchesStatusFilter,
  revisionRows,
} from "../estimateListModel";
import { emptyHistoryText, isApplePlatform, undoShortcutLabel } from "../historyShortcut";
import { buildPhoneGroups } from "../phoneViewModel";
import { buildScopeRows, formatQty } from "../../../../../shared/estimateViews";
import { htmlToLinesText, plainName } from "../../../../../shared/notePreview";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// ── §1 read-only grid ────────────────────────────────────────────────────

test("grid: locked / archived rows can't be edited, pasted into, added to or dragged", () => {
  const detail = read("client/src/pages/EstimateDetail.tsx");
  // One flag for both: archived, locked or contract.
  assert.match(detail, /const estimateReadOnly = /);
  assert.match(detail, /isLocked=\{estimateReadOnly\}/);
  const row = read("client/src/components/estimates/estimateGridRow.tsx");
  assert.match(row, /isDraggable=\{!isLocked\}/);
  // Single click opens the panel (read-only there); double-click edits only when editable.
  assert.match(row, /nameClickTimer = setTimeout\(\(\) => \{ nameClickTimer = null; ctx\.openLinePanel\(item\.id\); \}/);
  const card = read("client/src/components/estimates/EstimateGroupCard.tsx");
  assert.match(card, /!isLocked[\s\S]{0,200}renderAddLineRow/);
});

// ── §3 approve ───────────────────────────────────────────────────────────

test("approve dialog: title, total, what happens, required tick, Cancel focused", () => {
  const d = read("client/src/components/estimates/ApproveEstimateDialog.tsx");
  assert.match(d, /Approve \{revLabel\}\?/);
  assert.match(d, /I've reviewed this estimate and approve it as the contract basis/);
  assert.match(d, /Syncs budget to the project/);
  assert.match(d, /Can only be reverted by an admin/);
  assert.match(d, /onClick=\{onConfirm\} disabled=\{!ticked \|\| pending\}/);
  assert.match(d, /onOpenAutoFocus/);
  assert.match(d, /cancelRef\.current\?\.focus\(\)/);
});

test("approve button: admins only, enabled only in Review, tooltip otherwise", () => {
  const detail = read("client/src/pages/EstimateDetail.tsx");
  assert.match(detail, /life === "draft" && isAdminUser/);
  assert.match(detail, /APPROVE_NEEDS_REVIEW_MESSAGE/);
  assert.match(detail, /approveMutation[\s\S]{0,400}confirmed: true/);
});

test("the board never approves on drop — it says to open the estimate", () => {
  const v = read("client/src/components/estimates/EstimatesView.tsx");
  assert.match(v, /Open the estimate to approve it/);
  assert.doesNotMatch(v, /approveMutation\.mutate\(estimateId\)/);
});

// ── §6 entities ──────────────────────────────────────────────────────────

test("names and descriptions decode entities and drop tags", () => {
  assert.equal(plainName("Bonds, Levy&#39;s &amp; Permits"), "Bonds, Levy's & Permits");
  assert.equal(plainName("<p>Shower&nbsp;Arm</p>"), "Shower Arm");
  assert.equal(plainName("Plain & simple"), "Plain & simple");
  assert.equal(htmlToLinesText("<p>Line one &amp; more</p><p>Line&nbsp;two</p>"), "Line one & more\nLine two");
  assert.equal(htmlToLinesText("a<br>b<br/><br>c"), "a\nb\nc");
});

test("Scope rows come out decoded", () => {
  const rows = buildScopeRows(
    [{ id: "g", name: "Prelims &amp; Site", parentGroupId: null, position: "a" } as any],
    [{ id: "l", groupId: "g", name: "Levy&#39;s", description: "<p>Fee&nbsp;&amp; bond</p>", quantity: 1, unitType: "ea", unitCostExTax: 10 } as any],
    {} as any,
  );
  const text = JSON.stringify(rows);
  assert.doesNotMatch(text, /&amp;|&nbsp;|&#39;|<p>/);
  assert.match(text, /Prelims & Site/);
  assert.match(text, /Fee & bond/);
});

test("the PDF estimate section prints decoded names", () => {
  const s = read("client/src/components/proposals/pdf/sections/EstimateSection.tsx");
  assert.match(s, /label: plainName\(group\.name\)/);
  assert.match(s, /plainName\(item\.name\) \|\| "Untitled"/);
});

// ── §9 History ───────────────────────────────────────────────────────────

test("undo shortcut: ⌘Z on Apple, Ctrl+Z elsewhere", () => {
  assert.equal(undoShortcutLabel("MacIntel"), "⌘Z");
  assert.equal(undoShortcutLabel("iPhone"), "⌘Z");
  assert.equal(undoShortcutLabel("Win32"), "Ctrl+Z");
  assert.equal(undoShortcutLabel("Linux x86_64"), "Ctrl+Z");
  assert.equal(isApplePlatform("Win32"), false);
});

test("empty History: older estimate names the date recording began", () => {
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  assert.equal(
    emptyHistoryText("2026-11-01T00:00:00Z", "2026-12-14T03:00:00Z", fmt),
    "History is recorded from 2026-12-14 onwards.",
  );
  assert.match(emptyHistoryText("2026-12-15T00:00:00Z", "2026-12-14T03:00:00Z", fmt), /No changes yet/);
  assert.match(emptyHistoryText("2026-11-01T00:00:00Z", null, fmt), /No changes yet/);
});

// ── §10–§13 lists ────────────────────────────────────────────────────────

test("lock icon: locked or contracted", () => {
  assert.equal(isLockedEstimate({ isLocked: true, status: "draft" }), true);
  assert.equal(isLockedEstimate({ isLocked: false, status: "contract" }), true);
  assert.equal(isLockedEstimate({ isLocked: false, status: "approved" }), false);
});

test("status filter: the real statuses, legacy keys match what they mean", () => {
  assert.deepEqual(STATUS_FILTER_OPTIONS.map((o) => o.label), ["Draft", "Pricing", "Review", "Sent", "Approved", "Contracted", "Archived"]);
  assert.equal(matchesStatusFilter("archived", "Archive"), true);
  assert.equal(matchesStatusFilter("pricing", "working"), true);
  assert.equal(matchesStatusFilter("draft", "review"), false);
  assert.equal(matchesStatusFilter("All", "anything"), true);
});

test("Rev popover: oldest first, total and change vs the one before, from records not names", () => {
  const fam = [
    { id: "c", projectId: "p", version: 3, createdAt: "2026-12-12T00:00:00Z", status: "draft", name: "Rev A copy" },
    { id: "a", projectId: "p", version: 1, createdAt: "2026-11-01T00:00:00Z", status: "archived", name: "Rev Z" },
    { id: "b", projectId: "p", version: 2, createdAt: "2026-11-20T00:00:00Z", status: "archived", name: "x" },
  ];
  const totals: Record<string, number> = { a: 1000, b: 1250.5, c: 1250.5 };
  const rows = revisionRows(fam, (id) => totals[id], (d) => String(d).slice(0, 10));
  assert.deepEqual(rows.map((r) => r.rev), ["Rev A", "Rev B", "Rev C"]);
  assert.deepEqual(rows.map((r) => r.totalCents), [100000, 125050, 125050]);
  assert.deepEqual(rows.map((r) => r.changeCents), [null, 25050, 0]);
  const money = (c: number) => `$${(c / 100).toFixed(2)}`;
  assert.equal(formatChangeCents(25050, money), "+$250.50");
  assert.equal(formatChangeCents(-711100, money), "−$7111.00");
  assert.equal(formatChangeCents(0, money), "no change");
  assert.equal(formatChangeCents(null, money), "");
});

test("list/board: All Estimates opens as saved (server, then this browser); project pages open as the list", () => {
  assert.equal(initialListView(true, "kanban", "kanban"), "list");
  assert.equal(initialListView(false, "kanban", "list"), "kanban");
  assert.equal(initialListView(false, undefined, "kanban"), "kanban");
  assert.equal(initialListView(false, "junk", null), "list");
  assert.equal(initialListView(false, undefined, undefined), "list");
  const v = read("client/src/components/estimates/EstimatesView.tsx");
  assert.match(v, /"\/api\/user-view-preferences", "POST", \{ viewKey: ALL_ESTIMATES_VIEW_PREF_KEY/);
  assert.match(v, /if \(scoped\) return; \/\/ session only on a project page/);
  assert.equal(ALL_ESTIMATES_VIEW_PREF_KEY, "estimates_all");
});

test("All Estimates: the project cell links to the project and doesn't open the row", () => {
  const v = read("client/src/components/estimates/EstimatesView.tsx");
  assert.match(v, /href=\{`\/projects\/\$\{e\.projectId\}`\}[\s\S]{0,80}stopPropagation/);
});

// ── §18 search ───────────────────────────────────────────────────────────

test("search hides groups without matches and never saves open/closed", () => {
  const d = read("client/src/pages/EstimateDetail.tsx");
  // Round 5 §28: search and the status filter share one "narrowed" path.
  assert.match(d, /const narrowed = searchActive \|\| lineStatusFiltered;/);
  assert.match(d, /if \(narrowed\) \{\s*setSearchCollapsed/);
  assert.match(d, /\.filter\(g => keep\.has\(g\.id\)\)/);
});

// ── §19 Scope qty ────────────────────────────────────────────────────────

test('qty 0 reads "—"; every line keeps its own unit (round 5 §23)', () => {
  assert.equal(formatQty(0, "ea"), "—");
  assert.equal(formatQty(null, "ea"), "—");
  assert.equal(formatQty(3, "ea", "Labour"), "3 ea");
  assert.equal(formatQty(2, "day", "Labour"), "2 days");
  // Round 5 §23: the line's own unit, never rewritten to "items".
  assert.equal(formatQty(3, "ea", "Material"), "3 ea");
  assert.equal(formatQty(24, "each", "Material"), "24 each");
  assert.equal(formatQty(24, "each", "labour"), "24 each");
  assert.equal(formatQty(5, "", "Material"), "5");
  assert.equal(formatQty(1, "each"), "1 each");
  assert.equal(formatQty(2, "week"), "2 weeks");
});

// ── §21 phone ────────────────────────────────────────────────────────────

test('phone group count reads like desktop: "2 items · 1 subgroup"', () => {
  const groups = [
    { id: "g", name: "Prelims &amp; Site", parentGroupId: null, position: "a" },
    { id: "s", name: "Sub", parentGroupId: "g", position: "b" },
  ] as any[];
  const lines = [
    { id: "1", name: "A", groupId: "g", quantity: 1, unitCostExTax: 10, position: "a" },
    { id: "2", name: "B", groupId: "g", quantity: 1, unitCostExTax: 10, position: "b" },
    { id: "3", name: "C", groupId: "s", quantity: 1, unitCostExTax: 10, position: "a" },
  ] as any[];
  const [g] = buildPhoneGroups(groups, lines, 0.1);
  assert.equal(g.countLabel, "2 items · 1 subgroup");
  assert.equal(g.name, "Prelims & Site");
  const phone = read("client/src/components/estimates/EstimatePhoneView.tsx");
  assert.match(phone, /Archived · read-only/);
  assert.match(phone, /line-clamp-2/);
});

test("phone: proposals aren't asked for, and the read is cancellable", () => {
  const d = read("client/src/pages/EstimateDetail.tsx");
  assert.match(d, /queryFn: async \(\{ signal \}\)[\s\S]{0,200}signal \}\)/);
  assert.match(d, /enabled: !!headerProjectId && !!effectiveEstimateId && !isPhone/);
});

console.log(`\nround 3: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
