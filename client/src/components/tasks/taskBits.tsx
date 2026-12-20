/**
 * The small pieces every task screen draws the same way: who it's for, when
 * it's due, its status, priority and labels. One place, so the list, board,
 * calendar, phone cards and dialog can't disagree.
 */
import { forwardRef, useState } from "react";
import { CalendarDays, X } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { InitialsAvatar, TonePill } from "@/components/morada-data-table/bits";
import { useWeekStartDay } from "@/hooks/useWeekStartDay";
import { useTickPhase } from "@/lib/taskTickHold";
import { cn } from "@/lib/utils";
import { DUE_CHIPS, auDate, dayKey, dueChipDay, isTaskOverdue, overdueText, toDate } from "@shared/auDate";
import { companyTaskStatus } from "@shared/taskStatus";
import { uniqueNames } from "@shared/taskAssignees";
import { taskStatusLabel } from "@shared/taskStatusLabel";
import type { TaskOption } from "./taskTableParts";

export const OVERDUE_TEXT = "text-[#AE3737] dark:text-[#E58A8A]";
export const FAINT = "text-[hsl(var(--mdt-faint,var(--muted-foreground)))]";

const titleCase = (s: string) => s.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Only used when the company hasn't coloured its own options. */
const PRIORITY_COLOURS: Record<string, string> = { low: "#898680", medium: "#C4862D", high: "#D0653A", urgent: "#AE3737" };

export function priorityOf(key: string | null | undefined, options: TaskOption[]): { name: string; color: string } | null {
  if (!key) return null;
  const option = options.find((o) => o.key === key);
  return {
    name: titleCase(option?.name || key),
    color: option?.color || PRIORITY_COLOURS[key.toLowerCase()] || "#898680",
  };
}

export function PriorityLabel({ priority, options, dotOnly }: {
  priority: string | null | undefined;
  options: TaskOption[];
  dotOnly?: boolean;
}) {
  const p = priorityOf(priority, options);
  if (!p) return dotOnly ? null : <span className={FAINT}>—</span>;
  const dot = "h-[7px] w-[7px] rounded-full flex-shrink-0";
  if (dotOnly) {
    return <span role="img" aria-label={`${p.name} priority`} title={`${p.name} priority`} className={dot} style={{ backgroundColor: p.color }} />;
  }
  return (
    <span className="inline-flex items-center gap-2 min-w-0">
      <span className={dot} style={{ backgroundColor: p.color }} aria-hidden />
      <span className="truncate">{p.name}</span>
    </span>
  );
}

export function StatusPill({ status, options, caps }: { status: string | null | undefined; options: TaskOption[]; caps?: boolean }) {
  const key = companyTaskStatus(status, options);
  if (!key) return <span className={FAINT}>—</span>;
  return (
    <TonePill color={options.find((o) => o.key === key)?.color || undefined} caps={caps}>
      {taskStatusLabel(key, options)}
    </TonePill>
  );
}

export function LabelPills({ labels, options, max = 2 }: { labels: unknown; options: TaskOption[]; max?: number }) {
  const names = Array.isArray(labels) ? (labels as string[]).filter(Boolean) : [];
  if (names.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-1 min-w-0" title={names.join(", ")}>
      {names.slice(0, max).map((name) => (
        <TonePill key={name} color={options.find((o) => o.name === name)?.color || undefined} className="rounded-full max-w-[110px]">
          <span className="truncate">{name}</span>
        </TonePill>
      ))}
      {names.length > max && <span className={cn("text-xs", FAINT)}>+{names.length - max}</span>}
    </span>
  );
}

/** Avatar(s) and name(s); a dash only when nobody is on it. */
export function Assignees({ names: given, size = 22, avatarsOnly }: { names: string[]; size?: number; avatarsOnly?: boolean }) {
  const names = uniqueNames(given);
  if (names.length === 0) return avatarsOnly ? null : <span className={FAINT}>—</span>;
  return (
    <span className="inline-flex items-center gap-2 min-w-0" title={names.join(", ")}>
      <span className="flex -space-x-1.5 flex-shrink-0">
        {names.slice(0, 3).map((name, i) => <InitialsAvatar key={`${name}-${i}`} name={name} size={size} neutral />)}
      </span>
      <span className={avatarsOnly ? "sr-only" : "truncate"}>{names.join(", ")}</span>
    </span>
  );
}

/**
 * A task's done tick. Its clicks never open the task or start a drag.
 * `data-tick` marks its row while the tick waits (see index.css).
 */
export function TaskTick({ taskId, done: stored, title, onChange, className, testId }: {
  taskId: string;
  done: boolean;
  title: string | null | undefined;
  onChange: (done: boolean) => unknown;
  className?: string;
  testId?: string;
}) {
  const phase = useTickPhase(taskId);
  const done = stored || !!phase;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <span className="inline-flex" data-tick={phase} onClick={stop} onKeyDown={stop} onPointerDown={stop}>
      <Checkbox
        checked={done}
        onCheckedChange={(checked) => onChange(!!checked)}
        aria-label={done ? `Reopen ${title || "task"}` : `Mark ${title || "task"} done`}
        className={cn("rounded border-[1.5px] border-[#CFCAC2] dark:border-[#5A554F] data-[state=checked]:border-primary [&_svg]:h-3 [&_svg]:w-3", className)}
        data-testid={testId}
      />
    </span>
  );
}

/** A task's title, struck through from the moment it's ticked. */
export function TaskTitle({ task, done, className, openClass = "font-medium", testId }: {
  task: { id: string; title?: string | null };
  done: boolean;
  className?: string;
  openClass?: string;
  testId?: string;
}) {
  const ticked = !!useTickPhase(task.id);
  return (
    <span className={cn(className, done || ticked ? "line-through text-muted-foreground" : openClass)} data-testid={testId}>
      {task.title || "Untitled task"}
    </span>
  );
}

/** A task's project, tinted with the project's own colour. */
export function ProjectChip({ name, color, className, testId }: { name: string; color?: string | null; className?: string; testId?: string }) {
  return (
    <span className={cn("inline-flex min-w-0 max-w-full", className)} title={name} data-testid={testId}>
      <TonePill color={color || undefined} className="min-w-0 max-w-full"><span className="truncate">{name}</span></TonePill>
    </span>
  );
}

/** "09 Jan 2026", red with a small "Overdue" when it's open and past. */
export function DueDateText({ due, done, label = true, separator, className, testId }: {
  due: Date | string | null | undefined;
  done: boolean;
  /** Show the word as well as the colour. */
  label?: boolean;
  /** "·" between the two (phone cards). */
  separator?: boolean;
  className?: string;
  testId?: string;
}) {
  const text = auDate(due);
  if (!text) return null;
  const overdue = isTaskOverdue(due, done);
  return (
    <span
      className={cn("whitespace-nowrap tabular-nums", overdue ? OVERDUE_TEXT : "text-muted-foreground", className)}
      data-testid={testId}
      data-overdue={overdue || undefined}
    >
      {text}
      {overdue && (label
        ? <span className={separator ? undefined : "text-[11px] ml-1.5"}>{separator && " · "}Overdue</span>
        : <span className="sr-only"> Overdue</span>)}
    </span>
  );
}

export function DueDateChips({ onPick, onClear, className, rounded }: {
  onPick: (day: string) => void;
  /** Given only when there's a date to clear. */
  onClear?: () => void;
  className?: string;
  rounded?: boolean;
}) {
  const chip = cn(
    "h-6 px-1.5 text-xs font-medium whitespace-nowrap border border-border bg-card hover:bg-[hsl(var(--mdt-hover))]",
    rounded ? "rounded-full" : "rounded-md",
  );
  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)}>
      {DUE_CHIPS.map((c) => (
        <button key={c.id} type="button" className={chip} onClick={() => onPick(dueChipDay(c.days))} data-testid={`button-due-${c.id}`}>
          {c.label}
        </button>
      ))}
      {onClear && (
        <button type="button" className={cn(chip, "text-muted-foreground")} onClick={onClear} data-testid="button-due-clear">Clear</button>
      )}
    </div>
  );
}

/** A month to pick a day from, whatever opens it. `value` is yyyy-MM-dd or "". */
export function DayPopover({ value, onChange, children, chips }: {
  value: string;
  onChange: (day: string) => void;
  children: React.ReactNode;
  /** Today / Tmrw / +1 wk / Clear under the month. */
  chips?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const weekStartsOn = useWeekStartDay();
  const selected = toDate(value) ?? undefined;
  const pick = (day: string) => {
    setOpen(false);
    if (day !== value) onChange(day);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent className="w-auto p-0 mdt-scope" align="start" onClick={(e) => e.stopPropagation()}>
        <Calendar
          mode="single"
          weekStartsOn={weekStartsOn}
          selected={selected}
          defaultMonth={selected}
          onSelect={(d) => d && pick(dayKey(d))}
          initialFocus
        />
        {chips && <DueDateChips className="px-3 pb-3" onPick={pick} onClear={value ? () => pick("") : undefined} />}
      </PopoverContent>
    </Popover>
  );
}

/** The list's due date: click it to change it. */
export function DueDateCell({ due, done, onChange, testId }: {
  due: Date | string | null | undefined;
  done: boolean;
  /** yyyy-MM-dd, or "" to clear. */
  onChange: (day: string) => void;
  testId?: string;
}) {
  // The red says it; the words are on hover, so the date keeps to one line.
  const late = overdueText(due, done);
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <DayPopover value={dayKey(due)} onChange={onChange} chips>
        <button type="button" className="text-left whitespace-nowrap rounded px-1 -mx-1 h-7 hover:bg-black/5 dark:hover:bg-white/5" data-testid={testId}>
          {!due ? <span className={FAINT}>—</span> : !late ? <DueDateText due={due} done={done} /> : (
            <Tooltip delayDuration={200}>
              <TooltipTrigger asChild><span><DueDateText due={due} done={done} label={false} /></span></TooltipTrigger>
              <TooltipContent className="text-xs">{late}</TooltipContent>
            </Tooltip>
          )}
        </button>
      </DayPopover>
    </span>
  );
}

/** The dialog's due date: icon, date, and "Overdue" when it is. */
export const DueDateButton = forwardRef<
  HTMLButtonElement,
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value"> & { value: string; done: boolean; pill?: boolean }
>(({ value, done, pill, className, ...rest }, ref) => {
  const overdue = isTaskOverdue(value, done);
  return (
    <button
      ref={ref}
      type="button"
      {...rest}
      className={cn(
        "inline-flex items-center gap-2 h-7 text-[13px] whitespace-nowrap",
        pill ? "rounded-full border border-border bg-card px-2.5" : "rounded-md px-1.5 -mx-1.5 hover:bg-black/5 dark:hover:bg-white/5",
        overdue && OVERDUE_TEXT,
        pill && overdue && "border-transparent bg-[#FBEDED] dark:bg-[#4A2A2A]",
        !value && "text-muted-foreground",
        className,
      )}
    >
      <CalendarDays className="h-3.5 w-3.5 flex-shrink-0" />
      <span className={cn("tabular-nums", value && "font-medium")} data-testid="text-due-date">{auDate(value) || "Set a date"}</span>
      {overdue && <span className="text-xs" data-testid="text-overdue">Overdue</span>}
    </button>
  );
});
DueDateButton.displayName = "DueDateButton";

/** Names something that is narrowing the list, with one click to undo it. */
export function ClearableChip({ children, onClear, label, testId }: {
  children: React.ReactNode;
  onClear: () => void;
  label: string;
  testId?: string;
}) {
  return (
    <span className="inline-flex items-center gap-1 h-6 pl-2 pr-1 rounded-md bg-primary/10 text-primary text-xs font-medium whitespace-nowrap flex-shrink-0 max-w-[220px]" data-testid={testId}>
      <span className="truncate">{children}</span>
      <button type="button" onClick={onClear} aria-label={label} className="h-4 w-4 flex items-center justify-center rounded hover:bg-primary/15 flex-shrink-0">
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
