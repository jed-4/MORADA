// Timesheets Summary widget (Business → Overview). Pure, so it can be tested.
//
// Hours are each entry's `duration` (net of breaks) — the same figure the
// Timesheets page totals, so the two always agree. Every entry counts once:
// Awaiting approval = submitted, Approved = approved, Hours logged = every
// entry except rejected ones.

export interface TsEntry {
  id: string;
  userId: string;
  projectId: string | null;
  date: string | Date;
  duration: string | number;
  breakDuration?: string | number | null;
  breakStartTime?: string | null;
  status: string;
}

/** A shift this long with no break recorded is flagged for review. */
export const BREAK_REQUIRED_HOURS = 5;

export const hoursOf = (e: Pick<TsEntry, "duration">) => Number(e.duration) || 0;

export function missingBreak(e: TsEntry): boolean {
  return hoursOf(e) >= BREAK_REQUIRED_HOURS && !(Number(e.breakDuration) > 0) && !e.breakStartTime;
}

/** Local YYYY-MM-DD of an entry's date. */
export function localDayKey(d: string | Date): string {
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const x = new Date(d);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
}

export interface QueueRow {
  key: string; // userId or projectId
  entryIds: string[];
  submittedIds: string[];
  hours: number;
  submittedHours: number;
  projectIds: string[];
  userIds: string[];
  status: "submitted" | "review" | "approved" | "draft";
}

export interface TsSummary {
  days: { key: string; hours: number }[]; // Mon..Sun
  logged: number;
  awaitingCount: number; // people (or projects) with something submitted
  awaitingHours: number;
  awaitingPeople: number;
  approved: number;
  queue: QueueRow[];
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function summariseWeek(
  entries: TsEntry[],
  dayKeys: string[],
  opts: { groupBy: "person" | "project"; awaitingOnly: boolean },
): TsSummary {
  const inWeek = new Set(dayKeys);
  const week = entries.filter((e) => inWeek.has(localDayKey(e.date)) && e.status !== "rejected");
  const days = dayKeys.map((k) => ({ key: k, hours: round1(week.filter((e) => localDayKey(e.date) === k).reduce((s, e) => s + hoursOf(e), 0)) }));
  const submitted = week.filter((e) => e.status === "submitted");
  const groups = new Map<string, TsEntry[]>();
  for (const e of opts.awaitingOnly ? submitted : week) {
    const k = opts.groupBy === "project" ? e.projectId ?? "business" : e.userId;
    const list = groups.get(k) ?? [];
    list.push(e);
    groups.set(k, list);
  }
  const queue: QueueRow[] = Array.from(groups.entries()).map(([key, list]) => {
    const subs = list.filter((e) => e.status === "submitted");
    const status: QueueRow["status"] = subs.some(missingBreak)
      ? "review"
      : subs.length
      ? "submitted"
      : list.some((e) => e.status === "draft")
      ? "draft"
      : "approved";
    return {
      key,
      entryIds: list.map((e) => e.id),
      submittedIds: subs.map((e) => e.id),
      hours: round1(list.reduce((s, e) => s + hoursOf(e), 0)),
      submittedHours: round1(subs.reduce((s, e) => s + hoursOf(e), 0)),
      projectIds: Array.from(new Set(list.map((e) => e.projectId ?? "business"))),
      userIds: Array.from(new Set(list.map((e) => e.userId))),
      status,
    };
  });
  const rank = { review: 0, submitted: 1, draft: 2, approved: 3 } as const;
  queue.sort((a, b) => rank[a.status] - rank[b.status] || b.hours - a.hours);
  return {
    days,
    logged: round1(week.reduce((s, e) => s + hoursOf(e), 0)),
    awaitingCount: submitted.length,
    awaitingHours: round1(submitted.reduce((s, e) => s + hoursOf(e), 0)),
    awaitingPeople: new Set(submitted.map((e) => e.userId)).size,
    approved: round1(week.filter((e) => e.status === "approved").reduce((s, e) => s + hoursOf(e), 0)),
    queue,
  };
}
