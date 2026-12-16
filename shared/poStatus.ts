// A purchase order's lifecycle:
//
//   Draft → Approved → Sent → Accepted → Invoiced → Partially Paid → Paid
//
// plus Cancelled, reachable from any status, which nothing leaves.
//
// - Draft: being built. Not in the forecast.
// - Approved: signed off internally, not yet sent. Committed in the forecast.
// - Sent: issued to the supplier.
// - Accepted: the supplier accepted it (accept link, or marked by hand).
//   Optional — site and sub POs have no accept step and go Sent → Invoiced.
// - Invoiced / Partially Paid / Paid: normally DERIVED from linked bills
//   (server/services/poStatusFromBills.ts). That derivation follows the bills,
//   so unlinking a bill or removing a payment can step it back. Manual moves
//   never go back.
//
// Moving a PO to Approved, and from Approved to Sent, needs
// financial.purchase_orders "approve" — enforced on the server.

export const PO_STATUS_ORDER = [
  "draft",
  "approved",
  "sent",
  "accepted",
  "invoiced",
  "partially_paid",
  "paid",
] as const;

export type POStatus = (typeof PO_STATUS_ORDER)[number] | "cancelled";

export const PO_STATUSES: readonly POStatus[] = [...PO_STATUS_ORDER, "cancelled"];

export function poStatusRank(status: string | null | undefined): number {
  return PO_STATUS_ORDER.indexOf((status ?? "draft") as any);
}

/**
 * Statuses that count as committed cost: the PO has been signed off. Draft and
 * Cancelled never count. The legacy receipt-flow values are kept only so an old
 * row nobody migrated still counts the way it did.
 */
export const COMMITTED_PO_STATUSES: readonly string[] = [
  "approved", "sent", "accepted", "invoiced", "partially_paid", "paid",
  "acknowledged", "partially_received", "completed", "billed",
];

/** Never committed, never in the forecast. pending_approval is the pre-May-2026 draft. */
export const NOT_COMMITTED_PO_STATUSES: readonly string[] = ["draft", "pending_approval", "cancelled"];

export function isCommittedPOStatus(status: string | null | undefined): boolean {
  return COMMITTED_PO_STATUSES.includes(status ?? "draft");
}

/** Still being built — shown as "Draft POs (not in forecast)". */
export function isDraftPOStatus(status: string | null | undefined): boolean {
  const s = status ?? "draft";
  return s === "draft" || s === "pending_approval";
}

/** At Approved or later (not cancelled): the PO's lines and amount are signed off. */
export function isApprovedOrLater(status: string | null | undefined): boolean {
  return poStatusRank(status) >= poStatusRank("approved");
}

/**
 * Can a person move a PO from `from` to `to`? Same status is a no-op, so allowed.
 * No skipping: Draft only goes to Approved, Approved only to Sent (or back to
 * Draft, which is what editing an Approved PO does). After Sent, forward only.
 */
export function canMovePOStatus(from: string | null | undefined, to: string): boolean {
  const current = from ?? "draft";
  if (current === to) return true;
  if (current === "cancelled") return false;
  if (to === "cancelled") return true;
  if (poStatusRank(to) < 0) return false;
  if (current === "draft" || current === "pending_approval") return to === "approved";
  if (current === "approved") return to === "sent" || to === "draft";
  return poStatusRank(to) > poStatusRank(current);
}

/** Does this move need financial.purchase_orders "approve"? */
export function poMoveNeedsApprove(from: string | null | undefined, to: string): boolean {
  const current = from ?? "draft";
  if (current === to) return false;
  return to === "approved" || (current === "approved" && to === "sent");
}

export const PO_STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  approved: "Approved",
  sent: "Sent",
  accepted: "Accepted",
  invoiced: "Invoiced",
  partially_paid: "Partially Paid",
  paid: "Paid",
  cancelled: "Cancelled",
};

export function poStatusMoveError(from: string | null | undefined, to: string): string {
  const current = from ?? "draft";
  const fromLabel = PO_STATUS_LABELS[current] ?? current;
  const toLabel = PO_STATUS_LABELS[to] ?? to;
  if (current === "cancelled") return "This purchase order is cancelled and can't be changed.";
  if (current === "draft" || current === "pending_approval")
    return `A draft purchase order has to be approved before it can be ${toLabel.toLowerCase()}.`;
  if (current === "approved") return `An approved purchase order has to be sent before it can be ${toLabel.toLowerCase()}.`;
  return `A purchase order can't go back from ${fromLabel} to ${toLabel}.`;
}

export const PO_APPROVE_REQUIRED_MESSAGE =
  "You need permission to approve purchase orders to approve or send one.";
export const PO_EDIT_APPROVED_MESSAGE =
  "This purchase order is approved. Only someone who can approve purchase orders can change it.";
