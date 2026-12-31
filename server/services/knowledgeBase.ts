import { and, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import {
  knowledgeFiles, knowledgePages, knowledgeSettings, knowledgeTemplates, knowledgeVersions,
  permissions, rolePermissions, userRoles, type KnowledgePage,
} from "@shared/schema";
import {
  KNOWLEDGE_ACTIONS, KNOWLEDGE_KEY, TRASH_DAYS, attachmentNames, audienceKind, contentToText, guessRoleGroups,
  intersect, rolesFor, stripPageLinkLabels, widens, AUDIENCE_LABEL,
  type Audience, type KnowledgeAction, type RoleGroups,
} from "@shared/knowledgeBase";
import { isAdminRole } from "../middleware/adminRole";
// The database is imported lazily so the pure rules below load without one.
const getDb = async () => (await import("../db")).db;

/**
 * The Knowledge Base: a tree of pages in the Company area (migrations 0187 and
 * 0189). A page with no parent is a section.
 *
 * Two separate questions, and both must say yes:
 *
 *   SEE — the audience. All staff, unless the page or anything above it is
 *   limited. Limits only ever narrow on the way down, so narrowing a section
 *   narrows everything inside it at once. Admins see everything.
 *
 *   DO — the role's ticks on business.knowledge (Roles & Permissions).
 *
 * A page someone can't see answers exactly like one that doesn't exist.
 */

export interface KnowledgeViewer { roleId: string | null; isAdmin: boolean }
type Node = Pick<KnowledgePage, "id" | "parentId" | "viewRoleIds"> & { audience?: string | null };
const NO_GROUPS: RoleGroups = { office: [], siteLeads: [] };

/** Each page's audience after every limit above it. A broken chain (missing
 *  parent, loop) closes to admins only rather than opening up. */
export function audiences(pages: Node[], groups: RoleGroups = NO_GROUPS): Map<string, Audience> {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out = new Map<string, Audience>();
  for (const page of pages) {
    let audience: Audience = null;
    const seen = new Set<string>();
    let cur: Node | undefined = page;
    while (cur) {
      if (seen.has(cur.id)) { audience = []; break; }
      seen.add(cur.id);
      audience = intersect(audience, rolesFor(cur.audience, cur.viewRoleIds, groups));
      if (!cur.parentId) break;
      cur = byId.get(cur.parentId);
      if (!cur) audience = [];
    }
    out.set(page.id, audience);
  }
  return out;
}

export function canSee(audience: Audience | undefined, viewer: KnowledgeViewer): boolean {
  if (viewer.isAdmin) return true;
  if (audience === undefined) return false;
  return audience === null || (!!viewer.roleId && audience.includes(viewer.roleId));
}

/** The page and everything inside it, page first. */
export function subtreeIds(pages: Pick<Node, "id" | "parentId">[], rootId: string): string[] {
  const kids = new Map<string, string[]>();
  for (const p of pages) if (p.parentId) kids.set(p.parentId, [...(kids.get(p.parentId) ?? []), p.id]);
  const out: string[] = [];
  const seen = new Set<string>();
  const queue = [rootId];
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    queue.push(...(kids.get(id) ?? []));
  }
  return out;
}

/** A sort order between two neighbours, or null when there is no room left. */
export function orderBetween(before: number | undefined, after: number | undefined): number | null {
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return after! - 1;
  if (after === undefined) return before + 1;
  const mid = (before + after) / 2;
  return after - before > 1e-6 && mid > before && mid < after ? mid : null;
}

/** The tree without page bodies: enough to draw the list and decide access. */
const treeColumns = {
  id: knowledgePages.id,
  parentId: knowledgePages.parentId,
  title: knowledgePages.title,
  icon: knowledgePages.icon,
  sortOrder: knowledgePages.sortOrder,
  audience: knowledgePages.audience,
  viewRoleIds: knowledgePages.viewRoleIds,
  updatedAt: knowledgePages.updatedAt,
  updatedByName: knowledgePages.updatedByName,
};

export type KnowledgeCan = Record<KnowledgeAction, boolean>;

/**
 * Everything a request needs: who is asking, what they may see and do.
 *
 * `asRoleId` answers as another of the company's team roles would be
 * answered. Admins only; for anyone else, or an unknown role, it is null.
 */
export async function knowledgeContext(user: any, asRoleId?: string | null) {
  const db = await getDb();
  const companyId = user.companyId as string;
  const [roles, grants, pages, [settings]] = await Promise.all([
    db.select({ id: userRoles.id, name: userRoles.name, userCategory: userRoles.userCategory, isBuiltIn: userRoles.isBuiltIn })
      .from(userRoles).where(eq(userRoles.companyId, companyId)).orderBy(userRoles.displayOrder, userRoles.name),
    db.select({ roleId: rolePermissions.roleId, actions: rolePermissions.allowedActions })
      .from(rolePermissions)
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
      .innerJoin(userRoles, eq(userRoles.id, rolePermissions.roleId))
      .where(and(eq(permissions.key, KNOWLEDGE_KEY), eq(userRoles.companyId, companyId))),
    db.select(treeColumns).from(knowledgePages)
      .where(and(eq(knowledgePages.companyId, companyId), isNull(knowledgePages.deletedAt)))
      .orderBy(knowledgePages.sortOrder, knowledgePages.createdAt),
    db.select().from(knowledgeSettings).where(eq(knowledgeSettings.companyId, companyId)),
  ]);

  const teamRoles = roles.filter((r) => (r.userCategory || "team") === "team");
  const groups: RoleGroups = settings
    ? { office: settings.officeRoleIds, siteLeads: settings.siteLeadRoleIds }
    : guessRoleGroups(teamRoles);
  const grantsByRole = new Map(grants.map((g) => [g.roleId, Array.isArray(g.actions) ? (g.actions as string[]) : []]));
  const roleViewer = (role: (typeof roles)[number] | undefined): KnowledgeViewer =>
    ({ roleId: role?.id ?? null, isAdmin: !!role && isAdminRole(role) });
  const roleCan = (role: (typeof roles)[number] | undefined): KnowledgeCan => {
    const all = !!role && isAdminRole(role);
    const held = (role && grantsByRole.get(role.id)) ?? [];
    return Object.fromEntries(KNOWLEDGE_ACTIONS.map((a) => [a, all || held.includes(a)])) as KnowledgeCan;
  };

  const ownRole = roles.find((r) => r.id === user.roleId);
  const self = roleViewer(ownRole);
  const asRole = asRoleId && self.isAdmin ? teamRoles.find((r) => r.id === asRoleId) : undefined;
  if (asRoleId && !asRole) return null;

  const viewer = asRole ? roleViewer(asRole) : self;
  // The same development pass as requirePermission, but never while viewing as
  // a role: that has to show what the role really gets.
  const can = !asRole && process.env.NODE_ENV === "development"
    ? (Object.fromEntries(KNOWLEDGE_ACTIONS.map((a) => [a, true])) as KnowledgeCan)
    : roleCan(asRole ?? ownRole);
  const audience = audiences(pages, groups);
  const see = (id: string) => can.view && audience.has(id) && canSee(audience.get(id), viewer);
  const managesVisibility = !asRole && (viewer.isAdmin || can.manage_visibility);

  const visibleTo = (role: (typeof roles)[number]) => {
    if (!roleCan(role).view) return [];
    const v = roleViewer(role);
    return pages.filter((p) => canSee(audience.get(p.id), v));
  };

  return {
    companyId, viewer, can, pages, audience, groups, see, managesVisibility,
    isAdmin: self.isAdmin,
    asRole: asRole ?? null,
    roles: teamRoles,
    visibleTo,
    /** What the browser gets. Role lists go only to people who manage them. */
    present: <T extends { id: string; audience?: string | null; viewRoleIds?: string[] | null }>(p: T) => {
      const { viewRoleIds, audience: own, ...rest } = p;
      const a = audience.get(p.id) ?? null;
      const kind = audienceKind(a, groups);
      return {
        ...rest,
        restricted: a !== null,
        audienceLabel: kind === "custom" ? (a!.length ? "Restricted" : "Admins only") : AUDIENCE_LABEL[kind],
        ...(managesVisibility
          ? { ownAudience: own ?? (viewRoleIds ? "custom" : null), viewRoleIds: viewRoleIds ?? null, effectiveRoleIds: a }
          : {}),
      };
    },
  };
}
export type KnowledgeContext = NonNullable<Awaited<ReturnType<typeof knowledgeContext>>>;

// ── Pages ───────────────────────────────────────────────────────────────────

const live = (companyId: string, id: string) =>
  and(eq(knowledgePages.id, id), eq(knowledgePages.companyId, companyId), isNull(knowledgePages.deletedAt));

export async function getPage(companyId: string, id: string): Promise<KnowledgePage | undefined> {
  const db = await getDb();
  const [page] = await db.select().from(knowledgePages).where(live(companyId, id));
  return page;
}

/** The stored forms of a page's HTML: what is shown, and what search reads. */
export function contentColumns(html: string) {
  const contentHtml = stripPageLinkLabels(html);
  return { contentHtml, contentText: contentToText(contentHtml), fileNames: attachmentNames(contentHtml) };
}

export async function createPage(companyId: string, data: {
  title: string; icon?: string | null; coverUrl?: string | null; contentHtml?: string; parentId: string | null; sortOrder: number;
  audience?: string | null; viewRoleIds?: string[] | null; createdById: string; updatedByName: string;
}) {
  const db = await getDb();
  const [page] = await db.insert(knowledgePages)
    .values({ ...data, ...contentColumns(data.contentHtml ?? ""), companyId }).returning();
  return page;
}

/** One History entry covers this long of one person's editing. */
const SESSION_MS = 10 * 60 * 1000;

type Editor = { id: string; name: string };
export type PageChanges = { title?: string; icon?: string | null; coverUrl?: string | null; contentHtml?: string };

/**
 * Saves a page; the last save wins. History keeps what was there before the
 * first edit, then one copy per person per spell of editing, so an overwrite
 * can always be put back. `fresh` starts a new History entry (a restore).
 */
export async function savePage(companyId: string, id: string, changes: PageChanges, by: Editor, fresh = false) {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(knowledgePages).where(live(companyId, id)).for("update");
    if (!before) return null;
    const now = new Date();
    const [page] = await tx.update(knowledgePages).set({
      ...(changes.title !== undefined ? { title: changes.title } : {}),
      ...(changes.icon !== undefined ? { icon: changes.icon } : {}),
      ...(changes.coverUrl !== undefined ? { coverUrl: changes.coverUrl } : {}),
      ...(changes.contentHtml !== undefined ? contentColumns(changes.contentHtml) : {}),
      updatedByName: by.name,
      version: sql`${knowledgePages.version} + 1`,
      updatedAt: now,
    }).where(live(companyId, id)).returning();

    const [latest] = await tx.select({ id: knowledgeVersions.id, createdById: knowledgeVersions.createdById, updatedAt: knowledgeVersions.updatedAt })
      .from(knowledgeVersions).where(and(eq(knowledgeVersions.pageId, id), eq(knowledgeVersions.companyId, companyId)))
      .orderBy(desc(knowledgeVersions.createdAt)).limit(1);
    const copy = (p: KnowledgePage) => ({ title: p.title, icon: p.icon, coverUrl: p.coverUrl, contentHtml: p.contentHtml });
    if (!latest && before.contentHtml) {
      await tx.insert(knowledgeVersions).values({
        ...copy(before), companyId, pageId: id, createdById: null, createdByName: before.updatedByName,
        createdAt: before.updatedAt, updatedAt: before.updatedAt,
      });
    }
    if (latest && !fresh && latest.createdById === by.id && now.getTime() - latest.updatedAt.getTime() < SESSION_MS) {
      await tx.update(knowledgeVersions).set({ ...copy(page), updatedAt: now })
        .where(and(eq(knowledgeVersions.id, latest.id), eq(knowledgeVersions.companyId, companyId)));
    } else {
      await tx.insert(knowledgeVersions).values({
        ...copy(page), companyId, pageId: id, createdById: by.id, createdByName: by.name, createdAt: now, updatedAt: now,
      });
    }
    return page;
  });
}

export async function listVersions(companyId: string, pageId: string) {
  const db = await getDb();
  return db.select({
    id: knowledgeVersions.id, title: knowledgeVersions.title, createdByName: knowledgeVersions.createdByName, updatedAt: knowledgeVersions.updatedAt,
  }).from(knowledgeVersions)
    .where(and(eq(knowledgeVersions.pageId, pageId), eq(knowledgeVersions.companyId, companyId)))
    .orderBy(desc(knowledgeVersions.createdAt)).limit(200);
}

export async function getVersion(companyId: string, pageId: string, versionId: string) {
  const db = await getDb();
  const [row] = await db.select().from(knowledgeVersions).where(and(
    eq(knowledgeVersions.id, versionId), eq(knowledgeVersions.pageId, pageId), eq(knowledgeVersions.companyId, companyId),
  ));
  return row;
}

export async function setPageAudience(companyId: string, id: string, audience: string | null, viewRoleIds: string[] | null) {
  const db = await getDb();
  await db.update(knowledgePages).set({ audience, viewRoleIds: audience === "custom" ? viewRoleIds ?? [] : null })
    .where(live(companyId, id));
}

/** Puts a page under `parentId`, just before `beforeId` (none = last). */
export async function placePage(
  companyId: string, id: string, parentId: string | null,
  siblings: Array<{ id: string; sortOrder: number }>, beforeId?: string,
) {
  const db = await getDb();
  const at = beforeId ? siblings.findIndex((s) => s.id === beforeId) : siblings.length;
  const order = orderBetween(siblings[at - 1]?.sortOrder, siblings[at]?.sortOrder);
  if (order !== null) {
    await db.update(knowledgePages).set({ parentId, sortOrder: order }).where(live(companyId, id));
    return;
  }
  // No room between the two: number this group afresh.
  const ids = siblings.map((s) => s.id);
  ids.splice(at, 0, id);
  await db.update(knowledgePages).set({
    parentId: sql`CASE WHEN ${knowledgePages.id} = ${id} THEN ${parentId}::varchar ELSE ${knowledgePages.parentId} END`,
    sortOrder: sql`array_position(ARRAY[${sql.join(ids.map((s) => sql`${s}`), sql`, `)}]::varchar[], ${knowledgePages.id})`,
  }).where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, ids)));
}

/** Copies a page and the pages inside it. `ids` is the page first, then only
 *  pages the person can see. */
export async function duplicatePages(companyId: string, ids: string[], sortOrder: number, by: Editor) {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(knowledgePages)
      .where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, ids), isNull(knowledgePages.deletedAt)));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const newIds = new Map<string, string>();
    for (const id of ids) {
      const { id: _id, createdAt: _c, updatedAt: _u, version: _v, ...page } = byId.get(id)!;
      const root = id === ids[0];
      const [copy] = await tx.insert(knowledgePages).values({
        ...page,
        title: root ? `${page.title} (copy)` : page.title,
        parentId: root ? page.parentId : newIds.get(page.parentId!)!,
        sortOrder: root ? sortOrder : page.sortOrder,
        createdById: by.id,
        updatedByName: by.name,
      }).returning({ id: knowledgePages.id });
      newIds.set(id, copy.id);
    }
    return newIds.get(ids[0])!;
  });
}

// ── Trash ───────────────────────────────────────────────────────────────────

/** One stamp for the whole set, so restore brings back exactly what went. */
export async function deletePages(companyId: string, ids: string[]) {
  const db = await getDb();
  await db.update(knowledgePages).set({ deletedAt: new Date() })
    .where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, ids), isNull(knowledgePages.deletedAt)));
}

const expiry = () => new Date(Date.now() - TRASH_DAYS * 24 * 60 * 60 * 1000);

/** Clears pages that have been in the Trash longer than TRASH_DAYS. */
export async function purgeExpired(companyId: string) {
  const db = await getDb();
  await db.delete(knowledgePages)
    .where(and(eq(knowledgePages.companyId, companyId), isNotNull(knowledgePages.deletedAt), lt(knowledgePages.deletedAt, expiry())));
}

export async function trashedPages(companyId: string) {
  const db = await getDb();
  const rows = await db.select({ ...treeColumns, deletedAt: knowledgePages.deletedAt }).from(knowledgePages)
    .where(and(eq(knowledgePages.companyId, companyId), isNotNull(knowledgePages.deletedAt)));
  return rows.map((r) => ({ ...r, deletedAt: r.deletedAt! }));
}
export type TrashedPage = Awaited<ReturnType<typeof trashedPages>>[number];

/** The pages deleted together with `root`, root first. */
export function deletedWith(gone: TrashedPage[], root: TrashedPage): TrashedPage[] {
  const together = gone.filter((p) => p.deletedAt.getTime() === root.deletedAt.getTime());
  const byId = new Map(together.map((p) => [p.id, p]));
  return subtreeIds(together, root.id).map((id) => byId.get(id)!);
}

/** What was deleted in one go shows as one row: its top page. */
export function trashRoots(gone: TrashedPage[]): TrashedPage[] {
  const byId = new Map(gone.map((p) => [p.id, p]));
  return gone
    .filter((p) => byId.get(p.parentId ?? "")?.deletedAt.getTime() !== p.deletedAt.getTime())
    .sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

export async function undeletePages(companyId: string, ids: string[]) {
  const db = await getDb();
  await db.update(knowledgePages).set({ deletedAt: null })
    .where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, ids)));
}

/** Gone for good, with everything still inside it (the database cascades). */
export async function destroyPage(companyId: string, id: string) {
  const db = await getDb();
  await db.delete(knowledgePages)
    .where(and(eq(knowledgePages.companyId, companyId), eq(knowledgePages.id, id), isNotNull(knowledgePages.deletedAt)));
}

// ── Search ──────────────────────────────────────────────────────────────────

// ponytail: reads every visible page's words and matches in memory, which is
// what lets "Did you mean" know only words the reader may see. Fine for
// hundreds of pages; move to a Postgres text index if a company has thousands.
export async function searchablePages(companyId: string, ids: string[]) {
  if (!ids.length) return [];
  const db = await getDb();
  return db.select({
    id: knowledgePages.id, title: knowledgePages.title, contentText: knowledgePages.contentText, fileNames: knowledgePages.fileNames,
  }).from(knowledgePages)
    .where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, ids), isNull(knowledgePages.deletedAt)));
}

// ── Templates and settings ──────────────────────────────────────────────────

export async function listTemplates(companyId: string) {
  const db = await getDb();
  return db.select().from(knowledgeTemplates).where(eq(knowledgeTemplates.companyId, companyId)).orderBy(knowledgeTemplates.name);
}

export async function createTemplate(companyId: string, data: { name: string; description: string; icon: string | null; contentHtml: string }, by: Editor) {
  const db = await getDb();
  const [row] = await db.insert(knowledgeTemplates)
    .values({ ...data, contentHtml: stripPageLinkLabels(data.contentHtml), companyId, createdById: by.id, createdByName: by.name }).returning();
  return row;
}

export async function updateTemplate(companyId: string, id: string, data: { name?: string; description?: string; icon?: string | null; contentHtml?: string }) {
  const db = await getDb();
  const [row] = await db.update(knowledgeTemplates).set({
    ...data,
    ...(data.contentHtml !== undefined ? { contentHtml: stripPageLinkLabels(data.contentHtml) } : {}),
    updatedAt: new Date(),
  }).where(and(eq(knowledgeTemplates.id, id), eq(knowledgeTemplates.companyId, companyId))).returning();
  return row;
}

export async function deleteTemplate(companyId: string, id: string) {
  const db = await getDb();
  const rows = await db.delete(knowledgeTemplates)
    .where(and(eq(knowledgeTemplates.id, id), eq(knowledgeTemplates.companyId, companyId))).returning({ id: knowledgeTemplates.id });
  return rows.length > 0;
}

export async function saveRoleGroups(companyId: string, groups: RoleGroups) {
  const db = await getDb();
  const values = { officeRoleIds: groups.office, siteLeadRoleIds: groups.siteLeads, updatedAt: new Date() };
  await db.insert(knowledgeSettings).values({ companyId, ...values })
    .onConflictDoUpdate({ target: knowledgeSettings.companyId, set: values });
}

// ── Files ───────────────────────────────────────────────────────────────────

export async function addFile(companyId: string, data: { name: string; contentType: string; size: number; objectPath: string; uploadedById: string }) {
  const db = await getDb();
  const [row] = await db.insert(knowledgeFiles).values({ ...data, companyId }).returning();
  return row;
}

export async function getFile(companyId: string, id: string) {
  const db = await getDb();
  const [row] = await db.select().from(knowledgeFiles).where(and(eq(knowledgeFiles.id, id), eq(knowledgeFiles.companyId, companyId)));
  return row;
}

/**
 * Whether someone may open an upload: they put it there, or it is on a page
 * they can see (now or in its History), or in a template they can use.
 */
export async function canOpenFile(kb: KnowledgeContext, userId: string, file: { id: string; uploadedById: string | null }): Promise<boolean> {
  if (file.uploadedById === userId || kb.viewer.isAdmin) return true;
  const db = await getDb();
  const like = `%${file.id}%`;
  const onPages = await db.select({ id: knowledgePages.id }).from(knowledgePages).where(and(
    eq(knowledgePages.companyId, kb.companyId), isNull(knowledgePages.deletedAt),
    or(sql`${knowledgePages.contentHtml} LIKE ${like}`, sql`${knowledgePages.coverUrl} LIKE ${like}`),
  ));
  if (onPages.some((p) => kb.see(p.id))) return true;
  if (kb.can.edit) {
    const inHistory = await db.selectDistinct({ id: knowledgeVersions.pageId }).from(knowledgeVersions).where(and(
      eq(knowledgeVersions.companyId, kb.companyId),
      or(sql`${knowledgeVersions.contentHtml} LIKE ${like}`, sql`${knowledgeVersions.coverUrl} LIKE ${like}`),
    ));
    if (inHistory.some((p) => kb.see(p.id))) return true;
  }
  if (!kb.can.add && !kb.can.manage_templates) return false;
  const [inTemplate] = await db.select({ id: knowledgeTemplates.id }).from(knowledgeTemplates)
    .where(and(eq(knowledgeTemplates.companyId, kb.companyId), sql`${knowledgeTemplates.contentHtml} LIKE ${like}`)).limit(1);
  return !!inTemplate;
}

export { intersect, widens, rolesFor };
export type { Audience };
