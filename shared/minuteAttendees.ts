import { z } from "zod";

/**
 * Who was at a meeting.
 *
 * `minutes.attendees` is a json column holding a mixed array: a plain string
 * for someone typed in by hand, or an object pointing at a person this company
 * already has a record of — a `userId` for someone with a login, a `contactId`
 * for a CRM contact (a client, a trade, a supplier). The reference is the point:
 * "D. Nguyen" in a string tells you nothing you can act on, while a userId is
 * the same person the tasks out of that meeting get assigned to.
 *
 * Strings stay valid for ever. Every minute recorded before this file existed
 * holds them, and "the plasterer's offsider" is a real attendee with no record
 * anywhere — refusing to write it down would just move it into the notes.
 *
 * ## The trap this file exists to close
 *
 * Several readers had `minute.attendees as string[]` and then called a string
 * method on each entry. The minutes list did exactly that to search them:
 *
 *     ((minute.attendees as string[]) || []).some((a) => a.toLowerCase()...)
 *
 * One object attendee and that throws, taking the whole list with it. It never
 * fired only because the picker that was meant to produce objects asked for
 * `/api/contacts/[object Object]` (an object in the query key, joined into the
 * URL) and so never returned a contact to pick. Read an attendee through
 * `attendeeName` and the shape cannot bite.
 */

export const minuteAttendeeSchema = z.union([
  /** Typed in by hand: someone with no record here, or none worth making. */
  z.string(),
  /**
   * Someone on file: `userId` for a team member with a login (the same id
   * tasks are assigned to), `contactId` for a CRM contact — a client, a trade,
   * a supplier. Both optional, because minutes already hold `{ name }` objects
   * with neither, and a union that insisted on an id rejected them.
   *
   * That rejection is not hypothetical and it is not new: this is the shape the
   * seeded minutes use, and requiring `contactId` meant saving ANY such minute
   * failed validation — the PATCH 400ed and the edit vanished with no
   * explanation beyond a red toast. A write schema has to accept what the
   * column already contains.
   */
  z.object({
    name: z.string(),
    userId: z.string().optional(),
    contactId: z.string().optional(),
    /**
     * Which group they were picked from, so the pill reads the same every
     * time: team (staff), client, trade (a person at a trade or supplier
     * company), guest (anyone else). Optional — older attendees have none and
     * are worked out from their ids.
     */
    kind: z.enum(["team", "client", "trade", "guest"]).optional(),
    /** The trade or supplier company, or a guest's organisation. */
    company: z.string().max(200).optional(),
    /** A guest's role ("Certifier"). */
    role: z.string().max(200).optional(),
  }),
]);

export type MinuteAttendee = z.infer<typeof minuteAttendeeSchema>;

/** The name to show. The only safe way to read an attendee. */
export function attendeeName(attendee: unknown): string {
  if (typeof attendee === "string") return attendee;
  if (attendee && typeof attendee === "object") {
    const name = (attendee as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

/**
 * Separators people typed between names in one attendee box before the picker
 * existed: "Stu Gibson, Greg & Virginia", "Tim; Josh", one per line, "A / B".
 * "&" and "and" are NOT separators — "Ben & Karlie Hennessy" is one entry (a
 * couple), and that's how it was meant.
 */
const ATTENDEE_SEPARATORS = /\s*(?:[,;\n\r]|\s\/\s)\s*/;

/** One typed attendee string as the people it names. */
export function splitAttendeeText(text: string): string[] {
  return String(text)
    .split(ATTENDEE_SEPARATORS)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * The list with typed multi-name strings split into one entry per person.
 * Objects (picked people) pass through untouched. Migration 0169 does the same
 * to stored rows; this keeps anything written since reading right too.
 */
export function normaliseAttendees(attendees: unknown): MinuteAttendee[] {
  if (!Array.isArray(attendees)) return [];
  const out: MinuteAttendee[] = [];
  for (const a of attendees) {
    if (typeof a === "string") out.push(...splitAttendeeText(a));
    else if (a && typeof a === "object" && typeof (a as any).name === "string") out.push(a as MinuteAttendee);
  }
  return out;
}

/** Every attendee's name, blanks dropped. For search, prompts and summaries. */
export function attendeeNames(attendees: unknown): string[] {
  return normaliseAttendees(attendees).map(attendeeName).filter((n) => n.trim().length > 0);
}

/** The user id, when this attendee is a team member with a login. */
export function attendeeUserId(attendee: unknown): string | null {
  if (attendee && typeof attendee === "object") {
    const id = (attendee as { userId?: unknown }).userId;
    if (typeof id === "string" && id) return id;
  }
  return null;
}

/** The contact id, when this attendee is a CRM contact. */
export function attendeeContactId(attendee: unknown): string | null {
  if (attendee && typeof attendee === "object") {
    const id = (attendee as { contactId?: unknown }).contactId;
    if (typeof id === "string" && id) return id;
  }
  return null;
}

/**
 * One value per person, for deduplication.
 *
 * An id when there is one, otherwise the folded name — so adding Dave from the
 * list after someone typed "dave" does not produce two Daves, and two different
 * contacts who happen to share a name are still two people.
 */
export function attendeeKey(attendee: unknown): string {
  const userId = attendeeUserId(attendee);
  if (userId) return `user:${userId}`;
  const contactId = attendeeContactId(attendee);
  if (contactId) return `contact:${contactId}`;
  return `name:${attendeeName(attendee).trim().toLowerCase()}`;
}

/** The same person, by id where there is one and by name where there is not. */
export function sameAttendee(a: unknown, b: unknown): boolean {
  const ka = attendeeKey(a);
  const kb = attendeeKey(b);
  if (ka === kb) return true;
  // A typed name and a picked person are the same attendee when the names
  // match: this is what stops a list picking up both.
  // Older minutes typed the role after the name ("Steve Irwin (Client)"),
  // which the pills hide — compare without it.
  const bare = (x: unknown) => attendeeName(x).replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase();
  const na = bare(a);
  const nb = bare(b);
  return !!na && na === nb;
}

export type AttendeeKind = "team" | "client" | "trade" | "guest";

/** The group an attendee belongs to, from what was stored. */
/**
 * Older minutes typed attendees as plain text with the side in brackets:
 * "Steve Irwin (Client)", "Lenny Builder (Builder)". Read that suffix.
 */
const LEGACY_SUFFIX = /^(.*\S)\s*\(([^()]+)\)\s*$/;
const CLIENT_WORDS = /^(client|clients|owner|owners|homeowner)$/i;
const TEAM_WORDS = /^(builder|team|staff|site|pm|project manager|supervisor)$/i;

function legacyParts(text: string): { name: string; tag: string | null } {
  const m = text.match(LEGACY_SUFFIX);
  return m ? { name: m[1], tag: m[2].trim() } : { name: text, tag: null };
}

export function attendeeKind(attendee: unknown): AttendeeKind {
  if (typeof attendee === "string") {
    const { tag } = legacyParts(attendee.trim());
    if (tag && CLIENT_WORDS.test(tag)) return "client";
    if (tag && TEAM_WORDS.test(tag)) return "team";
    return "guest";
  }
  if (attendee && typeof attendee === "object") {
    const kind = (attendee as { kind?: unknown }).kind;
    if (kind === "team" || kind === "client" || kind === "trade" || kind === "guest") return kind;
    if (attendeeUserId(attendee)) return "team";
    if ((attendee as { company?: unknown }).company) return "trade";
    // Older rows: { name: "Steve Irwin (Client)" } with nothing else set.
    return attendeeKind(attendeeName(attendee));
  }
  return "guest";
}

/** "Dave · Coastline Electrical", "Mark Evans · Certifier", or just the name. */
export function attendeeLabel(attendee: unknown): string {
  const name = attendeeName(attendee);
  if (typeof attendee === "string") {
    const { name: bare, tag } = legacyParts(name);
    if (!tag) return name;
    // The pill's colour already says client/team; any other tag is a role.
    return CLIENT_WORDS.test(tag) || TEAM_WORDS.test(tag) ? bare : `${bare} · ${tag}`;
  }
  if (!attendee || typeof attendee !== "object") return name;
  const a = attendee as { company?: unknown; role?: unknown };
  const extra = (typeof a.role === "string" && a.role) || (typeof a.company === "string" && a.company) || "";
  return extra ? `${name} · ${extra}` : attendeeLabel(name);
}

/**
 * The attendees cell: "Stu Gibson, Greg & Virginia +2". Names are always
 * separated by ", "; past `max`, the rest become "+N" (the full list goes in
 * the cell's tooltip).
 */
export function attendeeSummary(attendees: unknown, max = 2): string {
  const names = attendeeNames(attendees).map((n) => n.replace(/\s+/g, " ").trim());
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}
