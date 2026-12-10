/**
 * When a site diary entry happened, as sent by a client.
 *
 * `entry_date_time` holds a real moment (UTC), and every reader treats it as
 * one. Phone versions up to 1.4.0 (22) sent the wall clock with no time zone
 * ("2026-12-01T14:30:00"); read as UTC that is 1:30 am the NEXT day in Sydney,
 * so afternoon entries landed on the wrong day. A zoneless time is therefore
 * read as the company's local time. Anything else is returned untouched:
 * instants, and the web's date-only values.
 *
 * Corrected values end in .001 s. Old wrong rows are whole seconds, which is
 * how scripts/fix-phone-diary-times.sql tells them from good ones.
 */
const ZONELESS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$/;

export const FALLBACK_TIMEZONE = "Australia/Sydney";

/** The company's timezone, or Sydney when it isn't one Postgres and Intl know. */
export function safeTimezone(tz: string | null | undefined): string {
  if (!tz) return FALLBACK_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-AU", { timeZone: tz });
    return tz;
  } catch {
    return FALLBACK_TIMEZONE;
  }
}

/** How far ahead of UTC `tz` is at that moment, in ms. */
function offsetMs(at: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(at / 1000) * 1000;
}

export function diaryMoment(raw: unknown, timezone: string | null | undefined): unknown {
  const m = typeof raw === "string" ? ZONELESS.exec(raw.trim()) : null;
  if (!m) return raw;
  const [y, mo, d, h, mi, s] = m.slice(1).map((p) => Number(p ?? 0));
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  // Not a real date or time: leave it for validation to refuse.
  if (Number.isNaN(wall) || mo > 12 || d > 31 || h > 23 || mi > 59 || s > 59) return raw;
  const tz = safeTimezone(timezone);
  let at = wall - offsetMs(wall, tz);
  at = wall - offsetMs(at, tz); // again, for the days the clocks change
  return new Date(at + 1).toISOString();
}
