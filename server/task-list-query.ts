/** What a request for a page of tasks may ask for (see task-list.ts). */
export const TASK_PAGE_DEFAULT = 100;
export const TASK_PAGE_MAX = 500;

export interface TaskPageQuery {
  businessTasks: boolean;
  /** Every project's tasks, leaving out archived projects and the workspace's own. */
  projectTasks: boolean;
  /** Any of these projects. */
  projectIds: string[];
  assigneeIds: string[];
  /** "open" = not done, "all", or these statuses. */
  status: "open" | "all" | string[];
  priorities: string[];
  labels: string[];
  tags: string[];
  hideRecurring: boolean;
  overdue: boolean;
  search?: string;
  /** yyyy-MM-dd, both inclusive, in the company's time zone. */
  dueFrom?: string;
  dueTo?: string;
  /** "dated" = only with a due date, "none" = only without one. */
  due?: "dated" | "none";
  sort: string;
  descending: boolean;
  limit: number;
  offset: number;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const list = (v: unknown): string[] => {
  if (Array.isArray(v)) return v.flatMap(list);
  return str(v)?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
};
const day = (v: unknown): string | undefined => {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : undefined;
};
/** Label names may hold commas, so they arrive as repeated params, not a list. */
const repeated = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map(str).filter((s): s is string => !!s);

/** Only these ask for a page; anyone else calling /api/tasks still gets the plain array. */
export const wantsTaskPage = (q: Record<string, unknown>): boolean =>
  q.limit !== undefined || q.cursor !== undefined || q.hideRecurring !== undefined
  || q.search !== undefined || q.status === "open";

export function parseTaskPageQuery(q: Record<string, unknown>): TaskPageQuery {
  const status = str(q.status);
  const limit = Number.parseInt(String(q.limit ?? ""), 10);
  const offset = Number.parseInt(String(q.cursor ?? ""), 10);
  const due = str(q.due);
  return {
    businessTasks: q.businessTasks === "true",
    projectTasks: q.projectTasks === "true",
    projectIds: list(q.projectId),
    assigneeIds: list(q.assigneeId),
    status: status === "open" ? "open" : !status || status === "all" ? "all" : list(status),
    priorities: list(q.priority),
    labels: repeated(q.label),
    tags: repeated(q.tag),
    hideRecurring: q.hideRecurring === "true",
    overdue: q.overdue === "true",
    search: str(q.search),
    dueFrom: day(q.dueFrom),
    dueTo: day(q.dueTo),
    due: due === "dated" || due === "none" ? due : undefined,
    sort: str(q.sort) ?? "due",
    descending: q.order === "desc",
    limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), TASK_PAGE_MAX) : TASK_PAGE_DEFAULT,
    offset: Number.isFinite(offset) ? Math.max(offset, 0) : 0,
  };
}
