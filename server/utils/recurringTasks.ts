import { addDays, addMonths, getDaysInMonth, startOfWeek, format, addWeeks, isWithinInterval } from "date-fns";

export interface RecurringScheduleItem {
  dayOfWeek: number; // 0=Sunday, 1=Monday, ..., 6=Saturday
  startTime: string; // "HH:MM" format
  duration: number; // minutes
}

export interface RecurringTaskTemplate {
  id: string;
  title: string;
  content?: string;
  // task_templates has no content column: what a generated To-Do says comes
  // from the template's description. Reading only `content` gave every
  // repeating task an empty body.
  description?: string | null;
  priority?: string;
  defaultRoleId?: string; // Role to assign (will be resolved to users)
  defaultAssigneeId?: string; // DEPRECATED: use defaultRoleId instead
  assigneeType?: string; // "role" | "user" - determines how to assign
  assigneeUserId?: string; // Specific user assignment when assigneeType === "user"
  tagIds?: string[];
  category?: string;
  checklist?: Array<{ text: string; completed: boolean }>;
  recurringDays?: number[]; // Days to generate tasks (0=Sunday, ..., 6=Saturday)
  recurringSchedule?: RecurringScheduleItem[]; // Day-specific times (overrides recurringStartTime/Duration)
  recurringStartTime?: string; // DEPRECATED: "HH:MM" format
  recurringDuration?: number; // DEPRECATED: minutes
  dueTime?: string; // "HH:MM" format - primary time field for operational tasks
  estimatedDuration?: number; // minutes - for calculating end time
  frequency?: string | null; // "daily" | "weekly" | "monthly" | "once"
  dueDayOfMonth?: number | null; // monthly: 1-31; past the month's end = its last day
}

/**
 * A monthly template's day of the month, or null if it isn't monthly.
 *
 * Monthly used to generate NOTHING: the editor saved recurringDays [] for it and
 * the generator only knew days of the week, so a monthly template sat there
 * creating no tasks while looking set up.
 */
export function monthlyDay(template: RecurringTaskTemplate): number | null {
  if (template.frequency !== "monthly") return null;
  const d = Number(template.dueDayOfMonth);
  return Number.isInteger(d) && d >= 1 && d <= 31 ? d : null;
}

/** The date a monthly day falls on in `date`'s month — 31 in February is the 28th/29th. */
function monthlyDateIn(date: Date, day: number): number {
  return Math.min(day, getDaysInMonth(date));
}

/** Whether the template has a task on this calendar day. */
export function isScheduledOn(template: RecurringTaskTemplate, date: Date): boolean {
  const dom = monthlyDay(template);
  if (dom !== null) return date.getDate() === monthlyDateIn(date, dom);
  return !!template.recurringDays && template.recurringDays.includes(date.getDay());
}

export interface GeneratedTaskInstance {
  templateId: string;
  title: string;
  content?: string;
  priority?: string;
  assigneeId?: string;
  tagIds?: string[];
  category?: string;
  checklist?: Array<{ text: string; completed: boolean }>;
  dueDate: Date;
  startTime?: string;
  endTime?: string;
}

/**
 * Calculate the end time for a task given start time and duration
 */
function calculateEndTime(startTime: string, durationMinutes: number): string {
  const [hours, minutes] = startTime.split(':').map(Number);
  const totalMinutes = hours * 60 + minutes + durationMinutes;
  const endHours = Math.floor(totalMinutes / 60) % 24;
  const endMinutes = totalMinutes % 60;
  return `${String(endHours).padStart(2, '0')}:${String(endMinutes).padStart(2, '0')}`;
}

/**
 * Generate task instances for a recurring template for CURRENT + NEXT WEEK (14 days)
 * This ensures users always have visibility into the next 1-2 weeks of scheduled tasks
 * 
 * NOTE: This function generates ALL possible instances for the schedule.
 * Duplicate detection should be handled by the caller (generateRecurringTasks in storage.ts)
 * because this function doesn't know about per-user role-based assignments.
 * 
 * @param template Task template with recurring schedule
 * @returns Array of task instances to create (caller handles duplicate filtering)
 */
export function generateRecurringTaskInstances(
  template: RecurringTaskTemplate,
  /** Injectable for tests. */
  now: Date = new Date(),
  /** Just this many days from today. Leave out for the old two-week window. */
  days?: number,
): GeneratedTaskInstance[] {
  const instances: GeneratedTaskInstance[] = [];

  // Validate template has recurring schedule
  if (monthlyDay(template) === null && (!template.recurringDays || template.recurringDays.length === 0)) {
    return instances;
  }

  const today = new Date(now);
  today.setHours(0, 0, 0, 0); // Start of today

  // Generate for current week + next week (14 days total)
  // Start from Monday of current week, end on Sunday of next week
  const weekStart = startOfWeek(today, { weekStartsOn: 1 }); // Monday of current week
  const endDate = days ? addDays(today, days - 1) : addDays(weekStart, 13); // Sunday of next week (14 days total)

  // Iterate through each day in the 2-week window starting from today
  for (let currentDate = new Date(today); currentDate <= endDate; currentDate = addDays(currentDate, 1)) {
    // Get day of week (0=Sunday, 6=Saturday - JavaScript standard)
    const dayOfWeek = currentDate.getDay();

    // Check if template is scheduled for this day
    if (isScheduledOn(template, currentDate)) {
      // Determine assignee - prefer assigneeUserId when assigneeType is "user", otherwise use legacy defaultAssigneeId
      const effectiveAssigneeId = template.assigneeType === 'user' && template.assigneeUserId 
        ? template.assigneeUserId 
        : template.defaultAssigneeId;
      
      // Create task instance
      const instance: GeneratedTaskInstance = {
        templateId: template.id,
        title: template.title,
        content: template.content ?? template.description ?? undefined,
        priority: template.priority,
        assigneeId: effectiveAssigneeId,
        tagIds: template.tagIds,
        // notes.category is NOT NULL. A template saved without one (the
        // editor always sends "", the API need not) failed the insert, and
        // the daily run is per company, so one such template stopped every
        // recurring task that company had from being generated.
        category: template.category ?? "",
        dueDate: new Date(currentDate),
      };

      // Copy checklist from template (reset all to uncompleted)
      if (template.checklist && template.checklist.length > 0) {
        instance.checklist = template.checklist.map(item => ({
          text: item.text,
          completed: false
        }));
      }

      // Add start and end times - prefer recurringSchedule, then dueTime, fallback to recurringStartTime
      // Use loose equality (==) to handle potential type mismatches from JSON parsing
      const scheduleForDay = template.recurringSchedule?.find(s => Number(s.dayOfWeek) === dayOfWeek);
      if (scheduleForDay) {
        instance.startTime = scheduleForDay.startTime;
        if (scheduleForDay.duration > 0) {
          instance.endTime = calculateEndTime(scheduleForDay.startTime, scheduleForDay.duration);
        }
      } else if (template.dueTime) {
        // Use dueTime as the start time for operational tasks
        instance.startTime = template.dueTime;
        if (template.estimatedDuration && template.estimatedDuration > 0) {
          instance.endTime = calculateEndTime(template.dueTime, template.estimatedDuration);
        }
      } else if (template.recurringStartTime) {
        // Fallback to legacy single time for all days
        instance.startTime = template.recurringStartTime;
        if (template.recurringDuration && template.recurringDuration > 0) {
          instance.endTime = calculateEndTime(template.recurringStartTime, template.recurringDuration);
        }
      }

      instances.push(instance);
    }
  }

  return instances;
}

/**
 * Create a unique key for a recurring task instance (template + date)
 * Used to track which tasks have already been generated
 * Normalizes both Date objects and ISO timestamp strings to YYYY-MM-DD format
 */
export function getRecurringTaskKey(templateId: string, dueDate: Date | string | null | undefined): string {
  // Handle null/undefined dates gracefully
  if (!dueDate) {
    console.warn(`[getRecurringTaskKey] Missing dueDate for template ${templateId}, using fallback`);
    return `${templateId}:no-date`;
  }
  
  try {
    let parsedDate: Date;
    
    // Handle Date objects that might already be Invalid Date
    if (dueDate instanceof Date) {
      if (isNaN(dueDate.getTime())) {
        // Silent skip for already-invalid Date objects (common from DB type mismatches)
        return `${templateId}:invalid-date`;
      }
      parsedDate = dueDate;
    } else if (typeof dueDate === 'string') {
      // Handle string dates - could be ISO format, date-only, etc.
      parsedDate = new Date(dueDate);
      if (isNaN(parsedDate.getTime())) {
        // Try parsing as date-only format (YYYY-MM-DD) 
        const dateOnlyMatch = dueDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (dateOnlyMatch) {
          parsedDate = new Date(parseInt(dateOnlyMatch[1]), parseInt(dateOnlyMatch[2]) - 1, parseInt(dateOnlyMatch[3]));
        }
        if (isNaN(parsedDate.getTime())) {
          console.warn(`[getRecurringTaskKey] Cannot parse date string "${dueDate}" for template ${templateId}`);
          return `${templateId}:invalid-date`;
        }
      }
    } else {
      // Unknown type
      console.warn(`[getRecurringTaskKey] Unknown date type for template ${templateId}`);
      return `${templateId}:invalid-date`;
    }
    
    const dateStr = format(parsedDate, 'yyyy-MM-dd');
    return `${templateId}:${dateStr}`;
  } catch (error) {
    console.error(`[getRecurringTaskKey] Error formatting date for template ${templateId}:`, error);
    return `${templateId}:error`;
  }
}

/**
 * Calculate the next week's date for a given due date (Asana-style recurring)
 * When a task is completed, create the same-day-next-week task
 * @param dueDate The current task's due date
 * @returns The date for the next occurrence (7 days later)
 */
export function getNextWeekDate(dueDate: Date | string): Date {
  const date = typeof dueDate === 'string' ? new Date(dueDate) : dueDate;
  return addDays(date, 7);
}

/**
 * Generate a single task instance for the next occurrence of a recurring template
 * Used when completing a task to create the next week's task (Asana-style)
 * @param template Task template with recurring schedule
 * @param completedTaskDueDate The due date of the task being completed
 * @returns A single task instance for next week, or null if not applicable
 */
export function generateNextRecurringInstance(
  template: RecurringTaskTemplate,
  completedTaskDueDate: Date | string
): GeneratedTaskInstance | null {
  const dueDate = typeof completedTaskDueDate === 'string'
    ? new Date(completedTaskDueDate)
    : completedTaskDueDate;
  const dayOfWeek = dueDate.getDay();
  const dom = monthlyDay(template);

  let nextDueDate: Date;
  if (dom !== null) {
    // Monthly: the same day next month, clamped to that month's length.
    const next = addMonths(new Date(dueDate.getFullYear(), dueDate.getMonth(), 1), 1);
    next.setDate(monthlyDateIn(next, dom));
    next.setHours(dueDate.getHours(), dueDate.getMinutes(), dueDate.getSeconds(), dueDate.getMilliseconds());
    nextDueDate = next;
  } else {
    // Validate template has recurring schedule
    if (!template.recurringDays || template.recurringDays.length === 0) {
      return null;
    }
    // Verify this day is still in the template's recurring days
    if (!template.recurringDays.includes(dayOfWeek)) {
      return null;
    }
    // Calculate next week's date
    nextDueDate = getNextWeekDate(dueDate);
  }
  
  // Determine assignee
  const effectiveAssigneeId = template.assigneeType === 'user' && template.assigneeUserId 
    ? template.assigneeUserId 
    : template.defaultAssigneeId;

  // Create task instance
  const instance: GeneratedTaskInstance = {
    templateId: template.id,
    title: template.title,
    content: template.content ?? template.description ?? undefined,
    priority: template.priority,
    assigneeId: effectiveAssigneeId,
    tagIds: template.tagIds,
    category: template.category ?? "",
    dueDate: nextDueDate,
  };

  // Copy checklist from template (reset all to uncompleted)
  if (template.checklist && template.checklist.length > 0) {
    instance.checklist = template.checklist.map(item => ({
      text: item.text,
      completed: false
    }));
  }

  // Add start and end times from schedule
  const scheduleForDay = template.recurringSchedule?.find(s => Number(s.dayOfWeek) === dayOfWeek);
  if (scheduleForDay) {
    instance.startTime = scheduleForDay.startTime;
    if (scheduleForDay.duration > 0) {
      instance.endTime = calculateEndTime(scheduleForDay.startTime, scheduleForDay.duration);
    }
  } else if (template.dueTime) {
    // Use dueTime as the start time for operational tasks
    instance.startTime = template.dueTime;
    if (template.estimatedDuration && template.estimatedDuration > 0) {
      instance.endTime = calculateEndTime(template.dueTime, template.estimatedDuration);
    }
  } else if (template.recurringStartTime) {
    instance.startTime = template.recurringStartTime;
    if (template.recurringDuration && template.recurringDuration > 0) {
      instance.endTime = calculateEndTime(template.recurringStartTime, template.recurringDuration);
    }
  }

  return instance;
}

/**
 * Fields that should be synced from template to generated tasks
 */
export interface TemplateSyncFields {
  title?: string;
  content?: string;
  priority?: string;
  assigneeId?: string;
  assigneeName?: string;
  checklist?: Array<{ id?: string; text: string; completed: boolean }>;
  startTime?: string;
  endTime?: string;
}

/**
 * Generate sync fields from a template for updating existing tasks
 * Only syncs fields that make sense to update on generated tasks
 * Does NOT sync: dueDate (that's based on schedule), status (user can change that)
 */
export function getTemplateSyncFields(
  template: RecurringTaskTemplate,
  dayOfWeek?: number
): TemplateSyncFields {
  // Determine assignee
  const effectiveAssigneeId = template.assigneeType === 'user' && template.assigneeUserId 
    ? template.assigneeUserId 
    : template.defaultAssigneeId;

  const syncFields: TemplateSyncFields = {
    title: template.title,
    content: template.content ?? template.description ?? undefined,
    priority: template.priority,
    assigneeId: effectiveAssigneeId,
  };

  // Sync checklist but preserve completed status if possible
  if (template.checklist && template.checklist.length > 0) {
    syncFields.checklist = template.checklist.map((item, index) => ({
      id: `item-${index}`,
      text: item.text,
      completed: false, // Will be merged with existing completed state in storage
    }));
  }

  // Sync time if dayOfWeek provided
  if (dayOfWeek !== undefined) {
    const scheduleForDay = template.recurringSchedule?.find(s => Number(s.dayOfWeek) === dayOfWeek);
    if (scheduleForDay) {
      syncFields.startTime = scheduleForDay.startTime;
      if (scheduleForDay.duration > 0) {
        syncFields.endTime = calculateEndTime(scheduleForDay.startTime, scheduleForDay.duration);
      }
    } else if (template.dueTime) {
      // Use dueTime as the start time for operational tasks
      syncFields.startTime = template.dueTime;
      if (template.estimatedDuration && template.estimatedDuration > 0) {
        syncFields.endTime = calculateEndTime(template.dueTime, template.estimatedDuration);
      }
    } else if (template.recurringStartTime) {
      syncFields.startTime = template.recurringStartTime;
      if (template.recurringDuration && template.recurringDuration > 0) {
        syncFields.endTime = calculateEndTime(template.recurringStartTime, template.recurringDuration);
      }
    }
  }

  return syncFields;
}

/** Marks a task as the next in line from another; referenceId is that task. */
export const RECURRING_FROM_REFERENCE = "recurring_from";

const day = (d: Date | string) => format(new Date(d), "yyyy-MM-dd");

/** The date the next instance of a repeating task falls on, or null if it ends. */
export function nextStandardDueDate(task: any): Date | null {
  if (!task.isRecurring || !task.recurringType || !task.dueDate) return null;
  const due = new Date(task.dueDate);
  let next: Date;

  switch (task.recurringType) {
    case "daily":
      next = addDays(due, 1);
      while (
        (next.getDay() === 6 && !task.includeSaturday) ||
        (next.getDay() === 0 && !task.includeSunday)
      ) {
        next = addDays(next, 1);
      }
      break;
    case "weekly": {
      const days: number[] = Array.isArray(task.recurringDays) ? task.recurringDays : [];
      next = addDays(due, 7);
      for (let i = 1; i <= 7; i++) {
        const candidate = addDays(due, i);
        if (days.includes(candidate.getDay())) {
          next = candidate;
          break;
        }
      }
      break;
    }
    case "monthly": {
      next = addMonths(due, 1); // 31 Jan → 28 Feb, not 3 Mar
      const anchor = monthlyAnchor(task);
      if (anchor > next.getDate()) next.setDate(Math.min(anchor, getDaysInMonth(next)));
      break;
    }
    default:
      return null;
  }

  // Compared as days: the end date is the last day it may fall on.
  if (task.recurringEndDate && day(next) > day(task.recurringEndDate)) return null;
  return next;
}

/**
 * The day of the month a monthly task belongs on. A task on the 31st sits on
 * the 28th in February and has to find its way back, so the day is carried in
 * recurringDays. It only counts when the due date is a month's last day —
 * otherwise the due date was chosen and is the answer.
 */
function monthlyAnchor(task: any): number {
  const due = new Date(task.dueDate);
  const own = due.getDate();
  if (own !== getDaysInMonth(due)) return own;
  const carried = Number(Array.isArray(task.recurringDays) ? task.recurringDays[0] : NaN);
  return Number.isInteger(carried) && carried > own && carried <= 31 ? carried : own;
}

/** Everything the next instance takes from the one just finished. */
export function nextStandardTask(task: any, dueDate: Date, openStatus: string): Record<string, any> {
  return {
    title: task.title,
    content: task.content || "",
    contentHtml: task.contentHtml ?? undefined,
    author: "System",
    ownerId: task.ownerId ?? undefined,
    ownerName: task.ownerName ?? undefined,
    type: "task",
    priority: task.priority,
    status: openStatus,
    assigneeId: task.assigneeId,
    assigneeName: task.assigneeName,
    assigneeIds: task.assigneeIds ?? [],
    assigneeNames: task.assigneeNames ?? [],
    dueDate,
    startTime: task.startTime,
    endTime: task.endTime,
    tags: task.tags || [],
    labels: task.labels || [],
    category: task.category,
    color: task.color,
    checklist: (Array.isArray(task.checklist) ? task.checklist : []).map((item: any) => ({
      ...item,
      id: crypto.randomUUID(),
      completed: false,
    })),
    isPrivate: !!task.isPrivate,
    projectId: task.projectId,
    companyId: task.companyId,
    isRecurring: true,
    recurringType: task.recurringType,
    recurringDays: task.recurringType === "monthly" ? [monthlyAnchor(task)] : task.recurringDays,
    includeSaturday: task.includeSaturday,
    includeSunday: task.includeSunday,
    recurringStartDate: task.recurringStartDate,
    recurringEndDate: task.recurringEndDate,
    taskContextType: task.taskContextType,
    taskContextId: task.taskContextId,
    scope: task.scope,
    referenceType: RECURRING_FROM_REFERENCE,
    referenceId: task.id,
  };
}

/**
 * Has the next instance of `task` been made already? By the link it carries.
 * It used to be title + date across the whole company, so two people's "Weekly
 * check" counted as one and only the first got its next.
 */
export function alreadyHasNext(task: any, dueDate: Date, others: any[]): boolean {
  return others.some((t) => {
    if (t.referenceType === RECURRING_FROM_REFERENCE) return t.referenceId === task.id;
    // Made before the link existed: the same task for the same person and job.
    return (
      t.author === "System" &&
      !t.referenceType &&
      !!t.dueDate &&
      t.id !== task.id &&
      t.title === task.title &&
      t.recurringType === task.recurringType &&
      day(t.dueDate) === day(dueDate) &&
      (t.projectId ?? null) === (task.projectId ?? null) &&
      (t.assigneeId ?? null) === (task.assigneeId ?? null)
    );
  });
}

// ---------------------------------------------------------------------------
// Day-of repeats
//
// Operational tasks used to be made two weeks ahead, so every person's list
// carried a fortnight of copies and a template edit had to chase them all. Now
// each to-do is made on its own day (just after midnight, company time) and
// the calendar draws the days ahead as faded boxes instead. What happens to
// yesterday's copy if it wasn't done is the template's "If missed" setting:
//  - carry: the open copy moves to today, so there's only ever one;
//  - skip:  an untouched missed copy goes and today's fresh one is made.
// ---------------------------------------------------------------------------

export type IfMissed = "carry" | "skip";

export function ifMissedOf(template: { ifMissed?: string | null }): IfMissed {
  return template.ifMissed === "skip" ? "skip" : "carry";
}

/** The parts of an existing to-do the daily plan looks at. */
export interface ExistingRepeat {
  id: string;
  templateId: string | null;
  assigneeId: string | null;
  /** YYYY-MM-DD of the template slot it was made for. */
  occurrenceKey: string | null;
  done: boolean;
  /** YYYY-MM-DD it was finished (company time), when done and known. */
  doneKey?: string | null;
  /** Nobody has worked on it: no ticks, not moved, not edited since it was made. */
  untouched: boolean;
  /** A one-off a workflow made from the template — not part of the routine. */
  fromWorkflow: boolean;
}

export interface RepeatPlan {
  /** Assignee keys ("unassigned" for none) that need a fresh to-do today. */
  create: string[];
  /** Open missed to-dos to move to today. */
  carry: string[];
  /** Untouched to-dos to delete: missed ones under "skip", and any made for a future day. */
  remove: string[];
}

/**
 * What to do today for one template. Pure, so it's testable without a database.
 * `assigneeKeys` are the people it goes to (or ["unassigned"]); `scheduledToday`
 * says whether today is one of its days.
 */
export function planRepeatsForToday(args: {
  todayKey: string;
  scheduledToday: boolean;
  ifMissed: IfMissed;
  assigneeKeys: string[];
  existing: ExistingRepeat[];
  /** "After it's done" repeats: days between finishing one and the next appearing. */
  afterDoneGapDays?: number | null;
}): RepeatPlan {
  const { todayKey, scheduledToday, ifMissed, assigneeKeys } = args;
  const mine = args.existing.filter((e) => !e.fromWorkflow && e.occurrenceKey);
  const plan: RepeatPlan = { create: [], carry: [], remove: [] };

  // Copies made ahead by the old two-week generator: the calendar shows those
  // days now, so an untouched one goes. Anything someone has worked on stays.
  for (const e of mine) {
    if (e.occurrenceKey! > todayKey && !e.done && e.untouched) plan.remove.push(e.id);
  }
  if (args.afterDoneGapDays) return planAfterDone(args.afterDoneGapDays, todayKey, assigneeKeys, mine, plan);
  if (!scheduledToday) return plan;

  for (const key of assigneeKeys) {
    const theirs = mine.filter((e) => (e.assigneeId || "unassigned") === key);
    if (theirs.some((e) => e.occurrenceKey === todayKey)) continue; // already made today

    const missed = theirs
      .filter((e) => e.occurrenceKey! < todayKey && !e.done)
      .sort((a, b) => (a.occurrenceKey! < b.occurrenceKey! ? 1 : -1)); // newest first

    if (ifMissed === "carry" && missed.length) {
      plan.carry.push(missed[0].id);
      continue;
    }
    if (ifMissed === "skip") {
      for (const e of missed) if (e.untouched) plan.remove.push(e.id);
    }
    plan.create.push(key);
  }
  return plan;
}

/** Days between YYYY-MM-DD keys (b - a). */
function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

/**
 * "After it's done": one open copy per person at a time. When there's none,
 * the next appears once the gap since the last was finished has passed (or
 * straight away if there's never been one). An open one left behind is moved
 * to today — there's no "missed" for a repeat that waits on the last.
 */
function planAfterDone(gap: number, todayKey: string, assigneeKeys: string[], mine: ExistingRepeat[], plan: RepeatPlan): RepeatPlan {
  for (const key of assigneeKeys) {
    const theirs = mine.filter((e) => (e.assigneeId || "unassigned") === key);
    const open = theirs.filter((e) => !e.done).sort((a, b) => (a.occurrenceKey! < b.occurrenceKey! ? 1 : -1));
    if (open.length) {
      if (open[0].occurrenceKey! < todayKey) plan.carry.push(open[0].id);
      continue;
    }
    const lastDone = theirs
      .map((e) => e.doneKey || e.occurrenceKey!)
      .sort()
      .pop();
    if (!lastDone || daysBetween(lastDone, todayKey) >= gap) plan.create.push(key);
  }
  return plan;
}

/** The gap for an "after it's done" template, or null for a scheduled one. */
export function afterDoneGapDays(template: { repeatMode?: string | null; frequency?: string | null; frequencyInterval?: number | null }): number | null {
  if (template.repeatMode !== "after_done") return null;
  const n = Math.max(1, Number(template.frequencyInterval) || 1);
  if (template.frequency === "weekly") return 7 * n;
  if (template.frequency === "monthly") return 30 * n;
  if (template.frequency === "yearly") return 365 * n;
  return n;
}

/**
 * Who a repeating template's to-dos go to: the named people, or everyone with
 * its role. `users` should be the company's active users.
 */
export function resolveTemplateAssignees<U extends { id: string; roleId?: string | null }>(template: any, users: U[]): U[] {
  if (template.assigneeType === "user") {
    // assigneeUserIds is current; assigneeUserId is the old single-person field.
    const named: string[] = Array.isArray(template.assigneeUserIds) && template.assigneeUserIds.length
      ? template.assigneeUserIds
      : template.assigneeUserId ? [template.assigneeUserId] : [];
    return named.map((id) => users.find((u) => u.id === id)).filter(Boolean) as U[];
  }
  if (template.defaultRoleId) return users.filter((u) => u.roleId === template.defaultRoleId);
  if (template.recurringAssigneeId) return users.filter((u) => u.id === template.recurringAssigneeId);
  return [];
}
