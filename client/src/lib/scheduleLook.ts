/**
 * How a schedule looks, in one place: the colour a status draws its bar and
 * chip in, the ink that reads on it, and the way dates are written.
 *
 * Statuses are the company's own (Field Settings → Schedule Item Status), so a
 * status is matched to the palette by what it means. One that means nothing
 * here keeps the colour it was given in Field Settings.
 */
import { contrastRatio, deriveChipPaint, parseHex } from "@/lib/statusChip";

export interface ScheduleStatusOption {
  key: string;
  name?: string | null;
  color?: string | null;
}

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

interface Swatch { bar: string; ink: string; chipBg: string; chipInk: string }
export const SCHEDULE_PALETTE = {
  complete: { bar: "#5EA882", ink: SCHEDULE_INK, chipBg: "#E4F2EA", chipInk: "#2F6F4E" },
  inHouse: { bar: "#87749A", ink: WHITE, chipBg: "#EDE7F3", chipInk: "#5E4479" },
  booked: { bar: "#5299A3", ink: WHITE, chipBg: "#E6F4F5", chipInk: "#1F6B75" },
  requested: { bar: "#6882B8", ink: WHITE, chipBg: "#E8EDF7", chipInk: "#3C5288" },
  pencilled: { bar: "#D49A4A", ink: SCHEDULE_INK, chipBg: "#FCF3DC", chipInk: "#8A5D12" },
  none: { bar: "#9B948C", ink: SCHEDULE_INK, chipBg: "#F0EEEA", chipInk: "#5F5953" },
} satisfies Record<string, Swatch>;

const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

const MEANING: [keyof typeof SCHEDULE_PALETTE | "blank", string[]][] = [
  ["complete", ["complete", "completed", "done", "finished"]],
  ["inHouse", ["lighthouse", "inhouse", "ourcrew", "ourteam", "inprogress", "underway", "started"]],
  ["booked", ["booked", "confirmed", "scheduled", "lockedin"]],
  ["requested", ["requested", "enquired", "quoterequested", "awaitingreply"]],
  ["pencilled", ["pencilled", "penciled", "pencilledin", "tentative", "onhold"]],
  ["none", ["cancelled"]],
  ["blank", ["notstarted", "todo", "unscheduled", "nostatus"]],
];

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

const meaningOf = (word: string | null | undefined) => {
  const w = plain(word);
  return w ? MEANING.find(([, list]) => list.includes(w))?.[0] : undefined;
};

/**
 * What a status means. Its name is what people read, so its name decides. The
 * key is only the name it was created with: a "Booked" that began life as
 * "In progress" is Booked, and drawing both from the key made them one colour.
 */
function statusMeaning(status: string | null | undefined, options: readonly ScheduleStatusOption[], inHouseStatus?: string | null) {
  if (!status) return undefined;
  const option = options.find((o) => o.key === status);
  if (!option?.name?.trim()) return status === inHouseStatus ? "inHouse" : meaningOf(status);
  const named = meaningOf(option.name);
  if (named) return named;
  if (status === inHouseStatus) return "inHouse";
  // The server ticks an item off by this key, whatever it's been renamed to.
  return meaningOf(status) === "complete" ? "complete" : undefined;
}

/**
 * `inHouseStatus` is the status this schedule gives its own crew (Schedule
 * Settings). It draws in the brand plum, unless its name says something else.
 */
export function scheduleStatusLook(
  status: string | null | undefined,
  options: readonly ScheduleStatusOption[],
  inHouseStatus?: string | null,
): StatusLook {
  const option = options.find((o) => o.key === status);
  const meaning = statusMeaning(status, options, inHouseStatus);
  // A status the company doesn't have (or an item never given one) is a dash,
  // except that a finished item always says so.
  const label = option ? option.name?.trim() || option.key
    : meaning === "complete" ? "Complete"
    : null;
  const none = SCHEDULE_PALETTE.none;
  // Not started is what every item is until someone gives it a status, so it reads as none.
  if (meaning === "blank") return { label: null, ...none };
  if (meaning) return { label, ...SCHEDULE_PALETTE[meaning] };
  if (!option?.color || !parseHex(option.color)) return { label, ...none };
  const paint = deriveChipPaint(option.color);
  return {
    label,
    bar: option.color,
    ink: inkOn(option.color),
    chipBg: paint?.background ?? none.chipBg,
    chipInk: paint?.foreground ?? none.chipInk,
  };
}

/** Whether a status means finished, whatever the company calls it. */
export function isCompleteStatus(status: string | null | undefined, options: readonly ScheduleStatusOption[]): boolean {
  return statusMeaning(status, options) === "complete";
}

/** The status an item goes back to when it has none: the company's own "not started", or the default. */
export const clearedStatus = (options: readonly ScheduleStatusOption[]): string =>
  options.find((o) => statusMeaning(o.key, options) === "blank")?.key ?? "not_started";

/** What changing an item's status changes about it. Complete is done, and leaving Complete isn't. */
export function statusChange(item: { status?: string | null; progressPercent?: number | null }, status: string, options: readonly ScheduleStatusOption[]) {
  if (isCompleteStatus(status, options)) return { status, progressPercent: 100 };
  return isItemDone(item, options) ? { status, progressPercent: 0 } : { status };
}

/** Finished: ticked to 100%, or in a status that says so. */
export const isItemDone = (item: { status?: string | null; progressPercent?: number | null }, options: readonly ScheduleStatusOption[]) =>
  (item.progressPercent ?? 0) >= 100 || isCompleteStatus(item.status, options);

/** The fill of one item's bar: a colour someone picked for it wins. */
export function scheduleItemLook(
  item: { status?: string | null; color?: string | null },
  options: readonly ScheduleStatusOption[],
  inHouseStatus?: string | null,
): StatusLook {
  const look = scheduleStatusLook(item.status, options, inHouseStatus);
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

/** The same, for a schedule item's stored dates. */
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
