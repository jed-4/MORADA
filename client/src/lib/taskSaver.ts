import { useSyncExternalStore } from "react";
import type { Query } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { dropTick } from "@/lib/taskTickHold";
import type { Task } from "@shared/schema";
import {
  completedTaskStatus,
  isTaskStatusDone,
  openTaskStatus,
  statusAfterChecklistChange,
  type TaskChecklistItem,
  type TaskStatusOption,
} from "@shared/taskStatus";

type StatusOptions = readonly TaskStatusOption[] | null | undefined;

/**
 * The one way a task edit reaches the server.
 *
 * Every screen used to PATCH on its own, and they trod on each other:
 *  - two quick edits raced, so whichever PATCH landed last won;
 *  - an edit's refetch landed under the next edit and flicked it back;
 *  - optimistic writes to every ["/api/tasks", …] cache assumed lists, and threw
 *    on the single task a dialog had cached — so the PATCH was never sent.
 *
 * Here, edits to a task are applied to every cache at once and sent one request
 * at a time; edits made while one is in flight are merged into the next. The
 * queue lives outside React, so closing a dialog doesn't lose a save.
 */
export type TaskPatch = Partial<Record<keyof Task, unknown>> & Record<string, unknown>;

const TASKS = "/api/tasks";

interface Entry {
  inFlight: boolean;
  pending: TaskPatch | null;
  /** What the screen shows for `pending`, where that differs from what's sent. */
  pendingShown: TaskPatch | null;
  waiting: { resolve: (t: any) => void; reject: (e: unknown) => void }[];
  /** Each cache's copy of the task before the first unsent edit. */
  before: Map<string, { key: readonly unknown[]; task: any }>;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

const taskQueries = (): Query[] => queryClient.getQueryCache().findAll({ queryKey: [TASKS] });

/**
 * Apply `fn` to every list of tasks inside a cached answer: a plain array, one
 * page ({ items }) or an infinite list ({ pages: [{ items }] }). Anything
 * without a list, or left unchanged, comes back as the same object.
 */
export function mapCachedLists(data: any, fn: (tasks: any[]) => any[]): any {
  if (Array.isArray(data)) return fn(data);
  if (Array.isArray(data?.items)) {
    const items = fn(data.items);
    return items === data.items ? data : { ...data, items };
  }
  if (Array.isArray(data?.pages)) {
    const pages = data.pages.map((page: any) => mapCachedLists(page, fn));
    return pages.every((page: any, i: number) => page === data.pages[i]) ? data : { ...data, pages };
  }
  return data;
}

/** Rewrite one task wherever it is cached: in lists, and as a dialog's own copy. */
function mapTask(taskId: string, fn: (task: any, key: readonly unknown[]) => any) {
  for (const query of taskQueries()) {
    queryClient.setQueryData<unknown>(query.queryKey, (old: unknown) => {
      if (old && (old as any).id === taskId) return fn(old, query.queryKey);
      return mapCachedLists(old, (tasks) =>
        tasks.some((t) => t?.id === taskId)
          ? tasks.map((t) => (t?.id === taskId ? fn(t, query.queryKey) : t))
          : tasks);
    });
  }
}

/** Optimistically change whole task LISTS (bulk actions, deletes). Returns an undo. */
export async function updateTaskLists(fn: (tasks: Task[]) => Task[]): Promise<() => void> {
  await queryClient.cancelQueries({ queryKey: [TASKS] });
  const before = taskQueries().map((q) => [q.queryKey, q.state.data] as const);
  for (const [key, data] of before) {
    // A single task, its comments and its activity are cached under the same
    // prefix; none of those is a list of tasks.
    if (key[2] === "comments" || key[2] === "activity") continue;
    queryClient.setQueryData<unknown>(key, mapCachedLists(data, fn));
  }
  return () => before.forEach(([key, data]) => queryClient.setQueryData<unknown>(key, data));
}

export function invalidateTasks() {
  return queryClient.invalidateQueries({ queryKey: [TASKS] });
}

async function run(taskId: string, entry: Entry) {
  entry.inFlight = true;
  // Let a burst of synchronous edits become one request.
  await Promise.resolve();
  while (entry.pending) {
    const patch = entry.pending;
    const waiting = entry.waiting;
    entry.pending = null;
    entry.pendingShown = null;
    entry.waiting = [];
    try {
      const saved = await apiRequest(`${TASKS}/${taskId}`, "PATCH", patch, undefined, { keepalive: typeof document !== "undefined" && document.visibilityState === "hidden" });
      // Server truth, with anything typed since laid back over the top.
      const newer = entry.pendingShown as TaskPatch | null;
      entry.before.clear();
      mapTask(taskId, (t, key) => {
        const stored = { ...t, ...saved };
        if (!newer) return stored;
        // What the next save falls back to if it fails.
        entry.before.set(JSON.stringify(key), { key, task: stored });
        return { ...stored, ...newer };
      });
      waiting.forEach((w) => w.resolve(saved));
    } catch (error) {
      // Put every copy back as it was, and drop edits stacked on the failed one.
      const { before } = entry;
      mapTask(taskId, (t, key) => before.get(JSON.stringify(key))?.task ?? t);
      entry.pending = null;
      entry.pendingShown = null;
      const stacked = entry.waiting;
      entry.waiting = [];
      entry.before.clear();
      [...waiting, ...stacked].forEach((w) => w.reject(error));
    }
  }
  entries.delete(taskId);
  notify();
  void invalidateTasks();
}

/** Folds a later edit into one still waiting to be sent. */
function mergePatch(earlier: TaskPatch | null, later: TaskPatch, laterShown: TaskPatch): TaskPatch {
  if (!earlier) return later;
  const merged: TaskPatch = { ...earlier, ...later };
  // The server compares against where this person STARTED.
  if (earlier.checklistBase && later.checklistBase) merged.checklistBase = earlier.checklistBase;
  // Whichever said something about the status last is the one that counts.
  if ("status" in later) delete merged.reopen;
  else if (later.reopen) delete merged.status;
  else if ("status" in laterShown) {
    // A checklist change that implies a status: the server works it out.
    delete merged.status;
    delete merged.reopen;
  }
  return merged;
}

/**
 * @param shown What the screen should show meanwhile, when that isn't simply
 *   `patch` — `reopen`, for one, is an instruction rather than a field.
 */
export function saveTask(taskId: string, patch: TaskPatch, shown: TaskPatch = patch): Promise<Task> {
  // Its status is being set here: a tick still waiting in a list has been overtaken.
  if ("status" in shown) dropTick(taskId);
  let entry = entries.get(taskId);
  if (!entry) {
    entry = { inFlight: false, pending: null, pendingShown: null, waiting: [], before: new Map() };
    entries.set(taskId, entry);
  }
  const e = entry;

  // A refetch already on its way would land on top of this edit.
  void queryClient.cancelQueries({ queryKey: [TASKS] });
  mapTask(taskId, (t, key) => {
    const id = JSON.stringify(key);
    if (!e.before.has(id)) e.before.set(id, { key, task: t });
    return { ...t, ...shown };
  });

  const promise = new Promise<Task>((resolve, reject) => {
    e.pending = mergePatch(e.pending, patch, shown);
    e.pendingShown = { ...(e.pendingShown ?? {}), ...shown };
    e.waiting.push({ resolve, reject });
  });
  if (!e.inFlight) void run(taskId, e);
  notify();
  return promise;
}

/** Statuses tasks were ticked off from, to show straight away on an un-tick. */
const openBefore = new Map<string, string>();

const cachedStatus = (taskId: string): string | undefined => {
  for (const query of taskQueries()) {
    const data: any = query.state.data;
    let status: string | undefined = data?.id === taskId ? data.status : undefined;
    mapCachedLists(data, (tasks) => {
      status ??= tasks.find((t) => t?.id === taskId)?.status;
      return tasks;
    });
    if (status) return status;
  }
  return undefined;
};

/** Note the status a task is about to be completed from. */
export function rememberOpenStatus(taskId: string, status: string | null | undefined, options: StatusOptions) {
  if (status && !isTaskStatusDone(status, options)) openBefore.set(taskId, status);
}

/** What an un-ticked task will most likely go back to. The server decides. */
export const likelyOpenStatus = (taskId: string, options: StatusOptions) =>
  openBefore.get(taskId) ?? openTaskStatus(options);

/** Tick a task off, or put it back to how it was before it was. */
export function setTaskDone(taskId: string, done: boolean, options: StatusOptions): Promise<Task> {
  if (done) {
    rememberOpenStatus(taskId, cachedStatus(taskId), options);
    return saveTask(taskId, { status: completedTaskStatus(options) });
  }
  return saveTask(taskId, { reopen: true }, { status: likelyOpenStatus(taskId, options) });
}

/** A checklist edit: sent as a change, so it adds to anyone else's. */
export function saveChecklist(
  taskId: string,
  previous: TaskChecklistItem[],
  next: TaskChecklistItem[],
  status: string | null | undefined,
  options: StatusOptions,
): { saved: Promise<Task>; status: string | null } {
  const implied = statusAfterChecklistChange(previous, next, status, options);
  let shownStatus = implied;
  if (implied && isTaskStatusDone(implied, options)) rememberOpenStatus(taskId, status, options);
  else if (implied) shownStatus = likelyOpenStatus(taskId, options);
  const saved = saveTask(
    taskId,
    { checklist: next, checklistBase: previous },
    shownStatus ? { checklist: next, status: shownStatus } : { checklist: next },
  );
  return { saved, status: shownStatus };
}

export const isTaskSaving = (taskId: string | undefined) => !!taskId && entries.has(taskId);

export function useTaskSaving(taskId: string | undefined): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => isTaskSaving(taskId),
  );
}
