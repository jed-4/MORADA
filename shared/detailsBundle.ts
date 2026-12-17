/**
 * Round 9b §1.3 — the Details tab in one request (GET /api/estimates/:id/details).
 * Pure helpers shared by the route and its tests.
 */

export const DETAILS_BUNDLE_PARTS = ["rows", "counts", "layout", "categoryState", "status", "templateSets"] as const;
export type DetailsBundlePart = (typeof DETAILS_BUNDLE_PARTS)[number];

/** ?include=a,b → which parts to send. Missing or empty → all of them. Unknown names are ignored. */
export function detailsBundleParts(include: unknown): Record<DetailsBundlePart, boolean> {
  const raw = Array.isArray(include) ? include.join(",") : typeof include === "string" ? include : "";
  const asked = raw.split(",").map((s) => s.trim()).filter(Boolean);
  const all = asked.length === 0;
  const out = {} as Record<DetailsBundlePart, boolean>;
  for (const p of DETAILS_BUNDLE_PARTS) out[p] = all || asked.includes(p);
  return out;
}

/** The same test requireTeamMember applies (it lets everyone through in development). */
export function isTeamCaller(user: { userCategory?: string | null } | null | undefined, isDevelopment: boolean): boolean {
  if (isDevelopment) return true;
  return user?.userCategory === "team";
}
