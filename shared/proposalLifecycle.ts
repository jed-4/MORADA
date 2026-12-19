/**
 * Closing a proposal out, and opening it again.
 *
 *   Draft → Ready → Sent → Approved, or Declined (which files it away).
 *
 * Stored keys stay `accepted` / `rejected`; people read Approved / Declined.
 * One set of rules, used by the routes that enforce them and the menus that
 * offer them.
 */
import { displayStatus } from "./proposalExpiry";
import { READY_STATUS } from "./proposalLock";

type Dateish = Date | string | null | undefined;

export interface LifecycleProposal {
  status?: string | null;
  isArchived?: boolean | null;
  expiryDate?: Dateish;
  sentDate?: Dateish;
  viewedDate?: Dateish;
  viewCount?: number | null;
}

/**
 * What the builder may record a decision on. Ready counts: a quote agreed at a
 * site meeting may never have been "sent". So does expired — the client's own
 * link refuses a lapsed quote, but the builder may honour one.
 */
const DECIDABLE = new Set<string>([READY_STATUS, "sent", "viewed", "expired"]);

export const isDecided = (status: string | null | undefined) => status === "accepted" || status === "rejected";

export function canRecordDecision(p: LifecycleProposal): boolean {
  return !p.isArchived && DECIDABLE.has(p.status ?? "");
}

/**
 * Whether a new revision can be made from it. A Ready proposal has Unlock
 * instead — unless its date has run out, when requoting is what it needs.
 */
export function canRevise(p: LifecycleProposal, now: Date = new Date()): boolean {
  const status = p.status ?? "draft";
  if (status === READY_STATUS) return displayStatus({ ...p, isArchived: false }, now) === "expired";
  return ["sent", "viewed", "expired", "accepted", "rejected"].includes(status);
}

/** The open state a decided proposal goes back to; null when there is nothing to undo. */
export function statusOnReopen(p: LifecycleProposal): string | null {
  if (!isDecided(p.status)) return p.isArchived && p.status !== "superseded" ? p.status ?? "draft" : null;
  if ((p.viewCount ?? 0) > 0 || p.viewedDate) return "viewed";
  // Decided straight from Ready: it never went out.
  return p.sentDate ? "sent" : READY_STATUS;
}

/**
 * The status a badge shows. Expired is worked out from the date; a proposal
 * filed away says Archived, unless how it ended says more.
 */
export function shownProposalStatus(p: LifecycleProposal, now: Date = new Date()): string {
  if (p.isArchived) return isDecided(p.status) ? p.status! : "archived";
  return displayStatus(p, now) || "draft";
}

/** Quick reasons for a decline. "Other" is for the note to explain. */
export const DECLINE_REASONS = ["Price", "Timing", "Went elsewhere", "Project cancelled", "Other"] as const;
