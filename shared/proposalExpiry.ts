/**
 * When a proposal's pricing stops being valid.
 *
 * Two things make this fiddlier than a `<` comparison, and both are the kind
 * of bug a client notices before you do.
 *
 * 1. THE DAY BOUNDARY. "Valid until 31 March" means through the end of the
 *    31st, not from its first second. A date picker hands you midnight, so
 *    comparing `now > expiryDate` retires the proposal a full day early — the
 *    client opens it on the morning of the 31st, the day you told them it was
 *    good until, and is refused. Expiry dates are therefore stored at the END
 *    of the chosen day, via `endOfDay` below, and every comparison is a plain
 *    `now > expiryDate` against that.
 *
 * 2. WHAT COMES BACK. Expiring is not a one-way door. A client who asks for
 *    another week should get it by moving the date, and the proposal has to
 *    return to the state it was actually in — a client who had already opened
 *    it goes back to "viewed", not "sent", or the view tracking silently lies.
 */
import { z } from "zod";
import type { Proposal } from "./schema";

/** Last instant of the given local day. */
export function endOfDay(value: Date | string): Date {
  const d = typeof value === "string" ? new Date(value) : new Date(value.getTime());
  d.setHours(23, 59, 59, 999);
  return d;
}

/**
 * The calendar day a stored expiry names — the same day for every viewer.
 *
 * "Valid until 31 October" is a date, not a moment, but the column is a
 * timestamp, and reading it with the viewer's clock moves it: the end of
 * 31 Oct UTC is already 1 Nov in Sydney. So the day is read from the shape of
 * the instant instead:
 *
 *  - "2026-10-31", and 00:00:00.000Z / 23:59:59.999Z: the UTC date as written;
 *  - the last instant of some other zone's day (what the date picker saves,
 *    e.g. 12:59:59.999Z from Sydney): the day that was ending there. Zones run
 *    to UTC+14, so a day ending at 09:59Z or later ended east of Greenwich on
 *    that same UTC date; an earlier one ended in the Americas, on the UTC date
 *    before;
 *  - the first instant of some other zone's day (old date pickers): likewise.
 *
 * Anything else carries a real time of day and is read on the viewer's clock.
 */
interface CalendarDay { y: number; m: number; d: number }

function endsSomeDay(d: Date): boolean {
  return d.getUTCMilliseconds() === 999 && d.getUTCSeconds() === 59 && d.getUTCMinutes() % 15 === 14;
}

function expiryCalendarDay(value: Date | string | null | undefined): CalendarDay | null {
  if (typeof value === "string") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (m && Number(m[1]) >= 1971) return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
  }
  const at = meaningfulDate(value);
  if (!at) return null;
  const utcDay = (shift: number): CalendarDay => {
    const s = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() + shift));
    return { y: s.getUTCFullYear(), m: s.getUTCMonth() + 1, d: s.getUTCDate() };
  };
  const hour = at.getUTCHours();
  if (endsSomeDay(at)) return utcDay(hour >= 9 ? 0 : -1);
  if (at.getUTCMilliseconds() === 0 && at.getUTCSeconds() === 0 && at.getUTCMinutes() % 15 === 0) {
    const local = at.getHours() === 0 && at.getMinutes() === 0;
    if (hour === 0 && at.getUTCMinutes() === 0) return utcDay(0);
    // Midnight where the viewer is: their own clock already says which day.
    if (!local && hour >= 10) return utcDay(1);
  }
  return { y: at.getFullYear(), m: at.getMonth() + 1, d: at.getDate() };
}

/**
 * The expiry's day as a local date, for date formatters and calendars that
 * only take a Date. Midday, so no daylight-saving change can move it.
 */
export function expiryDay(value: Date | string | null | undefined): Date | null {
  const c = expiryCalendarDay(value);
  return c ? new Date(c.y, c.m - 1, c.d, 12) : null;
}

/** Statuses a proposal can lapse FROM: it is out with the client and undecided. */
const LAPSABLE = new Set(["sent", "viewed"]);

export interface ExpiryCandidate {
  status?: string | null;
  expiryDate?: Date | string | null;
  isArchived?: boolean | null;
}

/**
 * Whether a proposal's pricing has run out.
 *
 * False for anything without an expiry date — an open-ended proposal never
 * lapses, and treating a null date as "expired now" would retire every
 * proposal in the database on the first sweep. False, too, for anything
 * already decided: an accepted proposal does not stop being accepted because
 * a date passed.
 */
export function isLapsed(proposal: ExpiryCandidate, now: Date = new Date()): boolean {
  if (proposal.isArchived) return false;
  if (!LAPSABLE.has(String(proposal.status ?? ""))) return false;
  // meaningfulDate also drops the legacy 1970 placeholder: a cleared date
  // must not read as a quote that lapsed fifty years ago.
  const expiry = meaningfulDate(proposal.expiryDate);
  if (!expiry) return false;
  return now > expiry;
}

/**
 * The status an expired proposal returns to when its date is extended.
 *
 * A client who had already opened it goes back to "viewed" — reverting them to
 * "sent" would contradict the view count sitting next to it on the same row.
 */
export function statusOnReinstate(proposal: Pick<Proposal, "viewCount" | "viewedDate">): "sent" | "viewed" {
  return (proposal.viewCount ?? 0) > 0 || proposal.viewedDate ? "viewed" : "sent";
}

/** Convenience for the Send dialog's "valid for N days". */
export function expiryFromDays(days: number, from: Date = new Date()): Date {
  const d = new Date(from.getTime());
  d.setDate(d.getDate() + days);
  return endOfDay(d);
}

/** Whole days until a proposal lapses; negative once it has. */
export function daysUntilExpiry(expiryDate: Date | string | null | undefined, now: Date = new Date()): number | null {
  if (!expiryDate) return null;
  const d = typeof expiryDate === "string" ? new Date(expiryDate) : expiryDate;
  if (Number.isNaN(d.getTime())) return null;
  return Math.ceil((d.getTime() - now.getTime()) / 86400000);
}

/**
 * A stored date that is really "no date".
 *
 * Before #363, clearing a date picker went through `z.coerce.date()`, which
 * turns `null` into `new Date(null)` — 1 January 1970. A few legacy rows still
 * hold that value (PROP-2026-0001 and -0002 on Lighthouse's book). Nothing in
 * this app dates a proposal before 1971, so anything earlier is read as unset:
 * shown as "—", never treated as an expiry that has passed. The rows
 * themselves are left alone — see the read-only query in the r1 PR.
 */
export function isEpochPlaceholder(value: Date | string | null | undefined): boolean {
  if (value == null || value === "") return false;
  const d = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(d.getTime())) return false;
  return d.getFullYear() < 1971;
}

/** A real date, or null for unset / unparseable / the 1970 placeholder. */
export function meaningfulDate(value: Date | string | null | undefined): Date | null {
  if (value == null || value === "") return null;
  const d = typeof value === "string" ? new Date(value) : new Date(value.getTime());
  if (Number.isNaN(d.getTime())) return null;
  if (isEpochPlaceholder(d)) return null;
  return d;
}

/**
 * Why a send would leave the proposal already out of date, or null if it is fine.
 *
 * "Valid until" earlier than "sent" (PROP-2026-0021) hands the client a quote
 * that lapsed before it reached them. Compared by day: expiry dates are stored
 * at the end of their day, so a proposal sent and expiring on the same day is
 * valid for the rest of it.
 */
export function expiryBeforeSentError(
  sentAt: Date | string | null | undefined,
  expiryDate: Date | string | null | undefined,
): string | null {
  const sent = meaningfulDate(sentAt);
  const expiry = meaningfulDate(expiryDate);
  if (!sent || !expiry) return null;
  const end = endsSomeDay(expiry) ? expiry : endOfDay(expiryDay(expiryDate) ?? expiry);
  if (end.getTime() < sent.getTime()) {
    return "\"Valid until\" is before the date it was sent. Pick a later date so the client receives a quote that is still open.";
  }
  return null;
}

/**
 * The status to show for a proposal, given today's date.
 *
 * The server sweep (expireLapsedProposals) flips sent/viewed proposals to
 * "expired" on its own schedule, so between sweeps a lapsed quote would still
 * read "Sent". A Ready proposal is never swept — it has not gone out, and
 * flipping it would take away its Unlock — but a Ready quote whose pricing has
 * already run out is not ready to send either (45 Pheasant Point, PROP-2026-0008).
 * Both show as Expired here. Decided, draft and archived proposals are untouched.
 */
const DISPLAY_LAPSABLE = new Set(["sent", "viewed", "ready"]);

export function displayStatus(
  proposal: ExpiryCandidate,
  now: Date = new Date(),
): string {
  const status = String(proposal.status ?? "");
  if (proposal.isArchived) return status;
  if (!DISPLAY_LAPSABLE.has(status)) return status;
  const expiry = meaningfulDate(proposal.expiryDate);
  if (!expiry) return status;
  return now > expiry ? "expired" : status;
}

/**
 * An optional date in a request body that cannot become 1 January 1970.
 *
 * `z.coerce.date().optional()` lets `null` through to `new Date(null)`, which
 * is the epoch — how PROP-2026-0001/-0002 ended up "sent" in 1970. Here null
 * and "" mean "not given", exactly like a missing key.
 */
export const optionalProposalDate = z.preprocess(
  (v) => (v === null || v === "" ? undefined : v),
  z.coerce.date().optional(),
);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "14 Jan 2027", the same for every viewer. Null when there is no real date. */
export function expiryDayText(value: Date | string | null | undefined): string | null {
  const c = expiryCalendarDay(value);
  return c ? `${c.d} ${MONTHS[c.m - 1]} ${c.y}` : null;
}

const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "14 January 2027", for covers and merge fields. */
export function expiryDayLongText(value: Date | string | null | undefined): string | null {
  const c = expiryCalendarDay(value);
  return c ? `${c.d} ${LONG_MONTHS[c.m - 1]} ${c.y}` : null;
}

/**
 * The line every priced page of the PDF prints: "Pricing valid until 14 Jan 2027".
 * One function, so the Estimate totals, the Summary and the Signature page
 * cannot word it three ways. Null when the proposal is open-ended.
 */
export function pricingValidUntilText(value: Date | string | null | undefined): string | null {
  const day = expiryDayText(value);
  return day ? `Pricing valid until ${day}` : null;
}

/** A stored expiry as the date picker's "yyyy-MM-dd". */
export function expiryToInput(value: Date | string | null | undefined): string {
  const c = expiryCalendarDay(value);
  if (!c) return "";
  return `${c.y}-${String(c.m).padStart(2, "0")}-${String(c.d).padStart(2, "0")}`;
}

/** The picker's "yyyy-MM-dd" as the last instant of that day where it was picked. */
export function expiryFromInput(ymd: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd ?? "");
  return m ? endOfDay(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
}

/**
 * The expiry to store for a date that arrived over the API.
 *
 * The app sends the end of the day where the person is. Running `endOfDay`
 * over that again on a server in another timezone (a UTC host, an Australian
 * builder) moved it to the NEXT day: pick 14 Jan and the document read 15 Jan.
 * So an instant that already is the end of some zone's day is kept as it is.
 * A bare date, or an older page's midnight, becomes the end of the day it names.
 */
export function storedExpiry(value: Date | string): Date {
  const d = new Date(value);
  return endsSomeDay(d) ? d : endOfDay(expiryDay(value) ?? d);
}
