/**
 * The one toolbar of the project, workspace and all-projects task pages.
 * Saved views are tabs on the left; on the right, one quiet run of icons
 * (List/Board/Calendar, search, filter, group, display) and Add Task.
 */
import type { FilterState } from "@/components/FilterPanel";
import { PageToolbar, ToolbarSearchToggle } from "@/components/layout/PageToolbar";
import { useIsMobile } from "@/hooks/use-mobile";
import { CalendarDisplayButton, CalendarNav, type TaskCalendarState } from "./TaskCalendar";
import { ClearableChip } from "./taskBits";
import { ActiveQuickFilters, ChipRow, QUICK_FILTERS, SHOW_ALSO, TaskViewSwitch, type TaskViewMode } from "./taskToolbar";
import type { useTaskViews } from "./useTaskViews";

export function TasksPageToolbar({ testId, mode, onMode, views, filters, onFilters, filterButton, search, calendar, layoutButtons, action }: {
  testId: string;
  mode: TaskViewMode;
  onMode: (mode: TaskViewMode) => void;
  views: ReturnType<typeof useTaskViews>;
  filters: FilterState;
  onFilters: (next: FilterState) => void;
  filterButton: React.ReactNode;
  search: { value: string; onChange: (v: string) => void; open: boolean; onOpenChange: (open: boolean) => void };
  calendar: TaskCalendarState;
  /** Group and Display, for the list or the board. */
  layoutButtons: React.ReactNode;
  action: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  const isCalendar = mode === "calendar";
  const searching = isMobile && search.open;
  const searchBox = <ToolbarSearchToggle {...search} placeholder="Search tasks…" className={isMobile ? "w-full min-w-0 flex-shrink" : undefined} testId="input-search-tasks" />;
  const modeSwitch = <TaskViewSwitch value={mode} onChange={onMode} />;
  const chips = !!filters.search || [...QUICK_FILTERS, ...SHOW_ALSO].some((q) => q.on(filters));
  const narrowing = chips && (
    // The tabs give way first: they scroll, a chip cut short doesn't read.
    <div className="flex min-w-0 max-w-[50%] flex-shrink-0"><ChipRow>
      {filters.search && (
        <ClearableChip onClear={() => onFilters({ ...filters, search: undefined })} label="Clear the saved search" testId="chip-saved-search">Search: {filters.search}</ClearableChip>
      )}
      <ActiveQuickFilters filters={filters} onChange={onFilters} />
    </ChipRow></div>
  );
  return (
    <PageToolbar
      testId={testId}
      // Phone: an open search has the row to itself.
      search={searching ? searchBox : undefined}
      filter={isMobile && !searching ? modeSwitch : undefined}
      tabs={isMobile
        ? (isCalendar
          ? (
            <ChipRow>
              <CalendarNav state={calendar} />
              {narrowing}
              {views.views.length > 0 && <div className="flex flex-shrink-0 h-[34px] -my-[5px] ml-2">{views.tabs}</div>}
            </ChipRow>
          )
          : (chips || views.views.length > 0) && <div className="flex items-stretch gap-2 min-w-0 flex-1">{views.tabs}{narrowing}</div>)
        : <div className="flex items-stretch gap-3 min-w-0">{views.tabs}{narrowing}</div>}
      right={searching ? undefined : (
        <>
          {isCalendar && !isMobile && <div className="flex items-center gap-1.5 mr-2"><CalendarNav state={calendar} /></div>}
          {!isMobile && <span className="mr-1 flex">{modeSwitch}</span>}
          {searchBox}
          {filterButton}
          {isCalendar ? <CalendarDisplayButton state={calendar} /> : layoutButtons}
        </>
      )}
      action={action}
    />
  );
}
