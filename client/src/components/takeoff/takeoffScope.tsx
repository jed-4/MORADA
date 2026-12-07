import { createContext, useContext, type ReactNode } from "react";

/**
 * Whose take-off the page is showing.
 *
 * Each estimate — and each revision — has its own take-off measurements
 * (migration 0153). The plans, pages, scales and markups are the job's and
 * shared; the measurements, and so the quantities estimate lines follow, are
 * not. `estimateId` null = the job's unassigned measurements (taken off before
 * it had any estimate).
 */
export type TakeoffScope = {
  estimateId: string | null;
  /** A locked estimate's take-off is a record: read-only, like its lines. */
  locked: boolean;
};

const TakeoffScopeContext = createContext<TakeoffScope>({ estimateId: null, locked: false });

export function TakeoffScopeProvider({ scope, children }: { scope: TakeoffScope; children: ReactNode }) {
  return <TakeoffScopeContext.Provider value={scope}>{children}</TakeoffScopeContext.Provider>;
}

export function useTakeoffScope(): TakeoffScope {
  return useContext(TakeoffScopeContext);
}

/**
 * The query-string piece the measurement routes read. It is the LAST element
 * of each query key, so invalidating the unscoped prefix
 * (["/api/projects", id, "takeoff/measurements"]) still refreshes every
 * estimate's list. The default fetcher joins keys with "/", giving
 * `/takeoff/measurements/?estimateId=…`, which Express routes the same.
 */
export function scopeParam(estimateId: string | null): string {
  return `?estimateId=${estimateId ?? "none"}`;
}

export function measurementsKey(projectId: string, estimateId: string | null) {
  return ["/api/projects", projectId, "takeoff/measurements", scopeParam(estimateId)];
}

export function pageMeasurementsKey(projectId: string, pageId: string, estimateId: string | null) {
  return ["/api/projects", projectId, "takeoff/pages", pageId, "measurements", scopeParam(estimateId)];
}

export function usageKey(projectId: string, estimateId: string | null) {
  return ["/api/projects", projectId, "takeoff/measurement-usage", scopeParam(estimateId)];
}
