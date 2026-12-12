/**
 * The saved layout of one MoradaDataTable: column order and visibility, group
 * by, sort, Show empty groups, and which groups are collapsed (per view tab).
 * All in localStorage under `morada_table_<storageKey>_*`.
 *
 * Saved column lists are merged against the page's current columns, so a
 * column added later still appears (a saved list is a snapshot of the day it
 * was saved, and absent must not read as hidden).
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

export interface MoradaTableState {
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
  resetColumns: () => void;
  resetGroupSort: () => void;
  /** Properties panel open (also opened from the "+" at the end of each header row). */
  propertiesOpen: boolean;
  setPropertiesOpen: (open: boolean) => void;
}

export function useMoradaTableState<T>({
  storageKey,
  viewKey,
  columns,
  rows,
  defaultGroupBy,
  defaultSortBy,
}: {
  storageKey: string;
  /** Collapsed groups are remembered per view tab. */
  viewKey: string;
  columns: MoradaColumn<T>[];
  /** Used only to work out which columns are empty on every row. */
  rows: T[];
  defaultGroupBy: string;
  defaultSortBy: string;
}): MoradaTableState {
  const canonical = useMemo(() => columns.map((c) => c.id), [columns]);

  const [savedOrder, setSavedOrder] = useState<string[] | null>(() => load(lsKey(storageKey, "order"), null));
  const [savedHidden, setSavedHidden] = useState<string[] | null>(() => load(lsKey(storageKey, "hidden"), null));
  const [groupBy, setGroupByState] = useState<string>(() => load(lsKey(storageKey, "group"), defaultGroupBy));
  const [sortBy, setSortByState] = useState<string>(() => load(lsKey(storageKey, "sort"), defaultSortBy));
  const [showEmptyGroups, setShowEmptyState] = useState<boolean>(() => load(lsKey(storageKey, "showEmpty"), false));
  const collapsedKey = lsKey(storageKey, `collapsed_${viewKey}`);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => load(collapsedKey, {}));
  const [propertiesOpen, setPropertiesOpen] = useState(false);

  // A different view tab has its own collapsed groups.
  useEffect(() => { setCollapsed(load(collapsedKey, {})); }, [collapsedKey]);

  const order = useMemo(() => mergeOrder(savedOrder, canonical), [savedOrder, canonical]);

  // Until the person changes Properties, the hidden set is worked out live:
  // the page's hidden-by-default columns plus any column empty on every row.
  const hidden = useMemo(() => {
    if (savedHidden) return new Set(savedHidden.filter((id) => canonical.includes(id)));
    const out = new Set<string>();
    for (const c of columns) {
      if (c.primary) continue;
      if (c.hiddenByDefault) out.add(c.id);
      else if (c.isEmpty && rows.length > 0 && rows.every((r) => c.isEmpty!(r))) out.add(c.id);
    }
    return out;
  }, [savedHidden, columns, canonical, rows]);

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
  const isCollapsed = useCallback((k: string) => !!collapsed[`${groupBy}:${k}`], [collapsed, groupBy]);
  const toggleCollapsed = useCallback((k: string) => {
    setCollapsed((prev) => {
      const id = `${groupBy}:${k}`;
      const next = { ...prev };
      if (next[id]) delete next[id]; else next[id] = true;
      save(collapsedKey, next);
      return next;
    });
  }, [groupBy, collapsedKey]);

  const resetColumns = useCallback(() => {
    setSavedOrder(null); setSavedHidden(null);
    save(lsKey(storageKey, "order"), undefined);
    save(lsKey(storageKey, "hidden"), undefined);
  }, [storageKey]);
  const resetGroupSort = useCallback(() => {
    setGroupBy(defaultGroupBy); setSortBy(defaultSortBy); setShowEmptyGroups(false);
  }, [defaultGroupBy, defaultSortBy, setGroupBy, setSortBy, setShowEmptyGroups]);

  return {
    order, setOrder, hidden, setHidden, groupBy, setGroupBy, sortBy, setSortBy,
    showEmptyGroups, setShowEmptyGroups, isCollapsed, toggleCollapsed,
    resetColumns, resetGroupSort, propertiesOpen, setPropertiesOpen,
  };
}
