/**
 * Archived = read-only (revamp round 2 §9). The rules in shared/estimateStatus.ts,
 * the tree move and undo guards (which refuse BEFORE touching the database),
 * and a static check that every estimate write path in storage + routes still
 * carries the archived guard — so a new route can't quietly skip it.
 *
 * Run with:  npx tsx server/__tests__/estimate-archived.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARCHIVED_READ_ONLY_CODE,
  ARCHIVED_READ_ONLY_MESSAGE,
  EstimateArchivedError,
  assertEstimateNotArchived,
  estimateRestorePolicy,
  estimateStatusChangePolicy,
  isArchivedEstimate,
  isEstimateWriteRefusal,
  restoreTargetStatus,
} from "../../shared/estimateStatus";

// The services import the db module, which wants a URL. Nothing here connects:
// every guard under test throws before the first query.
process.env.DATABASE_URL ||= "postgres://archived-test:unused@127.0.0.1:1/none";

let passed = 0;
let failed = 0;
const pending: Promise<void>[] = [];
function test(name: string, fn: () => void | Promise<void>) {
  const run = async () => {
    try {
      await fn();
      passed++;
    } catch (e) {
      failed++;
      console.error(`✗ ${name}\n  ${(e as Error).message}`);
    }
  };
  pending.push(run());
}

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

// ── rules ────────────────────────────────────────────────────────────────

test("isArchivedEstimate only for archived", () => {
  assert.equal(isArchivedEstimate("archived"), true);
  for (const s of ["draft", "estimating", "approved", "contract", null, undefined, ""]) {
    assert.equal(isArchivedEstimate(s as any), false, String(s));
  }
});

test("assertEstimateNotArchived throws a 423 with the read-only message", () => {
  assert.doesNotThrow(() => assertEstimateNotArchived({ status: "draft" }));
  assert.doesNotThrow(() => assertEstimateNotArchived(null as any));
  assert.throws(
    () => assertEstimateNotArchived({ status: "archived" }),
    (e: any) => e instanceof EstimateArchivedError && e.status === 423 && e.message === ARCHIVED_READ_ONLY_MESSAGE,
  );
});

test("route catch sites treat the archived message like the lock message", () => {
  assert.equal(isEstimateWriteRefusal(ARCHIVED_READ_ONLY_MESSAGE), true);
  assert.equal(isEstimateWriteRefusal("Cannot modify a locked estimate"), true);
  assert.equal(isEstimateWriteRefusal("Something else broke"), false);
  assert.equal(isEstimateWriteRefusal(undefined as any), false);
});

test("a plain status change can't take an estimate out of archived", () => {
  const r = estimateStatusChangePolicy("archived", "draft");
  assert.equal(r.ok, false);
  assert.equal((r as any).status, 409);
  assert.equal((r as any).code, ARCHIVED_READ_ONLY_CODE);
});

test("restore goes back to the status it was archived from, else Draft", () => {
  assert.equal(restoreTargetStatus("approved"), "approved");
  assert.equal(restoreTargetStatus("estimating"), "estimating");
  assert.equal(restoreTargetStatus(null), "draft");
  assert.equal(restoreTargetStatus(undefined), "draft");
  assert.equal(restoreTargetStatus("archived"), "draft");
});

test("restore is admin only, and only for an archived estimate", () => {
  assert.equal(estimateRestorePolicy({ status: "archived" } as any, { isAdmin: true }).ok, true);
  const nonAdmin = estimateRestorePolicy({ status: "archived" } as any, { isAdmin: false });
  assert.equal(nonAdmin.ok, false);
  assert.equal((nonAdmin as any).status, 403);
  const notArchived = estimateRestorePolicy({ status: "draft" } as any, { isAdmin: true });
  assert.equal(notArchived.ok, false);
  assert.equal((notArchived as any).status, 409);
});

// ── services refuse before the database ──────────────────────────────────

test("POST /move: moveEstimateTreeItem refuses an archived estimate with 423", async () => {
  const { moveEstimateTreeItem } = await import("../services/estimateTreeMove");
  await assert.rejects(
    moveEstimateTreeItem({ id: "e1", isLocked: false, status: "archived" }, { id: "x", type: "line", parentId: null, index: 0 } as any),
    (e: any) => e.status === 423 && e.code === ARCHIVED_READ_ONLY_CODE,
  );
});

test("archived is separate from the lock: a locked, unarchived move is still 423", async () => {
  const { moveEstimateTreeItem } = await import("../services/estimateTreeMove");
  await assert.rejects(
    moveEstimateTreeItem({ id: "e1", isLocked: true, status: "draft" }, { id: "x", type: "line", parentId: null, index: 0 } as any),
    (e: any) => e.status === 423,
  );
});

test("Ctrl+Z / redo: undoEstimate + redoEstimate refuse an archived estimate with 423", async () => {
  const h = await import("../services/estimateHistory");
  await assert.rejects(h.undoEstimate({ id: "e1", isLocked: false, status: "archived" }), (e: any) => e.status === 423);
  await assert.rejects(h.redoEstimate({ id: "e1", isLocked: false, status: "archived" }), (e: any) => e.status === 423);
});

// ── every write path keeps its guard (static) ─────────────────────────────

test("storage: every estimate write method checks archived", () => {
  const src = read("server/storage.ts");
  const dbStorage = src.slice(src.indexOf("export class DbStorage"));
  for (const method of [
    "createEstimateItem", "bulkCreateEstimateItems", "updateEstimateItem", "deleteEstimateItem",
    "createEstimateGroup", "updateEstimateGroup", "deleteEstimateGroup", "duplicateEstimateGroup",
    "copyGroupToEstimate", "duplicateEstimateItem", "copyItemToEstimate", "updateEstimate",
  ]) {
    const at = dbStorage.search(new RegExp(`\\n  async ${method}\\(`));
    assert.ok(at >= 0, `${method} not found in DbStorage`);
    const body = dbStorage.slice(at, at + 4000);
    const next = body.slice(1).search(/\n  async \w+\(/);
    const own = next > 0 ? body.slice(0, next + 1) : body;
    assert.match(own, /assertEstimateNotArchived\(/, `${method} lost its archived guard`);
  }
});

test("routes: bulk + lock + lifecycle routes refuse archived, and Restore exists", () => {
  const src = read("server/routes.ts");
  const guarded = (src.match(/refuseArchived\(res, /g) ?? []).length;
  assert.ok(guarded >= 9, `expected ≥9 refuseArchived guards, found ${guarded}`);
  assert.match(src, /app\.post\("\/api\/estimates\/:id\/restore"/);
  assert.match(src, /estimateRestorePolicy\(/);
  assert.equal((src.match(/includes\("locked estimate"\)/g) ?? []).length, 0, "a catch site still only knows the lock");
});

test("assemblies routes refuse archived", () => {
  const src = read("server/assemblies.ts");
  assert.ok((src.match(/isArchivedEstimate\(/g) ?? []).length >= 3);
});

// ── client: archived UI is read-only ──────────────────────────────────────

test("client: archived drives estimateReadOnly, the banner and admin Restore", () => {
  const src = read("client/src/pages/EstimateDetail.tsx");
  assert.match(src, /const estimateReadOnly = !!estimate\?\.isLocked \|\| isArchivedEstimate;/);
  assert.match(src, /data-testid="banner-estimate-archived"/);
  assert.match(src, /data-testid="button-restore-estimate"/);
  assert.match(src, /isArchived && isAdminUser/);
  assert.match(src, /useEstimateTreeMove\(effectiveEstimateId, \{ locked: estimateReadOnly \}\)/);
  assert.match(src, /useEstimateHistory\(effectiveEstimateId, \{ locked: estimateReadOnly/);
  assert.match(src, /enabled: !estimateReadOnly/);
  assert.match(src, /if \(editingCell \|\| !activeCell \|\| estimateReadOnly\) return;/);
});

Promise.all(pending).then(() => {
  console.log(`estimate-archived: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
  process.exit(0);
});
