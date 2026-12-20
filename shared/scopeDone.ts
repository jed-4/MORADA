/** When a scope item, and so its stage, counts as done. One rule for the page and the server. */
export interface ScopeDoneItem {
  itemType?: string | null;
  checklistItems?: unknown;
  isCompleted?: boolean | null;
}

/** Ticked off, or a checklist with every line ticked. */
export function isScopeItemDone(item: ScopeDoneItem): boolean {
  if (item.isCompleted) return true;
  if ((item.itemType || "").toLowerCase() !== "checklist" || !Array.isArray(item.checklistItems)) return false;
  return item.checklistItems.length > 0 && item.checklistItems.every((l: any) => !!l?.completed);
}

/** Is a stage done, going by its items? Null when it has none to go by. */
export const isScopeStageDone = (items: readonly ScopeDoneItem[]): boolean | null =>
  items.length === 0 ? null : items.every(isScopeItemDone);

/**
 * The lines of a checklist that is done because every line is, un-ticked.
 * Un-ticking the item (or its stage) has to clear them or it stays done.
 * Null when there is nothing to clear.
 */
export function clearedChecklist(item: ScopeDoneItem): unknown[] | null {
  if (!isScopeItemDone({ ...item, isCompleted: false })) return null;
  return (item.checklistItems as any[]).map((l) => ({ ...l, completed: false }));
}
