import { useCallback, useMemo } from "react";
import { useToast } from "@/hooks/use-toast";
import { useTaskStatusOptions } from "@/hooks/useTaskStatusOptions";
import { saveTask } from "@/lib/taskSaver";
import { completedTaskStatus, isTaskStatusDone, openTaskStatus } from "@shared/taskStatus";

/** Is a task done, and tick/un-tick it — the same on every screen. */
export function useTaskDone() {
  const { statusOptions } = useTaskStatusOptions();
  const { toast } = useToast();

  const isDone = useCallback(
    (status: string | null | undefined) => isTaskStatusDone(status, statusOptions),
    [statusOptions],
  );

  const setDone = useCallback(
    (taskId: string, done: boolean) =>
      saveTask(taskId, {
        status: done ? completedTaskStatus(statusOptions) : openTaskStatus(statusOptions),
      }).catch((error: any) => {
        toast({ title: "Couldn't update the task", description: error?.message, variant: "destructive" });
      }),
    [statusOptions, toast],
  );

  return useMemo(() => ({ isDone, setDone, statusOptions }), [isDone, setDone, statusOptions]);
}
