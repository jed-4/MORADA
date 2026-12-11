// Shared date-only helpers.
//
// Convention: a "date string" is a LOCAL calendar day formatted YYYY-MM-DD.
// Never derive a calendar day via toISOString()/split('T') — that yields the
// UTC day, which in Australia (UTC+10/+11) is yesterday for any local time
// before 10-11am.

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar day of a Date as YYYY-MM-DD. */
export function toLocalDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Local calendar day of an API date value as YYYY-MM-DD.
 * Date-only strings ("2026-07-15") are returned as-is — parsing them would
 * interpret them as UTC midnight and can shift the day. Timestamps are
 * converted to the device's local day.
 */
export function dateStrOf(value: string | Date | null | undefined): string {
  if (!value) return '';
  if (value instanceof Date) return toLocalDateStr(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return toLocalDateStr(d);
}

/**
 * Calendar day of a value the server keeps as UTC midnight of that day
 * (timesheet dates). Anything else is read as a moment, in local time.
 */
export function calendarDayOf(value: string | null | undefined): string {
  if (!value) return '';
  const utcMidnight = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?Z$/.exec(value);
  return utcMidnight ? utcMidnight[1] : dateStrOf(value);
}

/**
 * A local calendar day as a moment to send: local noon, so the server lands on
 * the same day whichever time zone the company is in.
 */
export function localNoonISO(day: string): string {
  const d = fromLocalDateStr(day);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
}

/** Parse a YYYY-MM-DD string as LOCAL midnight (new Date('YYYY-MM-DD') is UTC). */
export function fromLocalDateStr(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/**
 * A moment as sent to the server, time zone included. Takes the zoneless local
 * times older versions kept in drafts and the offline queue
 * ("2026-12-01T14:30:00"), which the server would read as UTC.
 * Never a whole second: those mark entries saved wrong by older versions
 * (scripts/fix-phone-diary-times.sql).
 */
export function momentISO(value: string | Date = new Date()): string {
  if (typeof value === 'string' && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(value)) return value;
  const d = new Date(value); // zoneless = the phone's local time
  if (isNaN(d.getTime())) return String(value);
  if (d.getMilliseconds() === 0) d.setMilliseconds(1);
  return d.toISOString();
}

/** A day and its neighbours: what to ask a server that may file an entry under any of them. */
export function daysAround(day: string): string[] {
  return [0, -1, 1].map(shift => {
    const d = fromLocalDateStr(day);
    d.setDate(d.getDate() + shift);
    return toLocalDateStr(d);
  });
}

export function isToday(value: string | Date): boolean {
  return dateStrOf(value) === toLocalDateStr(new Date());
}

export function isOverdue(value: string | Date): boolean {
  const s = dateStrOf(value);
  return !!s && s < toLocalDateStr(new Date());
}

/** Relative day label: Today / Tomorrow / Yesterday / "15 Jul". */
export function relativeDay(value: string | Date): string {
  const s = dateStrOf(value);
  if (!s) return '';
  const today = new Date();
  const target = fromLocalDateStr(s);
  const diffDays = Math.round(
    (target.getTime() - fromLocalDateStr(toLocalDateStr(today)).getTime()) / 86_400_000,
  );
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Tomorrow';
  if (diffDays === -1) return 'Yesterday';
  return target.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}
