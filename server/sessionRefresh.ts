/** Round 9b §1.1 — when a signed-in session is re-saved (pure; see sessionPrefetch.ts). */

/** How often a signed-in session is re-saved to push its expiry forward. */
export const SESSION_REFRESH_MS = 5 * 60 * 1000;

/** True when this signed-in session is due its periodic refresh. */
export function sessionRefreshDue(lastSeenAt: unknown, now = Date.now(), maxAgeMs?: number, expiresAt?: number | null): boolean {
  const last = typeof lastSeenAt === "number" ? lastSeenAt : 0;
  if (now - last >= SESSION_REFRESH_MS) return true;
  // Belt and braces: in its last 10% of life it refreshes regardless.
  if (maxAgeMs && expiresAt && expiresAt - now <= maxAgeMs * 0.1) return true;
  return false;
}
