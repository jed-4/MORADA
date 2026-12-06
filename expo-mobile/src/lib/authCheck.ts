/**
 * Sign-in check rules for the phone app (AuthContext). Pure, so it can be
 * tested with `npx tsx src/lib/authCheck.test.ts`.
 *
 * Only a 401 means the session is dead. A 5xx (database blip), a timeout or a
 * network error while the phone has no signal says nothing about the session,
 * so the app must not delete the stored session or drop to the login screen
 * because of one. Before this, opening the app with poor signal deleted the
 * session and forced a fresh sign-in.
 */

/** True only when the server said "not signed in" (HTTP 401). */
export function isSignedOutError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 401;
}

/** Waits between attempts: 1s, 2s, 4s. */
export const AUTH_RETRY_DELAYS_MS = [1000, 2000, 4000];

/**
 * Runs the sign-in check, retrying transient failures. A 401 is returned
 * straight away (rethrown) — retrying a dead session is pointless.
 */
export async function withAuthRetry<T>(
  check: () => Promise<T>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  delays: number[] = AUTH_RETRY_DELAYS_MS,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return await check();
    } catch (err) {
      if (isSignedOutError(err)) throw err;
      lastError = err;
      if (attempt < delays.length) await sleep(delays[attempt]);
    }
  }
  throw lastError;
}
