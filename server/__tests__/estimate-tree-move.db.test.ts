/**
 * POST /api/estimates/:id/move service against a real database (DEV only).
 * Builds a throwaway estimate on an existing dev project, moves things, and
 * deletes it again.
 *
 * Run with:  NODE_ENV=test npx tsx --env-file=.env server/__tests__/estimate-tree-move.db.test.ts
 */
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import * as schema from "../../shared/schema";
import { db, pool } from "../db";
import { moveEstimateTreeItem } from "../services/estimateTreeMove";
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
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

async function snapshot(estimateId: string) {
  const g = await db.select().from(schema.estimateGroups).where(eq(schema.estimateGroups.estimateId, estimateId));
  const i = await db.select().from(schema.estimateItems).where(eq(schema.estimateItems.estimateId, estimateId));
  const m = new Map<string, string>();
  for (const r of [...g, ...i]) m.set(r.id, JSON.stringify({ p: (r as any).parentGroupId ?? (r as any).groupId, k: r.position }));
  return m;
}
function changed(a: Map<string, string>, b: Map<string, string>) {
  return Array.from(a.keys()).filter((k) => a.get(k) !== b.get(k));
}

const [project] = await db.select({ id: schema.projects.id }).from(schema.projects).limit(1);
const [est] = await db.insert(schema.estimates).values({ name: "tree-move test (delete me)", projectId: project.id }).returning();
try {
  const [k0, k1, k2] = keysFor(3);
  const mk = (name: string, position: string, parentGroupId: string | null = null) =>
    db.insert(schema.estimateGroups).values({ estimateId: est.id, name, position, parentGroupId }).returning().then((r) => r[0]);
  const plumbing = await mk("Plumbing", k0);
  const framing = await mk("Framing", k1);
  const flooring = await mk("Flooring", k2);
  const fitoff = await mk("Fit-off", k0, plumbing.id);
  const ensuite = await mk("Ensuite", k0, fitoff.id);
  const [line] = await db.insert(schema.estimateItems).values({ estimateId: est.id, name: "Carpet", groupId: flooring.id, position: k0 }).returning();
  const [sub] = await db.insert(schema.estimateItems).values({ estimateId: est.id, name: "Gripper", groupId: flooring.id, parentItemId: line.id, position: k0 }).returning();

  console.log("estimate tree move (db)");

  await test("moving a group writes exactly one row", async () => {
    const before = await snapshot(est.id);
    const r = await moveEstimateTreeItem(est, { itemId: framing.id, itemType: "group", newParentId: plumbing.id });
    const after = await snapshot(est.id);
    assert.deepEqual(changed(before, after), [framing.id]);
    assert.equal(r.before.parentId, null);
  });

  await test("moving a line writes it and its sub-item's groupId only", async () => {
    const before = await snapshot(est.id);
    await moveEstimateTreeItem(est, { itemId: line.id, itemType: "line", newParentId: ensuite.id });
    const after = await snapshot(est.id);
    assert.deepEqual(changed(before, after).sort(), [line.id, sub.id].sort());
  });

  await test("depth violation refused, nothing written", async () => {
    const before = await snapshot(est.id);
    await assert.rejects(moveEstimateTreeItem(est, { itemId: plumbing.id, itemType: "group", newParentId: flooring.id }), /levels deep/);
    assert.deepEqual(changed(before, await snapshot(est.id)), []);
  });

  await test("cycle refused, nothing written", async () => {
    const before = await snapshot(est.id);
    await assert.rejects(moveEstimateTreeItem(est, { itemId: plumbing.id, itemType: "group", newParentId: ensuite.id }), /inside itself/);
    assert.deepEqual(changed(before, await snapshot(est.id)), []);
  });

  await test("locked estimate refused with 423", async () => {
    await assert.rejects(
      moveEstimateTreeItem({ ...est, isLocked: true }, { itemId: flooring.id, itemType: "group", newParentId: null }),
      (e: any) => e.status === 423,
    );
  });

  await test("a colliding key from a stale client still lands in a free slot", async () => {
    const r = await moveEstimateTreeItem(est, { itemId: flooring.id, itemType: "group", newParentId: null, newPosition: k0 });
    assert.notEqual(r.position, k0);
    assert.ok(r.position > k0);
  });
} finally {
  await db.delete(schema.estimateItems).where(eq(schema.estimateItems.estimateId, est.id));
  // Children before parents.
  for (let i = 0; i < 4; i++) {
    const gs = await db.select().from(schema.estimateGroups).where(eq(schema.estimateGroups.estimateId, est.id));
    for (const g of gs) if (!gs.some((c) => c.parentGroupId === g.id)) await db.delete(schema.estimateGroups).where(eq(schema.estimateGroups.id, g.id));
  }
  await db.delete(schema.estimates).where(eq(schema.estimates.id, est.id));
  await pool.end();
}

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall passed");
