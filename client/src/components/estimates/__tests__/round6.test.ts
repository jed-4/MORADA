/**
 * Estimates round 6. Run with:
 *   npx tsx client/src/components/estimates/__tests__/round6.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isMenuHandoffTarget } from "../menuPanel";
import { toEditorHtml } from "@/lib/descriptionHtml";
import { canonicalEstimateStatus, estimateLockState, normaliseStatusText, resolveEstimateStatusKey } from "@shared/estimateStatus";
import { isLockedEstimate } from "../estimateListModel";
import { scrollFadeMask } from "@/hooks/use-scroll-fade";
import { statusFix } from "../../../../../scripts/normalise-estimate-status-case";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const page = read("client/src/pages/EstimateDetail.tsx");
const history = read("client/src/components/estimates/EstimateHistoryPopover.tsx");
const header = read("client/src/components/estimates/EstimateHeaderParts.tsx");
const row = read("client/src/components/estimates/estimateGridRow.tsx");
const cell = read("client/src/components/estimates/GroupDescriptionCell.tsx");
const card = read("client/src/components/estimates/EstimateGroupCard.tsx");
const panel = read("client/src/components/estimates/EstimateLinePanel.tsx");
const list = read("client/src/components/estimates/EstimatesView.tsx");
const phone = read("client/src/components/estimates/EstimatePhoneView.tsx");
const toolbar = read("client/src/components/layout/PageToolbar.tsx");
const server = read("server/" + "routes.ts");

// §1 — every ⋮ panel and dialog stays open until Esc / Cancel
const moreMenu = (() => {
  const start = page.indexOf('data-testid="button-estimate-more"');
  const content = page.indexOf("<DropdownMenuContent", start);
  const end = page.indexOf("</DropdownMenuContent>", content);
  return page.slice(content, end);
})();
test("⋮ menu keeps focus off the trigger when it closes", () => {
  assert.match(moreMenu, /^<DropdownMenuContent[^>]*onCloseAutoFocus=\{keepFocusOff\}/);
});
test("every ⋮ item that opens a panel or dialog waits for the menu to close", () => {
  const selects = moreMenu.match(/onSelect=\{\(\) => [^\n]*/g) ?? [];
  const opening = selects.filter((s) => /set[A-Z]\w*\(|handle\w+\(/.test(s) && !s.includes("setLocation("));
  assert.ok(opening.length >= 6, `found ${opening.length}`);
  for (const s of opening) assert.ok(s.includes("afterMenu(") || s.includes("setEstimateTab("), s);
});
test("History and the revision picker ignore the menu handing focus back", () => {
  assert.ok(history.includes("onFocusOutside={ignoreMenuHandoff}"));
  assert.ok(history.includes("onInteractOutside={ignoreMenuHandoff}"));
  assert.ok(header.includes("onFocusOutside={ignoreMenuHandoff}"));
});
test("isMenuHandoffTarget: the ⋮ trigger and menus only", () => {
  assert.equal(isMenuHandoffTarget(null), false);
  const fake = (sel: string | null) => ({ closest: (q: string) => (sel && q.includes(sel) ? {} : null) }) as unknown as EventTarget;
  assert.equal(isMenuHandoffTarget(fake('[role="menu"]')), true);
  assert.equal(isMenuHandoffTarget(fake(null)), false);
});

// §3 — item cells edit as before
test("cells: no purple ring or white fill, number inputs, single-line item name", () => {
  assert.ok(row.includes("const cellActive = cellHighlight"));
  assert.ok(!row.includes('inputMode="decimal"'));
  assert.ok((row.match(/type="number"/g) ?? []).length >= 5);
  assert.ok(!/PriceListItemPicker[\s\S]{0,400}\bmultiline\b/.test(row));
  assert.ok(page.includes("e.target.select()"));
});

// §4 — group description: select, then open one anchored editor
// (r8 C/E5 replaced the boxed editor: same 1.5px ring as every cell, square, wraps.)
test("group description: select ring, then one popover editor at the cell", () => {
  assert.ok(cell.includes("shadow-[inset_0_0_0_1.5px_hsl(var(--primary))] bg-[#F6F3EE] dark:bg-[#24221F]"));
  assert.ok(cell.includes("max-h-[320px] overflow-y-auto"));
  assert.ok(cell.includes("rounded-none border-0") && !cell.includes("rounded-[8px]"));
  assert.ok(cell.includes("line-clamp-2") && !cell.includes('"truncate w-full'));
  assert.ok(cell.includes('align="start"'));
  assert.ok(cell.includes("onEscapeKeyDown"));
  assert.ok(card.includes("<GroupDescriptionCell"));
  assert.ok(!page.includes("editingGroupDescription"));
  assert.ok(!panel.includes("onEditDescription"));
});

// §5 — no raw entities in the side panel
test("plain text with entities isn't escaped twice", () => {
  assert.equal(toEditorHtml("Supply &amp; install"), "<p>Supply &amp; install</p>");
  assert.equal(toEditorHtml("a&nbsp;b"), "<p>a&nbsp;b</p>");
  assert.equal(toEditorHtml("Tom & Jerry <3"), "<p>Tom &amp; Jerry &lt;3</p>");
  assert.equal(toEditorHtml("<p>x &amp; y</p>"), "<p>x &amp; y</p>");
});

// §6 — Approve: admins, enabled in Review only
test("Approve: admin-only, disabled outside Review with the tooltip", () => {
  assert.ok(page.includes('life === "draft" && isAdminUser'));
  assert.ok(page.includes("APPROVE_NEEDS_REVIEW_MESSAGE"));
  assert.equal(canonicalEstimateStatus("REVIEW"), "review");
});

// §8 — one lock answer
test("list padlock and header chip read estimateLockState", () => {
  assert.equal(estimateLockState({ status: "draft", isLocked: false }), "unlocked");
  assert.equal(estimateLockState({ status: "draft", isLocked: null }), "unlocked");
  assert.equal(estimateLockState({ status: "Draft", isLocked: true }), "locked");
  assert.equal(estimateLockState({ status: "CONTRACTED" }), "contract");
  assert.equal(estimateLockState({ status: "Archive" }), "archived");
  assert.equal(isLockedEstimate({ status: "draft", isLocked: false }), false);
  assert.ok(page.includes('locked={lockState === "locked"}'));
});

// §9 — one spelling per status
test("status case and stray characters never make another status", () => {
  assert.equal(normaliseStatusText(" REVIEW​ "), "review");
  assert.equal(resolveEstimateStatusKey("REVIEW", []), "review");
  assert.equal(resolveEstimateStatusKey("Review ", null), "review");
  // A custom key the company named "Review" is Review, not its own column.
  assert.equal(resolveEstimateStatusKey("rev_custom", [{ key: "rev_custom", name: "Review" }]), "review");
  // A custom status with its own name stays itself.
  assert.equal(resolveEstimateStatusKey("on_hold", [{ key: "on_hold", name: "On hold" }]), "on_hold");
});
test("data fix: rewrites known statuses only, idempotent", () => {
  assert.equal(statusFix("REVIEW"), "review");
  assert.equal(statusFix(" Sent"), "sent");
  assert.equal(statusFix("Contracted"), "contract");
  assert.equal(statusFix("review"), null);
  assert.equal(statusFix("on_hold"), null);
});

// §10 — project names come with the estimates
test("GET /api/estimates carries projectName; list falls back to it", () => {
  assert.ok(server.includes("projectName: nameOf.get(e.projectId) ?? null"));
  assert.ok(list.includes("projectNameById"));
});

// §12 / §14 — sideways scroll with fade edges
test("fade mask only on the side with more", () => {
  assert.equal(scrollFadeMask(false, false), undefined);
  assert.equal(scrollFadeMask(false, true), "linear-gradient(to right, #000 0, #000 calc(100% - 24px), transparent 100%)");
  assert.equal(scrollFadeMask(true, false), "linear-gradient(to right, transparent 0, #000 24px, #000 100%)");
  assert.ok(list.includes("boardFade.ref") && list.includes("min-w-[260px]"));
  assert.ok(toolbar.includes("useScrollFade") && toolbar.includes("scrollIntoView"));
});

// §13 — phone chip waits for the status
test("phone status chip: skeleton until the status names are in", () => {
  assert.ok(phone.includes("statusReady ?"));
  assert.ok(page.includes("statusReady={estimateStatusesFetched}"));
  assert.ok(page.includes("status={resolveEstimateStatusKey(estimate.status, estimateStatuses)}"));
});

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
