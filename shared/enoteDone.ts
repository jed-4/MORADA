/**
 * Details (E-Notes) row helpers shared by the routes and the client (0178).
 * Pure, so tsx tests can run them.
 */

/**
 * Who ticked a row done, and when. Stamped when `completed` turns on (a row
 * already done keeps its first stamp), cleared when it comes off.
 */
export function enoteDoneStamp(
  changes: { completed?: unknown },
  prev: { completed?: boolean | null },
  userId: string | null,
): { completedAt?: Date | null; completedBy?: string | null } {
  if (changes.completed === true && !prev.completed) return { completedAt: new Date(), completedBy: userId };
  if (changes.completed === false) return { completedAt: null, completedBy: null };
  return {};
}

/**
 * A date as stored ("YYYY-MM-DD"): null for empty, undefined for anything
 * that isn't a real calendar date. ISO timestamps are cut to their date.
 */
export function normaliseIsoDate(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  if (!t) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(t);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return undefined;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** Initials for "Done by JS". */
export function initialsOf(name: string | null | undefined): string {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
