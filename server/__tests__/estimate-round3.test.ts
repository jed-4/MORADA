/**
 * Estimates round 3 — server side.
 *  §1 read-only writes answer 423 (archived AND locked / contract), with a code
 *  §3 approve is deliberate: admins, from Review only
 *  §5 one archived status: "Archive" means archived everywhere
 *  §16 list indexes migration
 *
 * Run with:  npx tsx server/__tests__/estimate-round3.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARCHIVED_READ_ONLY_CODE,
  ARCHIVED_READ_ONLY_MESSAGE,
  ESTIMATE_READ_ONLY_STATUS,
  ESTIMATE_STATUSES,
  EstimateArchivedError,
  LOCKED_READ_ONLY_CODE,
  canonicalEstimateStatus,
  estimateApprovePolicy,
  estimateLifecycle,
  estimateWriteRefusalCode,
  getEstimateStatus,
  isArchivedEstimate,
  isEstimateWriteRefusal,
} from "../../shared/estimateStatus";

let passed = 0;
let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// ── §1 read-only = 423 ───────────────────────────────────────────────────

test("423 Locked for both kinds of read-only", () => {
  assert.equal(ESTIMATE_READ_ONLY_STATUS, 423);
  assert.equal(new EstimateArchivedError().status, 423);
});

test("storage's locked refusals are write refusals with the LOCKED code", () => {
  for (const m of [
    "Cannot create item in locked estimate. Unlock the estimate first.",
    "Cannot update item in locked estimate. Unlock the estimate first.",
    "Cannot delete item in locked estimate. Unlock the estimate first.",
  ]) {
    assert.equal(isEstimateWriteRefusal(m), true, m);
    assert.equal(estimateWriteRefusalCode(m), LOCKED_READ_ONLY_CODE, m);
  }
  assert.equal(isEstimateWriteRefusal(ARCHIVED_READ_ONLY_MESSAGE), true);
  assert.equal(estimateWriteRefusalCode(ARCHIVED_READ_ONLY_MESSAGE), ARCHIVED_READ_ONLY_CODE);
  assert.equal(isEstimateWriteRefusal("Failed to update"), false);
});

test("every route that catches a write refusal answers 423 with a code (never 409)", () => {
  const src = read("server/routes.ts");
  const sites = src.split("isEstimateWriteRefusal(").slice(1);
  assert.ok(sites.length >= 10, `only ${sites.length} refusal sites`);
  for (const tail of sites) {
    const next = tail.slice(0, 260);
    assert.match(next, /res\.status\(ESTIMATE_READ_ONLY_STATUS\)/, next);
    assert.match(next, /code: estimateWriteRefusalCode\(/, next);
  }
  const guard = src.slice(src.indexOf("function refuseArchived("), src.indexOf("function refuseArchived(") + 300);
  assert.match(guard, /res\.status\(ESTIMATE_READ_ONLY_STATUS\)/);
});

test("tree move, history undo and assemblies refuse read-only with 423", () => {
  for (const f of ["server/services/estimateTreeMove.ts", "server/services/estimateHistory.ts"]) {
    const s = read(f);
    assert.doesNotMatch(s, /archived[^\n]{0,120}\b409\b/i, f);
  }
  const a = read("server/assemblies.ts");
  assert.doesNotMatch(a, /(archived|locked)[^\n]{0,160}status\(409\)/i);
});

// ── §3 approve is deliberate ─────────────────────────────────────────────

test("approve: admins only, from Review only", () => {
  const admin = { isAdmin: true };
  assert.deepEqual(estimateApprovePolicy({ status: "review" }, admin), { ok: true });
  for (const s of ["draft", "pricing", "sent", "working"]) {
    const r = estimateApprovePolicy({ status: s }, admin);
    assert.equal(r.ok, false, s);
    if (!r.ok) {
      assert.equal(r.status, 409);
      assert.equal(r.code, "NEEDS_REVIEW");
      assert.match(r.error, /Move to Review to approve/);
    }
  }
  const nonAdmin = estimateApprovePolicy({ status: "review" }, { isAdmin: false });
  assert.equal(nonAdmin.ok, false);
  if (!nonAdmin.ok) assert.equal(nonAdmin.status, 403);
  const contract = estimateApprovePolicy({ status: "contract" }, admin);
  assert.equal(contract.ok, false);
  const archived = estimateApprovePolicy({ status: "Archive" }, admin);
  assert.equal(archived.ok, false);
});

test("approve route runs the policy and logs who approved; revert is admin-only", () => {
  const src = read("server/routes.ts");
  assert.match(src, /estimateApprovePolicy\(existing,\s*\{\s*isAdmin: await callerIsAdmin\(req\)/);
  assert.match(src, /logEstimateLifecycleActivity\(req, existing, "approved"/);
  assert.match(src, /Only an admin can revert an approved or contract estimate\./);
});

// ── §5 one archived status ───────────────────────────────────────────────

test('"Archive", "ARCHIVED", " archived " all mean archived', () => {
  for (const s of ["Archive", "archive", "ARCHIVED", " archived ", "Archived"]) {
    assert.equal(canonicalEstimateStatus(s), "archived", s);
    assert.equal(isArchivedEstimate(s), true, s);
    assert.equal(estimateLifecycle(s), "archived", s);
    assert.equal(getEstimateStatus(s)?.label, "Archived", s);
  }
});

test("the real statuses, in order, with the contract labelled Contracted", () => {
  assert.deepEqual(
    ESTIMATE_STATUSES.map((s) => s.label),
    ["Draft", "Pricing", "Review", "Sent", "Approved", "Contracted", "Archived"],
  );
  assert.equal(canonicalEstimateStatus("contracted"), "contract");
});

test("normalise script: dry run by default, idempotent, logs ids", () => {
  const s = read("scripts/normalise-archived-status.ts");
  assert.match(s, /const APPLY = process\.argv\.includes\("--apply"\)/);
  assert.match(s, /if \(!APPLY\)[\s\S]{0,120}Nothing written/);
  // Only rows not already exactly "archived" — a second run finds nothing.
  assert.equal((s.match(/status <> 'archived'/g) ?? []).length, 2);
  assert.match(s, /console\.log\(ids\.join/);
  assert.match(s, /BEGIN[\s\S]*COMMIT[\s\S]*ROLLBACK/);
});

test("the server's lifecycle grouping reads the shared one", () => {
  const src = read("server/routes.ts");
  assert.match(src, /const normalizeStatus = \(s\?: string \| null\) => estimateLifecycle\(s\);/);
});

// ── §16 list indexes ─────────────────────────────────────────────────────

test("0175 indexes the company join and revisions, idempotently, matching schema.ts", () => {
  const sql = read("migrations/0175_estimate_list_indexes.sql");
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "projects_company_id_idx" ON "projects" \("company_id"\)/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "estimates_parent_estimate_id_idx" ON "estimates" \("parent_estimate_id"\)/);
  assert.doesNotMatch(sql, /\b(UPDATE|DELETE|DROP)\b/);
  const schema = read("shared/schema.ts");
  assert.match(schema, /index\("projects_company_id_idx"\)\.on\(t\.companyId\)/);
  assert.match(schema, /index\("estimates_parent_estimate_id_idx"\)\.on\(t\.parentEstimateId\)/);
});

test("history recorded-from route is in the route inventory", () => {
  assert.match(read("scripts/route-inventory.json"), /\/api\/estimate-history\/recorded-from/);
});

console.log(`\nestimate round 3: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
