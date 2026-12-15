/**
 * Estimate Details tab + deliberate lock (estimates round 5 §30–31). Run with:
 *   npx tsx client/src/components/estimates/__tests__/estimate-details.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { lockedByLine, parsePercent, readOnlyNote } from "../estimateDetailsModel";
import { estimateMoveBlocker } from "@shared/estimateProjectMove";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const page = read("client/src/pages/EstimateDetail.tsx");
const tab = read("client/src/components/estimates/EstimateDetailsTab.tsx");
const lock = read("client/src/components/estimates/EstimateLockToggle.tsx");
const routes = read("server/routes.ts");

// §30 — Details is a tab
test("no Layout & settings popover, no Edit Estimate dialog", () => {
  assert.ok(!page.includes("Layout & settings"));
  assert.ok(!page.includes("isSettingsOpen"));
  assert.ok(!page.includes("isEditEstimateDialogOpen"));
  assert.ok(!page.includes("Edit estimate details"));
});
test("tabs: Estimate, Details, Checklist, Labour, Takeoff", () => {
  assert.ok(page.includes("(['estimate', 'details', 'enotes', 'labour', 'takeoff'] as const)"));
  assert.ok(page.includes("tab === 'details' ? 'Details' : tab === 'enotes' ? 'Checklist'"));
});
test("⋮ → Estimate details just switches tab", () => {
  assert.match(page, /onSelect=\{\(\) => setEstimateTab\('details'\)\} data-testid="menu-estimate-details"/);
});
test("Details tab has every field and the Data section", () => {
  for (const id of ["name", "project", "client", "revision", "margin", "hidden-margin", "line-markup", "assignees", "notes", "created", "updated", "locked", "approved", "counts"]) {
    assert.ok(tab.includes(`testId="${id}"`), id);
  }
  for (const t of ["Import from Excel", "Export to Excel", "Download import template", "Load from template", "Add assembly", 'Hide "Add line" rows']) {
    assert.ok(tab.includes(t), t);
  }
  assert.ok(tab.includes("<DescriptionEditor"));
});
test("Esc puts a value back; Enter saves", () => {
  assert.match(tab, /e\.key === "Escape"[^\n]*setDraft\(value\)/);
  assert.match(tab, /e\.key === "Enter"/);
});
test("read-only note", () => {
  assert.equal(readOnlyNote({ status: "draft", isLocked: false }), null);
  assert.equal(readOnlyNote({ status: "review", isLocked: true }), "Locked — unlock to edit");
  assert.equal(readOnlyNote({ status: "approved", isLocked: true }), "Locked — unlock to edit");
  assert.match(readOnlyNote({ status: "contracted", isLocked: true })!, /signed contract/);
  assert.match(readOnlyNote({ status: "archived" })!, /^Archived/);
});
test("percent parsing", () => {
  assert.equal(parsePercent("12.5"), 12.5);
  assert.equal(parsePercent("12.5 %"), 12.5);
  assert.equal(parsePercent(""), 0);
  assert.equal(parsePercent("abc"), null);
  assert.equal(parsePercent("-3"), null);
});
test("new lines start with the default line markup; pricing never reads it", () => {
  assert.match(page, /\(estimate as any\)\?\.defaultLineMarkupPercent\s*\n?\s*\? \{ markupPercent: \(estimate as any\)\.defaultLineMarkupPercent \}/);
  assert.ok(!read("shared/pricing.ts").includes("defaultLineMarkupPercent"));
  assert.ok(read("migrations/0177_estimate_default_line_markup.sql").includes("ADD COLUMN IF NOT EXISTS default_line_markup_percent double precision"));
});
test("generic PATCH can no longer change projectId", () => {
  assert.ok(routes.includes("const { isLocked: _ignoredLock, projectId: _ignoredProject, ...safeUpdate }"));
});
test("project move checks the new job's company", () => {
  const i = routes.indexOf('app.post("/api/estimates/:id/project"');
  assert.ok(i > 0);
  const body = routes.slice(i, i + 1500);
  assert.ok(body.includes("getOwnedEstimate(req, res, req.params.id)"));
  assert.ok(body.includes('enforceProjectCompany(req, res, projectId, "Project not found")'));
  assert.ok(body.includes("refuseArchived"));
});
test("move blocker", () => {
  const clean = { statuses: ["draft", "review"], isSelectedOrContracted: false, proposals: 0, invoices: 0, purchaseOrders: 0, takeoffMeasurements: 0 };
  assert.equal(estimateMoveBlocker(clean), null);
  assert.match(estimateMoveBlocker({ ...clean, statuses: ["draft", "approved"] })!, /Approved/);
  assert.match(estimateMoveBlocker({ ...clean, statuses: ["contracted"] })!, /Contracted/);
  assert.match(estimateMoveBlocker({ ...clean, isSelectedOrContracted: true })!, /selected/);
  assert.match(estimateMoveBlocker({ ...clean, proposals: 1, takeoffMeasurements: 3 })!, /proposals, take-off/);
});

// §31 — lock is deliberate
test("the chip opens a confirm; it never locks on click", () => {
  assert.ok(page.includes("onLock={() => setLockDialogOpen(true)}"));
  assert.ok(!page.includes("onLock={() => lockMutation.mutate(undefined)}"));
  assert.ok(page.includes("<LockEstimateDialog"));
});
test("lock confirm wording, Cancel focused", () => {
  assert.ok(lock.includes("Lock pricing on {revLabel}?"));
  assert.ok(lock.includes("Lines, rates and markup will be frozen. Only an admin can unlock."));
  assert.match(lock, /<AlertDialogCancel autoFocus data-testid="button-cancel-lock">Cancel<\/AlertDialogCancel>/);
});
test("unlock gets the same treatment", () => {
  assert.ok(lock.includes("Unlock pricing on {label}?"));
  assert.match(lock, /autoFocus onClick=\{\(\) => onOpenChange\(false\)\} data-testid="button-cancel-unlock"/);
});
test("hover says who locked it and when", () => {
  assert.equal(lockedByLine("Sam Lee", null), "Locked by Sam Lee");
  assert.equal(lockedByLine(null, null), "Locked");
  assert.match(lockedByLine("Sam Lee", "2026-12-15T03:04:00Z"), /^Locked by Sam Lee · \w{3} \d+ Dec 2026 · \d+:04 [AP]M$/);
  assert.ok(routes.includes('app.get("/api/estimates/:id/lock-info"'));
});

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
