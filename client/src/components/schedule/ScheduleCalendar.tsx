/**
 * The schedule on a calendar. Month scrolls on down through the weeks, Week on
 * across the days, and the title follows what's on screen. Each item is one
 * solid bar in its Gantt colour across the days it runs. Phases aren't drawn:
 * the work inside them is.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addDays, addMonths, format, isSameMonth, startOfMonth, startOfWeek } from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ScheduleItem } from "@shared/schema";
import { dayKey } from "@shared/auDate";
import { useIsMobile } from "@/hooks/use-mobile";
import { useScrollTrack } from "@/hooks/useScrollTrack";
import { isItemDone, scheduleDay, scheduleItemLook, scheduleRange, type CalendarScale, type ScheduleStatusOption } from "@/lib/scheduleLook";
import { cn } from "@/lib/utils";
import { CALENDAR_WEEKS, WEEKS_EACH_WAY, dayIndex, weekIndex } from "@/utils/taskCalendar";

const NO_SCROLLBAR = "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden";

interface Event { item: ScheduleItem; from: number; to: number }
interface Placed extends Event { lane: number }

/** Puts overlapping items on their own lines, earliest first. */
function lanes(events: Event[]): Placed[] {
  const ends: number[] = [];
  return events.map((e) => {
    let lane = ends.findIndex((end) => end < e.from);
    if (lane < 0) lane = ends.length;
    ends[lane] = e.to;
    return { ...e, lane };
  });
}

export interface ScheduleCalendarProps {
  items: ScheduleItem[];
  /** Every item on the schedule, so a phase is known when its work is filtered out. */
  allItems: ScheduleItem[];
  scale: CalendarScale;
  onScale: (s: CalendarScale) => void;
  statusOptions: ScheduleStatusOption[];
  weekStartsOn: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  /** Where it opens: today, or a template's Day 1. */
  opensOn: Date;
  /** Each change of this jumps to `opensOn`'s today. */
  todayKey: number;
  openItemId: string | null;
  /** The item last clicked, highlighted the same way as an open one. */
  pickedId: string | null;
  onPick: (id: string) => void;
  onOpen: (item: ScheduleItem) => void;
  /** A template counts days instead of naming dates. */
  templateDay?: (d: Date) => number | null;
  templateTitle?: (d: Date, scale: CalendarScale) => string;
}

export function ScheduleCalendar(p: ScheduleCalendarProps) {
  const isMobile = useIsMobile();
  const isTemplate = !!p.templateDay;
  const origin = useMemo(() => addDays(startOfWeek(p.opensOn, { weekStartsOn: p.weekStartsOn }), -7 * WEEKS_EACH_WAY), [p.weekStartsOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const [title, setTitle] = useState(p.opensOn);
  const [jump, setJump] = useState(0);
  /** The day it's at, which a jump or a change of scale starts from. */
  const at = useRef(p.opensOn);

  const goTo = useCallback((d: Date) => { at.current = d; setTitle(d); setJump((n) => n + 1); }, []);
  const moved = useCallback((now: Date, middle: Date) => {
    at.current = now;
    setTitle((t) => (isTemplate ? dayKey(t) === dayKey(middle) : isSameMonth(t, middle)) ? t : middle);
  }, [isTemplate]);
  const firstToday = useRef(p.todayKey);
  useEffect(() => {
    if (firstToday.current === p.todayKey) return;
    firstToday.current = p.todayKey;
    goTo(new Date());
  }, [p.todayKey, goTo]);

  const events = useMemo<Event[]>(() => {
    const phases = new Set(p.allItems.map((i) => i.parentItemId).filter(Boolean));
    const out: Event[] = [];
    for (const item of p.items) {
      if (phases.has(item.id)) continue;
      const start = scheduleDay(item.startDate);
      if (!start) continue;
      const from = dayIndex(origin, start);
      out.push({ item, from, to: Math.max(from, dayIndex(origin, scheduleDay(item.endDate) ?? start)) });
    }
    return out.sort((a, b) => a.from - b.from || b.to - a.to);
  }, [p.items, p.allItems, origin]);

  const step = (by: 1 | -1) => goTo(p.scale === "month" ? addMonths(startOfMonth(at.current), by) : addDays(at.current, 7 * by));
  const arrow = "inline-flex h-[26px] w-[26px] items-center justify-center rounded-md border border-[hsl(var(--sheet-border))] bg-card hover:bg-[hsl(var(--mdt-hover))]";
  const grid: GridProps = { ...p, origin, events, at, jump, moved, isMobile, today: dayKey(new Date()), openWeek: (d) => { goTo(d); p.onScale("week"); } };
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="calendar-view">
      <div className="flex h-10 flex-shrink-0 items-center gap-1.5 border-b border-[hsl(var(--sheet-border))] px-3.5">
        <span className="flex-1 text-sm font-semibold" aria-live="polite" data-testid="text-calendar-title">
          {p.templateTitle ? p.templateTitle(title, p.scale) : format(title, "MMMM yyyy")}
        </span>
        <button type="button" className={arrow} aria-label={`Previous ${p.scale}`} onClick={() => step(-1)} data-testid="button-calendar-prev"><ChevronLeft className="h-3.5 w-3.5" /></button>
        <button type="button" className={arrow} aria-label={`Next ${p.scale}`} onClick={() => step(1)} data-testid="button-calendar-next"><ChevronRight className="h-3.5 w-3.5" /></button>
      </div>
      <div className="min-h-0 flex-1">{p.scale === "month" ? <Month {...grid} /> : <Week {...grid} />}</div>
    </div>
  );
}

interface GridProps extends ScheduleCalendarProps {
  origin: Date;
  events: Event[];
  at: React.MutableRefObject<Date>;
  jump: number;
  moved: (now: Date, middle: Date) => void;
  isMobile: boolean;
  today: string;
  openWeek: (d: Date) => void;
}

function useJump(jump: number, go: () => void) {
  const seen = useRef(jump);
  useEffect(() => {
    if (seen.current === jump) return;
    seen.current = jump;
    go();
  }, [jump]); // eslint-disable-line react-hooks/exhaustive-deps
}

function Bar({ e, p, style, cutLeft, cutRight }: { e: Event; p: GridProps; style: React.CSSProperties; cutLeft?: boolean; cutRight?: boolean }) {
  const look = scheduleItemLook(e.item, p.statusOptions);
  const open = p.openItemId === e.item.id || p.pickedId === e.item.id;
  return (
    <button
      type="button"
      // A click picks it out and a double-click opens it. A tap, or Enter on the keyboard, opens it.
      onClick={(ev) => (p.isMobile || ev.detail === 0 ? p.onOpen(e.item) : p.onPick(e.item.id))}
      onDoubleClick={() => p.onOpen(e.item)}
      title={[e.item.name, p.templateDay ? "" : scheduleRange(e.item.startDate, e.item.endDate), look.label, e.item.assignedToName].filter(Boolean).join(" · ")}
      className={cn(
        "absolute z-[1] flex items-center overflow-clip text-left font-medium hover:brightness-95",
        p.isMobile && p.scale === "month" ? "h-[16px] px-1 text-[9.5px]" : "h-5 px-1.5 text-[11px]",
        !cutLeft && "rounded-l-[5px]", !cutRight && "rounded-r-[5px]",
        open && "ring-2 ring-primary ring-offset-1 ring-offset-card",
      )}
      style={{ ...style, backgroundColor: look.bar, color: look.ink }}
      data-testid={`calendar-item-${e.item.id}`}
    >
      {/* Stays in view while its bar scrolls off to the left. */}
      <span className={cn("sticky left-1 truncate", isItemDone(e.item, p.statusOptions) && "line-through decoration-1")}>{e.item.name}</span>
    </button>
  );
}

function DayLabel({ day, p }: { day: Date; p: GridProps }) {
  if (p.templateDay) {
    const n = p.templateDay(day);
    return <span className="text-[11px] text-muted-foreground">{n ? `Day ${n}` : ""}</span>;
  }
  if (dayKey(day) === p.today) return <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground" data-testid="calendar-today">{day.getDate()}</span>;
  return <span className={cn("text-[11px] tabular-nums", day.getDate() === 1 ? "font-semibold text-foreground" : "text-muted-foreground")}>{day.getDate() === 1 ? format(day, p.isMobile ? "MMM" : "d MMM") : day.getDate()}</span>;
}

const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

/** Weeks, one under the other, for as far as you scroll. */
function Month(p: GridProps) {
  const { origin, at, moved, isMobile } = p;
  const opensOn = (d: Date) => weekIndex(origin, startOfMonth(d));
  const track = useScrollTrack({
    count: CALENDAR_WEEKS, perView: 5, minStep: isMobile ? 92 : 112, overscan: 3, start: opensOn(at.current),
    onMove: (first, shown) => {
      const middle = addDays(origin, Math.floor(first + shown * 0.45) * 7 + 3);
      moved(isSameMonth(at.current, middle) ? at.current : startOfMonth(middle), middle);
    },
  });
  useJump(p.jump, () => track.scrollTo(opensOn(at.current)));
  const pitch = isMobile ? 18 : 23;
  const fits = Math.max(1, Math.floor((track.step - 28 - 14) / pitch));
  const weeks = track.step ? Array.from({ length: track.to - track.from + 1 }, (_, i) => track.from + i) : [];
  return (
    <div className="flex h-full flex-col">
      <div className="grid flex-shrink-0 grid-cols-7 border-b border-[hsl(var(--sheet-border))]">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex h-7 items-center px-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{format(addDays(origin, i), isMobile ? "EEEEE" : "EEE")}</div>
        ))}
      </div>
      <div ref={track.ref} className={cn("relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain", NO_SCROLLBAR)} tabIndex={0} aria-label="Calendar weeks" data-testid="calendar-scroll">
        <div className="relative" style={{ height: CALENDAR_WEEKS * track.step }}>
          {weeks.map((week) => {
            const a = week * 7;
            const placed = lanes(p.events.filter((e) => e.from <= a + 6 && e.to >= a));
            const room = placed.some((e) => e.lane > fits) ? fits : fits + 1;
            return (
              <div key={week} className="absolute inset-x-0 grid grid-cols-7" style={{ top: week * track.step, height: track.step }}>
                {Array.from({ length: 7 }, (_, i) => {
                  const day = addDays(origin, a + i);
                  const more = placed.filter((e) => e.lane >= room && e.from <= a + i && e.to >= a + i).length;
                  return (
                    <div key={i} className={cn("relative min-w-0 border-b border-[hsl(var(--sheet-border))] px-1.5 pt-1", i !== 6 && "border-r", isWeekend(day) && "bg-[#FAF8F5] dark:bg-muted/20")} data-testid={`calendar-day-${dayKey(day)}`}>
                      <DayLabel day={day} p={p} />
                      {more > 0 && <button type="button" onClick={() => p.openWeek(day)} className="absolute bottom-0.5 left-1.5 text-[10px] text-muted-foreground hover:text-foreground">+{more}{isMobile ? "" : " more"}</button>}
                    </div>
                  );
                })}
                {placed.filter((e) => e.lane < room).map((e) => {
                  const from = Math.max(e.from, a);
                  const to = Math.min(e.to, a + 6);
                  const cutLeft = e.from < a;
                  const cutRight = e.to > a + 6;
                  return (
                    <Bar
                      key={e.item.id} e={e} p={p} cutLeft={cutLeft} cutRight={cutRight}
                      style={{
                        top: 27 + e.lane * pitch,
                        left: `calc(${((from - a) / 7) * 100}% + ${cutLeft ? 0 : 3}px)`,
                        width: `calc(${((to - from + 1) / 7) * 100}% - ${(cutLeft ? 0 : 3) + (cutRight ? 0 : 4)}px)`,
                      }}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Days, side by side, for as far as you scroll. */
function Week(p: GridProps) {
  const { origin, at, moved, isMobile } = p;
  const opensOn = (d: Date) => weekIndex(origin, d) * 7;
  const count = CALENDAR_WEEKS * 7;
  const track = useScrollTrack({
    horizontal: true, count, perView: isMobile ? 4 : 7, minStep: 1, overscan: 4, start: isMobile ? dayIndex(origin, at.current) : opensOn(at.current),
    onMove: (first, shown) => moved(addDays(origin, Math.round(first)), addDays(origin, Math.floor(first + shown / 2))),
  });
  useJump(p.jump, () => track.scrollTo(isMobile ? dayIndex(origin, at.current) : opensOn(at.current)));
  // Packed once for the whole job, so nothing changes line as it scrolls.
  const placed = useMemo(() => lanes(p.events), [p.events]);
  const height = (placed.reduce((m, e) => Math.max(m, e.lane + 1), 0)) * 26 + 24;
  const days = track.step ? Array.from({ length: track.to - track.from + 1 }, (_, i) => track.from + i) : [];
  const width = count * track.step;
  return (
    <div ref={track.ref} className={cn("relative h-full overflow-auto overscroll-contain", NO_SCROLLBAR)} tabIndex={0} aria-label="Calendar days" data-testid="calendar-scroll">
      <div className="sticky top-0 z-10 h-11 border-b border-[hsl(var(--sheet-border))] bg-card" style={{ width }}>
        {days.map((n) => {
          const day = addDays(origin, n);
          return (
            <div key={n} className="absolute top-0 flex h-full items-center gap-1.5 border-r border-[hsl(var(--sheet-border))] px-2" style={{ left: n * track.step, width: track.step }} data-testid={`calendar-day-${dayKey(day)}`}>
              <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">{format(day, "EEE")}</span>
              <DayLabel day={day} p={p} />
            </div>
          );
        })}
      </div>
      <div className="relative" style={{ width, height, minHeight: "calc(100% - 44px)" }}>
        {days.map((n) => <div key={n} className={cn("absolute inset-y-0 border-r border-[hsl(var(--sheet-border))]", isWeekend(addDays(origin, n)) && "bg-[#FAF8F5] dark:bg-muted/20")} style={{ left: n * track.step, width: track.step }} />)}
        {placed.filter((e) => e.to >= track.from && e.from <= track.to).map((e) => (
          <Bar key={e.item.id} e={e} p={p} style={{ top: 10 + e.lane * 26, left: e.from * track.step + 3, width: (e.to - e.from + 1) * track.step - 7 }} />
        ))}
      </div>
    </div>
  );
}
