import { useSyncExternalStore } from "react";

/**
 * A task ticked in a list stays where it is for a moment before it's finished.
 *
 * Nothing is sent while it waits, so un-ticking a slip costs nothing. Every new
 * tick starts the wait again for all of them: ticking down a list never moves
 * the rows under the pointer. They then fade and go together.
 *
 * Lives outside React, so leaving the page doesn't lose a tick.
 */
export const HOLD_MS = 1500;
export const LEAVE_MS = 220;

export type TickPhase = "held" | "leaving";
type Finish = (taskIds: string[]) => void;

const held = new Map<string, { phase: TickPhase; finish: Finish }>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
let timer: ReturnType<typeof setTimeout> | undefined;

function leave() {
  held.forEach((h, id) => held.set(id, { ...h, phase: "leaving" }));
  timer = setTimeout(flushTicks, LEAVE_MS);
  notify();
}

/** Finish whatever is waiting, now. */
export function flushTicks() {
  clearTimeout(timer);
  if (held.size === 0) return;
  const batches = new Map<Finish, string[]>();
  held.forEach(({ finish }, id) => batches.set(finish, [...(batches.get(finish) ?? []), id]));
  held.clear();
  // Saved first: the row goes from held to done without a frame of neither.
  batches.forEach((ids, finish) => finish(ids));
  notify();
}

export function holdTick(taskId: string, finish: Finish) {
  held.set(taskId, { phase: "held", finish });
  held.forEach((h, id) => { if (h.phase === "leaving") held.set(id, { ...h, phase: "held" }); });
  clearTimeout(timer);
  timer = setTimeout(leave, HOLD_MS);
  notify();
}

/** Forget a waiting tick (un-ticked, deleted, or its status set another way). False if there wasn't one. */
export function dropTick(taskId: string): boolean {
  if (!held.delete(taskId)) return false;
  if (held.size === 0) clearTimeout(timer);
  notify();
  return true;
}

export const tickPhase = (taskId: string): TickPhase | undefined => held.get(taskId)?.phase;

export function useTickPhase(taskId: string): TickPhase | undefined {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => tickPhase(taskId),
  );
}

// Closing the tab, or switching away on a phone, mustn't lose a tick.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushTicks(); });
}
