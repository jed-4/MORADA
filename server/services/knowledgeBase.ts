import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { knowledgePages, type KnowledgePage } from "@shared/schema";
import { libraryViewer, type LibraryViewer } from "./libraryAccess";
// The database is imported lazily so the pure rules below load without one.
const getDb = async () => (await import("../db")).db;

/**
 * The Knowledge Base: a tree of pages in the Company area (migration 0187).
 *
 * Who can SEE a page: the whole team, unless the page or any page above it is
 * limited to certain roles. Limits only ever narrow on the way down, so a page
 * inside a private page can never be opened up by its own setting. Admins see
 * everything.
 *
 * Who can CHANGE pages: roles with add / edit / delete on business.knowledge
 * (Roles & Permissions), for the pages they can see. Only admins change who
 * can see a page.
 */

/** null = the whole team; a list = only those roles; [] = admins only. */
export type Audience = string[] | null;

type Node = Pick<KnowledgePage, "id" | "parentId" | "viewRoleIds">;

export function intersect(a: Audience, b: Audience): Audience {
  if (a === null) return b;
  if (b === null) return a;
  return a.filter((r) => b.includes(r));
}

/** Each page's audience after every limit above it. A broken chain (missing
 *  parent, loop) closes to admins only rather than opening up. */
export function audiences(pages: Node[]): Map<string, Audience> {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out = new Map<string, Audience>();
  for (const page of pages) {
    let audience: Audience = null;
    const seen = new Set<string>();
    let cur: Node | undefined = page;
    while (cur) {
      if (seen.has(cur.id)) { audience = []; break; }
      seen.add(cur.id);
      audience = intersect(audience, cur.viewRoleIds ?? null);
      if (!cur.parentId) break;
      cur = byId.get(cur.parentId);
      if (!cur) audience = [];
    }
    out.set(page.id, audience);
  }
  return out;
}

export function canSee(audience: Audience | undefined, viewer: LibraryViewer): boolean {
  if (viewer.isAdmin) return true;
  if (audience === undefined) return false;
  return audience === null || (!!viewer.roleId && audience.includes(viewer.roleId));
}

/** True when `after` lets in anyone `before` kept out. */
export function widens(before: Audience, after: Audience): boolean {
  if (before === null) return false;
  if (after === null) return true;
  return after.some((r) => !before.includes(r));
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

/** The tree without page bodies: enough to draw the list and decide access. */
const treeColumns = {
  id: knowledgePages.id,
  parentId: knowledgePages.parentId,
  title: knowledgePages.title,
  sortOrder: knowledgePages.sortOrder,
  viewRoleIds: knowledgePages.viewRoleIds,
  updatedAt: knowledgePages.updatedAt,
};

/** Everything a request needs: who is asking and what they may see. */
export async function knowledgeContext(user: any) {
  const db = await getDb();
  const companyId = user.companyId as string;
  const [viewer, pages] = await Promise.all([
    libraryViewer(user),
    db.select(treeColumns).from(knowledgePages)
      .where(and(eq(knowledgePages.companyId, companyId), isNull(knowledgePages.deletedAt)))
      .orderBy(knowledgePages.sortOrder, knowledgePages.createdAt),
  ]);
  const audience = audiences(pages);
  const see = (id: string) => audience.has(id) && canSee(audience.get(id), viewer);
  return {
    viewer,
    pages,
    audience,
    see,
    /** What the browser gets. The role lists themselves are for admins. */
    present: <T extends { id: string; viewRoleIds?: string[] | null }>(p: T) => {
      const { viewRoleIds, ...rest } = p;
      const a = audience.get(p.id) ?? null;
      return {
        ...rest,
        restricted: a !== null,
        ...(viewer.isAdmin ? { viewRoleIds: viewRoleIds ?? null, audience: a } : {}),
      };
    },
  };
}
export type KnowledgeContext = Awaited<ReturnType<typeof knowledgeContext>>;

export async function getPage(companyId: string, id: string): Promise<KnowledgePage | undefined> {
  const db = await getDb();
  const [page] = await db.select().from(knowledgePages)
    .where(and(eq(knowledgePages.id, id), eq(knowledgePages.companyId, companyId), isNull(knowledgePages.deletedAt)));
  return page;
}

export async function createPage(companyId: string, data: { title: string; parentId: string | null; sortOrder: number; createdById: string; updatedByName: string }) {
  const db = await getDb();
  const [page] = await db.insert(knowledgePages).values({ ...data, companyId }).returning();
  return page;
}

/** Saves words and title. Null when someone else saved since `version`. */
export async function savePage(
  companyId: string, id: string, version: number,
  data: { title?: string; contentHtml?: string; contentText?: string; updatedByName: string },
) {
  const db = await getDb();
  const [page] = await db.update(knowledgePages)
    .set({ ...data, version: sql`${knowledgePages.version} + 1`, updatedAt: new Date() })
    .where(and(
      eq(knowledgePages.id, id), eq(knowledgePages.companyId, companyId),
      isNull(knowledgePages.deletedAt), eq(knowledgePages.version, version),
    ))
    .returning();
  return page ?? null;
}

export async function setPageAudience(companyId: string, id: string, viewRoleIds: Audience) {
  const db = await getDb();
  await db.update(knowledgePages).set({ viewRoleIds })
    .where(and(eq(knowledgePages.id, id), eq(knowledgePages.companyId, companyId)));
}

/** Puts a page under `parentId`, with its new siblings in the order given. */
export async function placePage(companyId: string, id: string, parentId: string | null, siblingIds: string[]) {
  const db = await getDb();
  await db.update(knowledgePages).set({
    parentId: sql`CASE WHEN ${knowledgePages.id} = ${id} THEN ${parentId}::varchar ELSE ${knowledgePages.parentId} END`,
    sortOrder: sql`array_position(ARRAY[${sql.join(siblingIds.map((s) => sql`${s}`), sql`, `)}]::varchar[], ${knowledgePages.id})`,
  }).where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, siblingIds)));
}

/** One stamp for the whole set, so undo brings back exactly what went. */
export async function deletePages(companyId: string, ids: string[]) {
  const db = await getDb();
  await db.update(knowledgePages).set({ deletedAt: new Date() })
    .where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, ids), isNull(knowledgePages.deletedAt)));
}

/** A deleted page with the pages that went with it, or null. */
export async function getDeletedSet(companyId: string, id: string) {
  const db = await getDb();
  const gone = await db.select({ ...treeColumns, deletedAt: knowledgePages.deletedAt }).from(knowledgePages)
    .where(and(eq(knowledgePages.companyId, companyId), sql`${knowledgePages.deletedAt} IS NOT NULL`));
  const root = gone.find((p) => p.id === id);
  if (!root) return null;
  const together = gone.filter((p) => p.deletedAt!.getTime() === root.deletedAt!.getTime());
  const ids = new Set(subtreeIds(together, id));
  return { root, pages: together.filter((p) => ids.has(p.id)) };
}

export async function undeletePages(companyId: string, ids: string[]) {
  const db = await getDb();
  await db.update(knowledgePages).set({ deletedAt: null })
    .where(and(eq(knowledgePages.companyId, companyId), inArray(knowledgePages.id, ids)));
}

/** Ids of pages whose title or words contain `q`. */
export async function searchPageIds(companyId: string, q: string): Promise<string[]> {
  const db = await getDb();
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db.select({ id: knowledgePages.id }).from(knowledgePages)
    .where(and(
      eq(knowledgePages.companyId, companyId), isNull(knowledgePages.deletedAt),
      sql`(${knowledgePages.title} ILIKE ${like} OR ${knowledgePages.contentText} ILIKE ${like})`,
    ));
  return rows.map((r) => r.id);
}
