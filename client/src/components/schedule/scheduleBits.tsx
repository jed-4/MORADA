/** The small pieces every schedule view draws the same way: the status pill and its picker, the trade's initials, the done circle, the progress ring. */
import { Check, GripVertical } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { clearedStatus, initialsOf, scheduleRange, scheduleStatusLook, type ScheduleStatusOption } from "@/lib/scheduleLook";
import { varianceLabel, type Variance } from "@shared/scheduleEngine";
import { cn } from "@/lib/utils";

/** A dotless status pill, or a quiet dash when there's nothing to say. */
export function ScheduleStatusPill({ status, options, className }: {
  status: string | null | undefined;
  options: readonly ScheduleStatusOption[];
  className?: string;
}) {
  const look = scheduleStatusLook(status, options);
  if (!look.label) return <span className={cn("text-xs text-muted-foreground/70", className)} aria-label="No status">—</span>;
  return (
    <span
      className={cn("inline-block max-w-full truncate rounded px-[7px] py-0.5 text-[10px] font-semibold uppercase leading-3 tracking-[0.3px]", className)}
      style={{ backgroundColor: look.chipBg, color: look.chipInk }}
      data-testid="schedule-status-pill"
    >
      {look.label}
    </span>
  );
}

/**
 * The pill, and pressing it changes it. Works on a locked schedule too, like
 * ticking an item done: Edit guards the plan, and this is how it's going.
 */
export function StatusPicker({ status, options, onPick, name, testId, className }: {
  status: string | null | undefined;
  options: readonly ScheduleStatusOption[];
  onPick: (status: string) => void;
  name: string;
  testId?: string;
  className?: string;
}) {
  const named = options.filter((o) => scheduleStatusLook(o.key, options).label);
  const pill = <ScheduleStatusPill status={status} options={options} />;
  if (!named.length) return pill;
  const none = clearedStatus(options);
  const isNone = !scheduleStatusLook(status, options).label;
  const row = (key: string, on: boolean) => (
    <DropdownMenuItem key={key} onSelect={() => { if (!on) onPick(key); }} className="h-7 gap-3 text-xs" data-testid={`status-option-${key}`}>
      <span className="flex-1"><ScheduleStatusPill status={key} options={options} /></span>
      {on && <Check className="h-3 w-3 text-muted-foreground" />}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          aria-label={`Status of ${name}`}
          className={cn("inline-flex min-h-[22px] min-w-[28px] max-w-full items-center justify-center rounded transition-shadow hover:ring-1 hover:ring-foreground/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[state=open]:ring-1 data-[state=open]:ring-primary", className)}
          data-testid={testId}
        >
          {pill}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="min-w-[150px]" onClick={(e) => e.stopPropagation()}>
        {named.map((o) => row(o.key, o.key === status))}
        {row(none, isNone)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How far along a group is, as a ring. The tooltip has the figures. */
export function ProgressRing({ percent, done, total, className }: { percent: number; done: number; total: number; className?: string }) {
  const p = Math.min(100, Math.max(0, percent));
  const r = 6.5;
  const around = 2 * Math.PI * r;
  const says = `${p}% · ${done} of ${total} done`;
  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <span role="img" aria-label={says} className={cn("inline-flex h-4 w-4 flex-shrink-0", className)} data-testid="schedule-progress-ring">
          <svg viewBox="0 0 16 16" className="h-4 w-4 -rotate-90" fill="none" strokeWidth="2.5">
            <circle cx="8" cy="8" r={r} className="stroke-[#E5E2DC] dark:stroke-muted-foreground/30" />
            {p > 0 && <circle cx="8" cy="8" r={r} stroke={p === 100 ? "#3B8160" : "#87749A"} strokeDasharray={`${(around * p) / 100} ${around}`} />}
          </svg>
        </span>
      </TooltipTrigger>
      <TooltipContent className="text-xs">{says}</TooltipContent>
    </Tooltip>
  );
}

/** "+3d behind", "-2d ahead", "On track". */
export const varianceText = (days: number) => `${varianceLabel(days)}${days > 0 ? " behind" : days < 0 ? " ahead" : ""}`;

/** How an item stands against the baseline it's being compared with. */
export function VariancePill({ variance, className }: { variance: Variance; className?: string }) {
  const { days } = variance;
  return (
    <span
      title={`Baseline: ${scheduleRange(variance.start, variance.end)} · ${varianceText(days)}`}
      className={cn(
        "inline-block flex-shrink-0 whitespace-nowrap rounded text-[10px] font-semibold leading-4 tabular-nums",
        days > 0 ? "bg-[#F9E9E7] px-1.5 text-[#AE3737] dark:bg-[#AE3737]/25 dark:text-[#F0A9A0]"
          : days < 0 ? "bg-[#E4F2EA] px-1.5 text-[#2F6F4E] dark:bg-[#2F6F4E]/30 dark:text-[#8FD0AE]"
          : "font-normal text-muted-foreground/80",
        className,
      )}
      data-testid="schedule-variance"
    >
      {varianceLabel(days)}
    </span>
  );
}

/** The grip that shows on hover, at the left of a row that can be moved. */
export function RowGrip({ onMouseDown, className, testId }: { onMouseDown: (e: React.MouseEvent) => void; className?: string; testId?: string }) {
  return (
    <span
      onMouseDown={onMouseDown}
      onClick={(e) => e.stopPropagation()}
      title="Drag to move. Drop on an item to put it inside."
      className={cn("z-10 flex h-5 w-3 flex-shrink-0 cursor-grab items-center justify-center rounded opacity-0 transition-opacity active:cursor-grabbing group-hover:opacity-100", className)}
      data-testid={testId ?? "drag-handle"}
    >
      <GripVertical className="h-3 w-3 text-muted-foreground" />
    </span>
  );
}

/** A trade or person as a neutral circle of initials. */
export function TradeAvatar({ name, size = 22 }: { name: string | null | undefined; size?: number }) {
  return (
    <span
      title={name || undefined}
      className="inline-flex flex-shrink-0 items-center justify-center rounded-full border border-[#E5E2DC] bg-[#F2EFE9] font-semibold text-[#6B6561] dark:border-border dark:bg-muted dark:text-muted-foreground"
      style={{ width: size, height: size, fontSize: size <= 20 ? 8 : 8.5 }}
    >
      {initialsOf(name) || "–"}
    </span>
  );
}

/** Done or not: one circle. Squares are for selecting rows. */
export function DoneBox({ done, onToggle, disabled, label, testId, className }: {
  done: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  label: string;
  testId?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onToggle?.(); }}
      className={cn(
        "relative inline-flex h-[15px] w-[15px] flex-shrink-0 items-center justify-center rounded-full border transition-colors after:absolute after:-inset-2.5 after:content-['']",
        done ? "border-[#3B8160] bg-[#3B8160] text-white" : "border-[#C9C4BB] bg-card hover:border-[#3B8160] dark:border-muted-foreground/50",
        className,
      )}
      data-testid={testId}
    >
      {done && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
    </button>
  );
}
