/**
 * How meeting minutes read: dates, names, where the notes came from, and the
 * shapes the list and detail pages share with the server.
 *
 * Dates are Australian everywhere (en-AU, day first). The old pages used
 * date-fns "MMM d" and <input type="datetime-local">, which the browser draws
 * in ITS locale — 11/04/2026 for 4 November on a US-configured Mac.
 */

const AU = "en-AU";
// Fixed three-letter months: en-AU itself writes "June" and "Sept".
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "4 Nov 2026" */
export function formatAuDate(value: Date | string | number | null | undefined): string {
  const d = toDate(value);
  if (!d) return "";
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** "4 Nov" — for due dates, where the year is noise. */
export function formatAuDayMonth(value: Date | string | number | null | undefined): string {
  const d = toDate(value);
  if (!d) return "";
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "3:00 PM" */
export function formatAuTime(value: Date | string | number | null | undefined): string {
  const d = toDate(value);
  if (!d) return "";
  return d.toLocaleTimeString(AU, { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
}

/** "Wed 4 Nov 2026 · 3:00 PM" */
export function formatAuDateTime(value: Date | string | number | null | undefined): string {
  const d = toDate(value);
  if (!d) return "";
  const weekday = d.toLocaleDateString(AU, { weekday: "short" }).replace(/\./g, "");
  return `${weekday} ${formatAuDate(d)} · ${formatAuTime(d)}`;
}

/** "04/11/2026" — what a date field shows. */
export function formatAuNumericDate(value: Date | string | number | null | undefined): string {
  const d = toDate(value);
  if (!d) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/**
 * Reads "04/11/2026" (or 4/11/26) as 4 November. Returns null for anything
 * else rather than guessing — a date that silently swaps day and month is the
 * bug this file exists to stop.
 */
export function parseAuNumericDate(text: string): { year: number; month: number; day: number } | null {
  const m = text.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  let year = Number(m[3]);
  if (year < 100) year += 2000;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(year, month - 1, day);
  if (check.getMonth() !== month - 1 || check.getDate() !== day) return null;
  return { year, month, day };
}

/**
 * A person's name as the minutes show it: "Connie", not "CONNIE Lighthouse".
 *
 * Accounts are often set up with the first name in capitals and the company in
 * the surname field. Shouted words are put in title case, and when the caller
 * knows the company's name, a trailing copy of it is dropped.
 */
export function cleanPersonName(name: string | null | undefined, companyName?: string | null): string {
  let n = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!n) return "";
  if (n.includes("@")) n = n.split("@")[0].replace(/[._-]+/g, " ");
  const words = n.split(" ").map((w) =>
    w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w) ? w.charAt(0) + w.slice(1).toLowerCase() : w,
  );
  const company = String(companyName ?? "").trim().toLowerCase();
  if (company && words.length > 1) {
    const firstCompanyWord = company.split(" ")[0];
    if (words[words.length - 1].toLowerCase() === firstCompanyWord) words.pop();
  }
  return words.join(" ");
}

/** First name only, cleaned: "Jed", "Connie". */
export function firstName(name: string | null | undefined): string {
  return cleanPersonName(name).split(" ")[0] ?? "";
}

/** Bare URLs in a run of text. Trailing punctuation is not part of the link. */
export const URL_PATTERN = /\bhttps?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/gi;

export type MinuteSourceKind = "granola" | "manual";

export interface MinuteSource {
  kind: MinuteSourceKind;
  /** "Granola notes" / "Manual" */
  label: string;
  url: string | null;
}

/**
 * Where a minute came from. There is no source column: notes imported from
 * Granola carry a "Source: Granola notes https://notes.granola.ai/…" line (or
 * the recording link is a Granola one), so that link is the evidence.
 */
export function minuteSource(minute: {
  recordingUrl?: string | null;
  contentText?: string | null;
  contentHtml?: string | null;
}): MinuteSource {
  const candidates = [
    minute.recordingUrl ?? "",
    ...(String(minute.contentText ?? "").match(URL_PATTERN) ?? []),
    ...(String(minute.contentHtml ?? "").match(URL_PATTERN) ?? []),
  ];
  const granola = candidates.find((u) => /granola/i.test(u));
  if (granola) return { kind: "granola", label: "Granola notes", url: granola };
  if (/\bgranola\b/i.test(String(minute.contentText ?? ""))) return { kind: "granola", label: "Granola notes", url: null };
  return { kind: "manual", label: "Manual", url: null };
}

/** One file on a minute (minutes.attachments, 0166). */
export interface MinuteAttachment {
  name: string;
  objectPath: string;
  mimeType?: string | null;
  size?: number | null;
  uploadedAt?: string | null;
  uploadedById?: string | null;
}

export function minuteAttachments(value: unknown): MinuteAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (a): a is MinuteAttachment =>
      !!a && typeof a === "object" && typeof (a as any).objectPath === "string" && typeof (a as any).name === "string",
  );
}

/** "2.4 MB", "680 KB" */
export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What GET /api/minutes adds to each row. */
export interface MinuteActionCounts {
  open: number;
  total: number;
}
