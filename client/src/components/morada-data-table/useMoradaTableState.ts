/**
 * The saved layout of one MoradaDataTable: column order, visibility and
 * widths, group by, sort, Show empty groups, and which groups are collapsed
 * (per view tab). All in localStorage under `morada_table_<storageKey>_*`.
 *
 * Saved column lists are merged against the page's current columns, so a
 * column added later still appears (a saved list is a snapshot of the day it
 * was saved, and absent must not read as hidden).
 *
 * `legacyScope`: a page moving over from the old DataTable passes its old
 * storageKey, and the person's saved order, hidden columns, widths and sort
 * (`buildpro_table_<kind>_<scope>`) are copied across once. The old keys are
 * left alone so going back is harmless.
 *
 * Sort is either a named sort option id, or `col:<columnId>:asc|desc` after a
 * header click.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import type { MoradaColumn } from "./types";

const lsKey = (storageKey: string, part: string) => `morada_table_${storageKey}_${part}`;

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

/** Saved order, with columns it hasn't seen spliced in after their canonical neighbour. */
export function mergeOrder(saved: string[] | null, canonical: string[]): string[] {
  if (!saved) return canonical;
  const out = saved.filter((id) => canonical.includes(id));
  canonical.forEach((id, i) => {
    if (out.includes(id)) return;
    const prev = i === 0 ? null : canonical[i - 1];
    const at = prev ? out.indexOf(prev) + 1 : 0;
    out.splice(at, 0, id);
  });
  return out;
}

/** The saved part of a table's layout. null = never changed from the page's default. */
export interface MoradaTableLayout {
  order: string[] | null;
  hidden: string[] | null;
  widths: Record<string, number>;
  groupBy: string;
  sortBy: string;
  showEmptyGroups: boolean;
}

export interface MoradaTableState {
  /** The layout as one value, for a page that also keeps it on the person's account. */
  layout: MoradaTableLayout;
  /** Puts a kept layout back. Anything missing is left as it is. */
  applyLayout: (layout: Partial<MoradaTableLayout>) => void;
  order: string[];
  setOrder: (ids: string[]) => void;
  hidden: Set<string>;
  setHidden: (id: string, hidden: boolean) => void;
  groupBy: string;
  setGroupBy: (id: string) => void;
  sortBy: string;
  setSortBy: (id: string) => void;
  showEmptyGroups: boolean;
  setShowEmptyGroups: (on: boolean) => void;
  isCollapsed: (groupKey: string) => boolean;
  toggleCollapsed: (groupKey: string) => void;
  /** Rows opened to show their child rows (subRows), by row key. Remembered. */
  isExpanded: (rowKey: string) => boolean;
  toggleExpanded: (rowKey: string) => void;
  /** Saved px widths, by column id. Absent = the column's default. */
  widths: Record<string, number>;
  setWidth: (id: string, px: number) => void;
  resetColumns: () => void;
  resetGroupSort: () => void;
  /** Properties panel open (also opened from the "+" at the end of each header row). */
  propertiesOpen: boolean;
  setPropertiesOpen: (open: boolean) => void;
  /** The sort isn't the page's default (the toolbar shows a dot). */
  sortChanged: boolean;
  /** Columns hidden, shown or moved away from the page's default. */
  columnsChanged: boolean;
}

/** Parse a header-click sort: `col:<id>:asc|desc`. */
export function parseColumnSort(sortBy: string): { columnId: string; descending: boolean } | null {
  if (!sortBy.startsWith("col:")) return null;
  const i = sortBy.lastIndexOf(":");
  return { columnId: sortBy.slice(4, i), descending: sortBy.slice(i + 1) === "desc" };
}

/** Copy the old DataTable's saved layout for this page across, once. */
function importLegacy(storageKey: string, scope: string, legacyConfigKey?: string) {
  try {
    const old = (kind: string) => localStorage.getItem(`buildpro_table_${kind}_${scope}`);
    const has = (part: string) => localStorage.getItem(lsKey(storageKey, part)) !== null;
    if (has("imported")) return;
    // Even older: a page-specific [{id, visible, order}] list, only if the
    // old table never got round to converting it.
    if (legacyConfigKey && !old("order") && !old("hidden")) {
      const raw = localStorage.getItem(legacyConfigKey);
      const list = raw ? (JSON.parse(raw) as { id: string; visible?: boolean; order: number }[]) : null;
      if (Array.isArray(list)) {
        if (!has("order")) save(lsKey(storageKey, "order"), [...list].sort((a, b) => a.order - b.order).map((c) => c.id));
        if (!has("hidden")) save(lsKey(storageKey, "hidden"), list.filter((c) => c.visible === false).map((c) => c.id));
      }
    }
    const order = old("order");
    if (order && !has("order")) localStorage.setItem(lsKey(storageKey, "order"), order);
    const hidden = old("hidden");
    if (hidden && !has("hidden")) {
      // Old: { [id]: false } for hidden columns.
      const vis = JSON.parse(hidden) as Record<string, boolean>;
      save(lsKey(storageKey, "hidden"), Object.keys(vis).filter((k) => vis[k] === false));
    }
    const expanded = old("expanded");
    if (expanded && !has("expanded")) localStorage.setItem(lsKey(storageKey, "expanded"), expanded);
    const widths = old("widths");
    if (widths && !has("widths")) localStorage.setItem(lsKey(storageKey, "widths"), widths);
    const sort = old("sort");
    if (sort && !has("sort")) {
      const first = (JSON.parse(sort) as { id: string; desc: boolean }[])[0];
      if (first) save(lsKey(storageKey, "sort"), `col:${first.id}:${first.desc ? "desc" : "asc"}`);
    }
    save(lsKey(storageKey, "imported"), true);
  } catch {}
}

export function useMoradaTableState<T>({
  storageKey,
  viewKey,
  columns,
  defaultGroupBy,
  defaultSortBy,
  legacyScope,
  legacyConfigKey,
  defaultCollapsed,
}: {
  storageKey: string;
  /** Collapsed groups are remembered per view tab. */
  viewKey: string;
  columns: MoradaColumn<T>[];
  /** "none" for a flat table. */
  defaultGroupBy: string;
  /** A sort option id, or `col:<columnId>:asc|desc`. */
  defaultSortBy: string;
  /** The page's old DataTable storageKey, to carry people's layouts over. */
  legacyScope?: string;
  /** The even older per-page layout key some pages still carry. */
  legacyConfigKey?: string;
  /** Groups that start closed (a task list's Done) until the person opens them. */
  defaultCollapsed?: (groupBy: string, groupKey: string) => boolean;
}): MoradaTableState {
  const canonical = useMemo(() => columns.map((c) => c.id), [columns]);
  // Runs before the first load below reads localStorage.
  useState(() => { if (legacyScope) importLegacy(storageKey, legacyScope, legacyConfigKey); return null; });

  const [savedOrder, setSavedOrder] = useState<string[] | null>(() => load(lsKey(storageKey, "order"), null));
  const [savedHidden, setSavedHidden] = useState<string[] | null>(() => load(lsKey(storageKey, "hidden"), null));
  const [groupBy, setGroupByState] = useState<string>(() => load(lsKey(storageKey, "group"), defaultGroupBy));
  const [sortBy, setSortByState] = useState<string>(() => load(lsKey(storageKey, "sort"), defaultSortBy));
  const [showEmptyGroups, setShowEmptyState] = useState<boolean>(() => load(lsKey(storageKey, "showEmpty"), false));
  const collapsedKey = lsKey(storageKey, `collapsed_${viewKey}`);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => load(collapsedKey, {}));
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [widths, setWidths] = useState<Record<string, number>>(() => load(lsKey(storageKey, "widths"), {}));
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => load(lsKey(storageKey, "expanded"), {}));

  // A different view tab has its own collapsed groups.
  useEffect(() => { setCollapsed(load(collapsedKey, {})); }, [collapsedKey]);

  const order = useMemo(() => mergeOrder(savedOrder, canonical), [savedOrder, canonical]);

  // Until the person changes Properties: the columns the page marks hidden by
  // default. Never "empty today" — that would take columns away on new projects.
  const hidden = useMemo(() => {
    if (savedHidden) return new Set(savedHidden.filter((id) => canonical.includes(id)));
    return new Set(columns.filter((c) => !c.primary && c.hiddenByDefault).map((c) => c.id));
  }, [savedHidden, columns, canonical]);

  const setWidth = useCallback((id: string, px: number) => {
    setWidths((prev) => {
      const next = { ...prev, [id]: Math.round(px) };
      save(lsKey(storageKey, "widths"), next);
      return next;
    });
  }, [storageKey]);

  const setOrder = useCallback((ids: string[]) => {
    setSavedOrder(ids);
    save(lsKey(storageKey, "order"), ids);
  }, [storageKey]);

  const setHidden = useCallback((id: string, isHidden: boolean) => {
    const next = new Set(hidden);
    if (isHidden) next.add(id); else next.delete(id);
    const list = Array.from(next);
    setSavedHidden(list);
    save(lsKey(storageKey, "hidden"), list);
  }, [hidden, storageKey]);

  const setGroupBy = useCallback((id: string) => { setGroupByState(id); save(lsKey(storageKey, "group"), id); }, [storageKey]);
  const setSortBy = useCallback((id: string) => { setSortByState(id); save(lsKey(storageKey, "sort"), id); }, [storageKey]);
  const setShowEmptyGroups = useCallback((on: boolean) => { setShowEmptyState(on); save(lsKey(storageKey, "showEmpty"), on); }, [storageKey]);

  // Collapse state is per group-by too: "Admin" collapsed by category says nothing about a person group.
  const isCollapsed = useCallback(
    (k: string) => collapsed[`${groupBy}:${k}`] ?? defaultCollapsed?.(groupBy, k) ?? false,
    [collapsed, groupBy, defaultCollapsed],
  );
  const toggleCollapsed = useCallback((k: string) => {
    setCollapsed((prev) => {
      const id = `${groupBy}:${k}`;
      const next = { ...prev };
      const starts = defaultCollapsed?.(groupBy, k) ?? false;
      const now = !(prev[id] ?? starts);
      // Only what differs from how the group starts is kept.
      if (now === starts) delete next[id]; else next[id] = now;
      save(collapsedKey, next);
      return next;
    });
  }, [groupBy, collapsedKey, defaultCollapsed]);

  const isExpanded = useCallback((k: string) => !!expanded[k], [expanded]);
  const toggleExpanded = useCallback((k: string) => {
    setExpanded((prev) => {
      const next = { ...prev };
      if (next[k]) delete next[k]; else next[k] = true;
      save(lsKey(storageKey, "expanded"), next);
      return next;
    });
  }, [storageKey]);

  const resetColumns = useCallback(() => {
    setSavedOrder(null); setSavedHidden(null); setWidths({});
    save(lsKey(storageKey, "order"), undefined);
    save(lsKey(storageKey, "hidden"), undefined);
    save(lsKey(storageKey, "widths"), undefined);
  }, [storageKey]);
  const resetGroupSort = useCallback(() => {
    setGroupBy(defaultGroupBy); setSortBy(defaultSortBy); setShowEmptyGroups(false);
  }, [defaultGroupBy, defaultSortBy, setGroupBy, setSortBy, setShowEmptyGroups]);

  const layout = useMemo<MoradaTableLayout>(
    () => ({ order: savedOrder, hidden: savedHidden, widths, groupBy, sortBy, showEmptyGroups }),
    [savedOrder, savedHidden, widths, groupBy, sortBy, showEmptyGroups],
  );
  const applyLayout = useCallback((l: Partial<MoradaTableLayout>) => {
    const put = <V,>(part: string, value: V | undefined, set: (v: V) => void) => {
      if (value === undefined) return;
      set(value);
      save(lsKey(storageKey, part), value ?? undefined);
    };
    put("order", l.order, setSavedOrder);
    put("hidden", l.hidden, setSavedHidden);
    put("widths", l.widths, setWidths);
    put("group", l.groupBy, setGroupByState);
    put("sort", l.sortBy, setSortByState);
    put("showEmpty", l.showEmptyGroups, setShowEmptyState);
  }, [storageKey]);

  const sortChanged = sortBy !== defaultSortBy;
  const columnsChanged = useMemo(() => {
    const defHidden = columns.filter((c) => !c.primary && c.hiddenByDefault).map((c) => c.id).sort().join();
    if (Array.from(hidden).sort().join() !== defHidden) return true;
    return order.join() !== mergeOrder(null, canonical).join();
  }, [hidden, order, columns, canonical]);

  return {
    layout, applyLayout, order, setOrder, hidden, setHidden, widths, setWidth, groupBy, setGroupBy, sortBy, setSortBy,
    showEmptyGroups, setShowEmptyGroups, isCollapsed, toggleCollapsed, isExpanded, toggleExpanded,
    resetColumns, resetGroupSort, propertiesOpen, setPropertiesOpen, sortChanged, columnsChanged,
  };
}
