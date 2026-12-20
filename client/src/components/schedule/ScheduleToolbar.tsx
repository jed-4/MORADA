/**
 * The one bar above a schedule.
 *
 *   Construction  Preconstruction  • Online     [⊟ ☰ ▦] [Week ⌄] [Today] | ⌕ ⏷  [🔒 Edit] [+ Add Item] ⋯
 *
 * Phone: the schedule's name, List / Timeline, filter, + and ⋯. Everything
 * else is in the ⋯ menu.
 */
import type { ReactNode } from "react";
import { Calendar as CalendarIcon, Check, ChevronDown, Filter, GanttChart, List as ListIcon, Lock, MoreHorizontal, Plus, X } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToolbarIconButton, ToolbarSearchToggle } from "@/components/layout/PageToolbar";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { SCHEDULE_ZOOMS, type CalendarScale, type ScheduleView, type ScheduleZoom } from "@/lib/scheduleLook";

export type ScheduleCategory = "construction" | "preconstruction";
const CATEGORY_LABEL: Record<ScheduleCategory, string> = { construction: "Construction", preconstruction: "Preconstruction" };
const CALENDAR_SCALES: { id: CalendarScale; label: string }[] = [
  { id: "month", label: "Month" },
  { id: "week", label: "Week" },
];
const VIEWS: { id: ScheduleView; label: string; icon: typeof ListIcon }[] = [
  { id: "gantt", label: "Gantt", icon: GanttChart },
  { id: "list", label: "List", icon: ListIcon },
  { id: "calendar", label: "Calendar", icon: CalendarIcon },
];

const control =
  "h-[26px] inline-flex items-center justify-center gap-1 rounded-md border border-[hsl(var(--sheet-border))] bg-card px-2 text-[11.5px] font-medium text-foreground whitespace-nowrap flex-shrink-0 transition-colors hover:bg-[hsl(var(--mdt-hover))] disabled:opacity-60 disabled:pointer-events-none";

export interface ScheduleToolbarProps {
  isTemplate: boolean;
  /** A template's category, where a job has its schedule tabs. */
  lead?: ReactNode;
  category: ScheduleCategory;
  onCategory: (c: ScheduleCategory) => void;
  hasPreconstruction: boolean;
  isOnline: boolean;
  onToggleOnline: () => void;
  view: ScheduleView;
  onView: (v: ScheduleView) => void;
  zoom: ScheduleZoom;
  onZoom: (z: ScheduleZoom) => void;
  calendarScale: CalendarScale;
  onCalendarScale: (s: CalendarScale) => void;
  onToday: () => void;
  search: string;
  onSearch: (q: string) => void;
  searchOpen: boolean;
  onSearchOpen: (open: boolean) => void;
  filterCount: number;
  filterPanel: ReactNode;
  /** Extra icons beside the filter (the activity feed). */
  extra?: ReactNode;
  /** A template's own buttons (Apply to Project). */
  actions?: ReactNode;
  locked: boolean;
  busy: boolean;
  onEdit: () => void;
  onSave: () => void;
  onDiscard: () => void;
  onAdd: () => void;
  /** The ⋯ menu's items. */
  menu: ReactNode;
}

export function ScheduleToolbar(p: ScheduleToolbarProps) {
  const isMobile = useIsMobile();
  const showsTimeline = p.view !== "list";
  const scaleLabel = p.view === "calendar"
    ? CALENDAR_SCALES.find((s) => s.id === p.calendarScale)?.label
    : SCHEDULE_ZOOMS.find((z) => z.id === p.zoom)?.label;
  const categories: ScheduleCategory[] = p.hasPreconstruction ? ["construction", "preconstruction"] : ["construction"];

  const search = (
    <ToolbarSearchToggle
      value={p.search}
      onChange={p.onSearch}
      open={p.searchOpen || !!p.search}
      onOpenChange={p.onSearchOpen}
      placeholder="Search schedule..."
      testId="input-search-schedule"
    />
  );

  const filter = (
    <Popover>
      <PopoverTrigger asChild>
        <ToolbarIconButton icon={Filter} label="Filter" count={p.filterCount} data-testid="button-filter" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 max-w-[calc(100vw-24px)] p-3 space-y-3" data-testid="popover-filters">{p.filterPanel}</PopoverContent>
    </Popover>
  );

  const scale = showsTimeline && (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={control} data-testid="button-timeline-scale" aria-label={`Scale: ${scaleLabel}`}>
          {scaleLabel}
          <ChevronDown className="h-3 w-3 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[110px]">
        {(p.view === "calendar" ? CALENDAR_SCALES : SCHEDULE_ZOOMS).map((s) => {
          const on = s.id === (p.view === "calendar" ? p.calendarScale : p.zoom);
          return (
            <DropdownMenuItem
              key={s.id}
              onClick={() => (p.view === "calendar" ? p.onCalendarScale(s.id as CalendarScale) : p.onZoom(s.id as ScheduleZoom))}
              className="text-xs"
              data-testid={`menu-scale-${s.id}`}
            >
              <span className="flex-1">{s.label}</span>
              {on && <Check className="h-3.5 w-3.5 text-primary" />}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  // A template has no today.
  const today = showsTimeline && !p.isTemplate && (
    <button type="button" className={control} onClick={p.onToday} data-testid="button-scroll-to-today">Today</button>
  );

  const online = !p.isTemplate && (
    <button
      type="button"
      onClick={p.onToggleOnline}
      title={p.isOnline ? "Online: shared outside your team. Press to take it offline." : "Offline: only your team can see it. Press to put it online."}
      className={cn(
        "inline-flex h-[18px] items-center gap-1.5 self-center rounded-full px-2 text-[10.5px] font-medium whitespace-nowrap flex-shrink-0",
        p.isOnline ? "bg-[#F1F8F4] text-[#2F6F4E] dark:bg-[#5EA882]/15 dark:text-[#8FD0AE]" : "bg-muted text-muted-foreground",
      )}
      data-testid="button-toggle-online"
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", p.isOnline ? "bg-[#3B8160]" : "bg-muted-foreground/60")} />
      {p.isOnline ? "Online" : "Offline"}
    </button>
  );

  const editing = p.locked ? (
    <button type="button" className={cn(control, "bg-[hsl(var(--mdt-group))]")} onClick={p.onEdit} disabled={p.busy} data-testid="button-edit-schedule">
      <Lock className="h-3 w-3" />
      Edit
    </button>
  ) : (
    <>
      <button type="button" className={cn(control, "border-[#CFE6D8] bg-[#F1F8F4] text-[#2F6F4E] hover:bg-[#E4F2EA] dark:border-[#5EA882]/30 dark:bg-[#5EA882]/15 dark:text-[#8FD0AE]")} onClick={p.onSave} disabled={p.busy} title="Save your changes and lock the schedule" data-testid="button-save-schedule">
        <Check className="h-3 w-3" />
        Save
      </button>
      <button type="button" className={cn(control, "text-[#AE3737] dark:text-[#E08585]")} onClick={p.onDiscard} disabled={p.busy} data-testid="button-discard-schedule">
        <X className="h-3 w-3" />
        Discard
      </button>
    </>
  );

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ToolbarIconButton icon={MoreHorizontal} label="More" data-testid="button-more-actions" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 max-h-[70vh] overflow-y-auto">{p.menu}</DropdownMenuContent>
    </DropdownMenu>
  );

  if (isMobile) {
    return (
      <div className="flex-shrink-0 border-b border-[hsl(var(--sheet-border))]" data-testid="schedule-toolbar">
        <div className="flex h-[42px] items-center gap-1.5 px-2.5">
          {p.lead ?? (p.hasPreconstruction ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="inline-flex h-8 min-w-0 items-center gap-1 text-[13px] font-semibold text-foreground" data-testid="button-schedule-category">
                  <span className="truncate">{CATEGORY_LABEL[p.category]}</span>
                  <ChevronDown className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {categories.map((c) => <DropdownMenuItem key={c} onClick={() => p.onCategory(c)} data-testid={`menu-category-${c}`}>{CATEGORY_LABEL[c]}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : <span className="min-w-0 truncate text-[13px] font-semibold text-foreground">Construction</span>)}
          <div className="flex-1" />
          <div role="group" aria-label="View" className="inline-flex h-7 flex-shrink-0 rounded-md bg-[hsl(var(--mdt-group))] p-0.5">
            {(["list", "gantt"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={p.view === v}
                onClick={() => p.onView(v)}
                className={cn("rounded px-2.5 text-xs", p.view === v ? "bg-card font-medium text-foreground shadow-sm" : "text-muted-foreground")}
                data-testid={`button-view-${v}`}
              >
                {v === "list" ? "List" : "Timeline"}
              </button>
            ))}
          </div>
          {filter}
          <button type="button" onClick={p.onAdd} disabled={p.busy} aria-label="Add item" className="inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-60" data-testid="button-add-item">
            <Plus className="h-4 w-4" />
          </button>
          {menu}
        </div>
        {/* A second row only when there's something to put in it: the timeline's
            scale, a search, or an edit waiting to be saved. */}
        {(showsTimeline || !p.locked || p.searchOpen || !!p.search) && (
          <div className="flex h-[34px] items-center gap-1.5 overflow-x-auto px-2.5 pb-1.5 hide-scrollbar">
            {scale}
            {today}
            {search}
            <div className="flex-1" />
            {!p.locked && editing}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-[38px] flex-shrink-0 items-stretch gap-3 border-b border-[hsl(var(--sheet-border))] pl-3.5 pr-3" data-testid="schedule-toolbar">
      <div className="flex min-w-0 items-stretch gap-3.5 overflow-hidden">
        {p.lead ?? (
          <div role="tablist" className="flex items-stretch gap-3.5">
            {categories.map((c) => {
              const on = c === p.category;
              return (
                <button
                  key={c}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => p.onCategory(c)}
                  className={cn("relative text-xs whitespace-nowrap", on ? "font-semibold text-foreground" : "font-medium text-muted-foreground hover:text-foreground")}
                  data-testid={`tab-${c}`}
                >
                  {CATEGORY_LABEL[c]}
                  {on && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />}
                </button>
              );
            })}
          </div>
        )}
        {online}
      </div>
      <div className="flex-1" />
      <div className="flex flex-shrink-0 items-center gap-1.5">
        <div role="group" aria-label="View" className="inline-flex h-[26px] rounded-md bg-[hsl(var(--mdt-group))] p-0.5">
          {VIEWS.map(({ id, label, icon: Icon }) => {
            const on = id === p.view;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={on}
                aria-label={label}
                title={label}
                onClick={() => p.onView(id)}
                className={cn(
                  "inline-flex h-[22px] w-6 items-center justify-center rounded border",
                  on ? "border-[hsl(var(--sheet-border))] bg-card text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
                data-testid={`button-view-${id}`}
              >
                <Icon className="h-3.5 w-3.5" />
              </button>
            );
          })}
        </div>
        {scale}
        {today}
        <div className="mx-0.5 h-4 w-px bg-[hsl(var(--sheet-border))]" />
        {search}
        {filter}
        {p.extra}
        {p.actions}
        {editing}
        <button type="button" onClick={p.onAdd} disabled={p.busy} className="inline-flex h-[26px] flex-shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-60" data-testid="button-add-item">
          <Plus className="h-3 w-3" />
          Add Item
        </button>
        {menu}
      </div>
    </div>
  );
}
