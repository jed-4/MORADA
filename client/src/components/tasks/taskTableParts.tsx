/**
 * What the project and workspace task lists share on MoradaDataTable: the
 * columns, the group-by and sort choices, the phone card and what a group's
 * "+" fills in on the new task.
 *
 * Status and priority come from the company's own field options, so their
 * order, names and colours are whatever the company set up.
 */
import { ArrowDownAZ, CalendarDays, CircleDot, Clock, Flag, FolderKanban, Tag, User } from "lucide-react";
import type { Task } from "@shared/schema";
import { taskStatusLabel } from "@shared/taskStatusLabel";
import { InitialsAvatar, type MoradaColumn, type MoradaGroupOption, type MoradaMobileCard, type MoradaSortOption } from "@/components/morada-data-table";
import { cn } from "@/lib/utils";
import {
  Assignees, DueDateCell, DueDateText, FAINT, LabelPills, PriorityLabel, ProjectChip, StatusPill, TaskTick, TaskTitle, priorityOf,
} from "./taskBits";

export interface TaskOption { key: string; id?: string | null; name?: string | null; color?: string | null }

export type AssigneesOf = (task: Task) => { ids: string[]; names: string[] };

/** Everything a task row needs to draw itself. */
export interface TaskListContext {
  statusOptions: TaskOption[];
  priorityOptions: TaskOption[];
  labelOptions: TaskOption[];
  assigneesOf: AssigneesOf;
  isDone: (status: string | null | undefined) => boolean;
  setDone: (taskId: string, done: boolean) => unknown;
  save: (task: Task, patch: Partial<Task>) => void;
  /** Workspace lists: the task's project, or null. */
  projectOf?: (task: Task) => { name: string; color?: string | null } | null;
}

const time = (d: Date | string | null | undefined) => {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : t;
};

const labelsOf = (t: Task): string[] => (Array.isArray(t.labels) ? (t.labels as string[]).filter(Boolean) : []);

/** Priority options run low → urgent. Unset ranks below them all. */
const rankIn = (options: TaskOption[]) => (key: string | null | undefined) => options.findIndex((o) => o.key === key);

export function taskColumns(ctx: TaskListContext): MoradaColumn<Task>[] {
  const { statusOptions, priorityOptions, labelOptions, assigneesOf, isDone, save, projectOf } = ctx;
  const priorityRank = rankIn(priorityOptions);
  const statusRank = rankIn(statusOptions);

  const title: MoradaColumn<Task> = {
    id: "title", label: "Task", width: "flex", minWidth: 240, primary: true,
    sortValue: (t) => t.title || "",
    cell: (t) => (
      <TaskTitle task={t} done={isDone(t.status)} className="truncate text-[13px]" openClass="font-medium text-foreground" testId={`cell-title-${t.id}`} />
    ),
    edit: {
      value: (t) => t.title || "",
      validate: (v) => (v.trim() ? null : "A task needs a title"),
      save: (t, v) => save(t, { title: v.trim() } as Partial<Task>),
    },
  };
  const project: MoradaColumn<Task> = {
    id: "project", label: "Project", icon: FolderKanban, width: 220,
    sortValue: (t) => projectOf?.(t)?.name ?? "",
    cell: (t) => {
      const p = projectOf?.(t);
      return p ? <ProjectChip {...p} testId={`cell-project-${t.id}`} /> : <span className={FAINT} data-testid={`cell-project-${t.id}`}>—</span>;
    },
  };
  const assignee: MoradaColumn<Task> = {
    id: "assignee", label: "Assignee", icon: User, width: 190, groupedBy: "assignee",
    sortValue: (t) => assigneesOf(t).names.join(", "),
    cell: (t) => <span className="min-w-0 flex" data-testid={`cell-assignee-${t.id}`}><Assignees names={assigneesOf(t).names} /></span>,
  };
  const status: MoradaColumn<Task> = {
    id: "status", label: "Status", icon: CircleDot, width: 130, groupedBy: "status",
    hiddenByDefault: !projectOf,
    sortValue: (t) => (statusRank(t.status) < 0 ? null : statusRank(t.status)),
    cell: (t) => <span data-testid={`cell-status-${t.id}`}><StatusPill status={t.status} options={statusOptions} caps /></span>,
  };
  const dueDate: MoradaColumn<Task> = {
    id: "dueDate", label: "Due date", icon: CalendarDays, width: 130, minWidth: 116,
    sortValue: (t) => time(t.dueDate),
    cell: (t) => (
      <DueDateCell
        due={t.dueDate}
        done={isDone(t.status)}
        onChange={(day) => save(t, { dueDate: day || null } as unknown as Partial<Task>)}
        testId={`cell-due-${t.id}`}
      />
    ),
  };
  const priority: MoradaColumn<Task> = {
    id: "priority", label: "Priority", icon: Flag, width: 120, groupedBy: "priority",
    hiddenByDefault: !!projectOf,
    sortValue: (t) => (priorityRank(t.priority) < 0 ? null : priorityRank(t.priority)),
    cell: (t) => <span className="min-w-0 flex" data-testid={`cell-priority-${t.id}`}><PriorityLabel priority={t.priority} options={priorityOptions} /></span>,
  };
  const labels: MoradaColumn<Task> = {
    id: "labels", label: "Labels", icon: Tag, width: 160,
    hiddenByDefault: !!projectOf,
    sortValue: (t) => labelsOf(t).join(", "),
    cell: (t) => <LabelPills labels={t.labels} options={labelOptions} />,
  };
  return projectOf
    ? [title, project, assignee, status, dueDate, priority, labels]
    : [title, assignee, dueDate, priority, labels, status];
}

export function taskGroups({ statusOptions, priorityOptions, labelOptions, assigneesOf, projectOf }: TaskListContext): MoradaGroupOption<Task>[] {
  const optionGroup = (
    id: "status" | "priority", label: string, icon: typeof CircleDot, options: TaskOption[], none: string,
  ): MoradaGroupOption<Task> => ({
    id, label, icon,
    key: (t) => t[id] || "",
    groupLabel: (k) => (!k ? none : id === "status" ? taskStatusLabel(k, options) : priorityOf(k, options)?.name ?? k),
    tone: (k) => options.find((o) => o.key === k)?.color || undefined,
    allKeys: () => options.map((o) => o.key),
  });
  return [
    optionGroup("status", "Status", CircleDot, statusOptions, "No status"),
    optionGroup("priority", "Priority", Flag, priorityOptions, "No priority"),
    { id: "assignee", label: "Assignee", icon: User, key: (t) => assigneesOf(t).names[0] ?? "", groupLabel: (k) => k || "Unassigned" },
    {
      id: "labels", label: "Label", icon: Tag,
      key: (t) => labelsOf(t)[0] ?? "",
      groupLabel: (k) => k || "No label",
      tone: (k) => labelOptions.find((o) => o.name === k)?.color || undefined,
    },
    ...(projectOf
      ? [{ id: "project", label: "Project", icon: FolderKanban, key: (t: Task) => projectOf(t)?.name ?? "", groupLabel: (k: string) => k || "No project" }]
      : []),
  ];
}

export function taskSorts(priorityOptions: TaskOption[]): MoradaSortOption<Task>[] {
  const rank = rankIn(priorityOptions);
  const byDue = (a: Task, b: Task) => {
    const da = time(a.dueDate); const db = time(b.dueDate);
    if (da === null && db === null) return 0;
    if (da === null) return 1; // no due date last
    if (db === null) return -1;
    return da - db;
  };
  return [
    { id: "due", label: "Due date (soonest first)", icon: CalendarDays, compare: byDue, columnId: "dueDate" },
    {
      // Priority options run low → urgent, so the highest index comes first.
      id: "priority", label: "Priority (highest first)", icon: Flag, columnId: "priority", descending: true,
      compare: (a, b) => rank(b.priority) - rank(a.priority) || byDue(a, b),
    },
    { id: "title", label: "Title (A–Z)", icon: ArrowDownAZ, columnId: "title", compare: (a, b) => (a.title || "").localeCompare(b.title || "", undefined, { numeric: true, sensitivity: "base" }) },
    { id: "newest", label: "Newest first", icon: Clock, descending: true, compare: (a, b) => (time(b.createdAt) ?? 0) - (time(a.createdAt) ?? 0) },
  ];
}

/** What a group's "+" puts on the new task. */
export function newTaskInGroup(groupBy: string, key: string | null): Partial<Task> {
  if (!key) return {};
  if (groupBy === "status") return { status: key };
  if (groupBy === "priority") return { priority: key };
  if (groupBy === "labels") return { labels: [key] } as Partial<Task>;
  return {};
}

/** Phone: title, then who · when · (Overdue), with the priority at the right. */
export function taskMobileCard(ctx: TaskListContext, opts: { showStatus?: boolean } = {}): MoradaMobileCard<Task> {
  const { statusOptions, priorityOptions, assigneesOf, isDone, setDone, projectOf } = ctx;
  return {
    icon: (t) => <TaskTick taskId={t.id} done={isDone(t.status)} title={t.title} onChange={(done) => setDone(t.id, done)} className="h-[18px] w-[18px]" testId={`checkbox-done-${t.id}`} />,
    title: (t) => (
      <TaskTitle task={t} done={isDone(t.status)} className="text-[15px] leading-snug" />
    ),
    meta: (t) => {
      const names = assigneesOf(t).names;
      const project = projectOf?.(t);
      return (
        // Wraps rather than cutting off the date: a phone card can be 250px wide.
        <span className="flex items-center gap-x-1.5 gap-y-1 min-w-0 flex-1 text-[13px] text-muted-foreground" data-testid={`card-meta-${t.id}`}>
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0 flex-1">
            {(opts.showStatus || project) && (
              <span className={cn("flex items-center gap-1.5 min-w-0 max-w-full", project && "w-full")}>
                {opts.showStatus && <span className="flex-shrink-0"><StatusPill status={t.status} options={statusOptions} caps /></span>}
                {project && <ProjectChip {...project} testId={`card-project-${t.id}`} />}
              </span>
            )}
            <span className="flex items-center gap-1.5 min-w-0 max-w-full">
              {names.length > 0 && <InitialsAvatar name={names[0]} size={20} neutral />}
              <span className="truncate">{names.length ? names.join(", ") : "Unassigned"}</span>
              {t.dueDate && <span aria-hidden>·</span>}
            </span>
            {t.dueDate && (
              <span className="whitespace-nowrap">
                <DueDateText due={t.dueDate} done={isDone(t.status)} separator testId={`card-due-${t.id}`} />
              </span>
            )}
          </span>
          {!opts.showStatus && t.priority && (
            <span className="pl-1 flex-shrink-0"><PriorityLabel priority={t.priority} options={priorityOptions} /></span>
          )}
        </span>
      );
    },
  };
}
