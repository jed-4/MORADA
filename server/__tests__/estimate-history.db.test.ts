/**
 * Estimate history (revamp PR 4) against a real database (DEV only).
 * Builds a throwaway estimate on an existing dev project, records changes the
 * way the routes do, undoes / redoes them, and deletes the estimate again.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file=.env server/__tests__/estimate-history.db.test.ts
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import * as schema from "../../shared/schema";
import { db, pool } from "../db";
import { moveEstimateTreeItem } from "../services/estimateTreeMove";
import * as h from "../services/estimateHistory";
import { keysFor } from "../../shared/estimateTree";

if (!/ep-jolly-tooth/.test(process.env.DATABASE_URL ?? "")) {
  console.error("Refusing to run: DATABASE_URL is not the dev database.");
  process.exit(1);
}

let failed = 0;
async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).stack}`);
  }
}

const actor = (batchId = crypto.randomUUID()): h.HistoryActor => ({ actorId: null, actorName: "Test Person", batchId });
const line = (id: string) => db.select().from(schema.estimateItems).where(eq(schema.estimateItems.id, id)).then((r) => r[0]);
const group = (id: string) => db.select().from(schema.estimateGroups).where(eq(schema.estimateGroups.id, id)).then((r) => r[0]);

const [project] = await db.select({ id: schema.projects.id }).from(schema.projects).limit(1);
const [est] = await db.insert(schema.estimates).values({ name: "history test (delete me)", projectId: project.id }).returning();
try {
  const [k0, k1] = keysFor(2);
  const [flooring] = await db.insert(schema.estimateGroups).values({ estimateId: est.id, name: "Flooring", position: k0 }).returning();
  const [fitoff] = await db.insert(schema.estimateGroups).values({ estimateId: est.id, name: "Fit-off", position: k1 }).returning();
  const [carpet] = await db.insert(schema.estimateItems).values({
    estimateId: est.id, name: "Carpet", groupId: flooring.id, position: k0, quantity: 19, unitCostExTax: 85,
  }).returning();
  const [gripper] = await db.insert(schema.estimateItems).values({
    estimateId: est.id, name: "Gripper", groupId: flooring.id, parentItemId: carpet.id, position: k0, quantity: 4,
  }).returning();

  console.log("estimate history (db)");

  await test("a cell edit records, undoes and redoes", async () => {
    const before = await line(carpet.id);
    const [after] = await db.update(schema.estimateItems).set({ unitCostExTax: 90.91 })
      .where(eq(schema.estimateItems.id, carpet.id)).returning();
    h.recordHistory(est.id, actor(), { kind: "line_edit", changes: h.rowChanges([before as any], [after as any]) });
    const list = await h.listHistory(est.id);
    assert.equal(list[0].label, 'Rate $85.00 → $90.91 on "Carpet"');
    assert.equal(list[0].icon, "dollar");
    assert.equal(list[0].actorName, "Test Person");

    await h.undoEstimate(est);
    assert.equal((await line(carpet.id)).unitCostExTax, 85);
    assert.equal((await h.listHistory(est.id))[0].undone, true);
    await h.redoEstimate(est);
    assert.equal((await line(carpet.id)).unitCostExTax, 90.91);
  });

  await test("undoing a delete brings the line back with its component and ids", async () => {
    const lines = [await line(carpet.id), await line(gripper.id)];
    await db.delete(schema.estimateItems).where(eq(schema.estimateItems.id, carpet.id)); // cascades Gripper
    assert.equal(await line(gripper.id), undefined);
    h.recordHistory(est.id, actor(), { kind: "delete", groups: [], lines: lines as any, ungrouped: [], groupName: "Flooring" });
    assert.equal((await h.listHistory(est.id))[0].label, 'Deleted line "Carpet" from Flooring');

    const step = await h.undoEstimate(est);
    assert.equal(step.restoredLines.length, 2);
    const back = await line(carpet.id);
    assert.equal(back.name, "Carpet");
    assert.equal(back.unitCostExTax, 90.91);
    assert.equal((await line(gripper.id)).parentItemId, carpet.id);

    await h.redoEstimate(est);
    assert.equal(await line(carpet.id), undefined);
    await h.undoEstimate(est);
    assert.ok(await line(carpet.id));
  });

  await test("a multi-line move is one batch: one row, one undo", async () => {
    const batch = actor();
    for (const id of [carpet.id]) {
      const r = await moveEstimateTreeItem(est, { itemId: id, itemType: "line", newParentId: fitoff.id });
      h.recordHistory(est.id, batch, {
        kind: "move", itemType: "line", itemId: id, name: "Carpet", toName: "Fit-off",
        before: r.before, after: { parentId: r.newParentId, position: r.position },
      });
    }
    const r2 = await moveEstimateTreeItem(est, { itemId: flooring.id, itemType: "group", newParentId: fitoff.id });
    h.recordHistory(est.id, batch, {
      kind: "move", itemType: "group", itemId: flooring.id, name: "Flooring", toName: "Fit-off",
      before: r2.before, after: { parentId: r2.newParentId, position: r2.position },
    });
    const list = await h.listHistory(est.id);
    assert.equal(list[0].label, "Moved 2 items to Fit-off");
    assert.equal(list[0].count, 2);

    await h.undoEstimate(est, { batchId: batch.batchId });
    assert.equal((await line(carpet.id)).groupId, flooring.id);
    assert.equal((await line(gripper.id)).groupId, flooring.id, "component follows its line back");
    assert.equal((await group(flooring.id)).parentGroupId, null);
  });

  await test("a stale toast can't undo a later change", async () => {
    const first = actor();
    h.recordHistory(est.id, first, { kind: "group_edit", changes: [{ id: fitoff.id, name: "Fit-off", before: { name: "Fit-off" }, after: { name: "Fit off" } }] });
    await db.update(schema.estimateGroups).set({ name: "Fit off" }).where(eq(schema.estimateGroups.id, fitoff.id));
    h.recordHistory(est.id, actor(), { kind: "group_edit", changes: [{ id: fitoff.id, name: "Fit off", before: { name: "Fit off" }, after: { name: "Fit-off 2" } }] });
    await db.update(schema.estimateGroups).set({ name: "Fit-off 2" }).where(eq(schema.estimateGroups.id, fitoff.id));
    await assert.rejects(h.undoEstimate(est, { batchId: first.batchId }), (e: any) => e.status === 409);
    assert.equal((await group(fitoff.id)).name, "Fit-off 2");
  });

  await test("undo to here reverts everything after it, newest first", async () => {
    const mark = actor();
    h.recordHistory(est.id, mark, { kind: "line_edit", changes: [{ id: carpet.id, name: "Carpet", before: { quantity: 19 }, after: { quantity: 20 } }] });
    await db.update(schema.estimateItems).set({ quantity: 20 }).where(eq(schema.estimateItems.id, carpet.id));
    for (const q of [21, 22, 23]) {
      h.recordHistory(est.id, actor(), { kind: "line_edit", changes: [{ id: carpet.id, name: "Carpet", before: { quantity: q - 1 }, after: { quantity: q } }] });
      await db.update(schema.estimateItems).set({ quantity: q }).where(eq(schema.estimateItems.id, carpet.id));
    }
    const { steps } = await h.undoToEstimate(est, mark.batchId);
    assert.equal(steps.length, 3);
    assert.equal((await line(carpet.id)).quantity, 20, "state just after the marked change");
    const list = await h.listHistory(est.id);
    assert.equal(list.findIndex((e) => e.batchId === mark.batchId), 3);
    assert.ok(list.slice(0, 3).every((e) => e.undone));
  });

  await test("a new change drops the redo branch", async () => {
    h.recordHistory(est.id, actor(), { kind: "line_edit", changes: [{ id: carpet.id, name: "Carpet", before: { quantity: 20 }, after: { quantity: 30 } }] });
    const list = await h.listHistory(est.id);
    assert.ok(list.every((e) => !e.undone));
    await assert.rejects(h.redoEstimate(est), (e: any) => e.status === 404);
  });

  await test("keeps the newest 50", async () => {
    for (let i = 0; i < 60; i++) {
      h.recordHistory(est.id, actor(), { kind: "line_edit", changes: [{ id: carpet.id, name: "Carpet", before: { status: `s${i}` }, after: { status: `s${i + 1}` } }] });
    }
    await h.flushHistory(est.id);
    const rows = await db.select().from(schema.estimateHistory).where(eq(schema.estimateHistory.estimateId, est.id));
    assert.equal(rows.length, 50);
    assert.ok(rows.some((r) => (r.payload as any).changes[0].after.status === "s60"));
    assert.ok(!rows.some((r) => (r.payload as any).changes[0].after.status === "s10"));
  });

  await test("history survives (it's rows, read fresh) and a locked estimate refuses undo", async () => {
    const list = await h.listHistory(est.id);
    assert.equal(list.length, 50);
    await assert.rejects(h.undoEstimate({ ...est, isLocked: true }), (e: any) => e.status === 423);
  });
} finally {
  await db.delete(schema.estimates).where(eq(schema.estimates.id, est.id));
  await pool.end?.();
}

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
