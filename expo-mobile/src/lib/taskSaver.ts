import { useEffect, useRef } from 'react';
import { apiRequest } from '../services/api';
import {
  defaultStatusKey,
  doneStatusKey,
  isDoneStatus,
  statusAfterChecklistChange,
  type TaskChecklistItem,
  type TaskStatusOption,
} from './taskStatus';

/**
 * The one way an edit to a task leaves the phone.
 *
 * Every screen used to PATCH on its own: quick taps raced or were dropped, a
 * reload landed on top of a tick, and a tick on Home never reached My Tasks.
 * Here edits are shown on every open screen at once (useTaskChanges), sent one
 * request at a time per task, and put back if one fails.
 */
export interface SavableTask {
  id: string;
  status?: string;
  checklist?: TaskChecklistItem[];
}

export type TaskPatch = Record<string, unknown>;

interface Entry {
  inFlight: boolean;
  /** On screen but not confirmed: the request on its way, and the next one. */
  sendingShown: TaskPatch;
  pending: TaskPatch | null;
  pendingShown: TaskPatch;
  waiting: { resolve: (task: any) => void; reject: (e: unknown) => void }[];
  /** The last saved value of each field with an unsaved edit. */
  saved: TaskPatch;
}

type Listener = (taskId: string, fields: TaskPatch) => void;

const entries = new Map<string, Entry>();
const listeners = new Set<Listener>();
const emit: Listener = (taskId, fields) => listeners.forEach(l => l(taskId, fields));

/** Bumped when a save lands, so a list fetched before it can tell it's stale. */
let savesLanded = 0;

export function onTaskChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Show edits made on any screen. `apply` gets only the fields that changed. */
export function useTaskChanges(apply: Listener) {
  const ref = useRef(apply);
  ref.current = apply;
  useEffect(() => onTaskChange((id, fields) => ref.current(id, fields)), []);
}

/** A task with its unsaved edits on top: what the person sees. */
export function withUnsaved<T extends { id: string }>(task: T): T {
  const entry = entries.get(task.id);
  return entry ? { ...task, ...entry.sendingShown, ...entry.pendingShown } : task;
}

/** Load tasks without undoing ticks made while the request was out. */
export async function loadTasks<T extends { id: string }>(load: () => Promise<T[]>): Promise<T[]> {
  let seen = savesLanded;
  let tasks = await load();
  if (seen !== savesLanded) tasks = await load();
  return tasks.map(withUnsaved);
}

/** Folds a later edit into one still waiting to be sent. */
function mergePatch(earlier: TaskPatch | null, later: TaskPatch, laterShown: TaskPatch): TaskPatch {
  if (!earlier) return later;
  const merged: TaskPatch = { ...earlier, ...later };
  // The server compares against where this person STARTED.
  if (earlier.checklistBase && later.checklistBase) merged.checklistBase = earlier.checklistBase;
  // Whichever said something about the status last is the one that counts.
  if ('status' in later) {
    if (!later.reopen) delete merged.reopen;
  } else if ('status' in laterShown) {
    // A checklist change that implies a status: the server works it out.
    delete merged.status;
    delete merged.reopen;
  }
  return merged;
}

async function run(taskId: string, entry: Entry) {
  entry.inFlight = true;
  // Let a burst of taps become one request.
  await Promise.resolve();
  while (entry.pending) {
    const patch = entry.pending;
    const waiting = entry.waiting;
    entry.sendingShown = entry.pendingShown;
    entry.pending = null;
    entry.pendingShown = {};
    entry.waiting = [];
    try {
      const response = await apiRequest(`/api/tasks/${taskId}`, 'PATCH', patch);
      const task = (await response.json()) as TaskPatch;
      savesLanded += 1;
      entry.sendingShown = {};
      // What the next save falls back to if it fails.
      for (const key of Object.keys(entry.saved)) {
        if (key in entry.pendingShown) entry.saved[key] = task[key];
        else delete entry.saved[key];
      }
      emit(taskId, { ...task, ...entry.pendingShown });
      waiting.forEach(w => w.resolve(task));
    } catch (error) {
      // Put it back, and drop edits stacked on the failed one.
      const stacked = entry.waiting;
      const { saved } = entry;
      entry.pending = null;
      entry.sendingShown = {};
      entry.pendingShown = {};
      entry.waiting = [];
      entry.saved = {};
      emit(taskId, saved);
      [...waiting, ...stacked].forEach(w => w.reject(error));
    }
  }
  entries.delete(taskId);
}

/**
 * @param task The task as it is on screen.
 * @param shown What to show meanwhile, when that isn't simply `patch`.
 */
export function saveTask(task: SavableTask, patch: TaskPatch, shown: TaskPatch = patch): Promise<any> {
  let entry = entries.get(task.id);
  if (!entry) {
    entry = { inFlight: false, sendingShown: {}, pending: null, pendingShown: {}, waiting: [], saved: {} };
    entries.set(task.id, entry);
  }
  const e = entry;
  for (const key of Object.keys(shown)) {
    if (!(key in e.saved)) e.saved[key] = (task as unknown as TaskPatch)[key];
  }
  const promise = new Promise<any>((resolve, reject) => {
    e.pending = mergePatch(e.pending, patch, shown);
    e.pendingShown = { ...e.pendingShown, ...shown };
    e.waiting.push({ resolve, reject });
  });
  emit(task.id, shown);
  if (!e.inFlight) void run(task.id, e);
  return promise;
}

/** Statuses tasks were ticked off from, to show straight away on an un-tick. */
const openBefore = new Map<string, string>();

const rememberOpen = (task: SavableTask, options: TaskStatusOption[]) => {
  if (task.status && !isDoneStatus(task.status, options)) openBefore.set(task.id, task.status);
};

/** What an un-ticked task will most likely go back to. The server decides. */
const likelyOpen = (taskId: string, options: TaskStatusOption[]) =>
  openBefore.get(taskId) ?? defaultStatusKey(options);

/** Tick a task off, or put it back to how it was before it was. */
export function toggleTaskDone(screenTask: SavableTask, options: TaskStatusOption[]): { done: boolean; saved: Promise<any> } {
  // A second quick tap still holds the task from before the first.
  const task = withUnsaved(screenTask);
  if (!isDoneStatus(task.status, options)) {
    rememberOpen(task, options);
    return { done: true, saved: saveTask(task, { status: doneStatusKey(options) }) };
  }
  const status = likelyOpen(task.id, options);
  // `status` too, for a server that doesn't know `reopen` yet.
  return { done: false, saved: saveTask(task, { status, reopen: true }, { status }) };
}

/** Change a checklist: sent as a change, so it adds to anyone else's. */
export function saveChecklist(
  screenTask: SavableTask,
  change: (items: TaskChecklistItem[]) => TaskChecklistItem[],
  options: TaskStatusOption[],
): Promise<any> {
  const task = withUnsaved(screenTask);
  const previous = task.checklist ?? [];
  const next = change(previous);
  let status = statusAfterChecklistChange(previous, next, task.status, options);
  if (status && isDoneStatus(status, options)) rememberOpen(task, options);
  else if (status) status = likelyOpen(task.id, options);
  return saveTask(
    task,
    { checklist: next, checklistBase: previous },
    status ? { checklist: next, status } : { checklist: next },
  );
}

/** Tick or un-tick one item, by id — or by place, for old items without one. */
export function toggleChecklistItem(
  task: SavableTask,
  item: { id?: string; index: number },
  options: TaskStatusOption[],
): Promise<any> {
  return saveChecklist(
    task,
    items => items.map((it, i) =>
      (item.id ? it.id === item.id : i === item.index) ? { ...it, completed: !it.completed } : it),
    options,
  );
}
