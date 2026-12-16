/**
 * Load Template → project scope: the pure planning step.
 *
 * Given a scope template's stored data and what the project already has, work
 * out exactly which groups to create and which items to add. Storage then
 * writes the plan in ONE transaction with batched inserts.
 *
 * The rules (Jed, 2026-12-16):
 *  - Never replace, overwrite or delete anything already on the project.
 *  - Groups match by name, ignoring case and surrounding spaces. Missing
 *    groups are created after the project's existing ones, in template order.
 *  - An item whose title already exists in that group (same case-insensitive
 *    rule) is skipped and counted, so loading the same template twice adds
 *    nothing the second time.
 *  - Checklist lines are copied in order, every line unticked, with fresh ids.
 *  - Proposal items are copied as type "proposal"; who can see them is the
 *    company's Proposal type rule (scope_item_type_definitions), which applies
 *    to every item of that type — nothing extra is stored per item.
 */

export interface TemplateChecklistLine {
  id?: string;
  text: string;
}

export interface ScopeLoadStage {
  id?: string;
  name: string;
  sortOrder?: number;
}

export interface ScopeLoadItem {
  id?: string;
  title?: string;
  description?: string | null;
  itemType?: string | null;
  contentType?: string | null;
  quantity?: number | null;
  rate?: number | null;
  stageId?: string;
  stage?: string;
  sortOrder?: number;
  gearList?: unknown[];
  gearChecklist?: unknown[];
  checklistItems?: Array<{ id?: string; text?: string }>;
}

export interface ParsedScopeTemplate {
  stages: ScopeLoadStage[];
  items: ScopeLoadItem[];
}

export interface ExistingStage {
  name: string;
  displayOrder: number;
}

export interface ExistingItem {
  stage: string;
  title: string;
  displayOrder: number | null;
}

export interface PlannedItem {
  title: string;
  description: string | null;
  stage: string;
  itemType: string;
  contentType: string;
  quantity: number | null;
  rate: number | null;
  gearList: unknown[];
  checklistItems: Array<{ id: string; text: string; completed: false }>;
  displayOrder: number;
}

export interface ScopeLoadPlan {
  stagesToCreate: Array<{ name: string; displayOrder: number }>;
  itemsToCreate: PlannedItem[];
  /** Template items not added because that group already has one by that name. */
  skipped: number;
  /** Groups that received at least one new item. */
  groupsTouched: number;
}

export interface ScopeLoadResult {
  added: number;
  groups: number;
  groupsCreated: number;
  skipped: number;
}

export const normName = (s: string | null | undefined) => (s ?? "").toLowerCase().trim();

/** Both stored shapes: legacy array of items, or { stages, items }. */
export function parseScopeTemplateData(raw: unknown): ParsedScopeTemplate {
  let data: any = raw;
  // One old save wrapped the payload one level deep — the editor tolerates it, so do we.
  if (data && !Array.isArray(data) && data.templateData && typeof data.templateData === "object") {
    data = data.templateData;
  }
  if (Array.isArray(data)) {
    const names: string[] = [];
    for (const item of data) {
      const n = item?.stage || "General";
      if (!names.some((x) => normName(x) === normName(n))) names.push(n);
    }
    return {
      stages: names.map((name, i) => ({ name, sortOrder: i })),
      items: data.map((item: any, i: number) => ({ ...item, stage: item?.stage || "General", sortOrder: item?.sortOrder ?? i })),
    };
  }
  if (data && typeof data === "object") {
    return { stages: Array.isArray(data.stages) ? data.stages : [], items: Array.isArray(data.items) ? data.items : [] };
  }
  return { stages: [], items: [] };
}

export interface PlanOptions {
  /** Only this template group (Add stage to project). */
  stageName?: string;
  /** Only these template item ids (Add selected to project). */
  itemIds?: string[];
  newId?: () => string;
}

export function planScopeTemplateLoad(
  template: ParsedScopeTemplate,
  existingStages: ExistingStage[],
  existingItems: ExistingItem[],
  opts: PlanOptions = {},
): ScopeLoadPlan {
  const newId = opts.newId ?? (() => globalThis.crypto.randomUUID());
  const stages = [...template.stages].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const stageNameById = new Map<string, string>();
  for (const s of stages) if (s.id) stageNameById.set(s.id, s.name);

  const templateStageOf = (item: ScopeLoadItem): string | undefined =>
    item.stageId ? stageNameById.get(item.stageId) : item.stage;

  // Which template items are in play.
  const idFilter = opts.itemIds ? new Set(opts.itemIds) : null;
  const stageFilter = opts.stageName != null ? normName(opts.stageName) : null;
  const items = template.items.filter((item) => {
    const stageName = templateStageOf(item);
    if (!stageName || !normName(stageName)) return false;
    if (idFilter && !(item.id && idFilter.has(item.id))) return false;
    if (stageFilter != null && normName(stageName) !== stageFilter) return false;
    return true;
  });

  // Project groups by normalised name → the name as the project spells it.
  const projectStage = new Map<string, string>();
  for (const s of existingStages) projectStage.set(normName(s.name), s.name);
  let nextStageOrder = existingStages.length ? Math.max(...existingStages.map((s) => s.displayOrder)) + 1 : 0;

  // Groups to create, in template order, only if an item in play lands there
  // (or the caller asked for that one group).
  const neededGroups = new Set(items.map((i) => normName(templateStageOf(i))));
  if (stageFilter != null && stages.some((s) => normName(s.name) === stageFilter)) neededGroups.add(stageFilter);
  // Template order first; legacy items whose stage isn't listed keep first-seen order.
  const orderedNames: string[] = [];
  for (const s of stages) if (!orderedNames.some((n) => normName(n) === normName(s.name))) orderedNames.push(s.name);
  for (const i of items) {
    const n = templateStageOf(i)!;
    if (!orderedNames.some((x) => normName(x) === normName(n))) orderedNames.push(n);
  }
  const stagesToCreate: ScopeLoadPlan["stagesToCreate"] = [];
  for (const name of orderedNames) {
    const key = normName(name);
    if (!neededGroups.has(key) || projectStage.has(key)) continue;
    const clean = name.trim();
    stagesToCreate.push({ name: clean, displayOrder: nextStageOrder++ });
    projectStage.set(key, clean);
  }

  // What each group already holds, and where new items go (after the last one).
  const titlesIn = new Map<string, Set<string>>();
  const nextOrderIn = new Map<string, number>();
  for (const e of existingItems) {
    const key = normName(e.stage);
    if (!titlesIn.has(key)) titlesIn.set(key, new Set());
    titlesIn.get(key)!.add(normName(e.title));
    nextOrderIn.set(key, Math.max(nextOrderIn.get(key) ?? 0, (e.displayOrder ?? 0) + 1));
  }

  // Template order: by group order, then each item's sortOrder.
  const groupRank = new Map(orderedNames.map((n, i) => [normName(n), i]));
  const ordered = items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ga = groupRank.get(normName(templateStageOf(a.item))) ?? 0;
      const gb = groupRank.get(normName(templateStageOf(b.item))) ?? 0;
      if (ga !== gb) return ga - gb;
      const sa = a.item.sortOrder ?? a.idx;
      const sb = b.item.sortOrder ?? b.idx;
      return sa !== sb ? sa - sb : a.idx - b.idx;
    })
    .map((x) => x.item);

  let skipped = 0;
  const touched = new Set<string>();
  const itemsToCreate: PlannedItem[] = [];
  for (const item of ordered) {
    const key = normName(templateStageOf(item));
    const title = (item.title ?? "").trim() || "Untitled";
    const existing = titlesIn.get(key);
    if (existing?.has(normName(title))) {
      skipped++;
      continue;
    }
    const order = nextOrderIn.get(key) ?? 0;
    nextOrderIn.set(key, order + 1);
    touched.add(key);
    itemsToCreate.push({
      title,
      description: item.description || null,
      stage: projectStage.get(key)!,
      itemType: item.itemType || "scope",
      contentType: item.contentType || "text",
      quantity: item.quantity ?? null,
      rate: item.rate ?? null,
      gearList: (item.gearList || item.gearChecklist || []) as unknown[],
      checklistItems: (item.checklistItems || [])
        .filter((l) => typeof l?.text === "string" && l.text.trim() !== "")
        .map((l) => ({ id: newId(), text: l.text!.trim(), completed: false as const })),
      displayOrder: order,
    });
  }

  return { stagesToCreate, itemsToCreate, skipped, groupsTouched: touched.size };
}

/** "Added 34 items to 6 groups · 2 groups created · 5 skipped (already there)" */
export function scopeLoadSummary(r: ScopeLoadResult): string {
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    r.added > 0
      ? `Added ${plural(r.added, "item")} to ${plural(r.groups, "group")}`
      : "Nothing new to add",
  ];
  if (r.groupsCreated > 0) parts.push(`${plural(r.groupsCreated, "group")} created`);
  if (r.skipped > 0) parts.push(`${r.skipped} skipped (already there)`);
  return parts.join(" · ");
}
