// What the Scope page and the template editor show: which stages, which items,
// and the counts beside them. Pure functions, shared by both screens.
import { itemMatchesSearch, normaliseSearch, checklistLines, isChecklistItem } from "./checklistCollapse";

export interface ScopeViewStage {
  id: string;
  name: string;
  order: number;
  parentId?: string | null;
  /** Holds something besides items (files, labour), so it isn't "empty". */
  hasExtras?: boolean;
}

export interface ScopeViewItem {
  id: string;
  title: string;
  description?: string | null;
  itemType?: string | null;
  checklistItems?: unknown;
  isCompleted?: boolean | null;
  parentId?: string | null;
}

// ── Item type groups (Filter) ───────────────────────────────────────────────
export interface TypeGroup {
  id: string;
  label: string;
  types: string[];
}

const BASE_GROUPS: TypeGroup[] = [
  { id: "scope", label: "Scope", types: ["scope"] },
  { id: "checklists", label: "Checklists", types: ["checklist"] },
  { id: "materials-tools", label: "Materials & Tools", types: ["tool", "material"] },
  { id: "po", label: "PO", types: ["po"] },
  { id: "notes", label: "Notes", types: ["note", "e-note"] },
  { id: "proposal", label: "Proposal", types: ["proposal"] },
];

/** The groups a person can filter by: only types their role may see, plus the company's own types. */
export function typeGroupsFor(visibleTypes: string[]): TypeGroup[] {
  const seen = new Set(visibleTypes.map((t) => t.toLowerCase()));
  const known = new Set(BASE_GROUPS.flatMap((g) => g.types));
  const base = BASE_GROUPS.filter((g) => g.types.some((t) => seen.has(t)));
  const own = Array.from(seen)
    .filter((t) => !known.has(t))
    .map((t) => ({ id: `type:${t}`, label: t.charAt(0).toUpperCase() + t.slice(1), types: [t] }));
  return [...base, ...own];
}

/** No groups picked = All. */
export function matchesTypeGroups(itemType: string | null | undefined, picked: ReadonlySet<string>, groups: TypeGroup[]): boolean {
  if (picked.size === 0) return true;
  const type = (itemType || "scope").toLowerCase();
  return groups.some((g) => picked.has(g.id) && g.types.includes(type));
}

// ── Done ────────────────────────────────────────────────────────────────────
/** Ticked off, or a checklist with every line ticked. */
export function isItemDone(item: ScopeViewItem): boolean {
  if (item.isCompleted) return true;
  if (!isChecklistItem(item as any)) return false;
  const lines = checklistLines(item as any);
  return lines.length > 0 && lines.every((l) => l.completed);
}

// ── Ordering ────────────────────────────────────────────────────────────────
/** Stages top to bottom, each one's nested stages right after it. */
export function flattenStages<S extends ScopeViewStage>(stages: S[]): { stage: S; depth: number }[] {
  const ids = new Set(stages.map((s) => s.id));
  const byParent = new Map<string | null, S[]>();
  for (const s of stages) {
    const key = s.parentId && ids.has(s.parentId) && s.parentId !== s.id ? s.parentId : null;
    byParent.set(key, [...(byParent.get(key) ?? []), s]);
  }
  const out: { stage: S; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const s of [...(byParent.get(parent) ?? [])].sort((a, b) => a.order - b.order)) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({ stage: s, depth });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  // A loop of parents (never made here, but data is data) still shows.
  for (const s of stages) if (!seen.has(s.id)) out.push({ stage: s, depth: 0 });
  return out;
}

/** Items in order, each one's sub-items right after it. */
export function flattenItems<I extends ScopeViewItem>(items: I[]): { item: I; depth: number }[] {
  const ids = new Set(items.map((i) => i.id));
  const out: { item: I; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number) => {
    for (const i of items) {
      const p = i.parentId && ids.has(i.parentId) && i.parentId !== i.id ? i.parentId : null;
      if (p !== parent || seen.has(i.id)) continue;
      seen.add(i.id);
      out.push({ item: i, depth });
      walk(i.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const i of items) if (!seen.has(i.id)) out.push({ item: i, depth: 0 });
  return out;
}

// ── The stages on screen ────────────────────────────────────────────────────
export interface StageView<S, I> {
  stage: S;
  depth: number;
  /** Position among every stage, from 1 ("Stage 4 of 63"). */
  position: number;
  /** Every item in the stage this person may see. */
  items: I[];
  /** The ones the search and filter leave. */
  shown: { item: I; depth: number }[];
  done: number;
  checks: { done: number; total: number };
  complete: boolean;
  empty: boolean;
  /** On the page now. */
  visible: boolean;
}

export interface StageViewOptions<I> {
  /** Role rule: a type the person can't see is never shown or counted. */
  canSee: (item: I) => boolean;
  itemsOf: (stageId: string) => I[];
  search: string;
  types: ReadonlySet<string>;
  typeGroups: TypeGroup[];
  hideEmpty: boolean;
  /** Empty stages opened from the outline, or just added. */
  revealed?: ReadonlySet<string>;
}

export function buildStageViews<S extends ScopeViewStage, I extends ScopeViewItem>(
  stages: S[],
  o: StageViewOptions<I>,
): StageView<S, I>[] {
  const q = normaliseSearch(o.search);
  const narrowed = q !== "" || o.types.size > 0;
  const views = flattenStages(stages).map(({ stage, depth }, i) => {
    const items = o.itemsOf(stage.id).filter(o.canSee);
    const nameHit = q !== "" && stage.name.toLowerCase().includes(q);
    const hits = items.filter((it) =>
      matchesTypeGroups(it.itemType, o.types, o.typeGroups) && (nameHit || itemMatchesSearch(it as any, q)));
    const lines = items.filter((it) => isChecklistItem(it as any)).flatMap((it) => checklistLines(it as any));
    const done = items.filter(isItemDone).length;
    const empty = items.length === 0 && !stage.hasExtras;
    const visible = narrowed
      ? hits.length > 0 || (nameHit && o.types.size === 0)
      : !o.hideEmpty || !empty || !!o.revealed?.has(stage.id);
    return {
      stage,
      depth,
      position: i + 1,
      items,
      shown: flattenItems(hits),
      done,
      checks: { done: lines.filter((l) => l.completed).length, total: lines.length },
      complete: items.length > 0 && done === items.length,
      empty,
      visible,
    };
  });
  // A stage inside another is never shown without it.
  const byId = new Map(views.map((v) => [v.stage.id, v]));
  for (const v of views) {
    if (!v.visible) continue;
    let p = v.stage.parentId ? byId.get(v.stage.parentId) : undefined;
    for (let n = 0; p && !p.visible && n < 20; n++) {
      p.visible = true;
      p = p.stage.parentId ? byId.get(p.stage.parentId) : undefined;
    }
  }
  return views;
}

export function scopeTotals(views: StageView<unknown, unknown>[]) {
  const items = views.reduce((n, v) => n + v.items.length, 0);
  const done = views.reduce((n, v) => n + v.done, 0);
  return {
    stages: views.length,
    withItems: views.filter((v) => v.items.length > 0).length,
    items,
    done,
    percent: items === 0 ? 0 : Math.floor((done / items) * 100),
    empty: views.filter((v) => v.empty).length,
  };
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-AU")} ${n === 1 ? one : many}`;

/** "63 stages · 393 items" */
export const countsLabel = (stages: number, items: number) => `${plural(stages, "stage")} · ${plural(items, "item")}`;

/**
 * The project page's subtitle: "6 stages with items · 10 items", and the done
 * share only once something is done. Nothing at all for an empty scope.
 */
export function scopeSubtitle(t: ReturnType<typeof scopeTotals>): string {
  if (t.stages === 0) return "";
  if (t.items === 0) return `${plural(t.stages, "stage")} · no items yet`;
  return [
    `${plural(t.withItems, "stage")} with items`,
    plural(t.items, "item"),
    t.done > 0 && `${t.percent === 0 ? "<1" : t.percent}% complete`,
  ].filter(Boolean).join(" · ");
}

/** The item before and after one, in the order the page lists them. Null at either end, or when it isn't listed. */
export function itemNeighbours(views: StageView<unknown, { id: string }>[], id: string | null): { prev: string | null; next: string | null } {
  const ids = views.filter((v) => v.visible).flatMap((v) => v.shown.map((r) => r.item.id));
  const at = id ? ids.indexOf(id) : -1;
  if (at < 0) return { prev: null, next: null };
  return { prev: ids[at - 1] ?? null, next: ids[at + 1] ?? null };
}

// ── Open / closed items ─────────────────────────────────────────────────────
export interface ExpansionState {
  /** Rows opened or closed by their own chevron. */
  overrides: ReadonlyMap<string, boolean>;
  /** Checklists this person left open (project Scope only). */
  savedOpen: ReadonlySet<string>;
  /** Checklists a search has opened, and the ones closed again meanwhile. */
  searchOpened: ReadonlySet<string>;
  closedDuringSearch: ReadonlySet<string>;
}

export function isItemOpen(id: string, s: ExpansionState): boolean {
  if (s.searchOpened.has(id)) return !s.closedDuringSearch.has(id);
  return s.overrides.get(id) ?? s.savedOpen.has(id);
}

// ── Reorder ─────────────────────────────────────────────────────────────────
/**
 * The stage's full order after dropping one item on another. Works on every
 * item in the stage, so a search or filter never renumbers only what it shows.
 */
export function reorderItems<I extends { id: string }>(stageItems: I[], activeId: string, overId: string): { id: string; displayOrder: number }[] | null {
  const from = stageItems.findIndex((i) => i.id === activeId);
  const to = stageItems.findIndex((i) => i.id === overId);
  if (from < 0 || to < 0 || from === to) return null;
  const next = stageItems.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next.map((i, displayOrder) => ({ id: i.id, displayOrder }));
}
