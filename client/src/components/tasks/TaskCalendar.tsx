/**
 * Tasks on a Month, Week or Day calendar, with the undated ones in a tray
 * beside it: drag one onto a day to give it a due date. The project's schedule
 * and meetings can be laid underneath, and are only asked for when they are.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  DndContext, DragOverlay, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { format, isSameMonth } from "date-fns";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { Task } from "@shared/schema";
import { auDate, auTime, dayKey, isTaskOverdue, toDate } from "@shared/auDate";
import { taskStatusLabel } from "@shared/taskStatusLabel";
import { Checkbox } from "@/components/ui/checkbox";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import { calendarDays, movedTimes, splitByDueDay, stepCalendar, type TaskCalendarMode } from "@/utils/taskCalendar";
import { Assignees, ProjectChip, TaskTick, TaskTitle } from "./taskBits";
import { Segmented, ToolbarChip } from "./taskToolbar";
import type { TaskListContext } from "./taskTableParts";

export interface CalendarLayers { tasks: boolean; schedule: boolean; meetings: boolean }

export interface TaskCalendarState {
  date: Date; setDate: (d: Date) => void;
  mode: TaskCalendarMode; setMode: (m: TaskCalendarMode) => void;
  layers: CalendarLayers; setLayers: (l: CalendarLayers) => void;
  days: Date[];
}

export function useTaskCalendar(): TaskCalendarState {
  const [date, setDate] = useState(() => new Date());
  const [mode, setMode] = useState<TaskCalendarMode>("month");
  const [layers, setLayers] = useState<CalendarLayers>({ tasks: true, schedule: true, meetings: false });
  const days = useMemo(() => calendarDays(date, mode), [date, mode]);
  return { date, setDate, mode, setMode, layers, setLayers, days };
}

/** ‹ › Today · December 2026 · Month / Week / Day, for the page's one toolbar. */
export function CalendarNav({ state }: { state: TaskCalendarState }) {
  const { date, setDate, mode, setMode, days } = state;
  const arrow = "h-6 w-6 flex items-center justify-center rounded-md border border-border bg-card hover:bg-[hsl(var(--mdt-hover))] flex-shrink-0";
  const title =
    mode === "month" ? format(date, "MMMM yyyy")
    : mode === "day" ? format(date, "EEE dd MMM yyyy")
    : `${auDate(days[0])} – ${auDate(days[days.length - 1])}`;
  return (
    <>
      <button type="button" className={arrow} aria-label={`Previous ${mode}`} onClick={() => setDate(stepCalendar(date, mode, -1))} data-testid="button-calendar-prev"><ChevronLeft className="h-3.5 w-3.5" /></button>
      <button type="button" className={arrow} aria-label={`Next ${mode}`} onClick={() => setDate(stepCalendar(date, mode, 1))} data-testid="button-calendar-next"><ChevronRight className="h-3.5 w-3.5" /></button>
      <ToolbarChip className="rounded-md" onClick={() => setDate(new Date())} data-testid="button-calendar-today">Today</ToolbarChip>
      <span className="text-sm font-semibold whitespace-nowrap px-1" data-testid="text-calendar-title">{title}</span>
      <Segmented<TaskCalendarMode>
        label="Calendar range"
        value={mode}
        onChange={setMode}
        options={[{ id: "month", label: "Month" }, { id: "week", label: "Week" }, { id: "day", label: "Day" }]}
        testIdPrefix="calendar-mode"
      />
    </>
  );
}

export function CalendarLayerToggles({ state }: { state: TaskCalendarState }) {
  const { layers, setLayers } = state;
  return (
    <>
      {([["tasks", "Tasks"], ["schedule", "Schedule"], ["meetings", "Meetings"]] as const).map(([id, label]) => (
        <label key={id} className="inline-flex items-center gap-1.5 h-6 px-1 text-xs font-normal text-muted-foreground cursor-pointer whitespace-nowrap flex-shrink-0">
          <Checkbox className="h-3.5 w-3.5 [&_svg]:h-3 [&_svg]:w-3" checked={layers[id]} onCheckedChange={(on) => setLayers({ ...layers, [id]: !!on })} data-testid={`calendar-layer-${id}`} />
          {label}
        </label>
      ))}
    </>
  );
}

// ── the other layers ────────────────────────────────────────────────────────
interface LayerEvent { id: string; kind: "schedule" | "meeting"; title: string; from: string; to: string; startTime?: string; detail?: string }

function useLayerEvents(state: TaskCalendarState, projectId: string | undefined): LayerEvent[] {
  const { days, layers } = state;
  const from = dayKey(days[0]);
  const to = dayKey(days[days.length - 1]);
  // The project's main schedule only, not its drafts.
  const { data: projectSchedule } = useQuery<any[]>({
    queryKey: [`/api/business-schedule/projects/${projectId}/schedule-items`],
    enabled: layers.schedule && !!projectId,
  });
  const { data: companySchedule } = useQuery<{ events: any[] }>({
    queryKey: ["/api/schedule-items/calendar", "tasks", from, to],
    queryFn: () => apiRequest(`/api/schedule-items/calendar?startDate=${from}&endDate=${to}&mode=business`, "GET"),
    enabled: layers.schedule && !projectId,
  });
  const { data: meetings } = useQuery<any[]>({
    queryKey: ["/api/meetings", "tasks", from, to],
    queryFn: () => apiRequest(`/api/meetings?startDate=${from}&endDate=${to}`, "GET"),
    enabled: layers.meetings,
  });
  return useMemo(() => {
    const out: LayerEvent[] = [];
    const items = projectId ? projectSchedule : companySchedule?.events;
    if (layers.schedule && Array.isArray(items)) {
      // A stage spans everything under it, so only the work inside it is drawn.
      const stages = new Set(items.map((i) => i.parentItemId).filter(Boolean));
      for (const i of items) {
        if (stages.has(i.id)) continue;
        const start = dayKey(i.startDate);
        if (!start) continue;
        out.push({ id: i.id, kind: "schedule", title: i.name, from: start, to: dayKey(i.endDate) || start, startTime: i.startTime || undefined, detail: i.projectName });
      }
    }
    if (layers.meetings && Array.isArray(meetings)) {
      for (const m of meetings) {
        const at = toDate(m.startsAt);
        if (!at || (projectId && m.projectId !== projectId)) continue;
        out.push({ id: m.id, kind: "meeting", title: m.title, from: dayKey(at), to: dayKey(m.endsAt) || dayKey(at), startTime: format(at, "HH:mm") });
      }
    }
    return out;
  }, [layers, projectId, projectSchedule, companySchedule, meetings]);
}

// ── pills ───────────────────────────────────────────────────────────────────
function TaskPill({ task, ctx, onOpen, ghost, small }: { task: Task; ctx: TaskListContext; onOpen?: () => void; ghost?: boolean; small?: boolean }) {
  const done = ctx.isDone(task.status);
  const overdue = isTaskOverdue(task.dueDate, done);
  const who = ctx.assigneesOf(task).names;
  const project = ctx.projectOf?.(task);
  return (
    <button
      type="button"
      onClick={onOpen}
      // The project's colour down the left edge; its name on hover.
      style={project?.color ? { boxShadow: `inset 3px 0 0 ${project.color}` } : undefined}
      title={[task.title, project?.name, auDate(task.dueDate), overdue ? "Overdue" : "", who.join(", ")].filter(Boolean).join(" · ")}
      className={cn(
        "relative w-full min-w-0 text-left rounded font-medium break-words",
        small ? "block px-1 py-px text-[10px] leading-[14px] truncate" : "px-1.5 py-1 text-[11.5px] leading-[15px] line-clamp-2",
        done ? "bg-[hsl(var(--mdt-group))] text-muted-foreground line-through font-normal"
          : overdue ? "bg-[#FBEBEA] text-[#AE3737] dark:bg-[#4A2A2A] dark:text-[#E9A3A3]"
          : "bg-primary/10 text-[#5E4F70] dark:bg-primary/25 dark:text-[#D5CAE0]",
        project?.color && (small ? "pl-1.5" : "pl-2.5"),
        ghost && "shadow-lg w-40",
      )}
      data-testid={`calendar-task-${task.id}`}
      data-overdue={overdue || undefined}
    >
      {!small && task.startTime && <span className="font-normal opacity-80">{auTime(task.startTime)} </span>}
      {task.title || "Untitled task"}
      {overdue && <span className="sr-only"> Overdue</span>}
    </button>
  );
}

function DraggableTask({ task, children, className }: { task: Task; children: React.ReactNode; className?: string }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: task.id, data: { task } });
  return (
    <div ref={setNodeRef} {...listeners} className={cn("touch-manipulation min-w-0", isDragging && "opacity-30", className)}>
      {children}
    </div>
  );
}

function LayerPill({ event, small }: { event: LayerEvent; small?: boolean }) {
  return (
    <div
      title={[event.kind === "meeting" ? "Meeting" : "Schedule", event.title, event.detail].filter(Boolean).join(" · ")}
      className={cn(
        "rounded truncate text-muted-foreground",
        small ? "px-1 text-[10px] leading-[14px]" : "px-1.5 py-0.5 text-[11.5px] leading-[15px]",
        event.kind === "meeting" ? "border border-border" : "bg-[hsl(var(--mdt-group))]",
      )}
      data-testid={`calendar-${event.kind}-${event.id}`}
    >
      {!small && event.startTime && <span className="opacity-80">{auTime(event.startTime)} </span>}
      {event.title}
    </div>
  );
}

function DropCell({ id, day, hour, className, children, testId }: { id: string; day: string; hour?: number; className?: string; children?: React.ReactNode; testId?: string }) {
  const { setNodeRef, isOver } = useDroppable({ id, data: { day, hour } });
  return (
    <div ref={setNodeRef} className={cn(className, isOver && "bg-primary/10 ring-1 ring-inset ring-primary/40")} data-testid={testId}>
      {children}
    </div>
  );
}

// ── the calendar ────────────────────────────────────────────────────────────
interface TaskCalendarProps {
  state: TaskCalendarState;
  /** Dated and undated alike; they're told apart here. */
  tasks: Task[];
  /** How many undated ones there are when `tasks` doesn't hold them all. */
  undatedTotal?: number;
  ctx: TaskListContext;
  projectId?: string;
  onOpenTask: (task: Task) => void;
  isLoading?: boolean;
}

const PER_DAY = 3;
const HOURS = Array.from({ length: 18 }, (_, i) => i + 5); // 5 am – 10 pm
const HOUR_PX = 44;
/** The hour row a time sits in, or null without one. Early and late ones go in the end rows. */
const hourOf = (t?: string | null) => {
  const h = Number.parseInt(t ?? "", 10);
  return Number.isNaN(h) ? null : Math.min(Math.max(h, HOURS[0]), HOURS[HOURS.length - 1]);
};

export function TaskCalendar({ state, tasks, undatedTotal, ctx, projectId, onOpenTask, isLoading }: TaskCalendarProps) {
  const isMobile = useIsMobile();
  const { days, mode, date, layers } = state;
  const events = useLayerEvents(state, projectId);
  const { byDay, undated } = useMemo(() => splitByDueDay(tasks), [tasks]);
  const [dragging, setDragging] = useState<Task | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const today = dayKey(new Date());

  const tasksOn = (key: string): Task[] => (layers.tasks ? byDay.get(key) ?? [] : []);
  const eventsOn = (key: string) => events.filter((e) => e.from <= key && key <= e.to);
  const openDay = (day: Date) => { state.setDate(day); state.setMode("day"); };

  const drop = (e: DragEndEvent) => {
    const task = dragging;
    setDragging(null);
    const target = e.over?.data.current as { day: string; hour?: number } | undefined;
    if (!task || !target) return;
    const patch: Record<string, unknown> = {};
    if (dayKey(task.dueDate) !== target.day) patch.dueDate = target.day;
    if (target.hour !== undefined && hourOf(task.startTime) !== target.hour) {
      Object.assign(patch, movedTimes(task.startTime, task.endTime, target.hour));
    }
    if (Object.keys(patch).length) ctx.save(task, patch as Partial<Task>);
  };

  const dayNumber = (day: Date, key: string) => (
    <button
      type="button"
      className="flex items-center gap-1.5 h-6 text-xs"
      onClick={() => openDay(day)}
      aria-label={`Open ${auDate(day)}`}
      data-testid={key === today ? "calendar-today" : undefined}
    >
      {key === today ? (
        <>
          <span className="h-[22px] min-w-[22px] px-1 rounded-full bg-primary text-primary-foreground font-semibold flex items-center justify-center tabular-nums">{day.getDate()}</span>
          {!isMobile && <span className="text-[11px] text-primary">Today</span>}
        </>
      ) : (
        <span className={cn("px-0.5 tabular-nums", mode === "month" && !isSameMonth(day, date) && "text-[hsl(var(--mdt-faint))]")}>{day.getDate()}</span>
      )}
    </button>
  );

  const month = (
    <div className="flex flex-col min-h-full min-w-0" data-testid="task-calendar-month">
      <div className="grid grid-cols-7 border-b border-border flex-shrink-0">
        {days.slice(0, 7).map((day) => (
          <div key={dayKey(day)} className="h-[30px] px-2 flex items-center text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground border-r border-border last:border-r-0 min-w-0">
            {format(day, isMobile ? "EEEEE" : "EEE")}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 flex-1 auto-rows-[minmax(92px,1fr)] md:auto-rows-[minmax(112px,1fr)]">
        {days.map((day, i) => {
          const key = dayKey(day);
          const due = tasksOn(key);
          const also = eventsOn(key);
          const shownTasks = due.slice(0, PER_DAY);
          const shownEvents = also.slice(0, Math.max(0, PER_DAY - shownTasks.length));
          const more = due.length + also.length - shownTasks.length - shownEvents.length;
          return (
            <DropCell
              key={key}
              id={`day:${key}`}
              day={key}
              className={cn(
                "min-w-0 overflow-hidden p-0.5 md:px-1.5 md:py-1 space-y-0.5 md:space-y-1 border-b border-border",
                i % 7 !== 6 && "border-r",
                !isSameMonth(day, date) && "bg-[hsl(var(--mdt-hover))]",
              )}
              testId={`calendar-day-${key}`}
            >
              {dayNumber(day, key)}
              {shownTasks.map((t) => <DraggableTask key={t.id} task={t}><TaskPill task={t} ctx={ctx} onOpen={() => onOpenTask(t)} small={isMobile} /></DraggableTask>)}
              {shownEvents.map((e) => <LayerPill key={e.id} event={e} small={isMobile} />)}
              {more > 0 && (
                <button type="button" className="block text-[10px] md:text-[11px] text-muted-foreground hover:text-foreground px-1" onClick={() => openDay(day)}>
                  +{more}{isMobile ? "" : " more"}
                </button>
              )}
            </DropCell>
          );
        })}
      </div>
    </div>
  );

  const narrow = isMobile && mode === "week";
  const columns = { gridTemplateColumns: `${isMobile ? 34 : 56}px repeat(${days.length}, minmax(0, 1fr))` };
  /** What sits in one day at one hour, or without a time (null). */
  const slot = (key: string, hour: number | null) => (
    <>
      {tasksOn(key).filter((t) => hourOf(t.startTime) === hour).map((t) => (
        <DraggableTask key={t.id} task={t}><TaskPill task={t} ctx={ctx} onOpen={() => onOpenTask(t)} small={narrow} /></DraggableTask>
      ))}
      {eventsOn(key).filter((e) => hourOf(e.startTime) === hour).map((e) => <LayerPill key={e.id} event={e} small={narrow} />)}
    </>
  );
  const timeGrid = (
    <div className="h-full overflow-y-auto min-w-0" data-testid={`task-calendar-${mode}`}>
      <div className="sticky top-0 z-10 bg-[hsl(var(--sheet))] border-b border-border">
        <div className="grid" style={columns}>
          <span className="border-r border-border" />
          {days.map((day) => (
            <div key={dayKey(day)} className="flex items-center gap-1 px-1 md:px-2 h-9 border-r border-border last:border-r-0 min-w-0 overflow-hidden">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{format(day, narrow ? "EEEEE" : "EEE")}</span>
              {dayNumber(day, dayKey(day))}
            </div>
          ))}
        </div>
        <div className="grid border-t border-border" style={columns}>
          <span className="border-r border-border px-1 pt-1 text-[10px] text-[hsl(var(--mdt-faint))]">{isMobile ? "" : "No time"}</span>
          {days.map((day) => {
            const key = dayKey(day);
            return (
              <DropCell key={key} id={`all:${key}`} day={key} testId={`calendar-day-${key}`} className="min-h-12 max-h-56 overflow-y-auto p-1 space-y-1 border-r border-border last:border-r-0 min-w-0">
                {slot(key, null)}
              </DropCell>
            );
          })}
        </div>
      </div>
      {HOURS.map((hour) => (
        <div key={hour} className="grid" style={{ ...columns, minHeight: HOUR_PX }}>
          <span className="border-r border-border px-1 text-[10px] text-right tabular-nums text-[hsl(var(--mdt-faint))]">{hour % 12 === 0 ? 12 : hour % 12} {hour < 12 ? "am" : "pm"}</span>
          {days.map((day) => {
            const key = dayKey(day);
            return (
              <DropCell key={key} id={`hour:${key}:${hour}`} day={key} hour={hour} className="border-b border-r border-border last:border-r-0 p-0.5 space-y-0.5 min-w-0">
                {slot(key, hour)}
              </DropCell>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(e) => setDragging((e.active.data.current?.task as Task) ?? null)}
      onDragEnd={drop}
      onDragCancel={() => setDragging(null)}
    >
      {/* relative: keeps the pills' hidden (sr-only) text inside this scroller, not stretching the page. */}
      <div className={cn("relative h-full w-full min-h-0 min-w-0", isMobile ? "overflow-y-auto overflow-x-hidden pb-24" : "flex")} data-testid="task-calendar">
        <div className={cn("min-w-0", isMobile ? (mode === "month" ? "" : "h-[70vh]") : "flex-1 overflow-y-auto", isLoading && "opacity-60")}>
          {mode === "month" ? month : timeGrid}
        </div>
        {layers.tasks && <UnscheduledTray tasks={undated} total={undatedTotal} ctx={ctx} onOpenTask={onOpenTask} phone={isMobile} />}
      </div>
      <DragOverlay dropAnimation={null}>{dragging && <TaskPill task={dragging} ctx={ctx} ghost />}</DragOverlay>
    </DndContext>
  );
}

// ── Unscheduled ─────────────────────────────────────────────────────────────
const TRAY_SHOWN = 9;

function UnscheduledTray({ tasks, total, ctx, onOpenTask, phone }: {
  tasks: Task[]; total?: number; ctx: TaskListContext; onOpenTask: (task: Task) => void; phone: boolean;
}) {
  // Closed on a phone, open beside a desktop calendar, until someone says otherwise.
  // Worked out each time: `phone` is false for the very first render.
  const [chosen, setOpen] = useState<boolean | null>(null);
  const open = chosen ?? !phone;
  const [showDone, setShowDone] = useState(false);
  const [shown, setShown] = useState(TRAY_SHOWN);
  const openTasks = tasks.filter((t) => !ctx.isDone(t.status));
  const doneTasks = tasks.filter((t) => ctx.isDone(t.status));
  const list = showDone ? [...openTasks, ...doneTasks] : openTasks;
  const count = total ?? list.length;
  const visible = list.slice(0, shown);
  const left = list.length - visible.length;

  if (!open && !phone) {
    return (
      <aside className="w-10 flex-shrink-0 border-l border-border bg-background" data-testid="unscheduled-tray">
        <button type="button" onClick={() => setOpen(true)} aria-expanded={false} className="w-full py-3 flex flex-col items-center gap-2 text-xs" data-testid="button-toggle-unscheduled">
          <ChevronLeft className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="[writing-mode:vertical-rl] font-semibold">Unscheduled ({count})</span>
        </button>
      </aside>
    );
  }
  return (
    <aside className={cn("bg-background", phone ? "border-t border-border" : "w-[280px] flex-shrink-0 border-l border-border overflow-y-auto")} data-testid="unscheduled-tray">
      <div className="px-3.5 pt-2.5 pb-3">
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-2 w-full h-8 text-left" data-testid="button-toggle-unscheduled">
          {open ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
          <span className="text-[13px] font-semibold">Unscheduled</span>
          <span className="px-1.5 h-[18px] rounded-full bg-[hsl(var(--mdt-group))] text-[11px] leading-[18px] tabular-nums text-muted-foreground" data-testid="text-unscheduled-count">{count}</span>
        </button>
        {open && (
          <div className={phone ? "animate-in fade-in slide-in-from-top-2 duration-200 motion-reduce:animate-none" : undefined}>
            <p className="text-xs text-muted-foreground pb-2">Tasks without a due date. Drag onto a day to schedule.</p>
            {doneTasks.length > 0 && (
              <label className="flex items-center gap-2 pb-2 text-xs font-normal text-muted-foreground cursor-pointer">
                <Checkbox className="h-3.5 w-3.5 [&_svg]:h-3 [&_svg]:w-3" checked={showDone} onCheckedChange={(on) => setShowDone(!!on)} data-testid="toggle-unscheduled-done" />
                Show done ({doneTasks.length})
              </label>
            )}
            <div className="space-y-2">
              {visible.map((t) => {
                const done = ctx.isDone(t.status);
                const project = ctx.projectOf?.(t);
                return (
                  <DraggableTask key={t.id} task={t} className="cursor-grab active:cursor-grabbing">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpenTask(t)}
                      onKeyDown={(e) => { if (e.key === "Enter") onOpenTask(t); }}
                      className="flex items-center gap-2 min-h-[50px] rounded-lg border border-border bg-card px-2.5 py-1.5"
                      data-testid={`unscheduled-task-${t.id}`}
                    >
                      <TaskTick taskId={t.id} done={done} title={t.title} onChange={(d) => ctx.setDone(t.id, d)} />
                      <span className="flex-1 min-w-0">
                        <TaskTitle task={t} done={done} className="block truncate text-[13px]" />
                        {project ? <ProjectChip {...project} className="mt-0.5" /> : (
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {t.status ? `${taskStatusLabel(t.status, ctx.statusOptions)} · ` : ""}no due date
                          </span>
                        )}
                      </span>
                      <Assignees names={ctx.assigneesOf(t).names} size={20} avatarsOnly />
                    </div>
                  </DraggableTask>
                );
              })}
              {list.length === 0 && <p className="text-xs text-[hsl(var(--mdt-faint))] py-2">Every open task has a due date.</p>}
            </div>
            {left > 0 && (
              <button type="button" className="mt-2 h-7 text-xs font-medium text-primary hover:underline" onClick={() => setShown(shown + 50)} data-testid="button-unscheduled-more">
                Show {Math.min(left, 50)} more
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
