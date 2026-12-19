/**
 * Tasks as columns, by status, priority, label or project. Drag a card to
 * another column to change that field.
 *
 * Every task gets a column: one whose status isn't among the company's options
 * any more shows under its own heading, never under somebody else's.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, closestCenter, pointerWithin, useDroppable, useSensor, useSensors,
  type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { MoreHorizontal, Plus } from "lucide-react";
import type { Task } from "@shared/schema";
import { taskStatusLabel } from "@shared/taskStatusLabel";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TonePill } from "@/components/morada-data-table";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTaskDone } from "@/hooks/useTaskDone";
import { useTaskFieldOptions } from "@/hooks/useTaskFieldOptions";
import { saveTask } from "@/lib/taskSaver";
import { cn } from "@/lib/utils";
import TaskCardCompact from "./TaskCardCompact";
import { priorityOf } from "./tasks/taskBits";
import type { CardDisplaySettings, CardWidth } from "./tasks/taskToolbar";

export type BoardGroupByType = "status" | "priority" | "labels" | "project";

interface TaskBoardProps {
  tasks: Task[];
  isLoading?: boolean;
  onTaskClick: (task: Task) => void;
  /** A column's + . Gets the column's value ("" for "No priority" and the like). */
  onAddTask: (value: string) => void;
  displaySettings?: CardDisplaySettings;
  cardWidth?: CardWidth;
  onDelete?: (task: Task) => void;
  showActions?: boolean;
  groupBy?: BoardGroupByType;
  projects?: { id: string; name: string; color?: string | null }[];
  businessNickname?: string;
  /** Columns with no tasks. Shown unless the page says otherwise. */
  showEmptyColumns?: boolean;
  /** How many columns are empty, for the page's own toggle. */
  onEmptyColumns?: (count: number) => void;
}

interface Column { value: string; title: string; color?: string; done?: boolean }

/** A column draws this many cards at a time: thousands of draggable cards freeze the tab. */
const PAGE = 50;
/** Finished work starts short. */
const DONE_SHOWN = 6;

const MIN_WIDTH: Record<CardWidth, string> = {
  compact: "md:min-w-[240px] md:max-w-[300px]",
  comfortable: "md:min-w-[280px] md:max-w-[380px]",
  spacious: "md:min-w-[350px] md:max-w-[460px]",
};

const labelsOf = (t: Task): string[] => (Array.isArray(t.labels) ? (t.labels as string[]).filter(Boolean) : []);

function columnOf(task: Task, groupBy: BoardGroupByType): string {
  if (groupBy === "priority") return task.priority || "";
  if (groupBy === "labels") return labelsOf(task)[0] ?? "";
  if (groupBy === "project") return task.projectId || "";
  return task.status || "";
}

function patchFor(task: Task, groupBy: BoardGroupByType, value: string): Partial<Task> | null {
  if (groupBy === "status") return value ? ({ status: value } as Partial<Task>) : null;
  if (groupBy === "priority") return { priority: value || null } as Partial<Task>;
  // The column is the task's first label; any others stay on it.
  if (groupBy === "labels") {
    const others = labelsOf(task).slice(1).filter((l) => l !== value);
    return { labels: value ? [value, ...others] : [] } as Partial<Task>;
  }
  return { projectId: value || null } as Partial<Task>;
}

function DraggableCard({ task, children }: { task: Task; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, data: { task } });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0 : 1 }}
      {...attributes}
      {...listeners}
      className="cursor-grab active:cursor-grabbing touch-manipulation"
    >
      {children}
    </div>
  );
}

function BoardColumn({ column, tasks, highlighted, widthClass, onAdd, renderCard }: {
  column: Column;
  tasks: Task[];
  highlighted: boolean;
  widthClass: string;
  onAdd: () => void;
  renderCard: (task: Task) => React.ReactNode;
}) {
  const { setNodeRef } = useDroppable({ id: `column:${column.value}`, data: { column } });
  const first = column.done ? DONE_SHOWN : PAGE;
  const [shown, setShown] = useState(first);
  const visible = tasks.slice(0, shown);
  const left = tasks.length - visible.length;
  // "Show all" really is all, until that would be more than a tab can drag.
  const showAll = tasks.length <= 200;
  const showMore = () => setShown(showAll ? tasks.length : shown + 100);
  const moreLabel = showAll ? `Show all ${tasks.length}${column.done ? " done" : ""}` : `Show ${Math.min(100, left)} more · ${left} left`;
  const iconButton = "h-6 w-6 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-black/5 dark:hover:bg-white/5";
  return (
    <section
      ref={setNodeRef}
      aria-label={column.title}
      className={cn(
        "flex flex-col max-h-full min-h-0 rounded-[10px] bg-[#F9F6F1] dark:bg-[hsl(var(--mdt-group))] ring-1 ring-transparent transition-shadow",
        "flex-shrink-0 w-[calc(100%-20px)] snap-center md:w-auto md:flex-1",
        widthClass,
        highlighted && "ring-2 ring-primary/50",
      )}
      data-testid={`board-column-${column.value || "none"}`}
    >
      <header className="flex items-center gap-2 h-10 pl-3 pr-2 flex-shrink-0">
        <TonePill color={column.color} caps><span className="truncate max-w-[180px]">{column.title}</span></TonePill>
        <span className="text-xs tabular-nums text-muted-foreground" data-testid={`board-count-${column.value || "none"}`}>{tasks.length}</span>
        <span className="flex-1" />
        <button type="button" className={iconButton} onClick={onAdd} aria-label={`Add a task to ${column.title}`} data-testid={`add-task-top-${column.value || "none"}`}>
          <Plus className="h-3.5 w-3.5" />
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={iconButton} aria-label={`${column.title} options`}><MoreHorizontal className="h-3.5 w-3.5" /></button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onAdd}>Add task</DropdownMenuItem>
            {left > 0 && <DropdownMenuItem onClick={showMore}>{moreLabel}</DropdownMenuItem>}
            {shown > first && tasks.length > first && <DropdownMenuItem onClick={() => setShown(first)}>Show fewer</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto px-2.5 pb-2 space-y-2">
        <SortableContext items={visible.map((t) => t.id)} strategy={verticalListSortingStrategy}>
          {visible.map((task) => <DraggableCard key={task.id} task={task}>{renderCard(task)}</DraggableCard>)}
        </SortableContext>
        {left > 0 && (
          <button type="button" className="h-7 px-1 text-xs font-medium text-primary hover:underline" onClick={showMore} data-testid={`board-more-${column.value || "none"}`}>
            {moreLabel}
          </button>
        )}
        <button
          type="button"
          className="flex items-center gap-2 h-7 px-1 w-full rounded text-[13px] text-muted-foreground hover:text-foreground"
          onClick={onAdd}
          data-testid={`add-task-${column.value || "none"}`}
        >
          <Plus className="h-3.5 w-3.5" />Add task
        </button>
      </div>
    </section>
  );
}

export default function TaskBoard({
  tasks, isLoading, onTaskClick, onAddTask, displaySettings, cardWidth = "comfortable", onDelete, showActions = true,
  groupBy = "status", projects = [], businessNickname, showEmptyColumns = true, onEmptyColumns,
}: TaskBoardProps) {
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const { status: statusOptions, priority: priorityOptions, labels: labelOptions, isLoading: optionsLoading } = useTaskFieldOptions();
  const { isDone } = useTaskDone();
  const [dragging, setDragging] = useState<Task | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const byColumn = useMemo(() => {
    const out = new Map<string, Task[]>();
    for (const task of tasks) {
      const value = columnOf(task, groupBy);
      if (!out.has(value)) out.set(value, []);
      out.get(value)!.push(task);
    }
    // Soonest first; finished work, latest first. No due date goes last.
    const due = (t: Task) => (t.dueDate ? new Date(t.dueDate).getTime() : null);
    out.forEach((list, value) => {
      const latestFirst = groupBy === "status" && isDone(value);
      list.sort((a, b) => {
        const da = due(a); const db = due(b);
        if (da === db) return 0;
        if (da === null) return 1;
        if (db === null) return -1;
        return latestFirst ? db - da : da - db;
      });
    });
    return out;
  }, [tasks, groupBy, isDone]);

  const columns = useMemo<Column[]>(() => {
    const known: Column[] =
      groupBy === "status" ? statusOptions.map((o) => ({ value: o.key, title: o.name, color: o.color || undefined, done: isDone(o.key) }))
      : groupBy === "priority" ? priorityOptions.map((o) => ({ value: o.key, title: priorityOf(o.key, priorityOptions)!.name, color: o.color || undefined }))
      : groupBy === "labels" ? labelOptions.map((o) => ({ value: o.name, title: o.name, color: o.color || undefined }))
      : projects.map((p) => ({ value: p.id, title: p.name, color: p.color || undefined }));
    const titleOf = (value: string) =>
      !value ? (groupBy === "status" ? "No status" : groupBy === "priority" ? "No priority" : groupBy === "labels" ? "No label" : businessNickname || "No project")
      : groupBy === "status" ? taskStatusLabel(value, statusOptions)
      : groupBy === "priority" ? priorityOf(value, priorityOptions)!.name
      : groupBy === "project" ? tasks.find((t) => t.projectId === value && (t as any).projectName)?.projectName ?? "Other project"
      : value;
    const extra = Array.from(byColumn.keys())
      .filter((value) => !known.some((c) => c.value === value))
      .map((value) => ({ value, title: titleOf(value), done: groupBy === "status" && isDone(value) }));
    // Somewhere to drop a card to clear its priority, label or project.
    if (groupBy !== "status" && !extra.some((c) => !c.value)) extra.push({ value: "", title: titleOf(""), done: false });
    return [...known, ...extra];
  }, [groupBy, statusOptions, priorityOptions, labelOptions, projects, businessNickname, byColumn, isDone, tasks]);

  const emptyCount = columns.filter((c) => !byColumn.get(c.value)?.length).length;
  useEffect(() => { onEmptyColumns?.(emptyCount); }, [emptyCount, onEmptyColumns]);
  // All of them empty: keep them, so there's somewhere to add the first task.
  const visible = showEmptyColumns || emptyCount === columns.length ? columns : columns.filter((c) => byColumn.get(c.value)?.length);

  // Distance for a mouse, so clicks still open; a press-and-hold on a phone, so swipes still scroll.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  // Follows the pointer, not the card's corners, which kept finding the column it came from.
  const collisions: CollisionDetection = useCallback((args) => {
    const hits = pointerWithin(args);
    return hits.length > 0 ? hits : closestCenter(args);
  }, []);

  const targetOf = (event: DragOverEvent | DragEndEvent): string | null => {
    const data = event.over?.data.current as { column?: Column; task?: Task } | undefined;
    if (data?.column) return data.column.value;
    if (data?.task) return columnOf(data.task, groupBy);
    return null;
  };
  const end = (event: DragEndEvent) => {
    const task = dragging;
    const value = targetOf(event);
    setDragging(null);
    setOver(null);
    if (!task || value === null || columnOf(task, groupBy) === value) return;
    const patch = patchFor(task, groupBy, value);
    if (!patch) return;
    saveTask(task.id, patch as any).catch((error: any) => {
      toast({ title: "Couldn't move the task", description: error?.message, variant: "destructive" });
    });
  };

  // The column already says it, so the card doesn't.
  const settings: CardDisplaySettings = {
    ...displaySettings,
    ...(groupBy === "status" ? { showStatus: false } : {}),
    ...(groupBy === "priority" ? { showPriority: false } : {}),
    ...(groupBy === "labels" ? { showLabels: false } : {}),
    ...(groupBy === "project" ? { showProject: false } : {}),
  };

  if (isLoading || optionsLoading) {
    return (
      <div className="flex gap-4 p-4 overflow-hidden" data-testid="task-board-loading">
        {[3, 2, 4].map((cards, i) => (
          <div key={i} className="flex-1 min-w-[280px] max-w-[380px] rounded-[10px] bg-[#F9F6F1] dark:bg-[hsl(var(--mdt-group))] p-2.5 space-y-2">
            <div className="h-5 w-20 rounded bg-muted animate-pulse" />
            {Array.from({ length: cards }, (_, n) => <div key={n} className="h-[72px] rounded-lg border border-border bg-card animate-pulse" />)}
          </div>
        ))}
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisions}
      onDragStart={(e: DragStartEvent) => setDragging((e.active.data.current?.task as Task) ?? null)}
      onDragOver={(e) => setOver(targetOf(e))}
      onDragEnd={end}
      onDragCancel={() => { setDragging(null); setOver(null); }}
    >
      <div
        className={cn(
          // relative: keeps the cards' hidden (sr-only) text inside this scroller.
          "relative h-full min-w-0 flex items-start gap-3 md:gap-4 overflow-x-auto overscroll-x-contain px-2.5 md:px-6 py-3 md:py-4",
          isMobile && !dragging && "snap-x snap-mandatory",
        )}
        data-testid="task-board"
      >
        {visible.map((column) => (
          <BoardColumn
            key={`${groupBy}:${column.value}`}
            column={column}
            tasks={byColumn.get(column.value) ?? []}
            highlighted={!!dragging && over === column.value && columnOf(dragging, groupBy) !== column.value}
            widthClass={MIN_WIDTH[cardWidth] ?? MIN_WIDTH.comfortable}
            onAdd={() => onAddTask(column.value)}
            renderCard={(task) => (
              <TaskCardCompact task={task} onClick={() => onTaskClick(task)} displaySettings={settings} onDelete={onDelete} showActions={showActions} />
            )}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragging && <div className="rotate-2"><TaskCardCompact task={dragging} isDragging displaySettings={settings} /></div>}
      </DragOverlay>
    </DndContext>
  );
}
