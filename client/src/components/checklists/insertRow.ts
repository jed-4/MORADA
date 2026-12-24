import { compareNumberedNames } from "@shared/utils";

export interface NewItem { id: string; description: string; parentItemId: string | null; afterItemId: string | null }

/** Puts a new row where it was typed and numbers its siblings from where they stand. */
export function insertRow<T extends { id: string; groupId: string | null; parentItemId: string | null; order: number; description: string }>(
  items: T[], groupId: string, n: NewItem, rest: Partial<T>,
): T[] {
  const siblings = items
    .filter((i) => i.groupId === groupId && (i.parentItemId ?? null) === n.parentItemId)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || compareNumberedNames(a.description, b.description))
    .map((i) => i.id);
  const at = n.afterItemId ? siblings.indexOf(n.afterItemId) : -1;
  siblings.splice(at === -1 ? siblings.length : at + 1, 0, n.id);
  const now = new Date();
  const row = { responseType: "checkbox", responseOptions: [], createdAt: now, updatedAt: now, ...rest, id: n.id, groupId, description: n.description, parentItemId: n.parentItemId } as unknown as T;
  return [...items, row].map((i) => { const order = siblings.indexOf(i.id); return order === -1 ? i : { ...i, order }; });
}
