/** Opening, adding, duplicating and deleting a task from a list page. */
import { useCallback, useEffect, useState } from "react";
import { useLocation } from "wouter";
import type { Task } from "@shared/schema";
import TaskEditModal from "@/components/TaskEditModal";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { usePermission } from "@/hooks/use-permission";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { taskDeleteError } from "@/lib/taskDelete";
import { dropTick } from "@/lib/taskTickHold";
import { invalidateTasks, updateTaskLists } from "@/lib/taskSaver";

export function useTaskDialogs({ projectId, defaultScope }: { projectId?: string; defaultScope?: "business" | "project" }) {
  const { toast } = useToast();
  const [location] = useLocation();
  const canDelete = usePermission("tasks.manage", "delete");
  /** An id on its own (a link) until the dialog has fetched the task. */
  const [opened, setOpened] = useState<{ id: string; task?: Task } | null>(null);
  const [adding, setAdding] = useState<Partial<Task> | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);

  const open = useCallback((task: Task) => setOpened({ id: task.id, task }), []);
  const add = useCallback((prefill: Partial<Task> = {}) => setAdding(prefill), []);
  const askDelete = useCallback((task: Task) => setDeleting(task), []);

  // ?taskId=… from a notification. The task may not be in the list that's loaded.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("taskId");
    if (!id) return;
    setOpened({ id });
    params.delete("taskId");
    const rest = params.toString();
    window.history.replaceState(window.history.state, "", window.location.pathname + (rest ? `?${rest}` : ""));
  }, [location]);

  const remove = async (id: string) => {
    setDeleting(null);
    setOpened(null);
    dropTick(id);
    const undo = await updateTaskLists((tasks) => tasks.filter((t) => t.id !== id));
    try {
      await apiRequest(`/api/tasks/${id}`, "DELETE");
      toast({ title: "Task deleted" });
    } catch (error) {
      undo();
      toast({ ...taskDeleteError(error), variant: "destructive" });
    }
    void invalidateTasks();
  };

  const prefilled = adding && Object.keys(adding).length > 0 ? adding : undefined;
  const element = (
    <>
      {adding && (
        <TaskEditModal
          open
          onOpenChange={(o) => !o && setAdding(null)}
          projectId={projectId}
          defaultScope={defaultScope}
          initialData={prefilled}
        />
      )}
      {opened && (
        <TaskEditModal
          key={opened.id}
          task={opened.task}
          taskId={opened.id}
          open
          onOpenChange={(o) => !o && setOpened(null)}
          projectId={projectId}
          // The dialog has already asked "are you sure?".
          onDelete={(id) => void remove(id)}
          onDuplicate={(copy) => { setOpened(null); setAdding(copy); }}
        />
      )}
      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete task</AlertDialogTitle>
            <AlertDialogDescription>Delete "{deleting?.title}"? This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-delete-task">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleting && void remove(deleting.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete-task"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
  return { open, add, askDelete: canDelete ? askDelete : undefined, canDelete, element };
}
