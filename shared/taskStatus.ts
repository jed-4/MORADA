/**
 * The one definition of "done" for tasks.
 *
 * A company's task statuses are its own (Field Settings → Task Status), and any
 * of them can be flagged as a completed status. Screens each had their own rule
 * — the literal "done", "done" or "complete", the FIRST flagged option — so one
 * task could be done on one screen and open on the next. Web, server and mobile
 * should all ask this file.
 */
export interface TaskStatusOption {
  key: string;
  isCompleted?: boolean | null;
  isDefault?: boolean | null;
  isActive?: boolean | null;
}

export interface TaskChecklistItem {
  id?: string;
  text: string;
  completed?: boolean;
  assigneeId?: string;
  assigneeName?: string;
}

/** Statuses that mean done without being looked up: the seeded key, and two
 *  spellings older screens wrote that were never real options. */
const LITERAL_DONE = new Set(["done", "completed", "complete"]);

const active = (options?: readonly TaskStatusOption[] | null) =>
  (options ?? []).filter((o) => o.isActive !== false);

export function isTaskStatusDone(
  status: string | null | undefined,
  options?: readonly TaskStatusOption[] | null,
): boolean {
  if (!status) return false;
  const opts = active(options);
  // Nothing flagged (or options not loaded): the seeded key is all there is.
  if (!opts.some((o) => o.isCompleted)) return LITERAL_DONE.has(status);
  const own = opts.find((o) => o.key === status);
  return own ? !!own.isCompleted : LITERAL_DONE.has(status);
}

/** Every stored status that reads as done, for filtering in the database. */
export function doneTaskStatuses(options?: readonly TaskStatusOption[] | null): string[] {
  const keys = new Set([...Array.from(LITERAL_DONE), ...active(options).map((o) => o.key)]);
  return Array.from(keys).filter((k) => isTaskStatusDone(k, options));
}

/** The status a tick writes. */
export function completedTaskStatus(options?: readonly TaskStatusOption[] | null): string {
  const opts = active(options);
  const flagged = opts.filter((o) => o.isCompleted);
  // "Done" wins over e.g. a "Cancelled" that sorts above it.
  return (flagged.find((o) => o.key === "done") ?? flagged[0])?.key ?? "done";
}

/** The status an un-tick writes. */
export function openTaskStatus(options?: readonly TaskStatusOption[] | null): string {
  const open = active(options).filter((o) => !isTaskStatusDone(o.key, options));
  return (open.find((o) => o.isDefault) ?? open[0])?.key ?? "todo";
}

/** Turns "completed"/"complete" (which phones in the field still send) into the
 *  company's real completed status. Anything else passes through. */
export function normaliseTaskStatus(status: string, options?: readonly TaskStatusOption[] | null): string {
  if (status !== "completed" && status !== "complete") return status;
  if (active(options).some((o) => o.key === status)) return status;
  return completedTaskStatus(options);
}

/**
 * The status a checklist change implies, or null for no change.
 *
 * - Ticking the last open item completes the task.
 * - UN-ticking an item reopens a done task. Ticking one, adding, removing or
 *   rewording an item never does: a task marked done with items left open must
 *   not spring back open because someone ticked one more of them.
 */
export function statusAfterChecklistChange(
  previous: readonly TaskChecklistItem[] | null | undefined,
  next: readonly TaskChecklistItem[] | null | undefined,
  status: string | null | undefined,
  options?: readonly TaskStatusOption[] | null,
): string | null {
  const before = previous ?? [];
  const after = next ?? [];
  const wasTicked = (item: TaskChecklistItem, index: number) => {
    const old = item.id ? before.find((b) => b.id === item.id) : before[index];
    return old ? !!old.completed : undefined;
  };
  const ticked = after.some((item, i) => item.completed && wasTicked(item, i) === false);
  const unticked = after.some((item, i) => !item.completed && wasTicked(item, i) === true);
  const done = isTaskStatusDone(status, options);

  if (done) return unticked ? openTaskStatus(options) : null;
  if (ticked && after.every((item) => item.completed)) return completedTaskStatus(options);
  return null;
}
