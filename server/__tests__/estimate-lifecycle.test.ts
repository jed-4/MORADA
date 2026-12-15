/**
 * shared/estimateStatus.ts + shared/estimateDates.ts — the one status list,
 * who may delete / unlock, which status changes a plain PATCH may make, and
 * the header's dates (revamp §1.2–1.5). Pure.
 *
 * Run with:  npx tsx server/__tests__/estimate-lifecycle.test.ts
 */
import assert from "node:assert/strict";
import {
  DELETE_BLOCKED_MESSAGE,
  ESTIMATE_STATUSES,
  WORKING_ESTIMATE_STATUSES,
  canonicalEstimateStatus,
  estimateDeletePolicy,
  estimateLifecycle,
  estimateStatusChangePolicy,
  estimateUnlockPolicy,
  getEstimateStatus,
  titleCaseStatus,
} from "../../shared/estimateStatus";
import { formatAuDate, formatAuDateTime, formatUpdated, latestOf } from "../../shared/estimateDates";
import { replaceEstimate } from "../../client/src/lib/estimateCache";

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

const admin = { isAdmin: true };
const member = { isAdmin: false };

// ── The list ────────────────────────────────────────────────────────────────
test("the brief's statuses, in order, Title Case, plus Contract (two-stage ruling)", () => {
  assert.deepEqual(
    ESTIMATE_STATUSES.map((s) => s.label),
    ["Draft", "Pricing", "Review", "Sent", "Approved", "Contracted", "Archived"],
  );
});
test("the pill can pick only the working stages", () => {
  assert.deepEqual([...WORKING_ESTIMATE_STATUSES], ["draft", "pricing", "review", "sent"]);
});
test("legacy 'working' reads as Pricing; blank reads as Draft", () => {
  assert.equal(getEstimateStatus("working")?.label, "Pricing");
  assert.equal(canonicalEstimateStatus(null), "draft");
  assert.equal(getEstimateStatus("APPROVED")?.key, "approved");
});
test("a company's own status is unknown to the list and title-cased", () => {
  assert.equal(getEstimateStatus("on_hold"), null);
  assert.equal(titleCaseStatus("on_hold"), "On Hold");
});
test("every working stage counts as draft in the lifecycle", () => {
  for (const s of ["draft", "pricing", "review", "sent", "working", "on_hold"]) {
    assert.equal(estimateLifecycle(s), "draft", s);
  }
  assert.equal(estimateLifecycle("contract"), "contract");
});

// ── Delete (§1.4) ─────────────────────────────────────────────────────────────
test("delete: approved is 403 with the brief's words, even for an admin", () => {
  const r = estimateDeletePolicy({ status: "approved" }, admin);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.status, 403);
    assert.equal(r.error, "Approved and Contracted estimates can't be deleted — only archived.");
    assert.equal(r.error, DELETE_BLOCKED_MESSAGE);
  }
});
test("delete: contract is 403", () => {
  const r = estimateDeletePolicy({ status: "contract" }, admin);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 403);
});
test("delete: a non-admin gets 403 on a draft", () => {
  const r = estimateDeletePolicy({ status: "draft" }, member);
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.equal(r.status, 403);
    assert.equal(r.code, "ADMIN_ONLY");
  }
});
test("delete: an admin may delete draft, sent and archived", () => {
  for (const s of ["draft", "sent", "archived", "pricing"]) assert.equal(estimateDeletePolicy({ status: s }, admin).ok, true, s);
});

// ── Unlock (§1.2) ─────────────────────────────────────────────────────────────
test("unlock: admin with a reason is fine", () => {
  assert.equal(estimateUnlockPolicy({ status: "sent" }, admin, "client changed tiles").ok, true);
});
test("unlock: non-admin is 403", () => {
  const r = estimateUnlockPolicy({ status: "sent" }, member, "please");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 403);
});
test("unlock: a missing or blank reason is 400", () => {
  for (const reason of [undefined, "", "  ", "ok"]) {
    const r = estimateUnlockPolicy({ status: "draft" }, admin, reason);
    assert.equal(r.ok, false, String(reason));
    if (!r.ok) assert.equal(r.status, 400);
  }
});
test("unlock: a contract never unlocks here, even for an admin (409)", () => {
  const r = estimateUnlockPolicy({ status: "contract" }, admin, "renegotiating");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 409);
});

// ── Plain status changes ──────────────────────────────────────────────────────
test("status: moving between working stages is fine", () => {
  assert.equal(estimateStatusChangePolicy("draft", "pricing").ok, true);
  assert.equal(estimateStatusChangePolicy("review", "sent").ok, true);
  assert.equal(estimateStatusChangePolicy("sent", "archived").ok, true);
});
test("status: out of archived only through Restore (round 2 §9) — a plain PATCH is 409", () => {
  const r = estimateStatusChangePolicy("archived", "draft");
  assert.equal(r.ok, false);
  assert.equal((r as any).status, 409);
});
test("status: approved / contract only through their actions (409)", () => {
  for (const [from, to] of [["sent", "approved"], ["approved", "contract"], ["draft", "contract"]]) {
    const r = estimateStatusChangePolicy(from, to);
    assert.equal(r.ok, false, `${from}→${to}`);
    if (!r.ok) assert.equal(r.status, 409);
  }
});
test("status: an approved or contract estimate doesn't step back by PATCH", () => {
  assert.equal(estimateStatusChangePolicy("approved", "pricing").ok, false);
  assert.equal(estimateStatusChangePolicy("contract", "draft").ok, false);
});
test("status: archiving stays allowed from approved and contract", () => {
  assert.equal(estimateStatusChangePolicy("approved", "archived").ok, true);
  assert.equal(estimateStatusChangePolicy("contract", "archived").ok, true);
});
test("status: re-sending the same status is a no-op, not an error", () => {
  assert.equal(estimateStatusChangePolicy("contract", "contract").ok, true);
});

// ── Dates (§1.5) ──────────────────────────────────────────────────────────────
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
test("AU date with the year", () => {
  assert.equal(formatAuDate(at(2026, 11, 17)), "17 Nov 2026");
  assert.equal(formatAuDate(null), "");
});
test("AU date-time", () => {
  assert.equal(formatAuDateTime(at(2026, 11, 4, 15, 0)), "Wed 4 Nov 2026 · 3:00 PM");
  assert.equal(formatAuDateTime(at(2026, 12, 14, 0, 5)), "Mon 14 Dec 2026 · 12:05 AM");
});
test("relative under 24h, date after", () => {
  const now = at(2026, 12, 14, 12, 0);
  assert.equal(formatUpdated(at(2026, 12, 14, 11, 59, ), now), "1m ago");
  assert.equal(formatUpdated(new Date(now.getTime() - 20_000), now), "just now");
  assert.equal(formatUpdated(at(2026, 12, 14, 10, 0), now), "2h ago");
  assert.equal(formatUpdated(at(2026, 12, 13, 12, 1), now), "23h ago");
  assert.equal(formatUpdated(at(2026, 12, 13, 11, 0), now), "13 Dec 2026");
  assert.equal(formatUpdated(new Date(now.getTime() + 5_000), now), "just now");
});
test("latestOf takes the newer, ignores blanks", () => {
  assert.equal(latestOf("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z")?.toISOString(), "2026-12-02T00:00:00.000Z");
  assert.equal(latestOf(null, "2026-12-02T00:00:00Z")?.toISOString(), "2026-12-02T00:00:00.000Z");
  assert.equal(latestOf(undefined, null), null);
});

// ── Cache (the stale archive label) ───────────────────────────────────────────
const est = { id: "e1", projectId: "p1", status: "draft", name: "Main" };
test("an archived estimate replaces the old row in a list", () => {
  const list = [est, { ...est, id: "e2" }];
  const next = replaceEstimate(list, { id: "e1", status: "archived" }) as any[];
  assert.notEqual(next, list);
  assert.equal(next[0].status, "archived");
  assert.equal(next[0].name, "Main");
  assert.equal(next[1], list[1]);
});
test("and the single estimate query", () => {
  assert.equal((replaceEstimate(est, { id: "e1", status: "archived" }) as any).status, "archived");
});
test("lines and groups sharing an id are left alone; no match returns the same data", () => {
  const items = [{ id: "e1", estimateId: "x", projectId: "p1", status: "Active" }];
  assert.equal(replaceEstimate(items, { id: "e1", status: "archived" }), items);
  assert.equal(replaceEstimate(est, { id: "nope", status: "archived" }), est);
});

console.log(`${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
