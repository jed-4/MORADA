import { useCallback, useEffect, useRef, useState } from "react";
import { useTaskDone } from "@/hooks/useTaskDone";
import { saveTask } from "@/lib/taskSaver";
import { completedTaskStatus, openTaskStatus } from "@shared/taskStatus";
import { useToast } from "@/hooks/use-toast";

/**
 * How long a just-completed task stays on screen, struck through, before the
 * list drops it. Long enough to read as "that one's done" and to click again
 * to undo; short enough that the list doesn't fill up with finished work.
 */
const DEFAULT_LINGER_MS = 4000;

interface TaskLike {
  id: string;
  status?: string | null;
}

interface UseTaskToggleOptions {
  /** Override the linger window (ms). */
  lingerMs?: number;
}

/**
 * Completing a task used to wait on the server: a PATCH, then an invalidate,
 * then a refetch of `/api/tasks/my` (which itself loads every project to attach
 * names) — three sequential round trips to us-east-1 before a single pixel
 * moved, so a click looked like it had done nothing for several seconds.
 *
 * `saveTask` writes the new status into every task cache immediately, so
 * `TaskRow` / `TaskCard` strike the row through on the click; this then holds
 * the row in place for a moment before the list filter drops it.
 *
 * Callers keep a lingering task visible themselves — the filter that normally
 * hides done tasks has to admit `isLingering(task.id)`. See `PersonalTasksWidget`.
 */
export function useTaskToggle(options?: UseTaskToggleOptions) {
  const { isDone, statusOptions } = useTaskDone();
  const { toast } = useToast();
  const lingerMs = options?.lingerMs ?? DEFAULT_LINGER_MS;

  // Ids of tasks just marked done that the list should still render.
  const [lingeringIds, setLingeringIds] = useState<Set<string>>(() => new Set());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const stopLingering = useCallback((taskId: string) => {
    const timer = timers.current.get(taskId);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(taskId);
    }
    setLingeringIds(prev => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
  }, []);

  // A widget can unmount (dashboard edit, view switch) with timers pending.
  useEffect(() => {
    const pending = timers.current;
    return () => {
      pending.forEach(clearTimeout);
      pending.clear();
    };
  }, []);

  const toggleTask = useCallback(
    (task: TaskLike) => {
      const wasDone = isDone(task.status);
      const nextStatus = wasDone ? openTaskStatus(statusOptions) : completedTaskStatus(statusOptions);

      if (wasDone) {
        // Un-completing: the row stays either way, so drop it out of the
        // linger set now rather than letting a stale timer hide it later.
        stopLingering(task.id);
      } else {
        setLingeringIds(prev => new Set(prev).add(task.id));
        const existing = timers.current.get(task.id);
        if (existing) clearTimeout(existing);
        timers.current.set(
          task.id,
          setTimeout(() => {
            timers.current.delete(task.id);
            setLingeringIds(prev => {
              if (!prev.has(task.id)) return prev;
              const next = new Set(prev);
              next.delete(task.id);
              return next;
            });
          }, lingerMs),
        );
      }

      saveTask(task.id, { status: nextStatus }).catch((error: any) => {
        stopLingering(task.id);
        toast({ title: "Couldn't update the task", description: error?.message, variant: "destructive" });
      });
    },
    [isDone, statusOptions, stopLingering, lingerMs, toast],
  );

  const isLingering = useCallback((taskId: string) => lingeringIds.has(taskId), [lingeringIds]);

  return { toggleTask, isLingering, lingeringIds };
}
