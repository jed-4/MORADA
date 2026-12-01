// The phone's copy of shared/taskStatus.ts (the app bundle can't reach outside
// expo-mobile). Keep the two saying the same thing: a task that is done on the
// web has to be done here.
//
// Company status options come from /api/field-categories/by-key/task.status,
// and any of them can be flagged as a completed status in Field Settings.

export interface TaskStatusOption {
  key: string;
  name: string;
  color: string | null;
  sortOrder: number;
  isDefault?: boolean | null;
  isCompleted?: boolean | null;
  isActive?: boolean | null;
}

export interface TaskChecklistItem {
  id?: string;
  text: string;
  completed?: boolean;
  assigneeId?: string;
  assigneeName?: string;
}

/** The seeded key, and two spellings older screens wrote. */
const LITERAL_DONE = new Set(['done', 'completed', 'complete']);

const active = (options: readonly TaskStatusOption[]) => options.filter(o => o.isActive !== false);

/** Whether a task status counts as done under the company's options. */
export function isDoneStatus(status: string | null | undefined, options: readonly TaskStatusOption[]): boolean {
  if (!status) return false;
  const opts = active(options);
  // Nothing flagged (or options not loaded): the seeded key is all there is.
  if (!opts.some(o => o.isCompleted)) return LITERAL_DONE.has(status);
  const own = opts.find(o => o.key === status);
  return own ? !!own.isCompleted : LITERAL_DONE.has(status);
}

/** The status key that marks a task as done. */
export function doneStatusKey(options: readonly TaskStatusOption[]): string {
  const flagged = active(options).filter(o => o.isCompleted);
  // "Done" wins over e.g. a "Cancelled" that sorts above it.
  return (flagged.find(o => o.key === 'done') ?? flagged[0])?.key ?? 'done';
}

/** The status key a new (or reopened) task should get. */
export function defaultStatusKey(options: readonly TaskStatusOption[]): string {
  const open = active(options).filter(o => !isDoneStatus(o.key, options));
  return (open.find(o => o.isDefault) ?? open[0])?.key ?? 'todo';
}

/**
 * The status a checklist change implies, or null for no change. Ticking the
 * last open item completes the task; only UN-ticking an item reopens one.
 */
export function statusAfterChecklistChange(
  previous: readonly TaskChecklistItem[],
  next: readonly TaskChecklistItem[],
  status: string | null | undefined,
  options: readonly TaskStatusOption[],
): string | null {
  const wasTicked = (item: TaskChecklistItem, index: number) => {
    const old = item.id ? previous.find(b => b.id === item.id) : previous[index];
    return old ? !!old.completed : undefined;
  };
  const ticked = next.some((item, i) => item.completed && wasTicked(item, i) === false);
  const unticked = next.some((item, i) => !item.completed && wasTicked(item, i) === true);

  if (isDoneStatus(status, options)) return unticked ? defaultStatusKey(options) : null;
  if (ticked && next.every(item => item.completed)) return doneStatusKey(options);
  return null;
}
