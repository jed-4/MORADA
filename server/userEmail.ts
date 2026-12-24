/**
 * Matching people by email address.
 *
 * Addresses were saved exactly as typed ("Sam@Builder.com ") and compared
 * exactly, so Google sending "sam@builder.com" found no account and sign-in
 * was refused. Compare the normalised form, and save it from now on.
 */
export function normaliseEmail(email: unknown): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

/**
 * The account for this address, from rows whose normalised email matches it.
 *
 * Older data may hold two accounts that differ only by capitals. An exact match
 * still wins, so each keeps working as before; otherwise nobody is chosen,
 * because guessing could sign someone in to another person's account.
 */
export function pickUserByEmail<T extends { email?: string | null }>(rows: T[], email: unknown): T | undefined {
  const wanted = normaliseEmail(email);
  if (!wanted) return undefined;
  const exact = rows.find((r) => r.email === email);
  if (exact) return exact;
  const matches = rows.filter((r) => normaliseEmail(r.email) === wanted);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Shown on the phone as "Authentication error: <this>", so it must read as a sentence. */
export function noGoogleAccountMessage(email: string | null | undefined): string {
  const who = email ? `No Morada account uses ${email}.` : 'No Morada account uses this Google account.';
  return `${who} Try another Google account, or ask your admin for an invite.`;
}
