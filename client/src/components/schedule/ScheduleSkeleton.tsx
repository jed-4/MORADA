/** What a schedule looks like while it loads: its toolbar, its tree and its bars, in grey. */
import { cn } from "@/lib/utils";

const bone = "rounded bg-[hsl(var(--mdt-group))] animate-pulse motion-reduce:animate-none";
// [phase?, name width, bar start %, bar width %]
const ROWS: [boolean, number, number, number][] = [
  [true, 120, 4, 34], [false, 90, 4, 12], [false, 130, 14, 18], [false, 110, 26, 12],
  [true, 90, 34, 40], [false, 140, 34, 14], [false, 100, 44, 22], [false, 120, 60, 10], [false, 80, 66, 8],
  [true, 100, 70, 26], [false, 130, 70, 12], [false, 110, 80, 14],
];

export function ScheduleSkeleton({ toolbar = true }: { toolbar?: boolean }) {
  return (
    <div className="flex h-full flex-col overflow-hidden bg-background" role="status" aria-label="Loading schedule" data-testid="schedule-skeleton">
      {toolbar && (
        <div className="flex h-[38px] flex-shrink-0 items-center gap-3 border-b border-[hsl(var(--sheet-border))] px-3.5">
          <div className={cn(bone, "h-3 w-20")} />
          <div className={cn(bone, "h-3 w-24")} />
          <div className="flex-1" />
          <div className={cn(bone, "hidden h-[26px] w-20 sm:block")} />
          <div className={cn(bone, "hidden h-[26px] w-16 sm:block")} />
          <div className={cn(bone, "h-[26px] w-20")} />
        </div>
      )}
      <div className="h-11 flex-shrink-0 border-b border-[hsl(var(--sheet-border))]" />
      {ROWS.map(([phase, name, start, width], i) => (
        <div key={i} className={cn("flex flex-shrink-0 items-center border-b border-[hsl(var(--sheet-border)/0.6)]", phase ? "h-8 bg-[hsl(var(--mdt-hover))]" : "h-[38px]")}>
          <div className="flex w-full flex-shrink-0 items-center gap-3 px-3.5 sm:w-[440px] sm:border-r sm:border-[hsl(var(--sheet-border))] sm:self-stretch">
            <div className={cn(bone, "h-3")} style={{ width: name }} />
            <div className="flex-1" />
            {!phase && <div className={cn(bone, "h-4 w-16")} />}
            {!phase && <div className={cn(bone, "h-[22px] w-[22px] rounded-full")} />}
          </div>
          <div className="relative hidden h-full flex-1 sm:block">
            <div className={cn(bone, "absolute top-1/2 -translate-y-1/2", phase ? "h-1" : "h-6 rounded-[5px]")} style={{ left: `${start}%`, width: `${width}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}
