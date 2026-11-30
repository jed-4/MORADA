/**
 * The selection approval rules, in one place.
 *
 * A selection is approved when the client AND the team have signed off the SAME
 * option. Everything here is pure: the caller loads the state, asks for the next
 * one, and persists it (with its history event) in a single transaction.
 *
 *   draft           being prepared; a client never sees it
 *   open            visible to the client, nobody has signed off
 *   pending_client  waiting on the client
 *   pending_builder waiting on the team
 *   approved        both signed the same option; locked
 *
 * `ordered` / `received` are procurement states still held in the same column.
 * They count as approved here and nothing in this file moves them.
 */

export const SELECTION_SIGNOFF_STATUSES = ["draft", "open", "pending_client", "pending_builder", "approved"] as const;
export type SelectionSignoffStatus = (typeof SELECTION_SIGNOFF_STATUSES)[number];

const PROCUREMENT = ["ordered", "received"];

export interface SignoffState {
  status: string;
  clientOptionId: string | null;
  teamOptionId: string | null;
}

export type SignoffResult =
  | { ok: true; next: SignoffState; event: SignoffEvent; approved: boolean }
  | { ok: false; code: 400 | 404 | 409; error: string };

export type SignoffEvent =
  | "opened"
  | "returned_to_draft"
  | "client_approved"
  | "team_approved"
  | "client_approved_on_behalf"
  | "client_signoff_cleared_by_edit"
  | "approval_undone";

const fail = (code: 400 | 404 | 409, error: string): SignoffResult => ({ ok: false, code, error });

export const isOrderedOrLater = (status: string): boolean => PROCUREMENT.includes(status);

/** `completed` predates this model and always meant signed off. */
export const isFinalised = (status: string): boolean =>
  status === "approved" || status === "completed" || isOrderedOrLater(status);

/**
 * The one test for whether a client may know a selection exists. Fails closed:
 * a missing status is treated as a draft.
 */
export const isVisibleToClient = (selection: { status?: string | null } | null | undefined): boolean =>
  !!selection?.status && selection.status !== "draft";

export function openSelection(s: SignoffState): SignoffResult {
  if (s.status !== "draft") return fail(409, "Only a draft can be opened.");
  return {
    ok: true,
    approved: false,
    event: "opened",
    next: { status: "open", clientOptionId: null, teamOptionId: null },
  };
}

export function returnToDraft(s: SignoffState): SignoffResult {
  if (s.status !== "open" || s.clientOptionId || s.teamOptionId) {
    return fail(409, "A selection can only go back to draft before anyone has signed off.");
  }
  return { ok: true, approved: false, event: "returned_to_draft", next: { ...s, status: "draft" } };
}

/** The client signs an option. Once signed it is theirs no longer to move. */
export function clientSign(s: SignoffState, optionId: string): SignoffResult {
  if (!isVisibleToClient(s)) return fail(404, "Selection not found");
  if (isFinalised(s.status)) return fail(409, "This selection has been finalised. Ask your builder to change it.");
  if (s.clientOptionId) {
    return fail(409, "You've already approved an option. Ask your builder if you need to change it.");
  }
  const approved = s.teamOptionId === optionId;
  return {
    ok: true,
    approved,
    event: "client_approved",
    next: {
      status: approved ? "approved" : "pending_builder",
      clientOptionId: optionId,
      // A different option answers the team's recommendation: theirs lapses.
      teamOptionId: approved ? optionId : null,
    },
  };
}

/** The team signs an option; a different one to the client's goes back to them. */
export function teamSign(s: SignoffState, optionId: string): SignoffResult {
  if (s.status === "draft") return fail(409, "Open this selection before approving an option.");
  if (isFinalised(s.status)) return fail(409, "This selection is already approved. Remove the approval first.");
  if (s.teamOptionId === optionId) return fail(409, "Your team has already approved this option.");
  const approved = s.clientOptionId === optionId;
  return {
    ok: true,
    approved,
    event: "team_approved",
    next: {
      status: approved ? "approved" : "pending_client",
      teamOptionId: optionId,
      clientOptionId: approved ? optionId : null,
    },
  };
}

/** Both sign-offs at once, for an approval given by phone or on site. */
export function signOnBehalf(s: SignoffState, optionId: string, note: string | null | undefined): SignoffResult {
  if (!note?.trim()) return fail(400, "Say how the client approved this.");
  if (s.status === "draft") return fail(409, "Open this selection before approving an option.");
  if (isFinalised(s.status)) return fail(409, "This selection is already approved. Remove the approval first.");
  return {
    ok: true,
    approved: true,
    event: "client_approved_on_behalf",
    next: { status: "approved", clientOptionId: optionId, teamOptionId: optionId },
  };
}

/**
 * Back to open, both sign-offs cleared. Covers a half-signed selection too, so a
 * client who changes their mind before the team signs isn't stuck.
 */
export function undoApproval(s: SignoffState, reason: string | null | undefined): SignoffResult {
  if (isOrderedOrLater(s.status)) {
    return fail(409, "This selection has been ordered, so its approval can't be removed.");
  }
  if (!isFinalised(s.status) && !s.clientOptionId && !s.teamOptionId) {
    return fail(409, "Nobody has approved an option yet.");
  }
  if (!reason?.trim()) return fail(400, "Give a reason for removing the approval.");
  return {
    ok: true,
    approved: false,
    event: "approval_undone",
    next: { status: "open", clientOptionId: null, teamOptionId: null },
  };
}

/** Null when the client may ask to change their approval; otherwise why not. */
export function changeRequestRefusal(
  s: SignoffState & { changeRequestedAt?: unknown },
  reason: string | null | undefined,
): { code: 400 | 404 | 409; error: string } | null {
  if (!isVisibleToClient(s)) return { code: 404, error: "Selection not found" };
  if (isOrderedOrLater(s.status)) return { code: 409, error: "This has already been ordered. Please contact your builder." };
  if (!isFinalised(s.status) && !s.clientOptionId) return { code: 409, error: "You haven't approved an option yet." };
  if (s.changeRequestedAt) return { code: 409, error: "You've already asked for a change. Your builder will get back to you." };
  if (!reason?.trim()) return { code: 400, error: "Tell your builder what you'd like to change." };
  return null;
}

/** What the client was looking at when they signed. */
export const CLIENT_MATERIAL_FIELDS = [
  "name", "description", "sku", "brand", "quantity", "unitType", "url", "specifications",
] as const;

export interface MaterialChange { field: string; from: unknown; to: unknown }

const normalise = (v: unknown): unknown => (v === undefined || v === "" ? null : v);

/** Key order is irrelevant: Postgres and the browser don't agree on it. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_key, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)))
      : val);

/**
 * Differences the client would notice. Price is passed in as the client price,
 * so a cost or markup edit that leaves it alone does not void a sign-off — and
 * cost never ends up in the history.
 */
export function materialChanges(
  before: Record<string, any>,
  after: Record<string, any>,
  clientPrice: { before: number | null; after: number | null },
): MaterialChange[] {
  const out: MaterialChange[] = [];
  for (const field of CLIENT_MATERIAL_FIELDS) {
    const from = normalise(before[field]);
    const to = normalise(after[field]);
    if (stable(from) !== stable(to)) out.push({ field, from, to });
  }
  if (clientPrice.before !== clientPrice.after) {
    out.push({ field: "clientPrice", from: clientPrice.before, to: clientPrice.after });
  }
  return out;
}

/** Null when the edit doesn't touch what the client signed. */
export function afterOptionEdit(
  s: SignoffState,
  optionId: string,
  changes: MaterialChange[],
): { next: SignoffState; event: SignoffEvent } | null {
  if (changes.length === 0 || s.clientOptionId !== optionId || isFinalised(s.status)) return null;
  return {
    event: "client_signoff_cleared_by_edit",
    next: { ...s, status: "pending_client", clientOptionId: null },
  };
}

/**
 * The team's reason for saying no to the client's latest change request, while
 * it is still the last word. A newer request or approval retires it. The team
 * approving the option the client already holds does not.
 */
export function declinedChangeReason(
  s: SignoffState & { changeRequestedAt?: Date | string | null },
  events: { type: string; note?: string | null }[],
): string | null {
  if (s.changeRequestedAt || (!isFinalised(s.status) && !s.clientOptionId)) return null;
  const last = events.filter((e) => e.type !== "team_approved").at(-1);
  return last?.type === "change_request_declined" ? last.note?.trim() || null : null;
}
