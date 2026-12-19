/**
 * Workspace tasks: the ones that belong to the business rather than a job.
 *
 * A workspace can hold thousands of finished tasks and copies of repeating
 * to-dos, so the server filters, sorts and pages them. Open, one-off work shows
 * first; the two chips bring back the rest.
 */
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Trash2 } from "lucide-react";
import type { Project, Task, TaskView } from "@shared/schema";
import { dayKey } from "@shared/auDate";
import { personName } from "@shared/taskAssignees";
import { EmptyState } from "@/components/EmptyState";
import TaskBoard, { type BoardGroupByType } from "@/components/TaskBoard";
import type { FilterState } from "@/components/FilterPanel";
import { PageToolbar, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { MoradaDataTable, useMoradaTableState } from "@/components/morada-data-table";
import { AddTaskButton } from "@/components/tasks/AddTaskButton";
import { CalendarLayerToggles, CalendarNav, TaskCalendar, useTaskCalendar } from "@/components/tasks/TaskCalendar";
import { ClearableChip } from "@/components/tasks/taskBits";
import { TaskLayoutButtons } from "@/components/tasks/TaskLayoutButtons";
import { newTaskInGroup, taskColumns, taskGroups, taskMobileCard, taskSorts } from "@/components/tasks/taskTableParts";
import {
  BoardDisplayButton, ChipRow, TaskFilterButton, TaskViewSwitch, TasksHeader, ToggleChip, ToolbarChip, ToolbarDivider,
  type CardDisplaySettings, type TaskViewMode,
} from "@/components/tasks/taskToolbar";
import { useTaskDialogs } from "@/components/tasks/useTaskDialogs";
import { useTaskListContext } from "@/components/tasks/useTaskListContext";
import { useTaskViews } from "@/components/tasks/useTaskViews";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useIsMobile } from "@/hooks/use-mobile";
import { useDebounce } from "@/hooks/use-debounce";
import { useTaskPages } from "@/hooks/useTaskPages";
import { useTaskPeople } from "@/hooks/useTaskPeople";
import { useViewPreferences } from "@/hooks/useViewPreferences";
import { deserializeFilters } from "@/utils/taskFilters";
import { serverSort, workspaceTaskQuery } from "@/utils/workspaceTaskQuery";

const GROUPS: { id: BoardGroupByType; label: string }[] = [
  { id: "status", label: "Status" }, { id: "priority", label: "Priority" }, { id: "labels", label: "Label" }, { id: "project", label: "Project" },
];
const asBoardGroup = (g: unknown): BoardGroupByType => (GROUPS.some((o) => o.id === g) ? (g as BoardGroupByType) : "status");
const rowKey = (t: Task) => t.id;
const withoutSearch = ({ search: _search, ...rest }: FilterState): FilterState => rest;
const n = (value: number) => value.toLocaleString("en-AU");

/** Named on the row by the server. */
const projectOf = (t: Task) => {
  const name = (t as any).projectName as string | null | undefined;
  return name ? { name, color: (t as any).projectColor as string | null } : null;
};

/** A board or grouped list loads this many by itself; past it, narrow the filters. */
const LOAD_ALL_UP_TO = 1000;

export default function BusinessTasks() {
  const isMobile = useIsMobile();
  const ctx = useTaskListContext(projectOf);
  const { isDone, statusOptions, priorityOptions, labelOptions, meId } = ctx;
  const { active: people, byId } = useTaskPeople();
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const dialogs = useTaskDialogs({ projectId: "", defaultScope: "business" });
  const calendar = useTaskCalendar();

  // ── what's on screen ──────────────────────────────────────────────────────
  const [mode, setMode] = useState<TaskViewMode>("list");
  const [viewId, setViewId] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>({});
  /** Typed into the search box. Never saved. */
  const [search, setSearch] = useState("");
  const searched = useDebounce(search, 300);
  const [boardGroup, setBoardGroup] = useState<BoardGroupByType>("status");
  const [cardSettings, setCardSettings] = useState<CardDisplaySettings>({});
  const [showEmptyColumns, setShowEmptyColumns] = useState(false);
  const [emptyColumns, setEmptyColumns] = useState(0);

  const columns = useMemo(() => taskColumns(ctx), [ctx]);
  const groups = useMemo(() => taskGroups(ctx), [ctx]);
  const sorts = useMemo(() => taskSorts(priorityOptions), [priorityOptions]);
  const mobileCard = useMemo(() => taskMobileCard(ctx, { showStatus: true }), [ctx]);
  const doneStartsClosed = useCallback((groupBy: string, key: string) => groupBy === "status" && isDone(key), [isDone]);
  const table = useMoradaTableState({
    storageKey: "workspace-tasks",
    viewKey: viewId ?? "all",
    columns,
    defaultGroupBy: "none",
    defaultSortBy: "due",
    defaultCollapsed: doneStartsClosed,
  });

  const { ready, withoutSaving } = useViewPreferences({
    viewKey: "business_tasks",
    current: { filters: withoutSearch(filters), groupBy: boardGroup, table: table.layout, cardDisplaySettings: cardSettings },
    extra: { activeTab: mode, selectedViewId: viewId },
    apply: (saved) => {
      if (!saved) return;
      if (["list", "board", "calendar"].includes(saved.activeTab)) setMode(saved.activeTab);
      setViewId(saved.selectedViewId ?? null);
      setFilters(withoutSearch(deserializeFilters(saved.filters ?? {})));
      setBoardGroup(asBoardGroup(saved.groupBy));
      if (saved.cardDisplaySettings) setCardSettings(saved.cardDisplaySettings);
      if (saved.table) table.applyLayout(saved.table);
    },
  });

  const pickView = (view: TaskView | null) => withoutSaving(() => {
    setViewId(view?.id ?? null);
    setFilters(view ? deserializeFilters((view.filters ?? {}) as Record<string, any>) : {});
    const group = view?.groupBy;
    table.setGroupBy(group && groups.some((g) => g.id === group) ? group : "none");
    setBoardGroup(asBoardGroup(group));
  });
  const views = useTaskViews({
    selectedId: viewId,
    onSelect: pickView,
    snapshot: () => ({
      viewType: mode, filters: withoutSearch(filters), groupBy: mode === "board" ? boardGroup : table.groupBy,
      columnConfig: { cardDisplaySettings: cardSettings },
    }),
  });

  // ── the tasks ─────────────────────────────────────────────────────────────
  const idsForName = useCallback((name: string) => {
    const ids: string[] = [];
    byId.forEach((person, id) => { if (personName(person) === name) ids.push(id); });
    return ids;
  }, [byId]);
  const isCalendar = mode === "calendar";
  const flat = mode === "list" && !groups.some((g) => g.id === table.groupBy);
  const { sort, order } = serverSort(table.sortBy);
  const listQuery = useMemo(() => {
    const q = workspaceTaskQuery({ filters, search: searched, idsForName, meId });
    q.set("sort", sort);
    if (order) q.set("order", order);
    return q.toString();
  }, [filters, searched, idsForName, meId, sort, order]);
  const [firstDay, lastDay] = [dayKey(calendar.days[0]), dayKey(calendar.days[calendar.days.length - 1])];
  const calendarQuery = useCallback((due: Record<string, string>) => {
    const q = workspaceTaskQuery({ filters, search: searched, idsForName, meId, ignoreDue: true });
    Object.entries(due).forEach(([k, v]) => q.set(k, v));
    return q.toString();
  }, [filters, searched, idsForName, meId]);

  // The calendar only needs this one's counts.
  const list = useTaskPages(listQuery, { limit: isCalendar ? 1 : flat ? 100 : 250, upTo: flat || isCalendar ? 0 : LOAD_ALL_UP_TO, enabled: ready });
  const dated = useTaskPages(calendarQuery({ dueFrom: firstDay, dueTo: lastDay }), { limit: 250, upTo: LOAD_ALL_UP_TO, enabled: ready && isCalendar });
  const undated = useTaskPages(calendarQuery({ due: "none", sort: "newest", order: "desc" }), { limit: 100, upTo: LOAD_ALL_UP_TO, enabled: ready && isCalendar });
  const calendarTasks = useMemo(() => {
    const days = new Set(calendar.days.map((d) => dayKey(d)));
    // Dropping a task on a day moves it in both lists at once, before either is fetched again.
    const all = new Map<string, Task>();
    for (const t of [...undated.tasks, ...dated.tasks]) if (!t.dueDate || days.has(dayKey(t.dueDate))) all.set(t.id, t);
    return Array.from(all.values());
  }, [dated.tasks, undated.tasks, calendar.days]);

  const loading = !ready || ctx.optionsLoading || list.isLoading;
  const counts = list.counts;
  const hidesRecurring = !filters.includeRecurring;
  const openOnly = !filters.includeDone && !filters.status?.length;

  const choices = useMemo(() => ({
    statusOptions, priorityOptions,
    labels: labelOptions.map((o) => o.name || o.key),
    assignees: people.map((p) => personName(p)).filter(Boolean),
    projects: projects.map((p) => ({ id: p.id, name: p.name })),
  }), [statusOptions, priorityOptions, labelOptions, people, projects]);

  const filterButton = <TaskFilterButton filters={filters} onChange={setFilters} choices={choices} />;
  const searchBox = <ToolbarSearchInput value={search} onChange={setSearch} placeholder="Search tasks…" className={isMobile ? "w-[160px] flex-shrink-0" : "md:w-[180px]"} testId="input-search-tasks" />;
  const emptyToggle = mode === "board" && (emptyColumns > 0 || showEmptyColumns) && (
    <ToolbarChip on={showEmptyColumns} aria-pressed={showEmptyColumns} onClick={() => setShowEmptyColumns(!showEmptyColumns)} className={showEmptyColumns ? "" : "bg-[hsl(var(--mdt-group))] border-transparent text-muted-foreground"} data-testid="toggle-empty-columns">
      {showEmptyColumns ? "Hide" : "Show"} empty columns ({emptyColumns})
    </ToolbarChip>
  );
  const layoutButtons = mode === "list"
    ? <TaskLayoutButtons state={table} columns={columns} groups={groups} sorts={sorts} />
    : <BoardDisplayButton groupBy={boardGroup} groupOptions={GROUPS} onGroupBy={setBoardGroup} settings={cardSettings} onSettings={setCardSettings} showProject />;
  const narrowing = (
    <>
      {views.selected && <ClearableChip onClear={() => pickView(null)} label="Leave this view" testId="chip-saved-view">{views.selected.name}</ClearableChip>}
      {filters.search && <ClearableChip onClear={() => setFilters(withoutSearch(filters))} label="Clear the saved search" testId="chip-saved-search">Search: {filters.search}</ClearableChip>}
    </>
  );
  const chips = (
    <>
      <ToggleChip
        tone="dark"
        on={openOnly}
        onToggle={(on) => setFilters({ ...filters, includeDone: on ? undefined : true, status: on ? undefined : filters.status })}
        testId="chip-open-tasks"
      >
        Open tasks
      </ToggleChip>
      <ToggleChip
        tone="overdue"
        count={counts?.overdue}
        on={filters.dueDatePreset === "overdue"}
        onToggle={(on) => setFilters({ ...filters, dueDatePreset: on ? "overdue" : undefined, dueDateFrom: undefined, dueDateTo: undefined, dueDateToRelative: undefined })}
        testId="chip-overdue"
      >
        Overdue
      </ToggleChip>
      <ToggleChip on={hidesRecurring} onToggle={(on) => setFilters({ ...filters, includeRecurring: on ? undefined : true })} testId="chip-hide-recurring">Hide recurring</ToggleChip>
    </>
  );

  const what = openOnly ? "open tasks" : "tasks";
  const footer = [
    list.tasks.length < list.total ? `Showing ${n(list.tasks.length)} of ${n(list.total)} ${what}` : `Showing ${n(list.total)} ${what}`,
    hidesRecurring && counts ? `${n(counts.recurringHidden)} recurring occurrences hidden` : null,
    "AU dates (DD MMM YYYY)",
  ].filter(Boolean).join(" · ");

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 min-w-0" data-testid="business-tasks">
      <TasksHeader subtitle={["Workspace", counts ? `${n(counts.open)} open` : null, hidesRecurring ? "recurring hidden" : "recurring shown"].filter(Boolean).join(" · ")} />
      <PageToolbar
        testId="toolbar-workspace-tasks"
        className={isMobile ? undefined : "px-4 md:px-6"}
        filter={<><TaskViewSwitch value={mode} onChange={setMode} />{!(isCalendar && !isMobile) && views.menu}</>}
        tabs={
          <ChipRow>
            {isCalendar ? (
              <>
                <CalendarNav state={calendar} />
                {narrowing}
                {search && <ClearableChip onClear={() => setSearch("")} label="Clear search" testId="chip-search">Search: {search}</ClearableChip>}
                {isMobile && <><CalendarLayerToggles state={calendar} />{filterButton}</>}
              </>
            ) : (
              <>
                {narrowing}
                {!isMobile && <ToolbarDivider />}
                {chips}
                {filterButton}
                {isMobile && <>{layoutButtons}{emptyToggle}{searchBox}</>}
              </>
            )}
          </ChipRow>
        }
        right={
          isCalendar ? (isMobile ? undefined : <><CalendarLayerToggles state={calendar} /><ToolbarDivider />{filterButton}</>)
          : (
            <>
              {!isMobile && emptyToggle}
              {!isMobile && layoutButtons}
              {!isMobile && searchBox}
            </>
          )
        }
        action={<AddTaskButton onAddTask={() => dialogs.add()} onTaskCreated={dialogs.open} />}
      />

      <div className="flex-1 min-h-0 min-w-0 flex flex-col" data-testid={`tasks-${mode}`}>
        {list.isError ? (
          <EmptyState variant="card" title="Couldn't load the tasks" description="Refresh the page to try again." className="m-6" />
        ) : mode === "board" ? (
          <>
            <div className="flex-1 min-h-0">
              <TaskBoard
                tasks={list.tasks}
                isLoading={loading}
                onTaskClick={dialogs.open}
                onAddTask={(value) => dialogs.add(newTaskInGroup(boardGroup, value))}
                displaySettings={cardSettings}
                onDelete={dialogs.askDelete}
                groupBy={boardGroup}
                projects={projects}
                showEmptyColumns={showEmptyColumns}
                onEmptyColumns={setEmptyColumns}
              />
            </div>
            {!loading && list.tasks.length < list.total && (
              <p className="flex-shrink-0 px-6 py-1.5 text-xs text-muted-foreground border-t border-border" data-testid="text-board-partial">
                {list.isFetchingMore ? `Loading ${n(list.tasks.length)} of ${n(list.total)}…` : `Showing the first ${n(list.tasks.length)} of ${n(list.total)} tasks. Filter to see the rest.`}
              </p>
            )}
          </>
        ) : isCalendar ? (
          <TaskCalendar
            state={calendar}
            tasks={calendarTasks}
            undatedTotal={openOnly && undated.total > undated.tasks.length ? undated.total : undefined}
            ctx={ctx}
            onOpenTask={dialogs.open}
            isLoading={loading || dated.isLoading}
          />
        ) : (
          <div className={isMobile ? "h-full overflow-y-auto pb-24" : "h-full min-h-0 flex flex-col"}>
            <MoradaDataTable
              rows={loading ? [] : list.tasks}
              rowKey={rowKey}
              columns={columns}
              state={table}
              groups={groups}
              sorts={sorts}
              rowHeight={42}
              tintedGroups
              testId="tasks-table"
              leading={mobileCard.icon}
              onRowClick={dialogs.open}
              onAdd={(key) => dialogs.add(newTaskInGroup(table.groupBy, key))}
              addLabel="Add task"
              addRow={false}
              onEndReached={flat ? list.more : undefined}
              rowMenu={(task) => (
                <>
                  <DropdownMenuItem onClick={() => dialogs.open(task)}><Pencil className="h-3.5 w-3.5 mr-2" />Open</DropdownMenuItem>
                  {dialogs.askDelete && (
                    <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => dialogs.askDelete?.(task)}>
                      <Trash2 className="h-3.5 w-3.5 mr-2" />Delete
                    </DropdownMenuItem>
                  )}
                </>
              )}
              mobileCard={mobileCard}
              footer={loading ? undefined : list.isFetchingMore ? "Loading more…" : footer}
              emptyState={
                loading
                  ? <div className="text-xs text-muted-foreground py-8 text-center">Loading tasks...</div>
                  : <EmptyState variant="card" title="No tasks match" description={counts?.recurringHidden ? `${n(counts.recurringHidden)} recurring occurrences are hidden.` : undefined} className="py-8" />
              }
            />
          </div>
        )}
      </div>
      {views.dialogs}
      {dialogs.element}
    </div>
  );
}
