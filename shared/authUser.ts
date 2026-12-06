/**
 * The sign-in check behind useAuth (GET /api/auth/user), kept free of React,
 * React Query and import.meta so it can be tested on its own
 * (server/__tests__/auth-user-fetch.test.ts).
 *
 * The one rule: **only a 401 means "signed out".** Everything else — a 500 or
 * 503 from a database blip, a network error while a laptop wakes up, a timeout
 * — is "couldn't check right now", and must throw so React Query keeps the
 * last known user and retries, instead of resolving to null and bouncing the
 * user to the login page. Returning null on any failure is what signed people
 * out for no reason; a refresh always got them back in because their session
 * was never actually gone.
 */

/** Thrown when the check could not be completed. Never means "signed out". */
export class AuthCheckError extends Error {
  /** HTTP status, or undefined when the request never got a response. */
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "AuthCheckError";
    this.status = status;
  }
}

export interface FetchAuthUserOptions<T> {
  /** "" for the web app (same origin), the API host for the phone app. */
  baseUrl: string;
  /** The user already in the cache, used for a 304. */
  previous?: T | null;
  /** Injected for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
}

/** Returns the user, null when signed out (401 only), or throws AuthCheckError. */
export async function fetchAuthUser<T>({
  baseUrl,
  previous,
  fetchImpl = fetch,
}: FetchAuthUserOptions<T>): Promise<T | null> {
  let res: Response;
  try {
    res = await fetchImpl(`${baseUrl}/api/auth/user`, {
      credentials: "include",
      cache: "no-store",
      headers: { "Cache-Control": "no-cache" },
    });
  } catch (error) {
    // Offline, DNS, TLS drop, connection reset: we know nothing about the
    // session, so this is not a sign-out.
    throw new AuthCheckError(
      `Couldn't reach the server to check sign-in: ${(error as Error)?.message ?? error}`,
    );
  }

  if (res.status === 401) {
    return null;
  }

  if (res.status === 304) {
    // Nothing changed. Without a cached user there is nothing to reuse, which
    // still isn't a sign-out — throw and let the retry fetch it properly.
    if (previous !== undefined && previous !== null) return previous;
    throw new AuthCheckError("Sign-in check returned 304 with nothing cached", 304);
  }

  if (!res.ok) {
    throw new AuthCheckError(`Sign-in check failed: ${res.status}`, res.status);
  }

  try {
    return (await res.json()) as T;
  } catch {
    // A proxy error page or a truncated body — also transient.
    throw new AuthCheckError("Sign-in check returned an unreadable response", res.status);
  }
}

/** React Query `retry`: keep trying transient failures, give up after a few. */
export const AUTH_CHECK_MAX_RETRIES = 4;

export function shouldRetryAuthCheck(failureCount: number, error: unknown): boolean {
  return error instanceof AuthCheckError && failureCount < AUTH_CHECK_MAX_RETRIES;
}

/** 1s, 2s, 4s, 8s … capped at 15s. */
export function authCheckRetryDelay(attemptIndex: number): number {
  return Math.min(1000 * 2 ** attemptIndex, 15_000);
}
