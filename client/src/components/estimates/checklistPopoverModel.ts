/**
 * Pure logic for the estimate header's "Estimation checklist" popover
 * (EstimateChecklistPopover). Kept free of React so it can be tested with tsx.
 */

/** The one checklist type an estimate shows. There is no "Estimate" type. */
export const ESTIMATION_TYPE = "Estimation";

export interface ChecklistInstanceLike {
  id: string;
  name: string;
  completedCount?: number | null;
  totalCount?: number | null;
  /** From the instance's template: "Task" | "Job" | "Estimation" | "Lead". */
  templateType?: string | null;
}

export interface ChecklistTemplateLike {
  id: string;
  name: string;
  type?: string | null;
  isArchived?: boolean | null;
  description?: string | null;
  defaultVisibility?: string | null;
}

/** Instances whose template type is exactly "Estimation" — no fuzzy matching. */
export function estimationInstances<T extends ChecklistInstanceLike>(instances: T[]): T[] {
  return instances.filter((i) => i.templateType === ESTIMATION_TYPE);
}

/** Live (not archived) company templates of type "Estimation". */
export function estimationTemplates<T extends ChecklistTemplateLike>(templates: T[]): T[] {
  return templates.filter((t) => t.type === ESTIMATION_TYPE && !t.isArchived);
}

/** Done/total across the listed checklists. */
export function overallProgress(instances: ChecklistInstanceLike[]): { done: number; total: number } {
  return instances.reduce(
    (acc, i) => ({ done: acc.done + (i.completedCount ?? 0), total: acc.total + (i.totalCount ?? 0) }),
    { done: 0, total: 0 },
  );
}

/** Header button text: "Checklist 2/14", or just "Checklist" when there's no Estimation checklist. */
export function checklistButtonLabel(instances: ChecklistInstanceLike[]): { label: string; count: string | null } {
  if (instances.length === 0) return { label: "Checklist", count: null };
  const { done, total } = overallProgress(instances);
  return { label: "Checklist", count: `${done}/${total}` };
}

export type PillTone = "complete" | "progress" | "none";

/** Per-checklist n/n pill: green once anything is ticked, muted at 0. */
export function pillTone(done: number, total: number): PillTone {
  if (total > 0 && done >= total) return "complete";
  if (done > 0) return "progress";
  return "none";
}

/**
 * Show a group label above each group's items only when more than one group
 * actually has items. One group → a plain list.
 */
export function showGroupLabels(groups: { totalCount?: number | null }[]): boolean {
  return groups.filter((g) => (g.totalCount ?? 0) > 0).length > 1;
}

export function isItemTicked(status: string | null | undefined): boolean {
  return status === "completed" || status === "na";
}

/** PATCH body for ticking/unticking — the same call the Checklists page makes. */
export function tickBody(checked: boolean): { status: "completed" | "pending" } {
  return { status: checked ? "completed" : "pending" };
}

/**
 * POST /api/checklist-instances body for adding a template to the project —
 * the fields ProjectChecklists.tsx's createMutation sends, with the defaults
 * its form starts with. selectedGroupIds omitted = every group.
 */
export function createFromTemplateBody(template: ChecklistTemplateLike, projectId: string) {
  return {
    templateId: template.id,
    name: template.name,
    description: template.description || "",
    priority: "medium" as const,
    dueDate: null,
    assigneeId: "",
    visibility: (template.defaultVisibility === "assignee_only" ? "assignee_only" : "everyone") as
      | "everyone"
      | "assignee_only",
    projectId,
  };
}
