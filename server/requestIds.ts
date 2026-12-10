import { createHash } from "crypto";

/**
 * A request sent twice must not save twice.
 *
 * The phone makes a `clientRequestId` once per thing it saves and repeats it on
 * every retry (an answer lost to a dead spot looks exactly like a request that
 * never arrived). The new record's own id is worked out from it, so the second
 * attempt runs into the first one's primary key: no extra column, no migration,
 * and two retries racing each other can't both win.
 *
 * The user is part of the id, so nobody can reach another person's record by
 * guessing (or replaying) a request id.
 */
export type RequestKind = "timesheet" | "clock-in" | "site-diary-entry" | "bill";

export function requestRecordId(kind: RequestKind, userId: string | null | undefined, raw: unknown): string | null {
  if (!userId || typeof raw !== "string") return null;
  const requestId = raw.trim();
  if (requestId.length < 8 || requestId.length > 200) return null;
  const h = createHash("sha256").update(JSON.stringify([kind, userId, requestId])).digest("hex");
  // Laid out as a (version 8, custom) UUID, like every other id.
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Did this insert fail because a record with that id already exists? */
export function isIdClash(err: any, table: string): boolean {
  for (let e = err, depth = 0; e && depth < 4; e = e.cause, depth++) {
    if (e.code === "23505") return `${e.constraint ?? ""} ${e.message ?? ""}`.includes(`${table}_pkey`);
  }
  return false;
}
