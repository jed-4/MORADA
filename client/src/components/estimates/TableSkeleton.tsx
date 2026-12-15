/**
 * A quiet table-shaped placeholder (round 5 §25): while a list or tab loads it
 * shows rows where the rows will be, instead of "Loading…" text.
 */
export function TableSkeleton({ rows = 6, testId = "table-skeleton" }: { rows?: number; testId?: string }) {
  return (
    <div className="flex flex-col" aria-busy="true" aria-label="Loading" data-testid={testId}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-[38px] items-center gap-3 border-b border-[#EFECE7] px-3 dark:border-[#36332F]">
          <div className="h-3 w-3 shrink-0 animate-pulse rounded-sm bg-[#EFECE7] dark:bg-[#36332F]" />
          <div className="h-3 animate-pulse rounded bg-[#EFECE7] dark:bg-[#36332F]" style={{ width: `${34 + ((i * 17) % 30)}%` }} />
          <div className="flex-1" />
          <div className="h-3 w-16 animate-pulse rounded bg-[#EFECE7] dark:bg-[#36332F]" />
          <div className="h-3 w-20 animate-pulse rounded bg-[#EFECE7] dark:bg-[#36332F]" />
        </div>
      ))}
    </div>
  );
}
