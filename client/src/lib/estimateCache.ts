import type { QueryClient } from "@tanstack/react-query";

/**
 * Put a changed estimate into every cached query that holds it — the estimate
 * itself, its revisions list, the project's estimate list, the All Estimates
 * page — then refetch them.
 *
 * Invalidating alone left labels stale: queries run with staleTime Infinity,
 * and a list cached under a key the mutation didn't name (a project list, the
 * board) kept the old status until a reload. That was the "archived but still
 * says Draft" bug (revamp §1.2). Writing the new row in place fixes every
 * screen at once, whatever its key.
 */
export function applyEstimateUpdate(
  queryClient: QueryClient,
  updated: { id: string } & Record<string, unknown>,
): void {
  if (!updated?.id) return;
  for (const [key, data] of queryClient.getQueriesData<unknown>({})) {
    if (!Array.isArray(key) || typeof key[0] !== "string" || !key[0].includes("estimates")) continue;
    const next = replaceEstimate(data, updated);
    if (next !== data) {
      queryClient.setQueryData(key, next);
    }
  }
  queryClient.invalidateQueries({
    predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).includes("estimates"),
  });
}

/** Same data back if nothing matched, so callers can tell. Exported for tests. */
export function replaceEstimate(data: unknown, updated: { id: string } & Record<string, unknown>): unknown {
  if (Array.isArray(data)) {
    let changed = false;
    const out = data.map((row) => {
      if (row && typeof row === "object" && (row as { id?: unknown }).id === updated.id && isEstimateRow(row)) {
        changed = true;
        return { ...(row as object), ...updated };
      }
      return row;
    });
    return changed ? out : data;
  }
  if (data && typeof data === "object" && (data as { id?: unknown }).id === updated.id && isEstimateRow(data)) {
    return { ...(data as object), ...updated };
  }
  return data;
}

/** An estimate row, not a line or group that happens to share the id space. */
function isEstimateRow(row: object): boolean {
  return "projectId" in row && "status" in row && !("estimateId" in row);
}
