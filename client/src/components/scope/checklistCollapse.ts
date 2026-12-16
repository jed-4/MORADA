// Collapsible checklists on the project Scope page.
//
// A Checklist-type scope item's lines are folded away by default and shown as
// one row with a "ticked / total" count. Which items each person has opened is
// a per-user VIEW PREFERENCE (/api/user-view-preferences), never a write to the
// scope item, so one person opening a checklist changes nothing for anyone else.
//
// Pure functions only, so the rules can be tested without a browser.

import type { ScopeItem, ScopeItemTypeDefinition } from "@shared/schema";
import type { ChecklistItem } from "./types";

// Tags out, so a search doesn't match markup. Kept here (not RichText) so this
// module stays free of DOM/React and runs under a plain node test.
const plain = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/** One preference row per user per project. */
export const scopeChecklistPrefKey = (projectId: string) => `scope-checklists:${projectId}`;

export type ScopeChecklistPref = { open: string[] };

/** Anything stored that isn't the expected shape reads as "nothing open". */
export function parseScopeChecklistPref(raw: unknown): ScopeChecklistPref {
  const open = (raw as { open?: unknown } | null | undefined)?.open;
  return { open: Array.isArray(open) ? open.filter((v): v is string => typeof v === "string") : [] };
}

export const isChecklistItem = (item: Pick<ScopeItem, "itemType">) =>
  (item.itemType || "").toLowerCase() === "checklist";

export function checklistLines(item: Pick<ScopeItem, "checklistItems">): ChecklistItem[] {
  return Array.isArray(item.checklistItems) ? (item.checklistItems as ChecklistItem[]) : [];
}

export function checklistProgress(item: Pick<ScopeItem, "checklistItems">) {
  const lines = checklistLines(item);
  const done = lines.filter((l) => l.completed).length;
  return { done, total: lines.length, complete: lines.length > 0 && done === lines.length };
}

// ── Role visibility (moved here unchanged from ProjectScope.tsx) ─────────────

/** Type definitions this role may see. No roles on a definition = everyone. */
export function visibleTypeDefsFor(
  defs: ScopeItemTypeDefinition[],
  roleId: string | null,
): ScopeItemTypeDefinition[] {
  return defs.filter((def) => {
    const roles = (def.visibleToRoles as string[]) ?? [];
    if (roles.length === 0) return true;
    return roleId != null && roles.includes(roleId);
  });
}

/**
 * Same rule the Scope page has always used: only active once the company has
 * type definitions; then a type the role can't see is hidden unless admin.
 */
export function isItemVisibleToRole(
  item: Pick<ScopeItem, "itemType">,
  allDefs: ScopeItemTypeDefinition[],
  visibleDefs: ScopeItemTypeDefinition[],
  isAdmin: boolean,
): boolean {
  if (allDefs.length === 0) return true;
  const type = (item.itemType || "scope").toLowerCase();
  const def = visibleDefs.find((d) => d.name.toLowerCase() === type);
  return !!def || isAdmin;
}

// ── Search ───────────────────────────────────────────────────────────────────

export const normaliseSearch = (q: string) => q.trim().toLowerCase();

export function checklistLineMatches(item: Pick<ScopeItem, "checklistItems">, q: string): boolean {
  const n = normaliseSearch(q);
  if (!n) return false;
  return checklistLines(item).some((l) => (l.text || "").toLowerCase().includes(n));
}

export function itemMatchesSearch(
  item: Pick<ScopeItem, "title" | "description" | "checklistItems">,
  q: string,
): boolean {
  const n = normaliseSearch(q);
  if (!n) return true;
  if ((item.title || "").toLowerCase().includes(n)) return true;
  if (item.description && plain(item.description).toLowerCase().includes(n)) return true;
  return checklistLineMatches(item, n);
}

// ── Open / closed ───────────────────────────────────────────────────────────

/**
 * Whether a checklist's lines show. Saved preference normally; while a search
 * matches one of its lines it is open (unless closed during this search), and
 * it goes back to the saved state when the search clears.
 */
export function isChecklistOpen(
  id: string,
  savedOpen: ReadonlySet<string>,
  searchOpened: ReadonlySet<string>,
  closedDuringSearch: ReadonlySet<string>,
): boolean {
  if (searchOpened.has(id)) return !closedDuringSearch.has(id);
  return savedOpen.has(id);
}

/** Next saved list after toggling one item. */
export function toggleOpen(open: readonly string[], id: string): string[] {
  return open.includes(id) ? open.filter((x) => x !== id) : [...open, id];
}

// ── Reorder ─────────────────────────────────────────────────────────────────

/**
 * Lines after dragging `activeId` onto `overId`. Same array back (by
 * reference) when nothing moves, so the caller can skip the save.
 */
export function reorderChecklistLines<T extends { id: string }>(
  lines: readonly T[],
  activeId: string,
  overId: string | null | undefined,
): readonly T[] {
  if (!overId || activeId === overId) return lines;
  const from = lines.findIndex((l) => l.id === activeId);
  const to = lines.findIndex((l) => l.id === overId);
  if (from < 0 || to < 0) return lines;
  const next = lines.slice();
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}
