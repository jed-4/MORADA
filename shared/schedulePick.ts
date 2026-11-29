/**
 * Which of a project's schedules to show when only one can be shown.
 *
 * A project can own several: a construction and a preconstruction one, or an
 * accidental second construction one. Postgres returns rows in no set order,
 * so "take the first row" changed answer when a schedule was edited — a project
 * with 71 items vanished from Business → Schedule because its empty
 * preconstruction schedule came back first. Every reader goes through this.
 */
export interface PickableSchedule {
  id: string;
  isArchived?: boolean | null;
  isOnline?: boolean | null;
  scheduleCategory?: string | null;
  createdAt?: Date | string | null;
}

/**
 * In order: not archived, has items, online, construction, oldest. The id
 * settles exact ties so the answer never depends on row order.
 */
export function pickSchedule<T extends PickableSchedule>(
  schedules: T[],
  hasItems: (scheduleId: string) => boolean,
): T | undefined {
  const time = (s: T) => (s.createdAt ? new Date(s.createdAt).getTime() : 0);
  return [...schedules].sort((a, b) =>
    Number(!!a.isArchived) - Number(!!b.isArchived) ||
    Number(hasItems(b.id)) - Number(hasItems(a.id)) ||
    Number(!!b.isOnline) - Number(!!a.isOnline) ||
    Number(b.scheduleCategory === "construction") - Number(a.scheduleCategory === "construction") ||
    time(a) - time(b) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )[0];
}
