/**
 * What the Tasks and Business Tasks lists share on MoradaDataTable: the
 * group-by and sort choices, the cells you can type into (title, due date),
 * the phone card and what a group's "+" fills in on the new task.
 *
 * Status and priority come from the company's own field options, so their
 * order, names and colours are whatever the company set up.
 */
import { format } from "date-fns";
import { ArrowDownAZ, CalendarDays, CircleDot, Clock, Flag, Tag, User } from "lucide-react";
import type { Task } from "@shared/schema";
import { taskStatusLabel } from "@shared/taskStatusLabel";
import type {
  MoradaColumn, MoradaGroupOption, MoradaMobileCard, MoradaSortOption,
} from "@/components/morada-data-table";

export interface TaskOption { key: string; id?: string | null; name?: string | null; color?: string | null }

const titleCase = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const time = (d: Date | string | null | undefined) => {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : t;
};

export function assigneeLabel(t: Task): string {
  const names = (t.assigneeNames as string[] | null | undefined) ?? [];
  return names[0] || t.assigneeName || "";
}

/** The task's first label, the way each page already names it. */
export type LabelOf = (t: Task) => string;
export const firstLabel: LabelOf = (t) => {
  const labels = (t.labels as string[] | null | undefined) ?? [];
  return labels[0] || "";
};

export function taskGroups(opts: {
  statusOptions: TaskOption[];
  priorityOptions: TaskOption[];
  labelOf?: LabelOf;
}): MoradaGroupOption<Task>[] {
  const { statusOptions, priorityOptions, labelOf = firstLabel } = opts;
  const optionGroup = (
    id: string, label: string, icon: typeof CircleDot, options: TaskOption[], field: "status" | "priority", none: string,
  ): MoradaGroupOption<Task> => ({
    id, label, icon,
    key: (t) => (t[field] as string | null) || "",
    groupLabel: (k) =>
      !k ? none : field === "status" ? taskStatusLabel(k, options) : options.find((o) => o.key === k)?.name || titleCase(k),
    tone: (k) => options.find((o) => o.key === k)?.color || undefined,
    allKeys: () => options.map((o) => o.key),
  });
  return [
    optionGroup("status", "Status", CircleDot, statusOptions, "status", "No status"),
    optionGroup("priority", "Priority", Flag, priorityOptions, "priority", "No priority"),
    {
      id: "assignee", label: "Assignee", icon: User,
      key: assigneeLabel,
      groupLabel: (k) => k || "Unassigned",
    },
    {
      id: "labels", label: "Label", icon: Tag,
      key: labelOf,
      groupLabel: (k) => k || "No label",
    },
  ];
}

export function taskSorts(priorityOptions: TaskOption[]): MoradaSortOption<Task>[] {
  const rank = (k: string | null | undefined) => {
    const i = priorityOptions.findIndex((o) => o.key === k);
    return i < 0 ? -1 : i;
  };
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

/**
 * Title and due date become cells you can type into. `save` is the page's
 * one way to change a task (saveTask), so the edit lands in every cache at once.
 */
export function withTaskEdits(
  cols: MoradaColumn<Task>[],
  save: (task: Task, patch: Partial<Task>) => void,
): MoradaColumn<Task>[] {
  return cols.map((c) => {
    if (c.id === "title") {
      return {
        ...c,
        edit: {
          value: (t) => t.title || "",
          validate: (v) => (v.trim() ? null : "A task needs a title"),
          save: (t, v) => save(t, { title: v.trim() } as Partial<Task>),
        },
      };
    }
    if (c.id === "dueDate") {
      return {
        ...c,
        edit: {
          kind: "date" as const,
          value: (t) => {
            const ms = time(t.dueDate);
            return ms === null ? "" : format(new Date(ms), "yyyy-MM-dd");
          },
          save: (t, v) => save(t, { dueDate: (v || null) } as unknown as Partial<Task>),
        },
      };
    }
    return c;
  });
}

/** What a group's "+" puts on the new task. */
export function newTaskInGroup(groupBy: string, key: string | null): Partial<Task> {
  if (!key) return {};
  if (groupBy === "status") return { status: key };
  if (groupBy === "priority") return { priority: key };
  if (groupBy === "labels") return { labels: [key] } as Partial<Task>;
  return {};
}

export function taskMobileCard(opts: {
  statusOptions: TaskOption[];
  project?: (t: Task) => string;
}): MoradaMobileCard<Task> {
  const { statusOptions, project } = opts;
  return {
    title: (t) => t.title || "Untitled task",
    meta: (t) => {
      const due = time(t.dueDate);
      const status = t.status ? taskStatusLabel(t.status, statusOptions) : "";
      const bits = [
        status,
        assigneeLabel(t) || null,
        due === null ? null : `Due ${format(new Date(due), "d MMM")}`,
        project?.(t) || null,
      ].filter(Boolean);
      return <span className="truncate">{bits.join(" · ")}</span>;
    },
  };
}
