/** A project's tasks: List, Board and Calendar over the same filtered tasks. */
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { Pencil, Trash2 } from "lucide-react";
import type { Project, Task, TaskView } from "@shared/schema";
import { isTaskOverdue } from "@shared/auDate";
import { EmptyState } from "@/components/EmptyState";
import TaskBoard, { type BoardGroupByType } from "@/components/TaskBoard";
import type { FilterState } from "@/components/FilterPanel";
import { PageToolbar, ToolbarSearchInput } from "@/components/layout/PageToolbar";
import { MoradaDataTable, useMoradaTableState } from "@/components/morada-data-table";
import { AddTaskButton } from "@/components/tasks/AddTaskButton";
import { CalendarLayerToggles, CalendarNav, TaskCalendar, useTaskCalendar } from "@/components/tasks/TaskCalendar";
import { ClearableChip } from "@/components/tasks/taskBits";
import { newTaskInGroup, taskColumns, taskGroups, taskMobileCard, taskSorts } from "@/components/tasks/taskTableParts";
import {
  BoardDisplayButton, ChipRow, TaskFilterButton, TaskViewSwitch, TasksHeader, ToggleChip, ToolbarChip, ToolbarDivider,
  type CardDisplaySettings, type CardWidth, type TaskViewMode,
} from "@/components/tasks/taskToolbar";
import { TaskLayoutButtons } from "@/components/tasks/TaskLayoutButtons";
import { useTaskDialogs } from "@/components/tasks/useTaskDialogs";
import { useTaskListContext } from "@/components/tasks/useTaskListContext";
import { useTaskViews } from "@/components/tasks/useTaskViews";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useProject } from "@/contexts/ProjectContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useViewPreferences } from "@/hooks/useViewPreferences";
import { useWeekStartDay } from "@/hooks/useWeekStartDay";
import { applyTaskFilters, deserializeFilters, extractFilterOptions } from "@/utils/taskFilters";

const GROUPS: { id: BoardGroupByType; label: string }[] = [
  { id: "status", label: "Status" }, { id: "priority", label: "Priority" }, { id: "labels", label: "Label" },
];
const asBoardGroup = (g: unknown): BoardGroupByType => (GROUPS.some((o) => o.id === g) ? (g as BoardGroupByType) : "status");
const rowKey = (t: Task) => t.id;
const withoutSearch = ({ search: _search, ...rest }: FilterState): FilterState => rest;

export default function Tasks() {
  const { currentProject } = useProject();
  const params = useParams<{ projectId?: string }>();
  const [, navigate] = useLocation();
  const projectId = params.projectId || new URLSearchParams(window.location.search).get("projectId") || currentProject?.id;
  const isMobile = useIsMobile();
  const weekStartDay = useWeekStartDay();

  const ctx = useTaskListContext();
  const { isDone, assigneesOf, statusOptions, priorityOptions, labelOptions, meId } = ctx;
  const dialogs = useTaskDialogs({ projectId });
  const calendar = useTaskCalendar();

  const { data: projects } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const projectName = projects?.find((p) => p.id === projectId)?.name ?? (currentProject?.id === projectId ? currentProject?.name : undefined);
  const { data: allTasks = [], isLoading: tasksLoading, isError } = useQuery<Task[]>({
    queryKey: ["/api/tasks", projectId],
    queryFn: async () => {
      const response = await fetch(`/api/tasks?projectId=${projectId}`, { credentials: "include" });
      if (!response.ok) throw new Error("Failed to fetch tasks");
      return response.json();
    },
    enabled: !!projectId,
  });

  // ── what's on screen ──────────────────────────────────────────────────────
  const [mode, setMode] = useState<TaskViewMode>("list");
  const [viewId, setViewId] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>({});
  /** Typed into the search box. Never saved. */
  const [search, setSearch] = useState("");
  const [boardGroup, setBoardGroup] = useState<BoardGroupByType>("status");
  const [cardSettings, setCardSettings] = useState<CardDisplaySettings>({});
  const [cardWidth, setCardWidth] = useState<CardWidth>("comfortable");
  const [showEmptyColumns, setShowEmptyColumns] = useState(false);
  const [emptyColumns, setEmptyColumns] = useState(0);

  const columns = useMemo(() => taskColumns(ctx), [ctx]);
  const groups = useMemo(() => taskGroups(ctx), [ctx]);
  const sorts = useMemo(() => taskSorts(priorityOptions), [priorityOptions]);
  const mobileCard = useMemo(() => taskMobileCard(ctx), [ctx]);
  const doneStartsClosed = useCallback((groupBy: string, key: string) => groupBy === "status" && isDone(key), [isDone]);
  const table = useMoradaTableState({
    storageKey: "tasks",
    viewKey: viewId ?? "all",
    columns,
    defaultGroupBy: "status",
    defaultSortBy: "due",
    legacyScope: "tasks",
    legacyConfigKey: "tasks-column-config-v1",
    defaultCollapsed: doneStartsClosed,
  });

  const { ready, withoutSaving } = useViewPreferences({
    viewKey: "tasks",
    current: {
      filters: withoutSearch(filters), groupBy: boardGroup, table: table.layout,
      cardDisplaySettings: cardSettings, cardWidth,
    },
    extra: { activeView: mode === "board" ? "kanban" : mode, selectedViewId: viewId },
    apply: (saved) => {
      if (!saved) return;
      setMode(saved.activeView === "kanban" ? "board" : saved.activeView === "calendar" ? "calendar" : "list");
      setViewId(saved.selectedViewId ?? null);
      setFilters(withoutSearch(deserializeFilters(saved.filters ?? {})));
      setBoardGroup(asBoardGroup(saved.groupBy));
      if (saved.cardDisplaySettings) setCardSettings(saved.cardDisplaySettings);
      if (saved.cardWidth) setCardWidth(saved.cardWidth);
      if (saved.table) table.applyLayout(saved.table);
    },
  });

  const pickView = (view: TaskView | null) => withoutSaving(() => {
    setViewId(view?.id ?? null);
    setFilters(view ? deserializeFilters((view.filters ?? {}) as Record<string, any>) : {});
    const group = view?.groupBy && view.groupBy !== "none" ? view.groupBy : (view?.columnConfig as any)?.groupBy;
    table.setGroupBy(group && groups.some((g) => g.id === group) ? group : "status");
    setBoardGroup(asBoardGroup(group));
  });
  const views = useTaskViews({
    selectedId: viewId,
    onSelect: pickView,
    snapshot: () => {
      const groupBy = mode === "board" ? boardGroup : table.groupBy;
      return {
        viewType: mode, filters: withoutSearch(filters), groupBy,
        columnConfig: { cardDisplaySettings: cardSettings, cardWidth, groupBy },
      };
    },
  });

  // ── filtering ─────────────────────────────────────────────────────────────
  const namesOf = useCallback((t: Task) => assigneesOf(t).names, [assigneesOf]);
  const filtered = useCallback((f: FilterState) => {
    const context = { namesOf, isDone, userId: meId };
    const list = applyTaskFilters(allTasks, f, weekStartDay, context);
    return search.trim() ? applyTaskFilters(list, { search: search.trim() }, weekStartDay, context) : list;
  }, [allTasks, namesOf, isDone, meId, weekStartDay, search]);
  const tasks = useMemo(() => filtered(filters), [filtered, filters]);
  // What the Overdue chip would leave, given everything else that's on.
  const overdue = useMemo(
    () => filtered({ ...filters, dueDatePreset: undefined }).filter((t) => isTaskOverdue(t.dueDate, isDone(t.status))).length,
    [filtered, filters, isDone],
  );
  const offered = useMemo(() => extractFilterOptions(allTasks, namesOf), [allTasks, namesOf]);
  const doneCount = allTasks.reduce((n, t) => n + (isDone(t.status) ? 1 : 0), 0);
  const openCount = allTasks.length - doneCount;
  const shownDone = tasks.reduce((n, t) => n + (isDone(t.status) ? 1 : 0), 0);
  const shownOpen = tasks.length - shownDone;
  const doneHidden = table.groupBy === "status" && statusOptions.some((o) => isDone(o.key) && table.isCollapsed(o.key));

  const focusSearch = () => document.querySelector<HTMLInputElement>('[data-testid="input-search-tasks"]')?.focus();
  useKeyboardShortcuts([
    { key: "n", ctrl: true, handler: () => dialogs.add(), description: "Create new task (Ctrl+N)" },
    { key: "/", handler: focusSearch, description: "Focus search (/)" },
    { key: "g", handler: () => setMode("board"), description: "Go to Board (G)" },
    { key: "d", handler: () => navigate("/"), description: "Go to Dashboard (D)" },
  ]);

  if (!projectId) {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState variant="inline" title="No Project Selected" description="Please select a project from the dropdown to view its tasks." />
      </div>
    );
  }

  const loading = tasksLoading || ctx.optionsLoading || !ready;
  const toggleDue = (preset: "overdue" | "today") => (on: boolean) =>
    setFilters({ ...filters, dueDatePreset: on ? preset : undefined, dueDateFrom: undefined, dueDateTo: undefined, dueDateToRelative: undefined });

  const filterButton = (
    <TaskFilterButton
      filters={filters}
      onChange={setFilters}
      choices={{
        statusOptions, priorityOptions,
        labels: Array.from(new Set([...labelOptions.map((o) => o.name || o.key), ...offered.availableLabels])),
        tags: offered.availableTags, assignees: offered.availableAssignees,
      }}
    />
  );
  const searchBox = <ToolbarSearchInput value={search} onChange={setSearch} placeholder="Search tasks…" className={isMobile ? "w-[160px] flex-shrink-0" : "md:w-[180px]"} testId="input-search-tasks" />;
  const emptyToggle = mode === "board" && (emptyColumns > 0 || showEmptyColumns) && (
    <ToolbarChip on={showEmptyColumns} aria-pressed={showEmptyColumns} onClick={() => setShowEmptyColumns(!showEmptyColumns)} className={showEmptyColumns ? "" : "bg-[hsl(var(--mdt-group))] border-transparent text-muted-foreground"} data-testid="toggle-empty-columns">
      {showEmptyColumns ? "Hide" : "Show"} empty columns ({emptyColumns})
    </ToolbarChip>
  );
  const layoutButtons = mode === "list"
    ? <TaskLayoutButtons state={table} columns={columns} groups={groups} sorts={sorts} />
    : <BoardDisplayButton groupBy={boardGroup} groupOptions={GROUPS} onGroupBy={setBoardGroup} settings={cardSettings} onSettings={setCardSettings} width={cardWidth} onWidth={setCardWidth} />;
  const narrowing = (
    <>
      {views.selected && <ClearableChip onClear={() => pickView(null)} label="Leave this view" testId="chip-saved-view">{views.selected.name}</ClearableChip>}
      {filters.search && <ClearableChip onClear={() => setFilters(withoutSearch(filters))} label="Clear the saved search" testId="chip-saved-search">Search: {filters.search}</ClearableChip>}
    </>
  );
  const isCalendar = mode === "calendar";

  return (
    <div className="mdt-scope h-full flex flex-col min-h-0 min-w-0" data-testid="project-tasks">
      <TasksHeader subtitle={tasksLoading ? projectName ?? " " : [projectName, `${openCount} open`, `${doneCount} done`].filter(Boolean).join(" · ")} />
      <PageToolbar
        testId="toolbar-tasks"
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
                {!isMobile && <ToolbarDivider />}
                {narrowing}
                <ToggleChip on={!!filters.mine} onToggle={(on) => setFilters({ ...filters, mine: on || undefined })} testId="chip-my-tasks">My tasks</ToggleChip>
                <ToggleChip tone="overdue" count={loading ? undefined : overdue} on={filters.dueDatePreset === "overdue"} onToggle={toggleDue("overdue")} testId="chip-overdue">Overdue</ToggleChip>
                <ToggleChip on={filters.dueDatePreset === "today"} onToggle={toggleDue("today")} testId="chip-due-today">Due today</ToggleChip>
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
        action={<AddTaskButton projectId={projectId} onAddTask={() => dialogs.add()} onTaskCreated={dialogs.open} />}
      />

      <div className="flex-1 min-h-0 min-w-0" data-testid={`tasks-${mode}`}>
        {isError ? (
          <EmptyState variant="card" title="Couldn't load the tasks" description="Refresh the page to try again." className="m-6" />
        ) : mode === "board" ? (
          <TaskBoard
            tasks={tasks}
            isLoading={loading}
            onTaskClick={dialogs.open}
            onAddTask={(value) => dialogs.add(newTaskInGroup(boardGroup, value))}
            displaySettings={cardSettings}
            cardWidth={cardWidth}
            onDelete={dialogs.askDelete}
            groupBy={boardGroup}
            showEmptyColumns={showEmptyColumns}
            onEmptyColumns={setEmptyColumns}
          />
        ) : isCalendar ? (
          <TaskCalendar state={calendar} tasks={tasks} ctx={ctx} projectId={projectId} onOpenTask={dialogs.open} isLoading={loading} />
        ) : (
          <div className={isMobile ? "h-full overflow-y-auto pb-24" : "h-full min-h-0 flex flex-col"}>
            <MoradaDataTable
              rows={loading ? [] : tasks}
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
              footer={loading ? undefined : `${shownOpen} open ${shownOpen === 1 ? "task" : "tasks"} · ${shownDone} done${doneHidden && shownDone > 0 ? " hidden" : ""} · AU dates (DD MMM YYYY) · Overdue dates shown in red`}
              emptyState={
                loading
                  ? <div className="text-xs text-muted-foreground py-8 text-center">Loading tasks...</div>
                  : <EmptyState variant="card" title={allTasks.length ? "No tasks match these filters" : "No tasks yet"} className="py-8" />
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
