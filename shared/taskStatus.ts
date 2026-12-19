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
  id?: string | null;
  name?: string | null;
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

/** "In Progress", "in-progress" and "in_progress" are one spelling. */
const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Keys older screens, phones and integrations wrote whatever the company's own
 * statuses are called. Only ever used to find the company's option that means
 * the same thing; never shown, and never offered as a status.
 */
const DONE_WORDS = ["done", "completed", "complete", "finished", "closed"];
const SAME_MEANING: string[][] = [
  ["todo", "notstarted", "open", "new", "pending"],
  ["inprogress", "started", "doing", "active", "underway"],
  DONE_WORDS,
  ["onhold", "paused", "hold"],
];

const means = (o: TaskStatusOption, words: readonly string[]) => words.includes(plain(o.key)) || words.includes(plain(o.name));

/** Does this option finish a task? Its flag says; with none flagged, its name does. */
const finishes = (o: TaskStatusOption, opts: readonly TaskStatusOption[]) =>
  opts.some((x) => x.isCompleted) ? !!o.isCompleted : means(o, DONE_WORDS);

/** The company's option a stored status means, or null when none does. */
export function matchTaskStatus(
  status: string | null | undefined,
  options?: readonly TaskStatusOption[] | null,
): string | null {
  const opts = active(options);
  if (!status || opts.length === 0) return null;
  const own = opts.find((o) => o.key === status) ?? opts.find((o) => o.id && o.id === status);
  if (own) return own.key;
  const word = plain(status);
  if (!word) return null;
  const same = opts.find((o) => plain(o.key) === word) ?? opts.find((o) => plain(o.name) === word);
  if (same) return same.key;
  const words = SAME_MEANING.find((group) => group.includes(word));
  if (words === DONE_WORDS) {
    const finished = opts.filter((o) => finishes(o, opts));
    // No status of theirs finishes a task: "done" is still done, not reopened.
    return (finished.find((o) => means(o, DONE_WORDS)) ?? finished[0])?.key ?? status;
  }
  return (words && opts.find((o) => means(o, words))?.key) ?? null;
}

/**
 * Which of the company's own statuses (Field Settings → Task Status) a stored
 * status belongs under. Lists, boards, filters and pickers all ask this, so a
 * task can never bring a status of its own to the screen:
 *
 *   its own key or id → the same words spelled another way → an option meaning
 *   the same ("todo" → "Not started") → the company's first open status.
 *
 * Reading only: nothing is written back until someone changes the task.
 */
export function companyTaskStatus(
  status: string | null | undefined,
  options?: readonly TaskStatusOption[] | null,
): string {
  if (active(options).length === 0) return status ?? "";
  return matchTaskStatus(status, options) ?? openTaskStatus(options);
}

/** Every spelling that isn't an option's own key, and the option it belongs
 *  under, so the database can sort and filter the way the screen does. */
export function taskStatusSpellings(options?: readonly TaskStatusOption[] | null): { word: string; key: string }[] {
  const words = new Set([...SAME_MEANING.flat(), ...active(options).flatMap((o) => [plain(o.key), plain(o.name)])]);
  words.delete("");
  return Array.from(words).flatMap((word) => {
    const key = matchTaskStatus(word, options);
    return key ? [{ word, key }] : [];
  });
}

/** Tasks with their status as the company's own. Same array back if none change. */
export function withCompanyStatus<T extends { status?: string | null }>(
  tasks: T[],
  options?: readonly TaskStatusOption[] | null,
): T[] {
  if (active(options).length === 0) return tasks;
  let changed = false;
  const out = tasks.map((task) => {
    const status = companyTaskStatus(task.status, options);
    if (status === task.status) return task;
    changed = true;
    return { ...task, status };
  });
  return changed ? out : tasks;
}

export function isTaskStatusDone(
  status: string | null | undefined,
  options?: readonly TaskStatusOption[] | null,
): boolean {
  if (!status) return false;
  const opts = active(options);
  const key = companyTaskStatus(status, opts);
  const own = opts.find((o) => o.key === key);
  return own ? finishes(own, opts) : LITERAL_DONE.has(status);
}

/** Every stored status that reads as done, for filtering in the database. */
export function doneTaskStatuses(options?: readonly TaskStatusOption[] | null): string[] {
  const keys = new Set([...Array.from(LITERAL_DONE), ...active(options).map((o) => o.key)]);
  return Array.from(keys).filter((k) => isTaskStatusDone(k, options));
}

/** The status a tick writes. */
export function completedTaskStatus(options?: readonly TaskStatusOption[] | null): string {
  const opts = active(options);
  const finished = opts.filter((o) => finishes(o, opts));
  // "Done" wins over e.g. a "Cancelled" that sorts above it.
  return (finished.find((o) => o.key === "done") ?? finished[0])?.key ?? "done";
}

/** The status an un-tick writes. */
export function openTaskStatus(options?: readonly TaskStatusOption[] | null): string {
  const opts = active(options);
  const open = opts.filter((o) => !finishes(o, opts));
  return (open.find((o) => o.isDefault) ?? open[0] ?? opts[0])?.key ?? "todo";
}

/** The status to store: a key older phones still send ("completed", "todo")
 *  becomes the company's own. One of theirs passes through. */
export function normaliseTaskStatus(status: string, options?: readonly TaskStatusOption[] | null): string {
  return companyTaskStatus(status, options) || status;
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
