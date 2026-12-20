/** A board card, about 72px: tick and title, then who, when and priority. */
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import type { Task } from "@shared/schema";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useTaskFieldOptions } from "@/hooks/useTaskFieldOptions";
import { useTaskPeople } from "@/hooks/useTaskPeople";
import { useTaskTick } from "@/hooks/useTaskTick";
import { cn } from "@/lib/utils";
import { Assignees, DueDateText, LabelPills, PriorityLabel, ProjectChip, StatusPill, TaskTick, TaskTitle } from "./tasks/taskBits";
import type { CardDisplaySettings } from "./tasks/taskToolbar";

interface TaskCardCompactProps {
  task: Task;
  onClick?: () => void;
  isDragging?: boolean;
  displaySettings?: CardDisplaySettings;
  /** Left out when the person may not delete tasks. */
  onDelete?: (task: Task) => void;
  showActions?: boolean;
}

export default function TaskCardCompact({ task, onClick, isDragging, displaySettings = {}, onDelete, showActions }: TaskCardCompactProps) {
  const { status: statusOptions, priority: priorityOptions, labels: labelOptions } = useTaskFieldOptions();
  const { isDone, setDone } = useTaskTick();
  const { assigneesOf } = useTaskPeople();
  const done = isDone(task.status);
  const shows = (key: string) => displaySettings[key] !== false;
  const labels = Array.isArray(task.labels) ? (task.labels as string[]) : [];
  const projectName = (task as any).projectName as string | undefined;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const extras = [
    shows("showStatus") && task.status ? <StatusPill key="status" status={task.status} options={statusOptions} caps /> : null,
    shows("showLabels") && labels.length ? <LabelPills key="labels" labels={labels} options={labelOptions} max={1} /> : null,
    shows("showProject") && projectName ? <ProjectChip key="project" name={projectName} color={(task as any).projectColor} testId={`card-project-${task.id}`} /> : null,
  ].filter(Boolean);

  return (
    <div
      className={cn(
        "group/card min-h-[72px] flex flex-col justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2.5 cursor-pointer transition-shadow hover:shadow-sm",
        isDragging && "shadow-lg",
      )}
      onClick={onClick}
      data-tick-host
      data-testid={`task-card-${task.id}`}
    >
      <div className="flex items-start gap-2 min-w-0">
        <span className="mt-0.5 flex"><TaskTick taskId={task.id} done={done} title={task.title} onChange={(d) => setDone(task.id, d)} testId={`checkbox-${task.id}`} /></span>
        <TaskTitle task={task} done={done} className="flex-1 min-w-0 text-[13px] leading-5 line-clamp-2 break-words" />
        {showActions && (
          <span onClick={stop} onPointerDown={stop} onKeyDown={stop} className="md:opacity-0 group-hover/card:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={`Actions for ${task.title || "task"}`} className="h-5 w-5 flex items-center justify-center rounded text-muted-foreground hover:bg-[hsl(var(--mdt-hover))]">
                  <MoreHorizontal className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => onClick?.()} data-testid={`edit-task-${task.id}`}><Pencil className="h-3.5 w-3.5 mr-2" />Open</DropdownMenuItem>
                {onDelete && (
                  <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => onDelete(task)} data-testid={`delete-task-${task.id}`}>
                    <Trash2 className="h-3.5 w-3.5 mr-2" />Delete
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </span>
        )}
      </div>
      {/* Wraps the date under a project name rather than squashing the name to "Dam…". */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 min-h-5 text-xs">
        {shows("showAssignee") && <span data-testid={`card-assignee-${task.id}`}><Assignees names={assigneesOf(task).names} size={20} avatarsOnly /></span>}
        <span className={cn("flex-1 min-w-0 flex items-center gap-1.5 overflow-hidden", shows("showProject") && projectName && "min-w-[150px]")}>{extras}</span>
        <span className="ml-auto flex items-center gap-2">
          {shows("showDueDate") && <DueDateText due={task.dueDate} done={done} testId={`card-due-${task.id}`} />}
          {shows("showPriority") && <PriorityLabel priority={task.priority} options={priorityOptions} dotOnly />}
        </span>
      </div>
    </div>
  );
}
