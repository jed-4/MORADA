/** The small pieces every schedule view draws the same way: the status pill, the trade's initials, the done box. */
import { Check } from "lucide-react";
import { initialsOf, scheduleStatusLook, type ScheduleStatusOption } from "@/lib/scheduleLook";
import { cn } from "@/lib/utils";

/** A dotless status pill, or a quiet dash when there's nothing to say. */
export function ScheduleStatusPill({ status, options, inHouseStatus, className }: {
  status: string | null | undefined;
  options: readonly ScheduleStatusOption[];
  inHouseStatus?: string | null;
  className?: string;
}) {
  const look = scheduleStatusLook(status, options, inHouseStatus);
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

/** Done or not: one rounded square. */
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
        "relative inline-flex h-[15px] w-[15px] flex-shrink-0 items-center justify-center rounded border transition-colors after:absolute after:-inset-2.5 after:content-['']",
        done ? "border-[#3B8160] bg-[#3B8160] text-white" : "border-[#C9C4BB] bg-card hover:border-[#3B8160] dark:border-muted-foreground/50",
        className,
      )}
      data-testid={testId}
    >
      {done && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
    </button>
  );
}
