import type { TaskChecklistItem } from "./taskStatus";

const hasIds = (items: readonly TaskChecklistItem[]) => items.every((i) => !!i.id);

const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

const FIELDS = ["text", "completed", "assigneeId", "assigneeName"] as const;

/**
 * Three-way merge of a checklist: what this person changed (`base` → `next`),
 * applied to what is stored now. Saving the whole list meant two people ticking
 * at once undid each other.
 *
 * Without ids on every item there is nothing to line up, so `next` wins whole.
 */
export function mergeChecklist(
  base: readonly TaskChecklistItem[],
  next: readonly TaskChecklistItem[],
  current: readonly TaskChecklistItem[],
): TaskChecklistItem[] {
  if (!hasIds(base) || !hasIds(next) || !hasIds(current)) return [...next];
  const baseById = new Map(base.map((i) => [i.id!, i]));
  const nextById = new Map(next.map((i) => [i.id!, i]));
  const currentById = new Map(current.map((i) => [i.id!, i]));

  const merged = (item: TaskChecklistItem): TaskChecklistItem | null => {
    const was = baseById.get(item.id!);
    const now = currentById.get(item.id!);
    if (!was) return item; // added here
    const changed = FIELDS.filter((f) => (item[f] ?? null) !== (was[f] ?? null));
    if (!now) return changed.length ? item : null; // removed elsewhere
    const out: any = { ...now };
    for (const f of changed) out[f] = item[f];
    return out;
  };

  const ours = next.map(merged).filter((i): i is TaskChecklistItem => !!i);
  const oursById = new Map(ours.map((i) => [i.id!, i]));
  const addedElsewhere = current.filter((i) => !baseById.has(i.id!) && !nextById.has(i.id!));

  // Kept items stay in the stored order unless this person reordered them.
  const kept = (items: readonly TaskChecklistItem[]) =>
    items.map((i) => i.id!).filter((id) => baseById.has(id) && nextById.has(id));
  if (!sameOrder(kept(base), kept(next))) return [...ours, ...addedElsewhere];

  const result: TaskChecklistItem[] = [];
  for (const item of current) {
    if (oursById.has(item.id!)) result.push(oursById.get(item.id!)!);
    else if (!baseById.has(item.id!)) result.push(item);
  }
  const placed = new Set(result.map((i) => i.id));
  return [...result, ...ours.filter((i) => !placed.has(i.id))];
}
