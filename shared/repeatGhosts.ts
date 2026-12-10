/**
 * Which repeating templates a person gets, and on which days. Used by the
 * calendar's faded "coming up" boxes and the Default Diary, so both agree with
 * the daily job (server/utils/recurringTasks.ts resolveTemplateAssignees).
 */

export interface GhostTemplate {
  id: string;
  isActive?: boolean | null;
  isRecurringTemplate?: boolean | null;
  assigneeType?: string | null;
  assigneeUserId?: string | null;
  assigneeUserIds?: string[] | null;
  defaultRoleId?: string | null;
  recurringAssigneeId?: string | null;
  recurringDays?: number[] | null;
  frequency?: string | null;
  dueDayOfMonth?: number | null;
  repeatMode?: string | null;
}

/** Whether this template's repeats go to this person. */
export function templateGoesTo(t: GhostTemplate, user: { id: string; roleId?: string | null }): boolean {
  if (t.assigneeType === "user") {
    const named = t.assigneeUserIds?.length ? t.assigneeUserIds : t.assigneeUserId ? [t.assigneeUserId] : [];
    return named.includes(user.id);
  }
  if (t.defaultRoleId) return !!user.roleId && user.roleId === t.defaultRoleId;
  return !!t.recurringAssigneeId && t.recurringAssigneeId === user.id;
}

/**
 * Whether a scheduled repeat lands on this day. "After it's done" repeats have
 * no fixed days, so they're never drawn ahead.
 */
export function templateOnDay(t: GhostTemplate, date: Date): boolean {
  if (!t.isActive || !t.isRecurringTemplate || t.repeatMode === "after_done") return false;
  if (t.frequency === "monthly") {
    const d = Number(t.dueDayOfMonth);
    if (!Number.isInteger(d) || d < 1) return false;
    const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return date.getDate() === Math.min(d, last);
  }
  return (t.recurringDays ?? []).includes(date.getDay());
}
