/** Shapes and tree helpers for the Knowledge Base screens. */

export const KB_PATH = "/business/knowledge";
export const PAGES_KEY = ["/api/knowledge/pages"];

export interface TreePage {
  id: string;
  parentId: string | null;
  title: string;
  sortOrder: number;
  updatedAt: string;
  /** Someone on the team can't see it (its own limit, or one above it). */
  restricted: boolean;
  /** Admins only: this page's own limit, and the result of every limit above. */
  viewRoleIds?: string[] | null;
  audience?: string[] | null;
}

export interface FullPage extends TreePage {
  contentHtml: string;
  contentText: string;
  version: number;
  updatedByName: string | null;
}

/** In the order the server sent them (sort order, then age). */
export const childrenOf = (pages: TreePage[], parentId: string | null) => pages.filter((p) => p.parentId === parentId);

/** Top-level page first, the page itself last. */
export function trail(pages: TreePage[], id: string | null): TreePage[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out: TreePage[] = [];
  let cur = id ? byId.get(id) : undefined;
  while (cur && !out.includes(cur)) {
    out.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return out;
}

/** Every page inside `id`, at any depth, not counting itself. */
export function insideOf(pages: TreePage[], id: string): TreePage[] {
  return childrenOf(pages, id).flatMap((p) => [p, ...insideOf(pages, p.id)]);
}

/** Who can see it, in words. `audience` is only known to admins. */
export function audienceLabel(
  p: { restricted: boolean; audience?: string[] | null },
  roles: Array<{ id: string; name: string }>,
): string {
  if (!p.restricted) return "Whole team can view";
  if (!p.audience) return "Limited to some roles";
  const names = p.audience.map((id) => roles.find((r) => r.id === id)?.name).filter(Boolean);
  if (names.length === 0) return "Admins only";
  return names.length <= 2 ? `Admins, ${names.join(", ")}` : `Admins + ${names.length} roles`;
}
