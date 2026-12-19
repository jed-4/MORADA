import { useCallback, useMemo } from "react";
import type { Task } from "@shared/schema";
import { useTaskDone } from "@/hooks/useTaskDone";
import { useTaskFieldOptions } from "@/hooks/useTaskFieldOptions";
import { useTaskPeople } from "@/hooks/useTaskPeople";
import { useToast } from "@/hooks/use-toast";
import { saveTask } from "@/lib/taskSaver";
import type { TaskListContext } from "./taskTableParts";

/** What every task list, board and calendar needs to draw and change a task. */
export function useTaskListContext(projectOf?: TaskListContext["projectOf"]): TaskListContext & { meId: string | null; optionsLoading: boolean } {
  const { toast } = useToast();
  const { status, priority, labels, isLoading } = useTaskFieldOptions();
  const { isDone, setDone } = useTaskDone();
  const { assigneesOf, meId } = useTaskPeople();
  const save = useCallback((task: Task, patch: Partial<Task>) => {
    saveTask(task.id, patch as any).catch((error: any) => {
      toast({ title: "Couldn't update the task", description: error?.message, variant: "destructive" });
    });
  }, [toast]);
  return useMemo(() => ({
    statusOptions: status, priorityOptions: priority, labelOptions: labels, optionsLoading: isLoading,
    assigneesOf, meId, isDone, setDone, save, projectOf,
  }), [status, priority, labels, isLoading, assigneesOf, meId, isDone, setDone, save, projectOf]);
}
