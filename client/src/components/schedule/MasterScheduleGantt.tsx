import { useState, useRef, useMemo, useCallback, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { TYPE_COLORS_HEX } from "@/lib/taskColors";
import {
  ChevronRight,
  ChevronDown,
  ChevronLeft,
  Filter,
  Calendar,
  GripVertical,
} from "lucide-react";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  closestCenter,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  format,
  differenceInDays,
  addDays,
  addWeeks,
  startOfWeek,
  eachWeekOfInterval,
  eachDayOfInterval,
} from "date-fns";
import { dayRange, fadeFill, inkOn } from "@/lib/scheduleLook";
import { useIsMobile } from "@/hooks/use-mobile";

const LEFT_PANEL_WIDTH = 240;
const PROJECT_ROW_HEIGHT = 36;
const ITEM_ROW_HEIGHT = 28;
const MIN_PIXELS_PER_DAY = 20;

interface MasterProject {
  id: string;
  name: string;
  color: string;
  category: "online" | "offline" | "prospective" | "scheduled" | "unscheduled";
  projectStartDate: string | null;
  projectEndDate: string | null;
  itemStartDate: string | null;
  itemEndDate: string | null;
  dateMode: string;
  customStartDate: string | null;
  customWeeks: number | null;
  isVisible: boolean;
  sortOrder: number;
  contractStartDate: string | null;
  contractEndDate: string | null;
  milestoneStartItemId: string | null;
  milestoneEndItemId: string | null;
  milestoneStartDate: string | null;
  milestoneEndDate: string | null;
}

interface ScheduleItem {
  id: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  assignedToName: string | null;
  assignedToColor: string | null;
}

function getProjectDates(project: MasterProject): { start: Date | null; end: Date | null } {
  const mode = project.dateMode || "auto";

  if (mode === "custom" && project.customStartDate && project.customWeeks) {
    const start = new Date(project.customStartDate);
    return { start, end: addWeeks(start, project.customWeeks) };
  }
  if (mode === "contract") {
    return {
      start: project.contractStartDate ? new Date(project.contractStartDate) : null,
      end: project.contractEndDate ? new Date(project.contractEndDate) : null,
    };
  }
  if (mode === "project") {
    return {
      start: project.projectStartDate ? new Date(project.projectStartDate) : null,
      end: project.projectEndDate ? new Date(project.projectEndDate) : null,
    };
  }
  if (mode === "milestone") {
    return {
      start: project.milestoneStartDate ? new Date(project.milestoneStartDate) : null,
      end: project.milestoneEndDate ? new Date(project.milestoneEndDate) : null,
    };
  }
  if (mode === "items") {
    return {
      start: project.itemStartDate ? new Date(project.itemStartDate) : null,
      end: project.itemEndDate ? new Date(project.itemEndDate) : null,
    };
  }

  // "auto" — hierarchy: project settings → selected milestone items → schedule item bounds
  // Applied independently per side so partial selections still work
  const effectiveStart =
    project.projectStartDate ? new Date(project.projectStartDate) :
    project.milestoneStartDate ? new Date(project.milestoneStartDate) :
    project.itemStartDate ? new Date(project.itemStartDate) : null;

  const effectiveEnd =
    project.projectEndDate ? new Date(project.projectEndDate) :
    project.milestoneEndDate ? new Date(project.milestoneEndDate) :
    project.itemEndDate ? new Date(project.itemEndDate) : null;

  return { start: effectiveStart, end: effectiveEnd };
}

function hexToRgba(hex: string, alpha: number): string {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return `rgba(100,100,100,${alpha})`;
  const r = parseInt(result[1], 16);
  const g = parseInt(result[2], 16);
  const b = parseInt(result[3], 16);
  if (isNaN(r) || isNaN(g) || isNaN(b)) return `rgba(100,100,100,${alpha})`;
  return `rgba(${r},${g},${b},${alpha})`;
}

// Darken a hex color by mixing it toward black. Same helper as BusinessSchedule
// so the company-item indicator chip reads identically across Week and Schedules.
function darkenHex(hex: string, amount = 0.4): string {
  const m = hex.replace('#', '');
  const full = m.length === 3 ? m.split('').map(c => c + c).join('') : m;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const mix = (c: number) => Math.max(0, Math.min(255, Math.round(c * (1 - amount))));
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(mix(r))}${toHex(mix(g))}${toHex(mix(b))}`;
}

/**
 * The item rows an expanded project shows. Both panels take their rows from
 * here, and both draw one placeholder row when there are none — a row on one
 * side only pushes every project below it out of line.
 */
function useWindowItems(projectId: string, windowStart: Date, windowEnd: Date) {
  const { data: allItems = [], isLoading } = useQuery<ScheduleItem[]>({
    queryKey: ["/api/business-schedule/projects", projectId, "schedule-items"],
    queryFn: async () => {
      const res = await fetch(`/api/business-schedule/projects/${projectId}/schedule-items`, { credentials: "include" });
      if (!res.ok) return [];
      return res.json();
    },
  });
  const items = allItems.filter((item) => {
    if (!item.startDate || !item.endDate) return false;
    return new Date(item.startDate) < windowEnd && new Date(item.endDate) >= windowStart;
  });
  return { items, isLoading };
}

function ProjectItems({ projectId, project, windowStart, windowEnd, totalWidth, getPos, pixelsPerDay }: {
  projectId: string;
  project: MasterProject;
  windowStart: Date;
  windowEnd: Date;
  totalWidth: number;
  getPos: (d: Date) => number;
  pixelsPerDay: number;
}) {
  const { items } = useWindowItems(projectId, windowStart, windowEnd);

  const color = project.color || TYPE_COLORS_HEX.task;

  return (
    <>
      {items.map((item) => {
        const hasStart = !!item.startDate;
        const hasEnd = !!item.endDate;
        const isUnassigned = !item.assignedToColor && !item.assignedToName;
        const isCompanyAssigned = !isUnassigned && !item.assignedToColor && !!item.assignedToName;
        // Solid fill for both; dim external slightly. Mirrors Week view treatment
        // so bars/text stay legible (previous 0.35 alpha was too washed out).
        const barFill = isCompanyAssigned ? color : fadeFill(color, 0.85);
        const ink = inkOn(barFill);
        const chipColor = darkenHex(color, 0.4);

        let barLeft = 0;
        let barWidth = 0;
        let showLeftArrow = false;
        let showRightArrow = false;

        if (hasStart && hasEnd) {
          const rawLeft = getPos(new Date(item.startDate!));
          const rawRight = getPos(new Date(item.endDate!)) + pixelsPerDay;
          showLeftArrow = rawLeft < 0;
          showRightArrow = rawRight > totalWidth;
          barLeft = Math.max(rawLeft, 0);
          const clippedRight = Math.min(rawRight, totalWidth);
          barWidth = Math.max(clippedRight - barLeft, 4);
        }

        return (
          <div
            key={item.id}
            style={{ height: ITEM_ROW_HEIGHT }}
            className="relative border-b border-border/10 flex items-center"
          >
            {hasStart && hasEnd ? (
              isUnassigned ? (
                <div
                  className="absolute rounded-sm overflow-hidden flex items-center border border-dashed border-muted-foreground/50"
                  style={{
                    left: barLeft,
                    width: barWidth,
                    top: 4,
                    bottom: 4,
                    backgroundColor: 'transparent',
                    backgroundImage:
                      'repeating-linear-gradient(45deg, hsl(var(--muted)) 0, hsl(var(--muted)) 4px, transparent 4px, transparent 8px)',
                  }}
                >
                  {showLeftArrow && (
                    <span className="absolute left-0.5 top-1/2 -translate-y-1/2 text-2xs text-muted-foreground font-bold">◀</span>
                  )}
                  {showRightArrow && (
                    <span className="absolute right-0.5 top-1/2 -translate-y-1/2 text-2xs text-muted-foreground font-bold">▶</span>
                  )}
                  <span className="flex-1 min-w-0 px-1.5 text-data font-medium whitespace-nowrap overflow-hidden text-ellipsis text-muted-foreground">
                    {item.name}
                  </span>
                </div>
              ) : (
                <div
                  className="absolute rounded-sm overflow-hidden flex items-center"
                  style={{
                    left: barLeft,
                    width: barWidth,
                    top: 4,
                    bottom: 4,
                    backgroundColor: barFill,
                    color: ink,
                  }}
                >
                  {isCompanyAssigned && (
                    <span
                      className="shrink-0 h-full"
                      style={{ width: ITEM_ROW_HEIGHT - 8, backgroundColor: chipColor }}
                      aria-hidden="true"
                    />
                  )}
                  {showLeftArrow && (
                    <span className="absolute left-0.5 top-1/2 -translate-y-1/2 text-2xs font-bold">◀</span>
                  )}
                  {showRightArrow && (
                    <span className="absolute right-0.5 top-1/2 -translate-y-1/2 text-2xs font-bold">▶</span>
                  )}
                  <span
                    className="flex-1 min-w-0 px-1.5 text-data font-medium whitespace-nowrap overflow-hidden text-ellipsis"
                  >
                    {item.name}
                  </span>
                </div>
              )
            ) : (
              <div className="absolute inset-0 flex items-center px-2">
                <span className="text-label text-muted-foreground/40 italic">No date</span>
              </div>
            )}
          </div>
        );
      })}
      {items.length === 0 && (
        <div style={{ height: ITEM_ROW_HEIGHT }} className="border-b border-border/10" aria-hidden="true" />
      )}
    </>
  );
}

function ProjectItemsLeft({ projectId, project, windowStart, windowEnd }: {
  projectId: string;
  project: MasterProject;
  windowStart: Date;
  windowEnd: Date;
}) {
  const { items, isLoading } = useWindowItems(projectId, windowStart, windowEnd);

  const projectColor = project.color || TYPE_COLORS_HEX.task;

  return (
    <>
      {items.map((item) => {
        const isCompanyAssigned = !item.assignedToColor && !!item.assignedToName;
        return (
          <div
            key={item.id}
            style={{ height: ITEM_ROW_HEIGHT }}
            className="flex items-center pr-3 border-b border-border/10 gap-1.5"
          >
            {isCompanyAssigned ? (
              <span
                className="shrink-0 self-stretch"
                style={{ width: 12, backgroundColor: darkenHex(projectColor, 0.4) }}
                aria-hidden="true"
              />
            ) : (
              <span className="shrink-0" style={{ width: 12 }} />
            )}
            <span className="text-data text-muted-foreground truncate pl-2">{item.name}</span>
            {item.assignedToName && (
              <span
                className="text-label ml-auto shrink-0 truncate max-w-[60px]"
                style={{ color: item.assignedToColor || undefined }}
              >
                {item.assignedToName}
              </span>
            )}
          </div>
        );
      })}
      {items.length === 0 && (
        <div style={{ height: ITEM_ROW_HEIGHT }} className="flex items-center px-4 border-b border-border/10">
          <span className="text-data text-muted-foreground/50 italic">{isLoading ? "Loading…" : "No items in this window"}</span>
        </div>
      )}
    </>
  );
}

function SortableProjectRow({
  project,
  isExpanded,
  onToggle,
  windowStart,
  windowEnd,
}: {
  project: MasterProject;
  isExpanded: boolean;
  onToggle: (id: string) => void;
  windowStart: Date;
  windowEnd: Date;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: project.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 50 : undefined,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <div
        style={{ height: PROJECT_ROW_HEIGHT, borderLeft: `3px ${project.category === 'offline' ? 'dashed' : 'solid'} ${project.color || TYPE_COLORS_HEX.task}` }}
        className="flex items-center pl-1.5 pr-2 border-b border-border/20 gap-1.5"
      >
        <button
          {...attributes}
          {...listeners}
          className="text-muted-foreground/40 hover:text-muted-foreground shrink-0 cursor-grab active:cursor-grabbing touch-none"
          style={{ lineHeight: 0 }}
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          <GripVertical className="w-3 h-3" />
        </button>
        <button
          className="flex items-center gap-1.5 flex-1 min-w-0 text-left"
          onClick={() => onToggle(project.id)}
        >
          <span className="text-muted-foreground/60 shrink-0">
            {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          </span>
          <div
            className="w-3 h-3 rounded-sm shrink-0"
            style={{ backgroundColor: project.color || TYPE_COLORS_HEX.task }}
          />
          <span className="text-xs font-medium truncate">{project.name}</span>
        </button>
      </div>
      {isExpanded && (
        <ProjectItemsLeft projectId={project.id} project={project} windowStart={windowStart} windowEnd={windowEnd} />
      )}
    </div>
  );
}

export default function MasterScheduleGantt({ className }: { className?: string }) {
  const leftPanelWidth = useIsMobile() ? 140 : LEFT_PANEL_WIDTH;
  const [windowWeeks, setWindowWeeks] = useState<2 | 4 | 6>(4);
  // Open with a week of lead-in so today sits inside the view, not on its
  // left edge.
  const [windowStart, setWindowStart] = useState<Date>(() => addWeeks(startOfWeek(new Date(), { weekStartsOn: 1 }), -1));
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());
  const [showFilter, setShowFilter] = useState(false);
  const [showOffline, setShowOffline] = useState(false);
  const [containerWidth, setContainerWidth] = useState(800);
  const timelineRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightPanelRef = useRef<HTMLDivElement>(null);

  const windowEnd = addWeeks(windowStart, windowWeeks);
  const totalDays = windowWeeks * 7;
  const pixelsPerDay = Math.max(containerWidth / totalDays, MIN_PIXELS_PER_DAY);
  const totalWidth = containerWidth > 0 ? containerWidth : totalDays * pixelsPerDay;

  const { data: projects = [] } = useQuery<MasterProject[]>({
    queryKey: ["/api/business-schedule/projects"],
  });

  const updateProjectMutation = useMutation({
    mutationFn: async ({ projectId, ...data }: { projectId: string; [key: string]: any }) => {
      return apiRequest(`/api/business-schedule/projects/${projectId}`, "PATCH", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/business-schedule/projects"] });
    },
  });

  const allVisibleProjects = useMemo(
    () => projects.filter((p) => p.isVisible && (showOffline || p.category !== "offline")),
    [projects, showOffline]
  );
  const hiddenCount = projects.length - allVisibleProjects.length;
  // Filter button shows an active state only when something is actually being
  // filtered out — i.e. one or more projects hidden via the per-project list.
  // The "Show offline" toggle defaults to off (offline hidden by default), so
  // toggling it on is "showing more", not filtering.
  const isFiltered = hiddenCount > 0;

  const visibleProjects = useMemo(() => {
    return allVisibleProjects.filter((p) => {
      const dates = getProjectDates(p);
      if (!dates.start && !dates.end) return false; // hide projects with no dates
      const projectStart = dates.start ?? dates.end!;
      const projectEnd = dates.end ?? dates.start!;
      return projectStart < windowEnd && projectEnd >= windowStart;
    });
  }, [allVisibleProjects, windowStart, windowEnd]);

  // ResizeObserver: track right panel width to keep pixelsPerDay responsive
  useEffect(() => {
    const el = rightPanelRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    obs.observe(el);
    setContainerWidth(el.clientWidth);
    return () => obs.disconnect();
  }, []);


  const getPos = useCallback((date: Date) => {
    return differenceInDays(date, windowStart) * pixelsPerDay;
  }, [windowStart, pixelsPerDay]);

  const todayPos = getPos(new Date());

  const weeks = useMemo(() => {
    return eachWeekOfInterval({ start: windowStart, end: addDays(windowEnd, -1) }, { weekStartsOn: 1 });
  }, [windowStart, windowEnd]);

  const days = useMemo(() => {
    return eachDayOfInterval({ start: windowStart, end: addDays(windowEnd, -1) });
  }, [windowStart, windowEnd]);

  const goToToday = useCallback(() => {
    setWindowStart(addWeeks(startOfWeek(new Date(), { weekStartsOn: 1 }), -1));
  }, []);

  // The arrows step one week whatever the zoom, so a 4w or 6w view slides
  // along rather than jumping a whole page.
  const goPrev = useCallback(() => {
    setWindowStart((s) => addWeeks(s, -1));
  }, []);

  const goNext = useCallback(() => {
    setWindowStart((s) => addWeeks(s, 1));
  }, []);

  const toggleExpanded = useCallback((id: string) => {
    setExpandedProjects((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSyncScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    if (leftRef.current) {
      leftRef.current.scrollTop = (e.target as HTMLElement).scrollTop;
    }
  }, []);

  // Drag-to-reorder sensors (require 8px movement to start drag, avoids accidental drags)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = visibleProjects.findIndex((p) => p.id === active.id);
    const newIndex = visibleProjects.findIndex((p) => p.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(visibleProjects, oldIndex, newIndex);

    // Optimistically update the cache so both panels reorder immediately
    queryClient.setQueryData<MasterProject[]>(["/api/business-schedule/projects"], (old = []) => {
      const visible = new Map(reordered.map((p, i) => [p.id, i]));
      return old
        .map((p) => ({
          ...p,
          sortOrder: visible.has(p.id) ? visible.get(p.id)! : p.sortOrder + reordered.length,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder);
    });

    // Persist new sortOrders for affected projects
    reordered.forEach((project, index) => {
      if (project.sortOrder !== index) {
        updateProjectMutation.mutate({ projectId: project.id, sortOrder: index });
      }
    });
  }, [visibleProjects, updateProjectMutation]);

  return (
    <div className={`flex flex-col overflow-hidden${className ? ` ${className}` : ' flex-1 min-h-0'}`}>
      {/* Toolbar — date controls hard left, then filter, then other toggles */}
      <div className="h-10 max-sm:h-auto max-sm:flex-wrap max-sm:py-1 flex items-center px-2 sm:px-3 border-b border-border flex-shrink-0 gap-2 max-sm:gap-y-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:flex-shrink-0">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" onClick={goPrev} title="Back one week" aria-label="Back one week">
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <button
            className="h-7 px-2 text-xs hover-elevate rounded"
            onClick={goToToday}
          >
            Today
          </button>
          <span className="text-xs font-medium px-1 min-w-[160px] text-center">
            {dayRange(windowStart, addDays(windowEnd, -1))}
          </span>
          <Button variant="ghost" size="icon" onClick={goNext} title="Forward one week" aria-label="Forward one week">
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Popover open={showFilter} onOpenChange={setShowFilter}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Filter"
                className={isFiltered ? "toggle-elevate toggle-elevated" : ""}
              >
                <Filter className="w-4 h-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 max-h-96 overflow-y-auto">
              <div className="mb-3">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                  Item filters
                </div>
                <label className="flex items-center justify-between gap-2 py-1 cursor-pointer">
                  <span className="flex items-center gap-2 text-xs">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm border-2 border-dashed" style={{ borderColor: 'currentColor', opacity: 0.8 }} />
                    Show offline
                  </span>
                  <Checkbox
                    checked={showOffline}
                    onCheckedChange={(checked) => setShowOffline(!!checked)}
                  />
                </label>
              </div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                Show projects
              </div>
              {projects.map((p) => (
                <label key={p.id} className="flex items-center gap-2 py-1 cursor-pointer">
                  <Checkbox
                    checked={p.isVisible}
                    onCheckedChange={(checked) => {
                      updateProjectMutation.mutate({ projectId: p.id, isVisible: !!checked });
                    }}
                  />
                  <div className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: p.color }} />
                  <span className="text-xs truncate">{p.name}</span>
                </label>
              ))}
            </PopoverContent>
          </Popover>

          <div className="flex items-center border rounded-md overflow-hidden">
            {([2, 4, 6] as const).map((w) => (
              <button
                key={w}
                className={`h-7 px-2.5 text-xs ${windowWeeks === w ? "bg-primary text-primary-foreground" : "hover-elevate"}`}
                onClick={() => setWindowWeeks(w)}
              >
                {w}w
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main two-panel layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left panel */}
        <div
          style={{ width: leftPanelWidth, minWidth: leftPanelWidth }}
          className="flex flex-col border-r border-border overflow-hidden flex-shrink-0"
        >
          <div className="flex-shrink-0 border-b border-border" style={{ height: 52 }}>
            <div className="h-full flex items-end pb-1 px-3">
              <span className="text-data font-medium text-muted-foreground uppercase tracking-wide">Project / Item</span>
            </div>
          </div>
          <div ref={leftRef} className="overflow-y-hidden flex-1">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
            >
              <SortableContext items={visibleProjects.map((p) => p.id)} strategy={verticalListSortingStrategy}>
                {visibleProjects.map((project) => (
                  <SortableProjectRow
                    key={project.id}
                    project={project}
                    isExpanded={expandedProjects.has(project.id)}
                    onToggle={toggleExpanded}
                    windowStart={windowStart}
                    windowEnd={windowEnd}
                  />
                ))}
              </SortableContext>
            </DndContext>
            {visibleProjects.length === 0 && (
              <div className="flex items-center justify-center h-32 text-xs text-muted-foreground">
                No visible projects
              </div>
            )}
          </div>
        </div>

        {/* Right timeline panel */}
        <div ref={rightPanelRef} className="flex flex-col flex-1 overflow-hidden">
          {/* Timeline header */}
          <div className="flex-shrink-0 border-b border-border overflow-hidden" style={{ height: 52 }}>
            <div style={{ width: totalWidth }}>
              <div className="flex" style={{ height: 26 }}>
                {weeks.map((weekStart, i) => (
                  <div
                    key={i}
                    className="border-l border-border/30 flex items-center px-1.5"
                    style={{ width: 7 * pixelsPerDay, minWidth: 7 * pixelsPerDay }}
                  >
                    <span className="text-data text-muted-foreground font-medium">
                      {format(weekStart, "d MMM")}
                    </span>
                  </div>
                ))}
              </div>
              <div className="flex" style={{ height: 26 }}>
                {days.map((day, i) => {
                  const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                  return (
                    <div
                      key={i}
                      className={`border-l border-border/20 flex items-center justify-center ${isWeekend ? "bg-[#f3f4f6] dark:bg-muted/50" : ""}`}
                      style={{ width: pixelsPerDay, minWidth: pixelsPerDay }}
                    >
                      <span className="text-label text-muted-foreground/70">{format(day, "EEE")[0]}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Timeline body */}
          <div
            ref={timelineRef}
            className="flex-1 overflow-x-hidden overflow-y-auto"
            onScroll={handleSyncScroll}
          >
            <div className="relative" style={{ width: totalWidth }}>
              {/* Weekend shading */}
              {days.map((day, i) => {
                const isWeekend = day.getDay() === 0 || day.getDay() === 6;
                if (!isWeekend) return null;
                return (
                  <div
                    key={`weekend-${i}`}
                    className="absolute top-0 bottom-0 bg-[#f3f4f6] dark:bg-muted/50 pointer-events-none"
                    style={{ left: i * pixelsPerDay, width: pixelsPerDay }}
                  />
                );
              })}

              {/* Week grid lines */}
              {weeks.map((weekStart, i) => (
                <div
                  key={`grid-${i}`}
                  className="absolute top-0 bottom-0 border-l border-border/20 pointer-events-none"
                  style={{ left: getPos(weekStart) }}
                />
              ))}

              {/* Today line */}
              {todayPos >= 0 && todayPos <= totalWidth && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-primary pointer-events-none z-[1]"
                  style={{ left: todayPos }}
                />
              )}

              {/* Project rows — must match left panel order exactly */}
              {visibleProjects.map((project) => {
                const isExpanded = expandedProjects.has(project.id);
                const dates = getProjectDates(project);
                const color = project.color || TYPE_COLORS_HEX.task;

                let projectBarLeft = 0;
                let projectBarWidth = 0;
                let showLeftArrow = false;
                let showRightArrow = false;
                let hasProjectDates = false;

                if (dates.start && dates.end) {
                  hasProjectDates = true;
                  const rawLeft = getPos(dates.start);
                  const rawRight = getPos(dates.end) + pixelsPerDay;
                  showLeftArrow = rawLeft < 0;
                  showRightArrow = rawRight > totalWidth;
                  projectBarLeft = Math.max(rawLeft, 0);
                  const clippedRight = Math.min(rawRight, totalWidth);
                  projectBarWidth = Math.max(clippedRight - projectBarLeft, 8);
                }

                const milestoneLines: { pos: number; label: string; solid: boolean }[] = [];
                if (project.contractStartDate) {
                  const p = getPos(new Date(project.contractStartDate));
                  if (p >= 0 && p <= totalWidth) milestoneLines.push({ pos: p, label: "Start", solid: false });
                }
                if (project.contractEndDate) {
                  const p = getPos(new Date(project.contractEndDate));
                  if (p >= 0 && p <= totalWidth) milestoneLines.push({ pos: p, label: "End", solid: false });
                }
                if (project.milestoneStartDate) {
                  const p = getPos(new Date(project.milestoneStartDate));
                  if (p >= 0 && p <= totalWidth) milestoneLines.push({ pos: p, label: "Build Start", solid: true });
                }
                if (project.milestoneEndDate) {
                  const p = getPos(new Date(project.milestoneEndDate));
                  if (p >= 0 && p <= totalWidth) milestoneLines.push({ pos: p, label: "Build End", solid: true });
                }

                return (
                  <div key={project.id} className="relative">
                    {milestoneLines.map((line, li) => (
                      <div
                        key={`line-${li}`}
                        className="absolute top-0 pointer-events-none z-10"
                        style={{
                          left: line.pos,
                          width: 2,
                          bottom: 0,
                          borderLeft: `2px ${line.solid ? "solid" : "dashed"} ${color}`,
                        }}
                      >
                        <span
                          className="absolute top-0.5 left-1 text-2xs font-semibold whitespace-nowrap"
                          style={{ color }}
                        >
                          {line.label}
                        </span>
                      </div>
                    ))}

                    {/* Project header bar row */}
                    <div
                      style={{ height: PROJECT_ROW_HEIGHT }}
                      className="relative border-b border-border/20 cursor-pointer"
                      onClick={() => toggleExpanded(project.id)}
                    >
                      {hasProjectDates ? (
                        <div
                          className="absolute rounded-sm overflow-hidden"
                          style={{
                            left: projectBarLeft,
                            width: projectBarWidth,
                            top: 6,
                            bottom: 6,
                            backgroundColor: color,
                            color: inkOn(color),
                            border: project.category === 'offline' ? `2px dashed ${darkenHex(color, 0.4)}` : undefined,
                          }}
                        >
                          {showLeftArrow && (
                            <span className="absolute left-0.5 top-1/2 -translate-y-1/2 text-2xs font-bold">◀</span>
                          )}
                          {showRightArrow && (
                            <span className="absolute right-0.5 top-1/2 -translate-y-1/2 text-2xs font-bold">▶</span>
                          )}
                          {projectBarWidth > 80 && !showLeftArrow && (
                            <span
                              className="absolute left-1.5 top-1/2 -translate-y-1/2 text-label font-semibold truncate pointer-events-none"
                              style={{ maxWidth: projectBarWidth - 20 }}
                            >
                              {project.name}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="absolute inset-0 flex items-center px-2">
                          <span className="text-label text-muted-foreground/40 italic">No dates</span>
                        </div>
                      )}
                    </div>

                    {/* Expanded schedule items */}
                    {isExpanded && (
                      <ProjectItems
                        projectId={project.id}
                        project={project}
                        windowStart={windowStart}
                        windowEnd={windowEnd}
                        totalWidth={totalWidth}
                        getPos={getPos}
                        pixelsPerDay={pixelsPerDay}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
