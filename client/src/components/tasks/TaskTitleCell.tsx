import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { Task } from "@shared/schema";

/** A task list's title cell: tick it off without opening it. Lives in the title
 *  rather than a column of its own, so saved column layouts can't hide it. */
export function TaskTitleCell({
  task,
  isDone,
  setDone,
}: {
  task: Task;
  isDone: (status: string | null | undefined) => boolean;
  setDone: (taskId: string, done: boolean) => unknown;
}) {
  const done = isDone(task.status);
  return (
    <div className="flex items-center gap-2 min-w-0">
      <span className="flex" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          checked={done}
          onCheckedChange={(checked) => setDone(task.id, !!checked)}
          aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
          data-testid={`checkbox-done-${task.id}`}
        />
      </span>
      <span
        className={cn("text-xs font-medium truncate", done && "line-through text-muted-foreground")}
        data-testid={`cell-title-${task.id}`}
      >
        {task.title}
      </span>
    </div>
  );
}
