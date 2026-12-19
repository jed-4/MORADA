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
