/**
 * Dates in the estimate header (estimates revamp §1.5): AU format with the
 * year — "17 Nov 2026", "Wed 4 Nov 2026 · 3:00 PM" — and "2h ago" for anything
 * under a day old. Pure so it can be tested; the local time zone is the
 * browser's.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function toDate(v: Date | string | number | null | undefined): Date | null {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "17 Nov 2026" */
export function formatAuDate(v: Date | string | number | null | undefined): string {
  const d = toDate(v);
  if (!d) return "";
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** "Wed 4 Nov 2026 · 3:00 PM" */
export function formatAuDateTime(v: Date | string | number | null | undefined): string {
  const d = toDate(v);
  if (!d) return "";
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const ampm = h < 12 ? "AM" : "PM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${DAYS[d.getDay()]} ${formatAuDate(d)} · ${h12}:${m} ${ampm}`;
}

/**
 * "just now", "5m ago", "2h ago" under 24 hours; the AU date after that. A
 * time slightly in the future (clock skew) reads as "just now".
 */
export function formatUpdated(
  v: Date | string | number | null | undefined,
  now: Date | number = Date.now(),
): string {
  const d = toDate(v);
  if (!d) return "";
  const nowMs = now instanceof Date ? now.getTime() : now;
  const diff = nowMs - d.getTime();
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return formatAuDate(d);
}

/** The later of two times — the estimate row and its newest history entry. */
export function latestOf(
  a: Date | string | number | null | undefined,
  b: Date | string | number | null | undefined,
): Date | null {
  const da = toDate(a);
  const db = toDate(b);
  if (!da) return db;
  if (!db) return da;
  return da.getTime() >= db.getTime() ? da : db;
}
