/**
 * Checklists beyond plain reads and writes: copying from a template, keeping a
 * checklist's status in step with its ticks, ordering, duplicating, sign-off
 * and sending new items back to the template.
 *
 * Callers have already checked the checklist belongs to the caller's company
 * (getOwnedInstanceGroup and friends in routes.ts).
 */
import { randomUUID } from "crypto";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  checklistAuditLog, checklistInstanceGroups, checklistInstanceItems, checklistInstances,
  checklistTemplateGroups, checklistTemplateItems, checklistTemplates,
  type ChecklistInstanceGroup, type ChecklistInstanceItem, type ChecklistTemplateGroup, type ChecklistTemplateItem,
} from "@shared/schema";
import { buildItemTree, effectiveStatus, itemsNewToTemplate, statusFromProgress } from "@shared/checklists";
import { compareNumberedNames } from "@shared/utils";
import { db } from "../db";

export interface ChecklistActor { id: string; name: string; companyId: string }

export function checklistActor(user: any): ChecklistActor {
  // Some sign-ins carry the person's details one level down.
  const person = user?.firstName || user?.lastName ? user : user?.dbUser;
  const name = `${person?.firstName || ""} ${person?.lastName || ""}`.trim() || user?.name || "Someone";
  return { id: String(user?.id ?? ""), name, companyId: String(user?.companyId ?? "") };
}

const byAuthor = <T extends { order: number }>(nameOf: (row: T) => string) => (a: T, b: T) =>
  (a.order ?? 0) - (b.order ?? 0) || compareNumberedNames(nameOf(a), nameOf(b));

// ── Activity ────────────────────────────────────────────────────────────────

export async function logChecklistActivity(actor: ChecklistActor, entry: {
  projectId?: string | null; instanceId: string; groupId?: string | null; itemId?: string | null;
  action: string; details: string; previousValue?: string | null; newValue?: string | null;
}): Promise<void> {
  try {
    await db.insert(checklistAuditLog).values({
      companyId: actor.companyId, userId: actor.id || null, userName: actor.name,
      projectId: entry.projectId ?? null, instanceId: entry.instanceId, groupId: entry.groupId ?? null, itemId: entry.itemId ?? null,
      action: entry.action, details: entry.details, previousValue: entry.previousValue ?? null, newValue: entry.newValue ?? null,
    });
  } catch (error) {
    // The change itself is saved; a missing log line mustn't fail it.
    console.error("Checklist activity not logged:", error);
  }
}

// ── Status follows the ticks ────────────────────────────────────────────────

/** Counts of the top-level items in each checklist of a group. */
async function progressByGroup(instanceId: string): Promise<Map<string, { done: number; total: number }>> {
  const rows = await db.select({
    groupId: checklistInstanceItems.groupId,
    total: sql<number>`count(*)::int`,
    done: sql<number>`(count(*) filter (where ${checklistInstanceItems.status} in ('completed', 'na')))::int`,
  }).from(checklistInstanceItems)
    .where(and(eq(checklistInstanceItems.instanceId, instanceId), isNull(checklistInstanceItems.parentItemId)))
    .groupBy(checklistInstanceItems.groupId);
  return new Map(rows.flatMap((r) => (r.groupId ? [[r.groupId, { done: r.done, total: r.total }] as const] : [])));
}

const completionStamp = (done: boolean, actor: ChecklistActor) => done
  ? { completedAt: new Date(), completedBy: actor.id || null, completedByName: actor.name }
  : { completedAt: null, completedBy: null, completedByName: null };

/**
 * Sets a checklist's status from its ticks, then the group's from its
 * checklists. A status picked by hand gives way here: this only runs when the
 * ticks themselves changed.
 */
export async function syncChecklistStatus(groupId: string, actor: ChecklistActor, { onlyIfChanged = false } = {}): Promise<void> {
  try {
    const [group] = await db.select().from(checklistInstanceGroups).where(eq(checklistInstanceGroups.id, groupId));
    if (!group) return;
    const progress = await progressByGroup(group.instanceId);
    const mine = progress.get(groupId) ?? { done: 0, total: 0 };
    const next = statusFromProgress(mine.done, mine.total);
    // Dragging rows about isn't a tick: a status picked by hand stands.
    if (onlyIfChanged && group.statusManual) return;
    if (next && (next !== group.status || group.statusManual)) {
      await db.update(checklistInstanceGroups).set({
        status: next, statusManual: false, updatedAt: new Date(),
        ...(next === group.status ? {} : completionStamp(next === "completed", actor)),
      }).where(eq(checklistInstanceGroups.id, groupId));
    }
    await syncGroupStatus(group.instanceId, actor, progress);
  } catch (error) {
    // The tick is saved. Reads work the status out from the ticks anyway.
    console.error("Checklist status sync failed:", error);
  }
}

/** A group is Done once every checklist in it is, and reopens with any of them. */
export async function syncGroupStatus(
  instanceId: string, actor: ChecklistActor, known?: Map<string, { done: number; total: number }>,
): Promise<void> {
  const [progress, groups, [instance]] = await Promise.all([
    known ?? progressByGroup(instanceId),
    db.select().from(checklistInstanceGroups).where(eq(checklistInstanceGroups.instanceId, instanceId)),
    db.select().from(checklistInstances).where(eq(checklistInstances.id, instanceId)),
  ]);
  if (!instance || instance.status === "cancelled") return;
  const allDone = groups.length > 0 && groups.every((g) => {
    const p = progress.get(g.id) ?? { done: 0, total: 0 };
    return effectiveStatus(g, p.done, p.total) === "completed";
  });
  if (allDone === (instance.status === "completed")) return;
  await db.update(checklistInstances)
    .set({ status: allDone ? "completed" : "in_progress", ...completionStamp(allDone, actor), updatedAt: new Date() })
    .where(eq(checklistInstances.id, instanceId));
}

// ── What the list needs to know about closed checklists ─────────────────────

export interface ChecklistFlags { overdueCount: number; failedCount: number; itemAssigneeIds: string[] }

/** Overdue, failed and assigned items per checklist, in one query. `today` is yyyy-MM-dd. */
export async function checklistFlags(instanceIds: string[], today: string): Promise<Map<string, ChecklistFlags>> {
  if (instanceIds.length === 0) return new Map();
  const i = checklistInstanceItems;
  const rows = await db.select({
    groupId: i.groupId,
    overdue: sql<number>`(count(*) filter (where ${i.status} = 'pending' and ${i.dueDate}::date < ${today}::date))::int`,
    failed: sql<number>`(count(*) filter (where ${i.qaResult} = 'fail' and ${i.status} <> 'na'))::int`,
    assignees: sql<string[] | null>`array_agg(distinct ${i.assigneeId}) filter (where ${i.assigneeId} is not null)`,
  }).from(i).where(inArray(i.instanceId, instanceIds)).groupBy(i.groupId);
  return new Map(rows.flatMap((r) => (r.groupId
    ? [[r.groupId, { overdueCount: r.overdue, failedCount: r.failed, itemAssigneeIds: r.assignees ?? [] }] as const]
    : [])));
}

// ── From a template ─────────────────────────────────────────────────────────

async function templateItemsFor(groupIds: string[]): Promise<Map<string, ChecklistTemplateItem[]>> {
  const byGroup = new Map<string, ChecklistTemplateItem[]>();
  if (groupIds.length === 0) return byGroup;
  const rows = await db.select().from(checklistTemplateItems)
    .where(inArray(checklistTemplateItems.groupId, groupIds))
    .orderBy(asc(checklistTemplateItems.order), asc(checklistTemplateItems.createdAt), asc(checklistTemplateItems.id));
  for (const row of rows) byGroup.set(row.groupId, [...(byGroup.get(row.groupId) ?? []), row]);
  return byGroup;
}

/**
 * Copies template checklists, their items and sub-items onto a group.
 *
 * Order comes from each row's position, not its stored order: templates from
 * before the order column carry 0 on every row. `assignedRoleId` isn't carried:
 * a template names a role, an item needs a person.
 */
export async function copyTemplateToInstance(instanceId: string, templateGroups: ChecklistTemplateGroup[], startOrder = 0): Promise<void> {
  const ordered = [...templateGroups].sort(byAuthor((g) => g.name));
  if (ordered.length === 0) return;
  const itemsByGroup = await templateItemsFor(ordered.map((g) => g.id));

  const groups: (typeof checklistInstanceGroups.$inferInsert)[] = [];
  const items: (typeof checklistInstanceItems.$inferInsert)[] = [];
  ordered.forEach((group, index) => {
    const groupId = randomUUID();
    const groupOrder = startOrder + index;
    groups.push({ id: groupId, instanceId, name: group.name, order: groupOrder, status: "active", priority: "low", sourceTemplateGroupId: group.id });
    const add = (t: ChecklistTemplateItem, order: number, parentItemId: string | null) => {
      const id = randomUUID();
      items.push({
        id, instanceId, groupId, groupName: group.name, groupOrder, parentItemId, order,
        description: t.description, tooltip: t.tooltip ?? null, sourceTemplateItemId: t.id,
        responseType: t.responseType ?? "checkbox",
        responseOptions: Array.isArray(t.responseOptions) ? t.responseOptions : [],
        selectedResponses: [], status: "pending",
      });
      return id;
    };
    buildItemTree(itemsByGroup.get(group.id) ?? []).forEach((node, i) => {
      const parentId = add(node, i, null);
      node.children.forEach((child, c) => add(child, c, parentId));
    });
  });

  await db.transaction(async (tx) => {
    await tx.insert(checklistInstanceGroups).values(groups);
    // One statement per 500 rows; parents always come before their sub-items.
    for (let i = 0; i < items.length; i += 500) await tx.insert(checklistInstanceItems).values(items.slice(i, i + 500));
  });
}

/** Sub-items of a template's items, pointed at their copies. Used by template Duplicate. */
export async function copyTemplateItems(fromGroupId: string, toGroupId: string): Promise<void> {
  const rows: (typeof checklistTemplateItems.$inferInsert)[] = [];
  const add = (t: ChecklistTemplateItem, order: number, parentItemId: string | null) => {
    const id = randomUUID();
    rows.push({
      id, groupId: toGroupId, description: t.description, tooltip: t.tooltip ?? null, order, parentItemId,
      responseType: t.responseType ?? "checkbox",
      responseOptions: Array.isArray(t.responseOptions) ? t.responseOptions : [],
      assignedRoleId: t.assignedRoleId ?? null,
    });
    return id;
  };
  buildItemTree((await templateItemsFor([fromGroupId])).get(fromGroupId) ?? []).forEach((node, i) => {
    const parentId = add(node, i, null);
    node.children.forEach((child, c) => add(child, c, parentId));
  });
  if (rows.length > 0) await db.insert(checklistTemplateItems).values(rows);
}

// ── Order and nesting ───────────────────────────────────────────────────────

export interface PlacedItem { id: string; parentItemId: string | null }

/**
 * The order and parent each row should have, from the list as the screen shows
 * it. Rows that aren't in this checklist are ignored, so an id from another
 * company can't be moved; a parent must itself be a top-level row in the list.
 */
export function placeItems(existing: { id: string }[], wanted: PlacedItem[]): { id: string; parentItemId: string | null; order: number }[] {
  const known = new Set(existing.map((i) => i.id));
  const rows = wanted.filter((w, i) => known.has(w.id) && wanted.findIndex((x) => x.id === w.id) === i);
  const top = new Set(rows.filter((r) => !r.parentItemId).map((r) => r.id));
  const next = new Map<string | null, number>();
  return rows.map((r) => {
    const parentItemId = r.parentItemId && top.has(r.parentItemId) ? r.parentItemId : null;
    const order = next.get(parentItemId) ?? 0;
    next.set(parentItemId, order + 1);
    return { id: r.id, parentItemId, order };
  });
}

const orderedValues = (rows: { id: string; parentItemId: string | null; order: number }[]) =>
  sql.join(rows.map((r) => sql`(${r.id}::varchar, ${r.parentItemId}::varchar, ${r.order}::int)`), sql`, `);

export async function reorderChecklistItems(group: ChecklistInstanceGroup, wanted: PlacedItem[]): Promise<void> {
  const existing = await db.select({ id: checklistInstanceItems.id }).from(checklistInstanceItems).where(eq(checklistInstanceItems.groupId, group.id));
  const rows = placeItems(existing, wanted);
  if (rows.length === 0) return;
  await db.execute(sql`
    UPDATE checklist_instance_items AS i
    SET "order" = v.ord, parent_item_id = v.parent, updated_at = now()
    FROM (VALUES ${orderedValues(rows)}) AS v(id, parent, ord)
    WHERE i.id = v.id AND i.group_id = ${group.id}`);
}

export async function reorderTemplateItems(groupId: string, wanted: PlacedItem[]): Promise<void> {
  const existing = await db.select({ id: checklistTemplateItems.id }).from(checklistTemplateItems).where(eq(checklistTemplateItems.groupId, groupId));
  const rows = placeItems(existing, wanted);
  if (rows.length === 0) return;
  await db.execute(sql`
    UPDATE checklist_template_items AS i
    SET "order" = v.ord, parent_item_id = v.parent, updated_at = now()
    FROM (VALUES ${orderedValues(rows)}) AS v(id, parent, ord)
    WHERE i.id = v.id AND i.group_id = ${groupId}`);
}

export async function reorderChecklists(instanceId: string, orderedIds: string[]): Promise<void> {
  const existing = await db.select({ id: checklistInstanceGroups.id }).from(checklistInstanceGroups).where(eq(checklistInstanceGroups.instanceId, instanceId));
  const rows = placeItems(existing, orderedIds.map((id) => ({ id, parentItemId: null })));
  if (rows.length === 0) return;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      UPDATE checklist_instance_groups AS g SET "order" = v.ord, updated_at = now()
      FROM (VALUES ${orderedValues(rows)}) AS v(id, parent, ord)
      WHERE g.id = v.id AND g.instance_id = ${instanceId}`);
    // Items carry their checklist's position too; the widget and the phone app sort by it.
    await tx.execute(sql`
      UPDATE checklist_instance_items AS i SET group_order = v.ord
      FROM (VALUES ${orderedValues(rows)}) AS v(id, parent, ord)
      WHERE i.group_id = v.id AND i.instance_id = ${instanceId}`);
  });
}

/** Makes room under an item, so Enter puts the new row right below it. Returns the order to use. */
export async function openSlotAfter(
  table: "instance" | "template", groupId: string, parentItemId: string | null, afterItemId: string | null,
): Promise<number> {
  const t = table === "instance" ? checklistInstanceItems : checklistTemplateItems;
  const siblings = (await db.select({ id: t.id, order: t.order, description: t.description }).from(t)
    .where(and(eq(t.groupId, groupId), parentItemId ? eq(t.parentItemId, parentItemId) : isNull(t.parentItemId)))
    .orderBy(asc(t.order), asc(t.createdAt), asc(t.id)))
    .sort(byAuthor((i) => i.description));
  const at = afterItemId ? siblings.findIndex((s) => s.id === afterItemId) : -1;
  if (at === -1) return siblings.reduce((max, s) => Math.max(max, s.order ?? 0), -1) + 1;
  // Older rows can all sit at 0, so number them from where they stand.
  const moved = siblings.map((s, i) => ({ id: s.id, parentItemId, order: i <= at ? i : i + 1 }))
    .filter((s, i) => s.order !== siblings[i].order);
  if (moved.length > 0) {
    await db.execute(sql`
      UPDATE ${t} AS i SET "order" = v.ord
      FROM (VALUES ${orderedValues(moved)}) AS v(id, parent, ord)
      WHERE i.id = v.id AND i.group_id = ${groupId}`);
  }
  return at + 1;
}

// ── Duplicate ───────────────────────────────────────────────────────────────

/** A fresh copy just under the original: same items, nothing ticked, signed or noted. */
export async function duplicateChecklist(group: ChecklistInstanceGroup): Promise<ChecklistInstanceGroup> {
  const [siblings, items] = await Promise.all([
    db.select().from(checklistInstanceGroups).where(eq(checklistInstanceGroups.instanceId, group.instanceId)),
    db.select().from(checklistInstanceItems).where(eq(checklistInstanceItems.groupId, group.id)),
  ]);
  const id = randomUUID();
  const copies: (typeof checklistInstanceItems.$inferInsert)[] = [];
  const add = (i: ChecklistInstanceItem, order: number, parentItemId: string | null) => {
    const copyId = randomUUID();
    copies.push({
      id: copyId, instanceId: i.instanceId, groupId: id, groupName: `${group.name} (Copy)`, groupOrder: group.order,
      description: i.description, tooltip: i.tooltip, order, parentItemId, isRequired: i.isRequired,
      responseType: i.responseType, responseOptions: i.responseOptions, selectedResponses: [], status: "pending",
      assigneeId: i.assigneeId, assigneeName: i.assigneeName, sourceTemplateItemId: i.sourceTemplateItemId,
    });
    return copyId;
  };
  buildItemTree(items).forEach((node, i) => {
    const parentId = add(node, i, null);
    node.children.forEach((child, c) => add(child, c, parentId));
  });
  const [copy] = await db.insert(checklistInstanceGroups).values({
    id, instanceId: group.instanceId, name: `${group.name} (Copy)`, order: group.order, status: "active", priority: group.priority,
    assigneeId: group.assigneeId, assigneeName: group.assigneeName, sourceTemplateGroupId: group.sourceTemplateGroupId,
  }).returning();
  if (copies.length > 0) await db.insert(checklistInstanceItems).values(copies);
  const order = siblings.sort(byAuthor((g) => g.name)).flatMap((g) => (g.id === group.id ? [g.id, id] : [g.id]));
  await reorderChecklists(group.instanceId, order);
  return copy;
}

// ── Back to the template ────────────────────────────────────────────────────

/** The template checklist this came from: by link, or by name for one made before links. */
async function sourceTemplateOf(group: ChecklistInstanceGroup, companyId: string) {
  const pick = { group: checklistTemplateGroups, template: checklistTemplates };
  if (group.sourceTemplateGroupId) {
    const [row] = await db.select(pick).from(checklistTemplateGroups)
      .innerJoin(checklistTemplates, eq(checklistTemplateGroups.templateId, checklistTemplates.id))
      .where(and(eq(checklistTemplateGroups.id, group.sourceTemplateGroupId), eq(checklistTemplates.companyId, companyId), eq(checklistTemplates.isArchived, false)));
    if (row) return row;
  }
  const rows = await db.select(pick).from(checklistInstances)
    .innerJoin(checklistTemplates, eq(checklistInstances.templateId, checklistTemplates.id))
    .innerJoin(checklistTemplateGroups, eq(checklistTemplateGroups.templateId, checklistTemplates.id))
    .where(and(eq(checklistInstances.id, group.instanceId), eq(checklistTemplates.companyId, companyId), eq(checklistTemplates.isArchived, false)));
  return rows.find((r) => r.group.name.trim().toLowerCase() === group.name.trim().toLowerCase()) ?? null;
}

async function templateDiff(group: ChecklistInstanceGroup, companyId: string) {
  const source = await sourceTemplateOf(group, companyId);
  if (!source) return null;
  const [items, templateItems] = await Promise.all([
    db.select().from(checklistInstanceItems).where(eq(checklistInstanceItems.groupId, group.id)),
    templateItemsFor([source.group.id]).then((m) => m.get(source.group.id) ?? []),
  ]);
  const newIds = new Set(itemsNewToTemplate(items, templateItems).map((i) => i.id));
  return { source, items, templateItems, newIds };
}

export async function templateSyncState(group: ChecklistInstanceGroup, companyId: string) {
  const diff = await templateDiff(group, companyId);
  if (!diff) return { templateId: null, templateName: null, checklistName: null, newItems: [] as string[] };
  return {
    templateId: diff.source.template.id,
    templateName: diff.source.template.name,
    checklistName: diff.source.group.name,
    newItems: buildItemTree(diff.items).flatMap((n) => [n, ...n.children]).filter((i) => diff.newIds.has(i.id)).map((i) => i.description),
  };
}

/** Adds the job's new items to the end of its template. Never removes or rewords one there. */
export async function pushNewItemsToTemplate(group: ChecklistInstanceGroup, companyId: string): Promise<{ added: number; templateName: string } | null> {
  const diff = await templateDiff(group, companyId);
  if (!diff) return null;
  const { source, items, templateItems, newIds } = diff;
  const words = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const rows: (typeof checklistTemplateItems.$inferInsert)[] = [];
  const links: { id: string; parentItemId: string | null; order: number }[] = [];
  const nextOrder = new Map<string | null, number>();
  const takeOrder = (parent: string | null) => {
    const next = nextOrder.get(parent)
      ?? templateItems.filter((t) => (t.parentItemId ?? null) === parent).reduce((max, t) => Math.max(max, t.order ?? 0), -1) + 1;
    nextOrder.set(parent, next + 1);
    return next;
  };
  const add = (i: ChecklistInstanceItem, parentItemId: string | null) => {
    const id = randomUUID();
    rows.push({
      id, groupId: source.group.id, description: i.description, tooltip: i.tooltip ?? null, order: takeOrder(parentItemId), parentItemId,
      responseType: i.responseType, responseOptions: Array.isArray(i.responseOptions) ? i.responseOptions : [],
    });
    links.push({ id: i.id, parentItemId: id, order: 0 });
    return id;
  };
  for (const node of buildItemTree(items)) {
    let parentId: string | null;
    if (newIds.has(node.id)) parentId = add(node, null);
    else {
      const match = templateItems.find((t) => t.id === node.sourceTemplateItemId) ?? templateItems.find((t) => words(t.description) === words(node.description));
      // Only one level: a match that is itself a sub-item can't take children.
      parentId = match && !match.parentItemId ? match.id : null;
    }
    for (const child of node.children) if (newIds.has(child.id)) add(child, parentId);
  }
  if (rows.length > 0) {
    await db.transaction(async (tx) => {
      await tx.insert(checklistTemplateItems).values(rows);
      await tx.execute(sql`
        UPDATE checklist_instance_items AS i SET source_template_item_id = v.parent
        FROM (VALUES ${orderedValues(links)}) AS v(id, parent, ord)
        WHERE i.id = v.id AND i.group_id = ${group.id}`);
      await tx.update(checklistInstanceGroups).set({ sourceTemplateGroupId: source.group.id }).where(eq(checklistInstanceGroups.id, group.id));
      await tx.update(checklistTemplates).set({ updatedAt: new Date() }).where(eq(checklistTemplates.id, source.template.id));
    });
  }
  return { added: rows.length, templateName: source.template.name };
}

/** A new template holding this one checklist. The checklist then belongs to it. */
export async function saveChecklistAsTemplate(group: ChecklistInstanceGroup, name: string, actor: ChecklistActor) {
  const items = await db.select().from(checklistInstanceItems).where(eq(checklistInstanceItems.groupId, group.id));
  return db.transaction(async (tx) => {
    const [template] = await tx.insert(checklistTemplates).values({
      name, type: "Job", companyId: actor.companyId, createdBy: actor.id || null, createdByName: actor.name,
    }).returning();
    const [templateGroup] = await tx.insert(checklistTemplateGroups).values({ templateId: template.id, name: group.name, order: 0 }).returning();
    const rows: (typeof checklistTemplateItems.$inferInsert)[] = [];
    const links: { id: string; parentItemId: string | null; order: number }[] = [];
    const add = (i: ChecklistInstanceItem, order: number, parentItemId: string | null) => {
      const id = randomUUID();
      rows.push({
        id, groupId: templateGroup.id, description: i.description, tooltip: i.tooltip ?? null, order, parentItemId,
        responseType: i.responseType, responseOptions: Array.isArray(i.responseOptions) ? i.responseOptions : [],
      });
      links.push({ id: i.id, parentItemId: id, order: 0 });
      return id;
    };
    buildItemTree(items).forEach((node, i) => {
      const parentId = add(node, i, null);
      node.children.forEach((child, c) => add(child, c, parentId));
    });
    if (rows.length > 0) {
      await tx.insert(checklistTemplateItems).values(rows);
      await tx.execute(sql`
        UPDATE checklist_instance_items AS i SET source_template_item_id = v.parent
        FROM (VALUES ${orderedValues(links)}) AS v(id, parent, ord)
        WHERE i.id = v.id AND i.group_id = ${group.id}`);
    }
    await tx.update(checklistInstanceGroups).set({ sourceTemplateGroupId: templateGroup.id }).where(eq(checklistInstanceGroups.id, group.id));
    return template;
  });
}

// ── Sign-off ────────────────────────────────────────────────────────────────

const MAX_SIGNATURE_CHARS = 300_000;

/** An optional drawn signature: a small PNG data URL, or nothing. */
export function readSignature(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  if (typeof value !== "string" || value.length > MAX_SIGNATURE_CHARS) return { ok: false };
  return /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value) ? { ok: true, value } : { ok: false };
}

export async function setSignOff(groupId: string, actor: ChecklistActor | null, signature: string | null): Promise<ChecklistInstanceGroup | undefined> {
  const [row] = await db.update(checklistInstanceGroups).set({
    signedOffAt: actor ? new Date() : null,
    signedOffBy: actor?.id || null,
    signedOffByName: actor?.name ?? null,
    signatureData: actor ? signature : null,
    updatedAt: new Date(),
  }).where(eq(checklistInstanceGroups.id, groupId)).returning();
  return row;
}
