/**
 * Saving a schedule move. What moves, and to where, is worked out by the shared
 * engine the browser previews with (shared/scheduleEngine.ts); this loads what
 * it needs in one go and writes the answer in one statement.
 */
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "../db";
import {
  fieldCategories, fieldOptions, nonWorkingDays, scheduleItems, schedules,
  type Schedule, type ScheduleItem,
} from "@shared/schema";
import type { MoveContext, MovedItem } from "@shared/scheduleEngine";
import { isItemDone, type StatusOption } from "@shared/scheduleStatus";
import { syncInvoicesForItemsQuietly } from "./invoiceScheduleSync";

export async function scheduleStatusOptions(companyId: string): Promise<StatusOption[]> {
  return db.select({ key: fieldOptions.key, name: fieldOptions.name, isCompleted: fieldOptions.isCompleted })
    .from(fieldOptions)
    .innerJoin(fieldCategories, eq(fieldOptions.categoryId, fieldCategories.id))
    .where(and(eq(fieldCategories.companyId, companyId), eq(fieldCategories.key, "schedule_item.status")));
}

export interface ScheduleMoves extends MoveContext {
  items: ScheduleItem[];
  schedule: Schedule | undefined;
}

/** `companyId` is the signed-in person's; the caller has already checked the schedule is theirs. */
export async function loadScheduleMoves(scheduleId: string, companyId: string): Promise<ScheduleMoves> {
  const [[schedule], items, holidays, statuses] = await Promise.all([
    db.select().from(schedules).where(eq(schedules.id, scheduleId)).limit(1),
    db.select().from(scheduleItems).where(eq(scheduleItems.scheduleId, scheduleId)),
    db.select({ date: nonWorkingDays.date }).from(nonWorkingDays)
      .where(and(eq(nonWorkingDays.companyId, companyId), or(isNull(nonWorkingDays.scheduleId), eq(nonWorkingDays.scheduleId, scheduleId)))),
    scheduleStatusOptions(companyId),
  ]);
  return {
    items,
    schedule,
    calendar: {
      includeSaturday: schedule?.includeSaturday,
      includeSunday: schedule?.includeSunday,
      // A template has no project, and its dates are only offsets: no real holidays apply.
      holidays: schedule?.projectId ? holidays.map((h) => h.date) : [],
    },
    isDone: (item) => isItemDone(item, statuses),
  };
}

/** Writes every moved item in one statement and hands the rows back. */
export async function saveMoves(moved: readonly MovedItem[]): Promise<ScheduleItem[]> {
  if (!moved.length) return [];
  const pick = (of: (m: MovedItem) => string) =>
    sql`case ${scheduleItems.id} ${sql.join(moved.map((m) => sql`when ${m.id} then ${of(m)}::timestamp`), sql` `)} end`;
  const rows = await db.update(scheduleItems)
    .set({ startDate: pick((m) => m.startDate), endDate: pick((m) => m.endDate), updatedAt: new Date() })
    .where(inArray(scheduleItems.id, moved.map((m) => m.id)))
    .returning();
  // Draft claims linked to these follow their dates.
  syncInvoicesForItemsQuietly(rows.map((r) => r.id));
  return rows;
}
