import { useCallback, useSyncExternalStore } from 'react';
import { apiFetch } from '../services/api';
import { approvedVariationsByProject, approvedVariationsTotalCents, type PricedVariation } from './projectPrice';

/**
 * Approved variation totals per project, shared by the Projects list and the
 * project page so both show the same price. Belongs to one signed-in user; a
 * failed load keeps the last good figure, and a project never loaded is
 * "not known" (null), not zero.
 */
interface Snapshot {
  userId: string | null;
  byProject: Record<string, number>;
  /** The whole company's list has loaded: a missing project means none. */
  all: boolean;
  at: number;
}

const FRESH_MS = 60_000;
let snap: Snapshot = { userId: null, byProject: {}, all: false, at: 0 };
const listeners = new Set<() => void>();

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
};
const getSnapshot = () => snap;

function set(next: Snapshot) {
  snap = next;
  listeners.forEach(fn => fn());
}

function ensureUser(userId: string) {
  if (snap.userId !== userId) set({ userId, byProject: {}, all: false, at: 0 });
}

/** Every project's total, in one request. Skipped while the last one is fresh. */
export async function loadApprovedVariations(userId: string, force = false): Promise<void> {
  ensureUser(userId);
  if (!force && snap.all && Date.now() - snap.at < FRESH_MS) return;
  try {
    const list = await apiFetch<PricedVariation[]>('/api/variations');
    if (snap.userId !== userId) return;
    set({ userId, byProject: approvedVariationsByProject(list || []), all: true, at: Date.now() });
  } catch {
    // Keep the last good totals.
  }
}

/** One project's total, always fresh. */
export async function loadProjectApprovedVariations(userId: string, projectId: string): Promise<void> {
  ensureUser(userId);
  try {
    const list = await apiFetch<PricedVariation[]>(`/api/variations?projectId=${projectId}`);
    if (snap.userId !== userId) return;
    set({ ...snap, byProject: { ...snap.byProject, [projectId]: approvedVariationsTotalCents(list || []) } });
  } catch {
    // Keep the last good total.
  }
}

/** Look up a project's approved total (inc GST cents); null = not known. */
export function useApprovedVariations(userId: string | undefined): (projectId: string) => number | null {
  const s = useSyncExternalStore(subscribe, getSnapshot);
  return useCallback(
    (projectId: string) => {
      if (!userId || s.userId !== userId) return null;
      return s.byProject[projectId] ?? (s.all ? 0 : null);
    },
    [s, userId],
  );
}
