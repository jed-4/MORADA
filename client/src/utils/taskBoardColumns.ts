/**
 * The board's columns. They are the company's own options in the order Field
 * Settings has them; a status only gets a column by being one of them.
 */
import type { Task } from "@shared/schema";
import { taskStatusLabel } from "@shared/taskStatusLabel";

export type BoardGroupByType = "status" | "priority" | "labels" | "project";
export interface BoardColumnInfo { value: string; title: string; color?: string; done?: boolean }
interface Option { key: string; name?: string | null; color?: string | null }

const tidy = (s: string) => s.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export function boardColumns({ groupBy, used, statusOptions, priorityOptions, labelOptions, projects, businessNickname, tasks, isDone }: {
  groupBy: BoardGroupByType;
  /** The columns the tasks on screen fall in. */
  used: Iterable<string>;
  statusOptions: Option[];
  priorityOptions: Option[];
  labelOptions: Option[];
  projects: { id: string; name: string; color?: string | null }[];
  businessNickname?: string;
  tasks: Task[];
  isDone: (status: string) => boolean;
}): BoardColumnInfo[] {
  const color = (c?: string | null) => c || undefined;
  const known: BoardColumnInfo[] =
    groupBy === "status" ? statusOptions.map((o) => ({ value: o.key, title: taskStatusLabel(o.key, statusOptions), color: color(o.color), done: isDone(o.key) }))
    : groupBy === "priority" ? priorityOptions.map((o) => ({ value: o.key, title: tidy(o.name || o.key), color: color(o.color) }))
    : groupBy === "labels" ? labelOptions.map((o) => ({ value: o.name || o.key, title: o.name || o.key, color: color(o.color) }))
    : projects.map((p) => ({ value: p.id, title: p.name, color: color(p.color) }));
  const titleOf = (value: string) =>
    !value ? (groupBy === "status" ? "No status" : groupBy === "priority" ? "No priority" : groupBy === "labels" ? "No label" : businessNickname || "No project")
    : groupBy === "status" ? taskStatusLabel(value, statusOptions)
    : groupBy === "priority" ? tidy(value)
    : groupBy === "project" ? (tasks.find((t) => t.projectId === value && (t as any).projectName) as any)?.projectName ?? "Other project"
    : value;
  const extra: BoardColumnInfo[] = Array.from(new Set(used))
    .filter((value) => !known.some((c) => c.value === value))
    .map((value) => ({ value, title: titleOf(value), done: groupBy === "status" && isDone(value) }));
  // Somewhere to drop a card to clear its priority, label or project.
  if (groupBy !== "status" && !extra.some((c) => !c.value)) extra.push({ value: "", title: titleOf(""), done: false });
  return [...known, ...extra];
}
