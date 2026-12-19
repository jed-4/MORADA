import { addDays, addMonths, eachDayOfInterval, endOfMonth, endOfWeek, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import { dayKey } from "@shared/auDate";

export type TaskCalendarMode = "month" | "week" | "day";

/** The tasks calendar always reads MON–SUN. */
const WEEK = { weekStartsOn: 1 } as const;

/** The days on screen, first to last. */
export function calendarDays(date: Date, mode: TaskCalendarMode): Date[] {
  if (mode === "day") return [startOfDay(date)];
  const start = startOfWeek(mode === "month" ? startOfMonth(date) : date, WEEK);
  const end = endOfWeek(mode === "month" ? endOfMonth(date) : date, WEEK);
  return eachDayOfInterval({ start, end });
}

export function stepCalendar(date: Date, mode: TaskCalendarMode, by: 1 | -1): Date {
  return mode === "month" ? addMonths(startOfMonth(date), by) : addDays(date, mode === "week" ? 7 * by : by);
}

/**
 * Tasks by day, and the ones with no due date on their own. An undated task is
 * never put on today: it goes to the Unscheduled tray.
 */
export function splitByDueDay<T extends { dueDate?: Date | string | null }>(tasks: T[]): { byDay: Map<string, T[]>; undated: T[] } {
  const byDay = new Map<string, T[]>();
  const undated: T[] = [];
  for (const task of tasks) {
    const key = dayKey(task.dueDate);
    if (!key) { undated.push(task); continue; }
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(task);
  }
  return { byDay, undated };
}

const minutes = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
};
const clock = (total: number) => `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;

/** Moving a timed task to another hour keeps how long it runs. */
export function movedTimes(startTime: string | null | undefined, endTime: string | null | undefined, hour: number): { startTime: string; endTime?: string } {
  const start = hour * 60 + (startTime ? minutes(startTime) % 60 : 0);
  if (!startTime || !endTime) return { startTime: clock(start) };
  const length = Math.max(0, minutes(endTime) - minutes(startTime));
  return { startTime: clock(start), endTime: clock(Math.min(start + length, 23 * 60 + 59)) };
}
