/**
 * The status filter (estimates round 5 §28): a checklist where every status
 * starts ticked and you untick what you don't want to see.
 *
 * Stored as the HIDDEN keys, not the shown ones, so a status added later in
 * Field Settings shows up ticked instead of silently filtered out.
 */

export interface StatusFilterOption {
  key: string;
  label: string;
  count: number;
  /** A CSS colour for the dot (a Field Settings colour). */
  dotColor?: string | null;
  /** Or a class for the dot (the estimate lifecycle tones). */
  dotClass?: string;
}

/** Hidden keys that are actually in the list — a stale saved key doesn't count. */
export function hiddenAmong(hidden: readonly string[], keys: readonly string[]): string[] {
  const known = new Set(keys);
  return Array.from(new Set(hidden.filter((k) => known.has(k))));
}

export function isStatusFiltered(hidden: readonly string[], keys: readonly string[]): boolean {
  return hiddenAmong(hidden, keys).length > 0;
}

export function isStatusShown(hidden: readonly string[], key: string | null | undefined): boolean {
  return !hidden.includes(String(key ?? ""));
}

export function toggleStatus(hidden: readonly string[], key: string): string[] {
  return hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key];
}

/** "Only": every other status hidden. */
export function onlyStatus(keys: readonly string[], key: string): string[] {
  return keys.filter((k) => k !== key);
}

export const selectAllStatuses = (): string[] => [];
export const clearAllStatuses = (keys: readonly string[]): string[] => [...keys];

/** "3 of 7 statuses". */
export function statusFilterChipLabel(hidden: readonly string[], keys: readonly string[]): string {
  const shown = keys.length - hiddenAmong(hidden, keys).length;
  return `${shown} of ${keys.length} statuses`;
}

/** A saved preference, whatever shape it arrived in, as a list of keys. */
export function parseHiddenStatuses(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((k): k is string => typeof k === "string");
}

/** The view-preference keys, one per page (round 5 §28). */
export const STATUS_FILTER_PREF_KEYS = {
  allEstimates: "estimates_all_status_filter",
  projectEstimates: "estimates_project_status_filter",
  estimateDetail: "estimate_detail_status_filter",
} as const;
