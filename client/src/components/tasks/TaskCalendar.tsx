/**
 * Tasks on a Month, Week or Day calendar, with the undated ones in a tray
 * beside it. Month scrolls on down through the weeks and Week on across the
 * days; ‹ › and Today jump. In the tray: drag one onto a day to give it a due date. The project's schedule
 * and meetings can be laid underneath, and are only asked for when they are.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  DndContext, DragOverlay, MeasuringStrategy, MouseSensor, TouchSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { addDays, format, isSameMonth, startOfMonth } from "date-fns";
import { ChevronDown, ChevronLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import type { Task } from "@shared/schema";
import { auDate, auTime, dayKey, isTaskOverdue, toDate } from "@shared/auDate";
import { taskStatusLabel } from "@shared/taskStatusLabel";
import { ToolbarIconButton } from "@/components/layout/PageToolbar";
import { ResponsivePanel } from "@/components/morada-data-table";
import { Checkbox } from "@/components/ui/checkbox";
import { useIsMobile } from "@/hooks/use-mobile";
import { useScrollTrack } from "@/hooks/useScrollTrack";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  CALENDAR_WEEKS, calendarDays, calendarOrigin, dayIndex, movedTimes, splitByDueDay, stepCalendar, weekIndex, type TaskCalendarMode,
} from "@/utils/taskCalendar";
import { Assignees, ProjectChip, TaskTick, TaskTitle } from "./taskBits";
import { Segmented, ToolbarChip } from "./taskToolbar";
import type { TaskListContext } from "./taskTableParts";

export interface CalendarLayers { tasks: boolean; schedule: boolean; meetings: boolean }

export interface TaskCalendarState {
  /** The day the month in the title comes from. */
  date: Date;
  mode: TaskCalendarMode; setMode: (m: TaskCalendarMode) => void;
  layers: CalendarLayers; setLayers: (l: CalendarLayers) => void;
  /** The days to load: the month on screen and the ones either side. */
  days: Date[];
  /** Scrolls to a day. */
  goTo: (d: Date, mode?: TaskCalendarMode) => void;
  step: (by: 1 | -1) => void;
  /** Counts the jumps, so going back to the same day still scrolls. */
  jump: number;
  /** The day in hand: where ‹ › count from and a change of range opens. */
  at: React.MutableRefObject<Date>;
  /** Told by the calendar as it scrolls: the day in hand, and the one the title follows. */
  moved: (at: Date, title: Date) => void;
}

export function useTaskCalendar(): TaskCalendarState {
  const at = useRef(new Date());
  const [date, setDate] = useState(() => at.current);
  const [mode, setRange] = useState<TaskCalendarMode>("month");
  const [jump, setJump] = useState(0);
  const [layers, setLayers] = useState<CalendarLayers>({ tasks: true, schedule: true, meetings: false });
  const month = format(date, "yyyy-MM");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const days = useMemo(() => calendarDays(date), [month]);
  const goTo = useCallback((d: Date, to?: TaskCalendarMode) => {
    at.current = d;
    setDate(d);
    if (to) setRange(to);
    setJump((n) => n + 1);
  }, []);
  const moved = useCallback((now: Date, title: Date) => {
    at.current = now;
    // Only a new month redraws the page; scrolling within one doesn't.
    setDate((d) => (isSameMonth(d, title) ? d : title));
  }, []);
  return {
    date, mode, layers, setLayers, days, jump, at, goTo, moved,
    setMode: (m) => goTo(at.current, m),
    step: (by) => goTo(stepCalendar(at.current, mode, by)),
  };
}

/** Month / Week / Day · ‹ Today › · December 2026, for the page's one toolbar. */
export function CalendarNav({ state }: { state: TaskCalendarState }) {
  const { date, goTo, step, mode, setMode } = state;
  const isMobile = useIsMobile();
  const arrow = "h-6 w-6 flex items-center justify-center rounded-md border border-border bg-card hover:bg-[hsl(var(--mdt-hover))] flex-shrink-0";
  return (
    <>
      {/* One width for every month, so the buttons hold still as it changes. */}
      <span className="min-w-[68px] md:min-w-[116px] text-sm font-semibold whitespace-nowrap px-1 md:text-right" aria-live="polite" data-testid="text-calendar-title">
        {format(date, mode === "day" ? "EEE dd MMM yyyy" : isMobile ? "MMM yyyy" : "MMMM yyyy")}
      </span>
      <button type="button" className={arrow} aria-label={`Previous ${mode}`} onClick={() => step(-1)} data-testid="button-calendar-prev"><ChevronLeft className="h-3.5 w-3.5" /></button>
      <ToolbarChip className="rounded-md" onClick={() => goTo(new Date())} data-testid="button-calendar-today">Today</ToolbarChip>
      <button type="button" className={arrow} aria-label={`Next ${mode}`} onClick={() => step(1)} data-testid="button-calendar-next"><ChevronRight className="h-3.5 w-3.5" /></button>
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

/** What's laid on the calendar: tasks, the schedule, meetings. */
export function CalendarDisplayButton({ state }: { state: TaskCalendarState }) {
  const { layers, setLayers } = state;
  const [open, setOpen] = useState(false);
  return (
    <ResponsivePanel
      open={open}
      onOpenChange={setOpen}
      title="Display"
      testId="panel-calendar-display"
      trigger={<ToolbarIconButton icon={SlidersHorizontal} label="Display" data-testid="button-calendar-display" />}
    >
      <div className="px-2 pt-3 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[hsl(var(--mdt-faint))]">On the calendar</div>
      {([["tasks", "Tasks"], ["schedule", "Schedule"], ["meetings", "Meetings"]] as const).map(([id, label]) => (
        <label key={id} className="flex items-center gap-2.5 h-8 px-2 rounded-md text-[13px] font-normal cursor-pointer hover:bg-[hsl(var(--mdt-hover))]">
          <Checkbox checked={layers[id]} onCheckedChange={(on) => setLayers({ ...layers, [id]: !!on })} data-testid={`calendar-layer-${id}`} />
          {label}
        </label>
      ))}
    </ResponsivePanel>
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
    placeholderData: keepPreviousData,
  });
  const { data: meetings } = useQuery<any[]>({
    queryKey: ["/api/meetings", "tasks", from, to],
    queryFn: () => apiRequest(`/api/meetings?startDate=${from}&endDate=${to}`, "GET"),
    enabled: layers.meetings,
    placeholderData: keepPreviousData,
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
function TaskPill({ task, ctx, onOpen, ghost, small, oneLine }: { task: Task; ctx: TaskListContext; onOpen?: () => void; ghost?: boolean; small?: boolean; oneLine?: boolean }) {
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
        small ? "block px-1 py-px text-[10px] leading-[14px] truncate" : cn("px-1.5 text-[11.5px] leading-[15px]", oneLine ? "block py-[3px] truncate" : "py-1 line-clamp-2"),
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

const HOURS = Array.from({ length: 18 }, (_, i) => i + 5); // 5 am – 10 pm
const HOUR_PX = 44;
/** The hour row a time sits in, or null without one. Early and late ones go in the end rows. */
const hourOf = (t?: string | null) => {
  const h = Number.parseInt(t ?? "", 10);
  return Number.isNaN(h) ? null : Math.min(Math.max(h, HOURS[0]), HOURS[HOURS.length - 1]);
};

const NO_SCROLLBAR = "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

/** What the month and the week both draw from. */
interface GridProps {
  state: TaskCalendarState;
  /** Where the scroll counts from. */
  origin: Date;
  today: string;
  isMobile: boolean;
  tasksOn: (key: string) => Task[];
  eventsOn: (key: string) => LayerEvent[];
  ctx: TaskListContext;
  onOpenTask: (task: Task) => void;
  dragging: boolean;
}

function DayNumber({ day, today, monthName, isMobile, onOpen }: { day: Date; today: boolean; monthName?: boolean; isMobile: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="flex items-center gap-1.5 h-6 text-xs whitespace-nowrap"
      onClick={onOpen}
      aria-label={`Open ${auDate(day)}`}
      data-testid={today ? "calendar-today" : undefined}
    >
      {today ? (
        <>
          <span className="h-[22px] min-w-[22px] px-1 rounded-full bg-primary text-primary-foreground font-semibold flex items-center justify-center tabular-nums">{day.getDate()}</span>
          {!isMobile && <span className="text-[11px] text-primary">Today</span>}
        </>
      ) : (
        // The months run on, so the 1st says which one starts.
        <span className={cn("px-0.5 tabular-nums", monthName && day.getDate() === 1 && "font-semibold")}>
          {monthName && day.getDate() === 1 ? format(day, isMobile ? "MMM" : "d MMM") : day.getDate()}
        </span>
      )}
    </button>
  );
}

/** Weeks, one under the other, for as far as you scroll. */
function MonthGrid({ state, origin, today, isMobile, tasksOn, eventsOn, ctx, onOpenTask, dragging }: GridProps) {
  const { at, jump, moved, goTo } = state;
  // A month opens on the week its 1st is in; today's opens on the month too.
  const opensOn = (d: Date) => weekIndex(origin, startOfMonth(d));
  const track = useScrollTrack({
    count: CALENDAR_WEEKS, perView: 5, minStep: isMobile ? 84 : 112, overscan: 3, start: opensOn(at.current), hold: dragging,
    onMove: (first, shown) => {
      // The title is the month that has the middle of the screen.
      const middle = addDays(origin, Math.floor(first + shown * 0.45) * 7 + 3);
      moved(isSameMonth(at.current, middle) ? at.current : startOfMonth(middle), middle);
    },
  });
  const { scrollTo } = track;
  const jumped = useRef(jump);
  useEffect(() => {
    if (jumped.current === jump) return;
    jumped.current = jump;
    scrollTo(opensOn(at.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump, scrollTo]);

  // What fits under the day's number, keeping a line for "+2 more".
  const fits = Math.max(1, Math.floor((track.step - (isMobile ? 42 : 50)) / (isMobile ? 18 : 25)));
  const weeks = track.step ? Array.from({ length: track.to - track.from + 1 }, (_, i) => track.from + i) : [];
  return (
    <div className="flex flex-col h-full min-w-0" data-testid="task-calendar-month">
      <div className="grid grid-cols-7 border-b border-border flex-shrink-0">
        {Array.from({ length: 7 }, (_, i) => addDays(origin, i)).map((day, i) => (
          <div key={i} className="h-[30px] px-2 flex items-center text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground border-r border-border last:border-r-0 min-w-0">
            {format(day, isMobile ? "EEEEE" : "EEE")}
          </div>
        ))}
      </div>
      <div ref={track.ref} className={cn("flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain", NO_SCROLLBAR)} tabIndex={0} aria-label="Calendar weeks" data-testid="calendar-scroll">
        <div className="relative" style={{ height: CALENDAR_WEEKS * track.step }}>
          {weeks.map((week) => (
            <div key={week} className="absolute inset-x-0 grid grid-cols-7" style={{ top: week * track.step, height: track.step }}>
              {Array.from({ length: 7 }, (_, i) => {
                const day = addDays(origin, week * 7 + i);
                const key = dayKey(day);
                const due = tasksOn(key);
                const also = eventsOn(key);
                // With nothing left over there's no "+ more" line to keep room for.
                const room = due.length + also.length <= fits + 1 ? fits + 1 : fits;
                const shownTasks = due.slice(0, room);
                const shownEvents = also.slice(0, room - shownTasks.length);
                const more = due.length + also.length - shownTasks.length - shownEvents.length;
                return (
                  <DropCell
                    key={key}
                    id={`day:${key}`}
                    day={key}
                    className={cn("min-w-0 overflow-hidden p-0.5 md:px-1.5 md:py-1 space-y-0.5 md:space-y-1 border-b border-border", i !== 6 && "border-r")}
                    testId={`calendar-day-${key}`}
                  >
                    <DayNumber day={day} today={key === today} monthName isMobile={isMobile} onOpen={() => goTo(day, "day")} />
                    {shownTasks.map((t) => <DraggableTask key={t.id} task={t}><TaskPill task={t} ctx={ctx} onOpen={() => onOpenTask(t)} small={isMobile} oneLine /></DraggableTask>)}
                    {shownEvents.map((e) => <LayerPill key={e.id} event={e} small={isMobile} />)}
                    {more > 0 && (
                      <button type="button" className="block text-[10px] leading-[14px] md:text-[11px] text-muted-foreground hover:text-foreground px-1" onClick={() => goTo(day, "day")}>
                        +{more}{isMobile ? "" : " more"}
                      </button>
                    )}
                  </DropCell>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Hours down, days across: a week that scrolls on sideways, or one day that doesn't. */
function TimeGrid({ state, origin, today, isMobile, tasksOn, eventsOn, ctx, onOpenTask, dragging }: GridProps) {
  const { at, date, jump, moved, goTo, mode } = state;
  const week = mode === "week";
  const gutter = isMobile ? 40 : 56;
  const opensOn = (d: Date) => (week ? weekIndex(origin, d) * 7 : 0);
  const track = useScrollTrack({
    horizontal: true, count: week ? CALENDAR_WEEKS * 7 : 1, perView: week ? 7 : 1, minStep: 1, inset: gutter,
    overscan: week ? 3 : 0, start: opensOn(at.current), hold: dragging,
    onMove: (first, shown) => {
      if (week) moved(addDays(origin, Math.round(first)), addDays(origin, Math.floor(first + shown / 2)));
    },
  });
  const { scrollTo } = track;
  const jumped = useRef(jump);
  useEffect(() => {
    if (jumped.current === jump) return;
    jumped.current = jump;
    scrollTo(opensOn(at.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jump, scrollTo]);

  const days = !track.step ? [] : week
    ? Array.from({ length: track.to - track.from + 1 }, (_, i) => addDays(origin, track.from + i))
    : [date];
  const narrow = isMobile && week;
  const width = gutter + (week ? CALENDAR_WEEKS * 7 : 1) * track.step;
  /** Holds the place of the days that aren't drawn. */
  const row = { display: "grid", width, gridTemplateColumns: `${gutter}px ${track.from * track.step}px repeat(${days.length}, ${track.step}px)` };
  const gutterCell = "sticky left-0 z-[5] bg-[hsl(var(--sheet))] border-r border-border";
  /** What sits in one day at one hour, or without a time (null). */
  const slot = (key: string, hour: number | null) => (
    <>
      {tasksOn(key).filter((t) => hourOf(t.startTime) === hour).map((t) => (
        <DraggableTask key={t.id} task={t}><TaskPill task={t} ctx={ctx} onOpen={() => onOpenTask(t)} small={narrow} /></DraggableTask>
      ))}
      {eventsOn(key).filter((e) => hourOf(e.startTime) === hour).map((e) => <LayerPill key={e.id} event={e} small={narrow} />)}
    </>
  );
  return (
    <div ref={track.ref} className={cn("h-full overflow-auto overscroll-contain min-w-0", NO_SCROLLBAR)} tabIndex={0} aria-label="Calendar days" data-testid={`task-calendar-${mode}`}>
      <div className="sticky top-0 z-10 bg-[hsl(var(--sheet))] border-b border-border" style={{ width }}>
        <div style={row}>
          <span className={gutterCell} /><span />
          {days.map((day) => (
            <div key={dayKey(day)} className="flex items-center gap-1 px-1 md:px-2 h-9 border-r border-border min-w-0 overflow-hidden">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{format(day, narrow ? "EEEEE" : "EEE")}</span>
              <DayNumber day={day} today={dayKey(day) === today} isMobile={isMobile} onOpen={() => goTo(day, "day")} />
            </div>
          ))}
        </div>
        <div className="border-t border-border" style={row}>
          <span className={cn(gutterCell, "px-1 pt-1 text-[10px] text-[hsl(var(--mdt-faint))]")}>{isMobile ? "" : "No time"}</span><span />
          {days.map((day) => {
            const key = dayKey(day);
            return (
              <DropCell key={key} id={`all:${key}`} day={key} testId={`calendar-day-${key}`} className="relative min-h-12 max-h-56 overflow-y-auto p-1 space-y-1 border-r border-border min-w-0">
                {slot(key, null)}
              </DropCell>
            );
          })}
        </div>
      </div>
      {HOURS.map((hour) => (
        <div key={hour} style={{ ...row, minHeight: HOUR_PX }}>
          <span className={cn(gutterCell, "px-1 text-[10px] text-right whitespace-nowrap tabular-nums text-[hsl(var(--mdt-faint))]")}>{hour % 12 === 0 ? 12 : hour % 12} {hour < 12 ? "am" : "pm"}</span><span />
          {days.map((day) => {
            const key = dayKey(day);
            return (
              <DropCell key={key} id={`hour:${key}:${hour}`} day={key} hour={hour} className="border-b border-r border-border p-0.5 space-y-0.5 min-w-0">
                {slot(key, hour)}
              </DropCell>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function TaskCalendar({ state, tasks, undatedTotal, ctx, projectId, onOpenTask, isLoading }: TaskCalendarProps) {
  const isMobile = useIsMobile();
  const { mode, layers } = state;
  const events = useLayerEvents(state, projectId);
  const { byDay, undated } = useMemo(() => splitByDueDay(tasks), [tasks]);
  const [dragging, setDragging] = useState<Task | null>(null);
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );
  const today = dayKey(new Date());
  const [origin] = useState(() => calendarOrigin(new Date()));

  const tasksOn = (key: string): Task[] => (layers.tasks ? byDay.get(key) ?? [] : []);
  const eventsOn = (key: string) => events.filter((e) => e.from <= key && key <= e.to);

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

  const grid: GridProps = { state, origin, today, isMobile, tasksOn, eventsOn, ctx, onOpenTask, dragging: !!dragging };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      // Days come and go as a drag scrolls the calendar along.
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={(e) => setDragging((e.active.data.current?.task as Task) ?? null)}
      onDragEnd={drop}
      onDragCancel={() => setDragging(null)}
    >
      <div className={cn("relative h-full w-full min-h-0 min-w-0 flex overflow-hidden", isMobile && "flex-col")} data-testid="task-calendar">
        <div className={cn("flex-1 min-w-0 min-h-0", isLoading && "opacity-60")}>
          {mode === "month" ? <MonthGrid {...grid} /> : <TimeGrid key={mode} {...grid} />}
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
    <aside className={cn("bg-background", phone ? "flex-shrink-0 max-h-[50%] overflow-y-auto border-t border-border" : "w-[280px] flex-shrink-0 border-l border-border overflow-y-auto")} data-testid="unscheduled-tray">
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
