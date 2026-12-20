import type { FilterState } from "@/components/FilterPanel";
import { getDateRangeFromPreset } from "@/utils/taskFilters";
import { dayKey } from "@shared/auDate";

/** Table sort → the server's, so "load more" carries on in the same order. */
export function serverSort(sortBy: string): { sort: string; order?: "desc" } {
  const column = /^col:(.+):(asc|desc)$/.exec(sortBy);
  if (column) {
    const sort = column[1] === "dueDate" ? "due" : column[1] === "labels" ? "due" : column[1];
    return column[2] === "desc" && column[1] !== "labels" ? { sort, order: "desc" } : { sort };
  }
  if (sortBy === "priority" || sortBy === "newest") return { sort: sortBy, order: "desc" };
  return { sort: sortBy === "title" ? "title" : "due" };
}

/**
 * The workspace list's filters as a query for GET /api/tasks. Left alone it
 * asks for open, one-off tasks: a workspace can hold thousands of finished and
 * repeating ones.
 */
export function workspaceTaskQuery({ filters, search, idsForName, meId, ignoreDue, everyProject }: {
  filters: FilterState;
  search?: string;
  /** Saved filters hold names; the server wants ids. */
  idsForName: (name: string) => string[];
  meId?: string | null;
  /** The calendar sets its own dates. */
  ignoreDue?: boolean;
  /** Every project's tasks instead of the workspace's own. */
  everyProject?: boolean;
}): URLSearchParams {
  const q = new URLSearchParams(everyProject ? { projectTasks: "true" } : { businessTasks: "true" });
  q.set("status", filters.status?.length ? filters.status.join(",") : filters.includeDone ? "all" : "open");
  q.set("hideRecurring", String(!filters.includeRecurring));
  const words = [filters.search, search].map((s) => s?.trim()).filter(Boolean).join(" ");
  if (words) q.set("search", words);
  if (filters.priority?.length) q.set("priority", filters.priority.join(","));
  if (filters.project?.length) q.set("projectId", filters.project.join(","));
  if (filters.mine && meId) q.set("assigneeId", meId);
  else if (filters.assignee?.length) {
    const ids = filters.assignee.flatMap(idsForName);
    // Nobody by that name any more: match nothing, rather than everyone's tasks.
    q.set("assigneeId", ids.length ? ids.join(",") : "nobody");
  }
  filters.labels?.forEach((l) => q.append("label", l));
  filters.tags?.forEach((t) => q.append("tag", t));

  const preset = filters.dueDatePreset;
  if (preset === "overdue") q.set("overdue", "true");
  else if (!ignoreDue && preset && preset !== "all") {
    const range = getDateRangeFromPreset(preset);
    if (range && "noDate" in range) q.set("due", "none");
    else if (range) {
      if (range.from) q.set("dueFrom", dayKey(range.from));
      if (range.to) q.set("dueTo", dayKey(range.to));
    }
  } else if (!ignoreDue) {
    if (filters.dueDateFrom) q.set("dueFrom", dayKey(filters.dueDateFrom));
    const to = filters.dueDateToRelative === "today" ? new Date() : filters.dueDateTo;
    if (to) q.set("dueTo", dayKey(to));
  }
  return q;
}
