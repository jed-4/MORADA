/**
 * RFQ status is worked out from its supplier RFQs, not set by hand.
 *
 * The parent RFQ is a roll-up of the individual requests underneath it, which
 * removes the whole class of "the badge disagrees with reality" bug (an RFQ
 * with a logged quote sitting on Draft).
 *
 * The stored column is kept in step so other lists can filter on it in SQL;
 * the RFQ reads work it out again, because "past due" happens by itself.
 */
import type { Rfq, RfqRecipient, RfqQuote } from "./schema";

export type RfqDerivedStatus =
  | "draft"
  | "sent"
  | "quoted"
  | "accepted"
  | "declined"
  | "expired";

export interface DeriveRfqStatusInput {
  recipients: (Pick<RfqRecipient, "status"> & Partial<Pick<RfqRecipient, "isExternal">>)[];
  quotes: Pick<RfqQuote, "status">[];
  dueDate?: Date | string | null;
  /** Saved as a draft: suppliers tracked by hand aren't "out" yet. */
  isDraft?: boolean | null;
  /** Defaults to now; injectable so tests aren't clock-dependent. */
  now?: Date;
}

const DAY_MS = 86_400_000;

/**
 * Past a due DATE — true once the whole day is over. Dates are stored as the
 * local midnight that starts the day, so "due < now" alone would call an RFQ
 * overdue on the morning it is due.
 */
export function isPastDue(dueDate: Date | string | null | undefined, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  const due = new Date(dueDate).getTime();
  return !Number.isNaN(due) && now.getTime() - due >= DAY_MS;
}

/** Still waiting on this supplier: sent, viewed, or tracked by hand. */
export function isAwaitingSupplier(
  r: Pick<RfqRecipient, "status"> & Partial<Pick<RfqRecipient, "isExternal">>,
  isDraft?: boolean | null,
): boolean {
  if (r.status === "sent" || r.status === "viewed") return true;
  return !!r.isExternal && r.status === "not_sent" && !isDraft;
}

/**
 * First match wins:
 *   1. Awarded        a quote was accepted
 *   2. Quoted         a quote was returned or logged — whoever it came from,
 *                     even a supplier who was never sent the RFQ
 *   3. Out for quote  still waiting on someone (even past the due date, which
 *                     the due date itself shows in red)
 *   4. Declined       every supplier said no
 *   5. Expired        past due, no quotes, nobody left to wait for
 *   6. Out for quote  someone was asked, but it isn't due yet
 *   7. Draft
 */
export function deriveRfqStatus({
  recipients,
  quotes,
  dueDate,
  isDraft,
  now = new Date(),
}: DeriveRfqStatusInput): RfqDerivedStatus {
  if (quotes.some((q) => q.status === "accepted")) return "accepted";
  if (quotes.some((q) => q.status !== "declined") || recipients.some((r) => r.status === "quoted")) return "quoted";
  if (recipients.some((r) => isAwaitingSupplier(r, isDraft))) return "sent";
  if (recipients.length > 0 && recipients.every((r) => r.status === "declined")) return "declined";
  if (isPastDue(dueDate, now)) return "expired";
  if (recipients.some((r) => r.status !== "not_sent")) return "sent";
  return "draft";
}

/** deriveRfqStatus for a stored RFQ. */
export function statusOfRfq(
  rfq: Pick<Rfq, "dueDate" | "isDraft">,
  recipients: DeriveRfqStatusInput["recipients"],
  quotes: DeriveRfqStatusInput["quotes"],
): RfqDerivedStatus {
  return deriveRfqStatus({ recipients, quotes, dueDate: rfq.dueDate, isDraft: rfq.isDraft });
}

export const RECIPIENT_STATUS_LABEL: Record<string, string> = {
  not_sent: "Not sent",
  sent: "Sent",
  viewed: "Viewed",
  quoted: "Quoted",
  declined: "Declined",
  no_response: "No response",
};

/** Single vocabulary for the RFQ status. */
export const RFQ_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  sent: "Out for quote",
  confirmed: "Out for quote",
  quoted: "Quoted",
  accepted: "Awarded",
  declined: "Declined",
  expired: "Expired",
};
