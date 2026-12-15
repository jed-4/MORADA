import { ARCHIVED_READ_ONLY_CODE, ARCHIVED_READ_ONLY_MESSAGE, isArchivedEstimate } from "@shared/estimateStatus";
/**
 * Estimate history (revamp PR 4): record changes, list them, undo / redo.
 *
 * Recording is off the request path: an edit responds as soon as it has
 * saved, and its history row is written on a per-estimate queue behind it.
 * Undo / redo / list wait for that queue first, so ⌘Z straight after an edit
 * always sees it. (One server process — Replit — so an in-memory queue is the
 * whole story.)
 *
 * Undo applies a payload's "before" side straight to the rows, redo its
 * "after" side. Neither goes through the edit routes, so neither is recorded
 * again; they move the undone marker instead. A new change discards anything
 * undone (the redo branch), and the table keeps the newest 50 per estimate.
 *
 * Payload shapes and the words: shared/estimateHistory.ts.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";
import * as schema from "@shared/schema";
import { db } from "../db";
import {
  diffRow,
  describeBatch,
  describeHistory,
  historyIcon,
  historyLineIds,
  HISTORY_BATCH_HEADER,
  HISTORY_LIMIT,
  type HistoryListEntry,
  type HistoryPayload,
  type Row,
  type RowChange,
} from "@shared/estimateHistory";

export class HistoryError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export interface HistoryActor {
  actorId: string | null;
  actorName: string | null;
  batchId: string;
}

/** Who made the change and which batch it belongs to, from a request. */
export function historyActor(req: any): HistoryActor {
  const u = req?.user ?? {};
  // The dev login keeps the person's row under `dbUser`.
  const person = u.firstName || u.lastName ? u : (u.dbUser ?? u);
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ").trim();
  const header = typeof req?.get === "function" ? req.get(HISTORY_BATCH_HEADER) : undefined;
  const batchId = typeof header === "string" && /^[\w-]{8,64}$/.test(header) ? header : randomUUID();
  return { actorId: person.id ?? u.id ?? null, actorName: name || null, batchId };
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

const queues = new Map<string, Promise<void>>();

function enqueue(estimateId: string, job: () => Promise<void>): Promise<void> {
  const prev = queues.get(estimateId) ?? Promise.resolve();
  const next = prev.then(job).catch((err) => {
    // History must never break an edit that already saved.
    console.error("[estimateHistory] record failed:", err);
  });
  queues.set(estimateId, next);
  next.finally(() => {
    if (queues.get(estimateId) === next) queues.delete(estimateId);
  });
  return next;
}

/** Wait for every queued record on this estimate to land. */
export function flushHistory(estimateId: string): Promise<void> {
  return queues.get(estimateId) ?? Promise.resolve();
}

/**
 * Record one change. Returns at once; the row is written behind the request.
 * Drops the redo branch and trims to the newest 50 in the same statement.
 */
export function recordHistory(
  estimateId: string,
  actor: HistoryActor,
  /**
   * The change, or a function that builds it once the request has finished
   * (looking up names, reading the rows as saved). Null / empty = nothing
   * worth recording.
   */
  build: HistoryPayload | (() => Promise<HistoryPayload | null>),
): Promise<void> {
  return enqueue(estimateId, async () => {
    const payload = typeof build === "function" ? await build() : build;
    if (!payload) return;
    if ((payload.kind === "line_edit" || payload.kind === "group_edit") && payload.changes.length === 0) return;
    const label = describeHistory(payload);
    // A data-modifying CTE sees the table as it was before the statement, so
    // "keep the newest 49" plus the one inserted makes 50.
    await db.execute(sql`
      WITH keep AS (
        SELECT seq FROM estimate_history
        WHERE estimate_id = ${estimateId} AND undone_at IS NULL
        ORDER BY seq DESC LIMIT ${HISTORY_LIMIT - 1}
      ), trimmed AS (
        DELETE FROM estimate_history
        WHERE estimate_id = ${estimateId} AND seq NOT IN (SELECT seq FROM keep)
      )
      INSERT INTO estimate_history (estimate_id, batch_id, actor_id, actor_name, kind, label, payload)
      VALUES (${estimateId}, ${actor.batchId}, ${actor.actorId}, ${actor.actorName},
              ${payload.kind}, ${label}, ${JSON.stringify(payload)}::jsonb)
    `);
  });
}

// ---------------------------------------------------------------------------
// Snapshots, for the routes
// ---------------------------------------------------------------------------

/** Full rows of lines, by id. */
export async function linesByIds(ids: string[]): Promise<Row[]> {
  if (!ids.length) return [];
  return db.select().from(schema.estimateItems).where(inArray(schema.estimateItems.id, ids)) as any;
}

/** Full rows of the sub-items (assembly components) of these lines. */
export async function childLines(parentIds: string[]): Promise<Row[]> {
  if (!parentIds.length) return [];
  return db.select().from(schema.estimateItems).where(inArray(schema.estimateItems.parentItemId, parentIds)) as any;
}

/** All lines of an estimate, as stored. */
export async function estimateLines(estimateId: string): Promise<Row[]> {
  return db.select().from(schema.estimateItems).where(eq(schema.estimateItems.estimateId, estimateId)) as any;
}

export async function groupNameOf(groupId: unknown): Promise<string | null> {
  if (typeof groupId !== "string" || !groupId) return null;
  const [g] = await db.select({ name: schema.estimateGroups.name })
    .from(schema.estimateGroups).where(eq(schema.estimateGroups.id, groupId)).limit(1);
  return g?.name ?? null;
}

export async function lineNameOf(itemId: string): Promise<string> {
  const [l] = await db.select({ name: schema.estimateItems.name })
    .from(schema.estimateItems).where(eq(schema.estimateItems.id, itemId)).limit(1);
  return l?.name ?? "";
}

/** A group, every group under it, and every line in any of them. */
export async function groupSubtree(estimateId: string, groupId: string): Promise<{ groups: Row[]; lines: Row[] }> {
  const all = await db.select().from(schema.estimateGroups)
    .where(eq(schema.estimateGroups.estimateId, estimateId));
  const ids = new Set([groupId]);
  for (let grew = true; grew;) {
    grew = false;
    for (const g of all) {
      if (g.parentGroupId && ids.has(g.parentGroupId) && !ids.has(g.id)) {
        ids.add(g.id);
        grew = true;
      }
    }
  }
  const groups = all.filter((g) => ids.has(g.id));
  const lines = await db.select().from(schema.estimateItems).where(and(
    eq(schema.estimateItems.estimateId, estimateId),
    inArray(schema.estimateItems.groupId, Array.from(ids)),
  ));
  return { groups: groups as any, lines: lines as any };
}

/**
 * What changed between two snapshots of the same rows, by id. Rows only in
 * one snapshot are ignored (adds and deletes are recorded as such).
 */
export function rowChanges(before: Row[], after: Row[], parentKey = "parentItemId"): RowChange[] {
  const was = new Map(before.map((r) => [r.id as string, r]));
  const out: RowChange[] = [];
  for (const a of after) {
    const b = was.get(a.id as string);
    if (!b) continue;
    const d = diffRow(b, a);
    if (!d) continue;
    out.push({
      id: a.id as string,
      name: String(a.name ?? ""),
      parentId: (a[parentKey] as string | null) ?? null,
      before: d.before,
      after: d.after,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

type Entry = typeof schema.estimateHistory.$inferSelect;

let recordedFromCache: string | null = null;

/** The oldest history row's time (ISO), or null when nothing has been recorded yet. */
export async function historyRecordedFrom(): Promise<string | null> {
  if (recordedFromCache) return recordedFromCache;
  const [row] = await db
    .select({ createdAt: schema.estimateHistory.createdAt })
    .from(schema.estimateHistory)
    .orderBy(asc(schema.estimateHistory.seq))
    .limit(1);
  if (!row) return null;
  const at = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt as any);
  recordedFromCache = at.toISOString();
  return recordedFromCache;
}

/** Batches, newest first, as the History popover shows them. */
export async function listHistory(estimateId: string): Promise<HistoryListEntry[]> {
  await flushHistory(estimateId);
  const rows = await db
    .select()
    .from(schema.estimateHistory)
    .where(eq(schema.estimateHistory.estimateId, estimateId))
    .orderBy(desc(schema.estimateHistory.seq))
    .limit(HISTORY_LIMIT * 2);
  return toBatches(rows);
}

export function toBatches(rows: Entry[]): HistoryListEntry[] {
  const out: HistoryListEntry[] = [];
  const byBatch = new Map<string, Entry[]>();
  for (const r of rows) {
    const list = byBatch.get(r.batchId);
    if (list) list.push(r);
    else {
      byBatch.set(r.batchId, [r]);
    }
  }
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.batchId)) continue;
    seen.add(r.batchId);
    const list = byBatch.get(r.batchId)!;
    const payloads = list.map((e) => e.payload as HistoryPayload);
    out.push({
      batchId: r.batchId,
      label: describeBatch(list.map((e, i) => ({ label: e.label, kind: e.kind, payload: payloads[i] }))),
      icon: historyIcon(payloads[0]),
      actorName: r.actorName,
      createdAt: (r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt)).toISOString(),
      undone: list.every((e) => e.undoneAt != null),
      count: list.length,
      lineIds: Array.from(new Set(payloads.flatMap((p) => historyLineIds(p)))),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Undo / redo
// ---------------------------------------------------------------------------

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const itemCols = getTableColumns(schema.estimateItems);
const groupCols = getTableColumns(schema.estimateGroups);
const estimateCols = getTableColumns(schema.estimates);

/**
 * A stored row back into column values: unknown keys dropped (a route may
 * return extra fields), timestamps revived from their JSON strings.
 */
function revive(row: Row, cols: Record<string, any>): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    const col = cols[k];
    if (!col) continue;
    if (col.dataType === "date" && typeof v === "string") out[k] = new Date(v);
    else out[k] = v;
  }
  return out;
}

/** Parents before children: a group's parent group, a line's parent line. */
function parentsFirst(rows: Row[], parentKey: string): Row[] {
  const ids = new Set(rows.map((r) => r.id as string));
  const placed = new Set<string>();
  const out: Row[] = [];
  let pending = rows.slice();
  while (pending.length) {
    const rest: Row[] = [];
    for (const r of pending) {
      const p = r[parentKey] as string | null;
      if (!p || !ids.has(p) || placed.has(p)) {
        out.push(r);
        placed.add(r.id as string);
      } else rest.push(r);
    }
    if (rest.length === pending.length) {
      out.push(...rest);
      break;
    }
    pending = rest;
  }
  return out;
}

class Conflict extends HistoryError {
  constructor(message: string) {
    super(409, "conflict", message);
  }
}

async function updateItems(tx: Tx, changes: Array<{ id: string; values: Row }>) {
  for (const c of changes) {
    const values = revive(c.values, itemCols);
    if (Object.keys(values).length === 0) continue;
    const res = await tx.update(schema.estimateItems)
      .set({ ...values, updatedAt: new Date() } as any)
      .where(eq(schema.estimateItems.id, c.id))
      .returning({ id: schema.estimateItems.id });
    if (!res.length) throw new Conflict("That line no longer exists.");
  }
}

async function updateGroups(tx: Tx, changes: Array<{ id: string; values: Row }>) {
  for (const c of changes) {
    const values = revive(c.values, groupCols);
    if (Object.keys(values).length === 0) continue;
    const res = await tx.update(schema.estimateGroups)
      .set({ ...values, updatedAt: new Date() } as any)
      .where(eq(schema.estimateGroups.id, c.id))
      .returning({ id: schema.estimateGroups.id });
    if (!res.length) throw new Conflict("That group no longer exists.");
  }
}

async function insertRows(tx: Tx, estimateId: string, groups: Row[], lines: Row[]) {
  for (const g of parentsFirst(groups, "parentGroupId")) {
    await tx.insert(schema.estimateGroups).values({ ...revive(g, groupCols), estimateId } as any);
  }
  for (const l of parentsFirst(lines, "parentItemId")) {
    await tx.insert(schema.estimateItems).values({ ...revive(l, itemCols), estimateId } as any);
  }
}

async function deleteRows(tx: Tx, estimateId: string, groups: Row[], lines: Row[]) {
  const lineIds = lines.map((l) => l.id as string);
  if (lineIds.length) {
    await tx.delete(schema.estimateItems).where(and(
      eq(schema.estimateItems.estimateId, estimateId),
      inArray(schema.estimateItems.id, lineIds),
    ));
  }
  const groupIds = groups.map((g) => g.id as string);
  if (groupIds.length) {
    // Anything added to these groups since is kept, as a group delete keeps
    // its lines: they move to Ungrouped.
    await tx.update(schema.estimateItems)
      .set({ groupId: null, updatedAt: new Date() })
      .where(and(
        eq(schema.estimateItems.estimateId, estimateId),
        inArray(schema.estimateItems.groupId, groupIds),
      ));
    await tx.delete(schema.estimateGroups).where(and(
      eq(schema.estimateGroups.estimateId, estimateId),
      inArray(schema.estimateGroups.id, groupIds),
    ));
  }
}

async function placeMove(
  tx: Tx,
  estimateId: string,
  p: Extract<HistoryPayload, { kind: "move" }>,
  to: { parentId: string | null; position: string | null },
) {
  if (p.itemType === "group") {
    const res = await tx.update(schema.estimateGroups)
      .set({ parentGroupId: to.parentId, position: to.position, updatedAt: new Date() })
      .where(and(eq(schema.estimateGroups.id, p.itemId), eq(schema.estimateGroups.estimateId, estimateId)))
      .returning({ id: schema.estimateGroups.id });
    if (!res.length) throw new Conflict("That group no longer exists.");
    return;
  }
  const res = await tx.update(schema.estimateItems)
    .set({ groupId: to.parentId, position: to.position, updatedAt: new Date() })
    .where(and(eq(schema.estimateItems.id, p.itemId), eq(schema.estimateItems.estimateId, estimateId)))
    .returning({ id: schema.estimateItems.id });
  if (!res.length) throw new Conflict("That line no longer exists.");
  // Components carry a copy of their line's group (see estimateTreeMove).
  await tx.update(schema.estimateItems)
    .set({ groupId: to.parentId, updatedAt: new Date() })
    .where(eq(schema.estimateItems.parentItemId, p.itemId));
}

/** Run one entry one way. Returns lines that came back, for take-off refs. */
async function apply(tx: Tx, estimateId: string, p: HistoryPayload, dir: "undo" | "redo"): Promise<Row[]> {
  const side = (c: { before: Row; after: Row }) => (dir === "undo" ? c.before : c.after);
  switch (p.kind) {
    case "line_edit":
      await updateItems(tx, p.changes.map((c) => ({ id: c.id, values: side(c) })));
      return [];
    case "group_edit":
      await updateGroups(tx, p.changes.map((c) => ({ id: c.id, values: side(c) })));
      return [];
    case "estimate_edit": {
      const values = revive(side(p), estimateCols);
      if (Object.keys(values).length) {
        await tx.update(schema.estimates).set({ ...values, updatedAt: new Date() } as any)
          .where(eq(schema.estimates.id, estimateId));
      }
      return [];
    }
    case "move":
      await placeMove(tx, estimateId, p, dir === "undo" ? p.before : p.after);
      return [];
    case "add":
      if (dir === "undo") {
        await deleteRows(tx, estimateId, p.groups, p.lines);
        return [];
      }
      await insertRows(tx, estimateId, p.groups, p.lines);
      return p.lines;
    case "delete":
      if (dir === "redo") {
        await deleteRows(tx, estimateId, p.groups, p.lines);
        return [];
      }
      await insertRows(tx, estimateId, p.groups, p.lines);
      for (const u of p.ungrouped) {
        await tx.update(schema.estimateItems)
          .set({ groupId: u.groupId, updatedAt: new Date() })
          .where(and(eq(schema.estimateItems.id, u.id), eq(schema.estimateItems.estimateId, estimateId)));
      }
      return p.lines;
  }
}

export interface HistoryStepResult {
  batchId: string;
  label: string;
  /** Lines put back (undo of a delete, redo of an add). */
  restoredLines: Row[];
}

function assertUnlocked(estimate: { isLocked?: boolean | null; status?: string | null }) {
  // Archived = read-only too (round 2 §9): no undo / redo into it.
  if (isArchivedEstimate(estimate.status)) {
    throw new HistoryError(423, ARCHIVED_READ_ONLY_CODE, ARCHIVED_READ_ONLY_MESSAGE);
  }
  if (estimate.isLocked) {
    throw new HistoryError(423, "locked", "This estimate is locked. Unlock it to make changes.");
  }
}

async function activeEntries(estimateId: string) {
  return db.select().from(schema.estimateHistory)
    .where(and(eq(schema.estimateHistory.estimateId, estimateId), isNull(schema.estimateHistory.undoneAt)))
    .orderBy(desc(schema.estimateHistory.seq))
    .limit(HISTORY_LIMIT * 2);
}

/** Undo the newest batch, all its entries newest first, as one transaction. */
async function undoNewest(estimateId: string): Promise<HistoryStepResult | null> {
  const active = await activeEntries(estimateId);
  if (!active.length) return null;
  const batchId = active[0].batchId;
  const batch = active.filter((e) => e.batchId === batchId);
  const restored: Row[] = [];
  await db.transaction(async (tx) => {
    for (const e of batch) restored.push(...await apply(tx, estimateId, e.payload as HistoryPayload, "undo"));
    await tx.update(schema.estimateHistory).set({ undoneAt: new Date() })
      .where(inArray(schema.estimateHistory.id, batch.map((e) => e.id)));
  });
  return { batchId, label: labelOf(batch), restoredLines: restored };
}

function labelOf(batch: Entry[]): string {
  return describeBatch(batch.map((e) => ({ label: e.label, kind: e.kind, payload: e.payload as HistoryPayload })));
}

/**
 * Undo the newest change. With `batchId` (a toast's Undo), only if that batch
 * is still the newest — otherwise 409, so a stale toast can't undo someone
 * else's later change.
 */
export async function undoEstimate(
  estimate: { id: string; isLocked?: boolean | null; status?: string | null },
  opts: { batchId?: string } = {},
): Promise<HistoryStepResult> {
  assertUnlocked(estimate);
  await flushHistory(estimate.id);
  if (opts.batchId) {
    const [newest] = await activeEntries(estimate.id);
    if (!newest) throw new HistoryError(404, "nothing", "Nothing to undo.");
    if (newest.batchId !== opts.batchId) {
      throw new HistoryError(409, "stale", "Something else changed since. Use History to undo further back.");
    }
  }
  const step = await undoNewest(estimate.id);
  if (!step) throw new HistoryError(404, "nothing", "Nothing to undo.");
  return step;
}

/** Redo the oldest undone batch (the one undone most recently). */
export async function redoEstimate(estimate: { id: string; isLocked?: boolean | null }): Promise<HistoryStepResult> {
  assertUnlocked(estimate);
  await flushHistory(estimate.id);
  const undone = await db.select().from(schema.estimateHistory)
    .where(and(eq(schema.estimateHistory.estimateId, estimate.id), isNotNull(schema.estimateHistory.undoneAt)))
    .orderBy(asc(schema.estimateHistory.seq));
  if (!undone.length) throw new HistoryError(404, "nothing", "Nothing to redo.");
  const batchId = undone[0].batchId;
  const batch = undone.filter((e) => e.batchId === batchId);
  const restored: Row[] = [];
  await db.transaction(async (tx) => {
    for (const e of batch) restored.push(...await apply(tx, estimate.id, e.payload as HistoryPayload, "redo"));
    await tx.update(schema.estimateHistory).set({ undoneAt: null })
      .where(inArray(schema.estimateHistory.id, batch.map((e) => e.id)));
  });
  return { batchId, label: labelOf(batch), restoredLines: restored };
}

/**
 * "Undo to here": undo every change made after this one, newest first, so
 * the estimate is as it was just after it. The change itself stays.
 */
export async function undoToEstimate(
  estimate: { id: string; isLocked?: boolean | null; status?: string | null },
  batchId: string,
): Promise<{ steps: HistoryStepResult[] }> {
  assertUnlocked(estimate);
  await flushHistory(estimate.id);
  const active = await activeEntries(estimate.id);
  if (!active.some((e) => e.batchId === batchId)) {
    throw new HistoryError(404, "not_found", "That change is no longer in the history.");
  }
  const steps: HistoryStepResult[] = [];
  for (let guard = 0; guard < HISTORY_LIMIT; guard++) {
    const [newest] = await activeEntries(estimate.id);
    if (!newest || newest.batchId === batchId) break;
    const step = await undoNewest(estimate.id);
    if (!step) break;
    steps.push(step);
  }
  return { steps };
}
