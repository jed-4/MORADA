/**
 * The status filter (estimates round 5 §28): one checklist used on the
 * estimates list (lifecycle statuses) and in an estimate (line statuses).
 *
 * Every status is ticked to start; untick to hide. "Select all" / "Clear" at
 * the top, "Only" on a row's hover isolates it. Desktop: a small popover from
 * the filter icon. Phone: the same list as a bottom sheet.
 *
 * Remembered per person per page in the view-preference store
 * (`/api/user-view-preferences`), under its own key so it never overwrites a
 * page's other saved settings.
 */
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Filter, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Drawer, DrawerContent, DrawerTitle } from "@/components/ui/drawer";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  clearAllStatuses,
  hiddenAmong,
  onlyStatus,
  parseHiddenStatuses,
  selectAllStatuses,
  statusFilterChipLabel,
  toggleStatus,
  type StatusFilterOption,
} from "./statusFilterModel";

/** The saved hidden statuses for one page. Writes only when you change them. */
export function useStatusFilterPref(viewKey: string): [string[], (next: string[]) => void] {
  const { data, isFetched } = useQuery<{ preferences?: { hidden?: unknown } } | null>({
    queryKey: ["/api/user-view-preferences", viewKey],
    staleTime: Infinity,
  });
  const [hidden, setHiddenState] = useState<string[]>([]);
  const touched = useRef(false);
  useEffect(() => {
    if (!isFetched || touched.current) return;
    setHiddenState(parseHiddenStatuses(data?.preferences?.hidden));
  }, [isFetched, data]);
  const save = useMutation({
    mutationFn: (next: string[]) =>
      apiRequest("/api/user-view-preferences", "POST", { viewKey, preferences: { hidden: next } }),
    onSuccess: (_d, next) => queryClient.setQueryData(["/api/user-view-preferences", viewKey], { preferences: { hidden: next } }),
  });
  const setHidden = (next: string[]) => {
    touched.current = true;
    setHiddenState(next);
    save.mutate(next);
  };
  return [hidden, setHidden];
}

function Dot({ option }: { option: StatusFilterOption }) {
  return (
    <span
      className={cn("h-1.5 w-1.5 shrink-0 rounded-full", option.dotColor ? "" : option.dotClass ?? "bg-[#898680]")}
      style={option.dotColor ? { backgroundColor: option.dotColor } : undefined}
      aria-hidden
    />
  );
}

function Checklist({
  options,
  hidden,
  onChange,
  testId,
}: {
  options: StatusFilterOption[];
  hidden: string[];
  onChange: (next: string[]) => void;
  testId: string;
}) {
  const keys = options.map((o) => o.key);
  return (
    <div className="flex flex-col" data-testid={`${testId}-list`}>
      <div className="flex items-center justify-between px-2 pb-1.5 pt-0.5 text-[12px]">
        <span className="font-medium text-[#6B6561] dark:text-[#A39E98]">Status</span>
        <span className="flex items-center gap-2">
          <button type="button" className="text-primary hover:underline" onClick={() => onChange(selectAllStatuses())} data-testid={`${testId}-select-all`}>
            Select all
          </button>
          <span className="text-[#C9C5BF]" aria-hidden>·</span>
          <button type="button" className="text-primary hover:underline" onClick={() => onChange(clearAllStatuses(keys))} data-testid={`${testId}-clear`}>
            Clear
          </button>
        </span>
      </div>
      {options.map((o) => {
        const on = !hidden.includes(o.key);
        return (
          <div
            key={o.key}
            className="group flex h-8 items-center gap-2 rounded-[6px] px-2 text-[13px] hover:bg-[#F1EFEA] dark:hover:bg-[#36332F] md:h-7"
            data-testid={`${testId}-row-${o.key}`}
          >
            <button
              type="button"
              role="checkbox"
              aria-checked={on}
              onClick={() => onChange(toggleStatus(hidden, o.key))}
              className="flex min-w-0 flex-1 items-center gap-2 text-left"
              data-testid={`${testId}-check-${o.key}`}
            >
              <span
                className={cn(
                  "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border",
                  on ? "border-primary bg-primary text-white" : "border-[#C9C5BF] dark:border-[#5A5550]",
                )}
                aria-hidden
              >
                {on && <Check className="h-2.5 w-2.5" strokeWidth={3} />}
              </span>
              <Dot option={o} />
              <span className={cn("truncate", !on && "text-[#898680]")}>{o.label}</span>
            </button>
            <button
              type="button"
              className="hidden text-[12px] text-primary hover:underline group-hover:inline md:group-focus-within:inline"
              onClick={() => onChange(onlyStatus(keys, o.key))}
              data-testid={`${testId}-only-${o.key}`}
            >
              Only
            </button>
            <span className="w-6 shrink-0 text-right text-[12px] tabular-nums text-[#898680]" data-testid={`${testId}-count-${o.key}`}>
              {o.count}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The filter icon plus its checklist. `trigger` replaces the default toolbar
 * icon (the estimate grid has its own 24px button); `extra` adds content
 * under the checklist (the estimate's Type / Group filters).
 */
export function StatusFilter({
  options,
  hidden,
  onChange,
  testId = "status-filter",
  trigger,
  extra,
  extraActive = false,
  align = "start",
}: {
  options: StatusFilterOption[];
  hidden: string[];
  onChange: (next: string[]) => void;
  testId?: string;
  trigger?: (props: { active: boolean }) => React.ReactElement;
  extra?: React.ReactNode;
  /** Another filter in `extra` is on: the dot shows for that too. */
  extraActive?: boolean;
  align?: "start" | "end";
}) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const keys = options.map((o) => o.key);
  const active = hiddenAmong(hidden, keys).length > 0 || extraActive;
  const button = trigger ? (
    trigger({ active })
  ) : (
    <button
      type="button"
      aria-label={active ? "Filtered by status" : "Filter by status"}
      className={cn(
        "relative inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-md transition-colors",
        active ? "text-foreground" : "text-muted-foreground",
        "hover:bg-[hsl(var(--mdt-hover))] hover:text-foreground data-[state=open]:bg-[hsl(var(--mdt-hover))]",
      )}
    >
      <Filter className="h-3.5 w-3.5" />
      {active && <FilterDot />}
    </button>
  );
  const body = (
    <>
      <Checklist options={options} hidden={hidden} onChange={onChange} testId={testId} />
      {extra && <div className="mt-2 border-t border-[#EFECE7] pt-2 dark:border-[#36332F]">{extra}</div>}
    </>
  );

  if (isMobile) {
    return (
      <>
        <span onClick={() => setOpen(true)} data-testid={testId} className="inline-flex">
          {button}
        </span>
        <Drawer open={open} onOpenChange={setOpen} shouldScaleBackground={false}>
          <DrawerContent className="max-h-[85vh]" data-testid={`${testId}-sheet`}>
            <div className="px-4 pb-1 pt-2">
              <DrawerTitle className="text-base font-semibold">Filter</DrawerTitle>
            </div>
            <div className="overflow-y-auto px-2 pb-6">{body}</div>
          </DrawerContent>
        </Drawer>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild data-testid={testId}>
        {button}
      </PopoverTrigger>
      <PopoverContent align={align} className="w-60 p-1.5" data-testid={`${testId}-popover`}>
        {body}
      </PopoverContent>
    </Popover>
  );
}

/** The small plum dot on the filter icon when anything is hidden. */
export function FilterDot() {
  return <span className="absolute right-0.5 top-0.5 h-[5px] w-[5px] rounded-full bg-[#87749A]" data-testid="filter-active-dot" />;
}

/** "3 of 7 statuses ×" — shown in the toolbar while any status is hidden. */
export function StatusFilterChip({
  options,
  hidden,
  onReset,
  testId = "status-filter-chip",
}: {
  options: StatusFilterOption[];
  hidden: string[];
  onReset: () => void;
  testId?: string;
}) {
  const isMobile = useIsMobile();
  const keys = options.map((o) => o.key);
  const hiddenNow = hiddenAmong(hidden, keys);
  if (!hiddenNow.length) return null;
  // Phone toolbars are tight: "6/7" there, the full words on desktop.
  const label = isMobile ? `${keys.length - hiddenNow.length}/${keys.length}` : statusFilterChipLabel(hidden, keys);
  return (
    <span
      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] border border-[#E5E2DC] bg-[#F1EFEA] pl-2 pr-1 text-[12px] font-medium text-[#2C2825] dark:border-[#4A4641] dark:bg-[#36332F] dark:text-foreground"
      data-testid={testId}
      title={statusFilterChipLabel(hidden, keys)}
    >
      {label}
      <button
        type="button"
        aria-label="Show all statuses"
        className="inline-flex h-4 w-4 items-center justify-center rounded text-[#898680] hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
        onClick={onReset}
        data-testid={`${testId}-reset`}
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
