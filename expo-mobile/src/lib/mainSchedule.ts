/**
 * A project can own several schedules (construction, preconstruction, archived
 * ones), and /api/projects/:id/schedule-items returns the items of all of them.
 * This picks the one that stands for the project: the same rule and order as
 * the server's storage.getMainSchedule (shared/schedulePick.ts).
 */
export interface PickableSchedule {
  id: string;
  isArchived?: boolean | null;
  isOnline?: boolean | null;
  scheduleCategory?: string | null;
  createdAt?: string | null;
}

export interface DatedItem {
  scheduleId?: string | null;
  status?: string | null;
  startDate?: string | null;
  endDate?: string | null;
}

export function pickMainSchedule<T extends PickableSchedule>(schedules: T[], hasItems: (id: string) => boolean): T | undefined {
  const time = (s: T) => (s.createdAt ? new Date(s.createdAt).getTime() : 0);
  return [...schedules].sort((a, b) =>
    Number(!!a.isArchived) - Number(!!b.isArchived) ||
    Number(hasItems(b.id)) - Number(hasItems(a.id)) ||
    Number(!!b.isOnline) - Number(!!a.isOnline) ||
    Number(b.scheduleCategory === 'construction') - Number(a.scheduleCategory === 'construction') ||
    time(a) - time(b) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )[0];
}

/**
 * The main schedule's last finish as YYYY-MM-DD, cancelled items left out.
 * '' = no date to show. `schedules` null = that list didn't load: usable only
 * when every item is on one schedule anyway.
 */
export function mainScheduleEnd(schedules: PickableSchedule[] | null, items: DatedItem[]): string {
  const withItems = new Set(items.map(i => i.scheduleId).filter((id): id is string => !!id));
  const mainId = schedules
    ? pickMainSchedule(schedules, id => withItems.has(id))?.id
    : withItems.size === 1 ? [...withItems][0] : undefined;
  if (!mainId) return '';
  return items.reduce((max, i) => {
    if (i.scheduleId !== mainId || i.status === 'cancelled') return max;
    const end = (i.endDate || i.startDate || '').slice(0, 10);
    return end > max ? end : max;
  }, '');
}
