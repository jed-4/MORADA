/**
 * Scope template saves (round 9 follow-up). Pure — no React, no fetch — so it
 * is tested with `npx tsx`.
 *
 * The scope template editor used to PATCH a `templateData` blob built from the
 * page's render-time copy, one request per change with no queue, and the
 * Settings fields PATCHed on every keystroke (each followed by two refetches).
 * Two quick changes could each start from the same old copy and the second
 * would wipe the first, and the burst of requests could time out.
 *
 * Now every change is an updater applied to the LATEST cached template, the
 * result is written to the cache at once, and the complete state goes through
 * the same save queue as the estimate items template (one request at a time,
 * newest state only, failed edits kept).
 */

export interface ScopeTemplateStage {
  id: string;
  name: string;
  sortOrder: number;
  [k: string]: unknown;
}

export interface ScopeTemplateItem {
  id: string;
  stageId?: string;
  sortOrder: number;
  [k: string]: unknown;
}

export interface ScopeTemplateData<S = ScopeTemplateStage, I = ScopeTemplateItem> {
  stages: S[];
  items: I[];
}

/** Everything one PATCH sends: the whole editable state, so only the newest blob ever matters. */
export interface ScopeTemplateBlob<S = ScopeTemplateStage, I = ScopeTemplateItem> {
  name: string;
  category: string | null;
  description: string | null;
  templateData: ScopeTemplateData<S, I>;
}

export const DEFAULT_SCOPE_STAGE: ScopeTemplateStage = { id: "stage-general", name: "General", sortOrder: 0 };

/**
 * Reads a stored `templateData`. Same rules the page always used: a nested
 * `{ templateData }`, the old flat array of items (stages from item.stage),
 * or `{ stages, items }`; at least one stage.
 */
export function parseScopeTemplateData(raw: unknown): ScopeTemplateData {
  let data: any = raw;
  if (!data) return { stages: [{ ...DEFAULT_SCOPE_STAGE }], items: [] };
  if (data.templateData && typeof data.templateData === "object") data = data.templateData;

  if (Array.isArray(data)) {
    const oldItems = data as any[];
    const stageNames = Array.from(new Set(oldItems.map((item) => item.stage || "General")));
    if (stageNames.length === 0) stageNames.push("General");
    const stages: ScopeTemplateStage[] = stageNames.map((name, idx) => ({
      id: `stage-${String(name).toLowerCase().replace(/\s+/g, "-")}`,
      name,
      sortOrder: idx,
    }));
    const items = oldItems.map((item) => ({
      ...item,
      stageId: stages.find((s) => s.name === (item.stage || "General"))?.id,
    }));
    return { stages, items };
  }

  const stages = [...(data?.stages || [])];
  const items = data?.items || [];
  if (stages.length === 0) stages.push({ ...DEFAULT_SCOPE_STAGE });
  return { stages, items };
}

/** The full blob for a template as it stands (in the cache, with every queued edit). */
export function scopeTemplateBlob(t: { name?: string | null; category?: string | null; description?: string | null; templateData?: unknown }): ScopeTemplateBlob {
  return {
    name: t.name ?? "",
    category: t.category ?? null,
    description: t.description ?? null,
    templateData: parseScopeTemplateData(t.templateData),
  };
}

/**
 * A Settings field, saved when you leave it. A blank name keeps the old one
 * (a template must have a name); other fields may be cleared. Returns null
 * when nothing changed, so leaving an untouched field sends nothing.
 */
export function settingsChange(
  field: "name" | "category" | "description",
  draft: string,
  current: ScopeTemplateBlob,
): Partial<ScopeTemplateBlob> | null {
  const value = field === "name" ? draft.trim() : draft;
  if (field === "name" && !value) return null;
  const now = field === "name" ? current.name : (current[field] ?? "");
  if (value === now) return null;
  return { [field]: field === "name" ? value : (value === "" ? null : value) };
}

/**
 * The template after a drag: a stage onto a stage, or an item onto another
 * item or a stage. The same object back when nothing moves, so nothing saves.
 */
export function moveInTemplate<D extends ScopeTemplateData<any, any>>(d: D, activeId: string, overId: string): D {
  if (activeId === overId) return d;
  const bySort = (a: { sortOrder: number }, b: { sortOrder: number }) => a.sortOrder - b.sortOrder;
  const move = <T>(list: T[], from: number, to: number) => {
    const next = list.slice();
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    return next.map((v, sortOrder) => ({ ...v, sortOrder }));
  };
  const stages = [...d.stages].sort(bySort);
  const stageFrom = stages.findIndex((s) => s.id === activeId);
  const stageTo = stages.findIndex((s) => s.id === overId);
  if (stageFrom >= 0) {
    return stageTo < 0 ? d : { ...d, stages: move(stages, stageFrom, stageTo) };
  }
  const item = d.items.find((i) => i.id === activeId);
  if (!item) return d;
  const over = d.items.find((i) => i.id === overId);
  const stageId = stageTo >= 0 ? overId : over?.stageId;
  if (!stageId) return d;
  if (stageId === item.stageId) {
    if (!over) return d;
    const list = d.items.filter((i) => i.stageId === stageId).sort(bySort);
    const moved = new Map(move(list, list.indexOf(item), list.indexOf(over)).map((i: any) => [i.id, i]));
    return { ...d, items: d.items.map((i) => moved.get(i.id) ?? i) };
  }
  // Another stage: below the row it was dropped on, or last in the stage.
  const list = d.items.filter((i) => i.stageId === stageId).sort(bySort);
  list.splice(over ? list.indexOf(over) + 1 : list.length, 0, { ...item, stageId });
  const placed = new Map(list.map((i, sortOrder) => [i.id, { ...i, sortOrder }]));
  return { ...d, items: d.items.map((i) => placed.get(i.id) ?? i) };
}
