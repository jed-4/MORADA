/**
 * Removes a person's position from anything bound for Sentry.
 *
 * Sentry records request URLs, query strings and small request bodies, and
 * GET /api/mobile/site-fences?lat=&lng= (app builds up to 1.4.0) and
 * PUT /api/projects/:id/site-location carry coordinates in them.
 *
 * KEEP IN STEP with expo-mobile/src/lib/scrubPosition.ts — the app can't
 * import server code.
 */
const KEY = /^(lat|lng|lon|latitude|longitude)$/i;
const IN_QUERY = /((?:^|[?&;\s])(?:lat|lng|lon|latitude|longitude)=)[^&#\s"']*/gi;
const IN_JSON = /(\\?["'](?:lat|lng|lon|latitude|longitude)\\?["']\s*:\s*)(?:-?\d+(?:\.\d+)?|\\?"-?\d+(?:\.\d+)?\\?")/gi;
const MASK = "[removed]";
const MAX_DEPTH = 12;

function scrubString(s: string): string {
  return s.replace(IN_QUERY, `$1${MASK}`).replace(IN_JSON, `$1"${MASK}"`);
}

/** Scrubs in place (Sentry events are ours to mutate) and returns the value. */
export function scrubPosition<T>(value: T): T {
  return walk(value, new WeakSet<object>(), 0) as T;
}

function walk(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === "string") return scrubString(value);
  if (value === null || typeof value !== "object" || depth > MAX_DEPTH || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    // Sentry also accepts a query string as [key, value] pairs.
    if (value.length === 2 && typeof value[0] === "string" && KEY.test(value[0])) {
      value[1] = MASK;
      return value;
    }
    for (let i = 0; i < value.length; i++) value[i] = walk(value[i], seen, depth + 1);
    return value;
  }
  const obj = value as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    // sdkProcessingMetadata holds live request objects and is never sent.
    if (k === "sdkProcessingMetadata") continue;
    try {
      const next = KEY.test(k) && obj[k] != null ? MASK : walk(obj[k], seen, depth + 1);
      if (next !== obj[k]) obj[k] = next;
    } catch {
      // read-only property: leave it
    }
  }
  return value;
}
