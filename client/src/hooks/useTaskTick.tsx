import { useMemo } from "react";
import { ToastAction } from "@/components/ui/toast";
import { useTaskDone } from "@/hooks/useTaskDone";
import { toast } from "@/hooks/use-toast";
import { setTaskDone } from "@/lib/taskSaver";
import { dropTick, holdTick } from "@/lib/taskTickHold";
import type { TaskStatusOption } from "@shared/taskStatus";

const UNDO_MS = 4500;

/** Ticks "Undo" still covers: one toast shows at a time, so it speaks for them all. */
let undoable: { ids: string[]; until: number } = { ids: [], until: 0 };

function finishTasks(ids: string[], options: readonly TaskStatusOption[]) {
  const failed = (error: any) => toast({ title: "Couldn't update the task", description: error?.message, variant: "destructive" });
  const now = Date.now();
  const batch = now < undoable.until ? Array.from(new Set([...undoable.ids, ...ids])) : ids;
  undoable = { ids: batch, until: now + UNDO_MS };
  const undo = () => {
    undoable = { ids: [], until: 0 };
    batch.forEach((id) => void setTaskDone(id, false, options).catch(failed));
  };
  ids.forEach((id) => void setTaskDone(id, true, options).catch((error) => {
    undoable.ids = undoable.ids.filter((x) => x !== id);
    failed(error);
  }));
  toast({
    title: batch.length === 1 ? "Task done" : `${batch.length} tasks done`,
    duration: UNDO_MS,
    className: "p-3 pr-8 border",
    action: <ToastAction altText="Undo" className="h-7 border text-xs" onClick={undo} data-testid="button-undo-done">Undo</ToastAction>,
  });
}

/** `useTaskDone` for lists and boards: a tick waits a moment in place, then moves with an Undo. */
export function useTaskTick() {
  const done = useTaskDone();
  const { setDone: save, statusOptions } = done;
  return useMemo(() => {
    const finish = (ids: string[]) => finishTasks(ids, statusOptions);
    const setDone = (taskId: string, on: boolean) => {
      if (on) holdTick(taskId, finish);
      else if (!dropTick(taskId)) void save(taskId, false);
    };
    return { ...done, setDone };
  }, [done, save, statusOptions]);
}
