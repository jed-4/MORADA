/**
 * How a schedule looks, in one place: the colour a status draws its bar and
 * chip in, the ink that reads on it, and the way dates are written.
 *
 * Statuses, their names and their colours are the company's own (Field
 * Settings → Schedule Item Statuses). No colour is decided here: the bar is
 * that colour, and the chip is a soft version of it.
 */
import { contrastRatio, deriveChipPaint, parseHex } from "@/lib/statusChip";
import { isBlankStatus, isCompleteStatus, isItemDone, type StatusOption } from "@shared/scheduleStatus";

export { clearedStatus, isBlankStatus, isCompleteStatus, isItemDone } from "@shared/scheduleStatus";
export type ScheduleStatusOption = StatusOption;

export interface StatusLook {
  /** What the chip says, or null for a quiet dash. */
  label: string | null;
  /** Solid fill for Gantt bars and calendar pills. */
  bar: string;
  /** Text on that fill. */
  ink: string;
  chipBg: string;
  chipInk: string;
}

export const SCHEDULE_INK = "#2C2825";
const WHITE = "#FFFFFF";

/** No status, or one with no colour of its own. */
const NEUTRAL = { bar: "#9B948C", ink: SCHEDULE_INK, chipBg: "#F0EEEA", chipInk: "#5F5953" };

/** A fill faded onto white, as one solid colour (so the text on it doesn't fade too). */
export function fadeFill(fill: string, strength: number): string {
  const rgb = parseHex(fill);
  if (!rgb) return fill;
  const mix = (v: number) => Math.round(255 + (v - 255) * strength).toString(16).padStart(2, "0");
  return `#${mix(rgb.r)}${mix(rgb.g)}${mix(rgb.b)}`;
}

/** White or dark ink, whichever reads better on a fill. */
export function inkOn(fill: string | null | undefined): string {
  const rgb = fill ? parseHex(fill) : null;
  if (!rgb) return WHITE;
  return contrastRatio(rgb, parseHex(WHITE)!) >= contrastRatio(rgb, parseHex(SCHEDULE_INK)!) ? WHITE : SCHEDULE_INK;
}

export function scheduleStatusLook(status: string | null | undefined, options: readonly ScheduleStatusOption[]): StatusLook {
  if (isBlankStatus(status, options)) return { label: null, ...NEUTRAL };
  const option = options.find((o) => o.key === status);
  const label = option ? option.name?.trim() || option.key : "Complete";
  if (!option?.color || !parseHex(option.color)) return { label, ...NEUTRAL };
  const paint = deriveChipPaint(option.color);
  return {
    label,
    bar: option.color,
    ink: inkOn(option.color),
    chipBg: paint?.background ?? NEUTRAL.chipBg,
    chipInk: paint?.foreground ?? NEUTRAL.chipInk,
  };
}

/** What changing an item's status changes about it. Complete is done, and leaving Complete isn't. */
export function statusChange(item: { status?: string | null; progressPercent?: number | null }, status: string, options: readonly ScheduleStatusOption[]) {
  if (isCompleteStatus(status, options)) return { status, progressPercent: 100 };
  return isItemDone(item, options) ? { status, progressPercent: 0 } : { status };
}

/** The fill of one item's bar: a colour someone picked for it wins. */
export function scheduleItemLook(item: { status?: string | null; color?: string | null }, options: readonly ScheduleStatusOption[]): StatusLook {
  const look = scheduleStatusLook(item.status, options);
  return item.color && parseHex(item.color) ? { ...look, bar: item.color, ink: inkOn(item.color) } : look;
}

// ── dates ───────────────────────────────────────────────────────────────────

/** A schedule day. Stored as midnight UTC, so the day is the first ten characters. */
export function scheduleDay(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const iso = typeof value === "string" ? value : Number.isNaN(value.getTime()) ? "" : value.toISOString();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const short = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}`;
const full = (d: Date) => `${short(d)} ${d.getFullYear()}`;

/** "15 Dec 2026", "9 Nov – 18 Nov 2026", "28 Dec 2026 – 8 Jan 2027". Takes local days. */
export function dayRange(start: Date | null, end: Date | null): string {
  if (!start && !end) return "";
  const a = start ?? end!;
  const b = end ?? start!;
  if (full(a) === full(b)) return full(a);
  return `${a.getFullYear() === b.getFullYear() ? short(a) : full(a)} – ${full(b)}`;
}

/** "18 Jan – 20 Jan", or "18 Jan": while the year goes without saying. Takes local days. */
export const shortRange = (start: Date | null, end: Date | null): string =>
  !start || !end ? "" : full(start) === full(end) ? short(start) : `${short(start)} – ${short(end)}`;

/** dayRange, for a schedule item's stored dates. */
export const scheduleRange = (start: Date | string | null | undefined, end: Date | string | null | undefined) =>
  dayRange(scheduleDay(start), scheduleDay(end));

// ── views and scales ────────────────────────────────────────────────────────

export type ScheduleView = "gantt" | "list" | "calendar";
export type CalendarScale = "month" | "week";
export type ScheduleZoom = "day" | "week" | "month" | "quarter" | "fit";
export const SCHEDULE_ZOOMS: { id: ScheduleZoom; label: string }[] = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
  { id: "quarter", label: "Quarter" },
  { id: "fit", label: "Fit" },
];
export const isScheduleZoom = (v: unknown): v is ScheduleZoom => SCHEDULE_ZOOMS.some((z) => z.id === v);

/** A day's width on the timeline. Fit has no fixed one: it depends on the job and the screen. */
export const ZOOM_DAY_PX: Record<Exclude<ScheduleZoom, "fit">, number> = { day: 40, week: 15, month: 6, quarter: 2.5 };

/** Fit: the whole job across the space there is, never tighter than 1px a day nor wider than Day. */
export function fitDayPx(days: number, width: number): number {
  if (days <= 0 || width <= 0) return ZOOM_DAY_PX.month;
  return Math.max(1, Math.min(ZOOM_DAY_PX.day, width / days));
}

/** "JB" for "Jim Brown", "EL" for "Electrician". */
export function initialsOf(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
