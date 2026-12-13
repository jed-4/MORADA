/**
 * Where a list of things (minutes, notes — next tasks, files…) is looked at.
 *
 *   project   one job's items              /projects/:projectId/<feature>
 *   business  the business's own items     /business/<feature>
 *             (Business is just another "project": items with no project)
 *   all       everything the user may see  /<feature>   (header → All Items)
 *
 * One page component serves all three, given a scope, so a fix lands in every
 * view at once. The scope comes from the URL only — never from "the project
 * the sidebar last had open", which is how All Items → Minutes ended up
 * showing one job.
 *
 * On the wire it's `within=project&projectId=…`, `within=business` or
 * `within=all`. (`scope` was taken: notes already use it for personal notes.)
 */

export type FeatureScope =
  | { kind: "project"; projectId: string }
  | { kind: "business" }
  | { kind: "all" };

export const ALL_SCOPE: FeatureScope = { kind: "all" };
export const BUSINESS_SCOPE: FeatureScope = { kind: "business" };
export const projectScope = (projectId: string): FeatureScope => ({ kind: "project", projectId });

/** The scope a URL path shows, for a feature mounted at `/<feature>`. */
export function scopeFromPath(path: string): FeatureScope {
  const segs = path.split("?")[0].split("/").filter(Boolean);
  if (segs[0] === "projects" && segs[1]) return projectScope(segs[1]);
  if (segs[0] === "business") return BUSINESS_SCOPE;
  return ALL_SCOPE;
}

/** `within=…` query string for list endpoints (no leading "?"). */
export function scopeQuery(scope: FeatureScope): string {
  if (scope.kind === "project") return `within=project&projectId=${encodeURIComponent(scope.projectId)}`;
  return `within=${scope.kind}`;
}

/** A stable cache-key part: `project:<id>`, `business`, `all`. */
export function scopeKey(scope: FeatureScope): string {
  return scope.kind === "project" ? `project:${scope.projectId}` : scope.kind;
}

/**
 * Lists that span projects show which job each row belongs to: All Items.
 * (Business is its own "project", so every row there would just say Business.)
 */
export function scopeShowsProject(scope: FeatureScope): boolean {
  return scope.kind === "all";
}

/** The project new items are created in: the job, or none (business). */
export function scopeNewItemProjectId(scope: FeatureScope): string | null {
  return scope.kind === "project" ? scope.projectId : null;
}

/** Does a row (by its projectId) belong in this scope? */
export function inScope(scope: FeatureScope, projectId: string | null | undefined): boolean {
  if (scope.kind === "all") return true;
  if (scope.kind === "business") return !projectId;
  return projectId === scope.projectId;
}

/**
 * The scope a list request asks for. Understands `within=` and, for older
 * callers (phone builds, widgets), a bare `projectId` (`"null"` = business).
 * `fallback` is what a request with neither means for that endpoint.
 */
export function parseScope(
  query: Record<string, unknown>,
  fallback: FeatureScope | null = ALL_SCOPE,
): FeatureScope | null {
  const within = typeof query.within === "string" ? query.within : undefined;
  const projectId = typeof query.projectId === "string" ? query.projectId : undefined;
  if (within === "all") return ALL_SCOPE;
  if (within === "business") return BUSINESS_SCOPE;
  if (within === "project") return projectId && projectId !== "null" ? projectScope(projectId) : null;
  if (projectId === "null") return BUSINESS_SCOPE;
  if (projectId) return projectScope(projectId);
  return fallback;
}
