/**
 * Dates the way Morada writes them: "09 Jan 2026", whatever the browser's
 * locale is set to. Month names come from date-fns' fixed English list, so a
 * browser set to en-US can't turn a due date round (and Intl's own en-AU
 * shortens September to "Sept", which doesn't line up in a column).
 */
import { addDays, differenceInCalendarDays, format, startOfDay } from "date-fns";

type DateLike = Date | string | number | null | undefined;

/** A plain "yyyy-MM-dd" is that day here, not midnight UTC. */
export function toDate(value: DateLike): Date | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "string") {
    const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (plain) return new Date(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3]));
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const formatted = (value: DateLike, pattern: string) => {
  const d = toDate(value);
  return d ? format(d, pattern) : "";
};

/** "09 Jan 2026", or "" without a date. */
export const auDate = (value: DateLike) => formatted(value, "dd MMM yyyy");
/** "18 Dec 2026 · 3:40 pm" */
export const auDateTime = (value: DateLike) => formatted(value, "dd MMM yyyy · h:mm aaa");
/** "yyyy-MM-dd" for the server and the date picker, or "". */
export const dayKey = (value: DateLike) => formatted(value, "yyyy-MM-dd");
/** "09:00" → "9:00 am" */
export function auTime(value: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(value ?? "");
  if (!m) return "";
  const h = Number(m[1]);
  return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "am" : "pm"}`;
}

/** Due before today and not done. A done task is never overdue. */
export function isTaskOverdue(due: DateLike, done: boolean, now: Date = new Date()): boolean {
  const d = toDate(due);
  return !done && !!d && startOfDay(d) < startOfDay(now);
}

/** "47 days overdue", or "" when it isn't. */
export function overdueText(due: DateLike, done: boolean, now: Date = new Date()): string {
  const d = toDate(due);
  if (!d || !isTaskOverdue(d, done, now)) return "";
  const days = differenceInCalendarDays(now, d);
  return `${days} day${days === 1 ? "" : "s"} overdue`;
}

export const isDueOn = (due: DateLike, day: Date) => dayKey(due) === dayKey(day);

/** The quick chips under a due date. */
export const DUE_CHIPS = [
  { id: "today", label: "Today", days: 0 },
  { id: "tomorrow", label: "Tmrw", days: 1 },
  { id: "week", label: "+1 wk", days: 7 },
] as const;
export const dueChipDay = (days: number, now: Date = new Date()) => dayKey(addDays(now, days));

/** Older activity lines were stored with "3 Nov 2026" (or "3 Sept 2026") in the words. */
export const padDatesIn = (text: string): string =>
  text.replace(/\b(\d{1,2}) (Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec) (\d{4})\b/g, (_all, d: string, m: string, y: string) => `${d.padStart(2, "0")} ${m.slice(0, 3)} ${y}`);
