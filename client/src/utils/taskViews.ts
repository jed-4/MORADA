import type { TaskView } from "@shared/schema";

const stable = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value as object)
      .filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${k}:${stable(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "";
};

/**
 * Each saved view once. Two rows with the same name, filters and grouping are
 * one view to the person who saved it; the extras come back as `copies`, so
 * renaming or deleting the view covers them too. Same name but different
 * filters are two views, and both stay.
 */
export function uniqueTaskViews(views: TaskView[]): { view: TaskView; copies: string[] }[] {
  const out = new Map<string, { view: TaskView; copies: string[] }>();
  for (const view of views) {
    const id = `${view.name.trim().toLowerCase()}|${view.groupBy || "none"}|${stable(view.filters ?? {})}`;
    const first = out.get(id);
    if (first) first.copies.push(view.id);
    else out.set(id, { view, copies: [] });
  }
  return Array.from(out.values());
}

const DUE: Record<string, string> = {
  overdue: "Overdue", today: "Due today", tomorrow: "Due tomorrow", "next-3-days": "Next 3 days", "this-week": "Due this week",
  "last-week-to-today": "Last week to today", "next-week": "Due next week", "next-2-weeks": "Next 2 weeks", "this-month": "Due this month", "no-date": "No due date",
};

/** What a view shows, in a few words. `nameOf` turns a stored key into what people call it. */
export function describeTaskView(view: TaskView, nameOf: (field: string, value: string) => string = (_f, v) => v): string {
  const f = (view.filters ?? {}) as Record<string, any>;
  const lists = ["status", "priority", "assignee", "project", "labels", "tags"].flatMap((field) =>
    Array.isArray(f[field]) && f[field].length ? [f[field].map((v: string) => nameOf(field, v)).join(", ")] : []);
  const parts = [
    ...(f.mine ? ["My tasks"] : []),
    ...lists,
    ...(DUE[f.dueDatePreset] ? [DUE[f.dueDatePreset]] : f.dueDateFrom || f.dueDateTo || f.dueDateToRelative ? ["Date range"] : []),
    ...(f.includeDone ? ["With finished"] : []),
    ...(f.includeRecurring ? ["With recurring"] : []),
    ...(f.search ? [`"${f.search}"`] : []),
  ];
  const group = view.groupBy && view.groupBy !== "none" ? `by ${view.groupBy}` : "";
  return [parts.length ? parts.join(" · ") : "No filters", group].filter(Boolean).join(" · ");
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Views saved under one name with different filters, told apart by what they
 * show. Two that still read the same are numbered. Empty for a name used once.
 */
export function viewHints(views: TaskView[], nameOf?: (field: string, value: string) => string): Map<string, string> {
  const hints = new Map<string, string>();
  for (const view of views) {
    const twins = views.filter((v) => sameName(v.name, view.name));
    if (twins.length < 2) continue;
    const hint = describeTaskView(view, nameOf);
    const alike = twins.filter((v) => describeTaskView(v, nameOf) === hint);
    hints.set(view.id, alike.length > 1 ? `${hint} (${alike.indexOf(view) + 1})` : hint);
  }
  return hints;
}

/** Is another view already called this? */
export const viewNameTaken = (name: string, views: TaskView[], exceptId?: string) =>
  views.some((v) => v.id !== exceptId && sameName(v.name, name));
