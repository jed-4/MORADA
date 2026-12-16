/**
 * The purchase order lifecycle rules the server enforces (shared/poStatus.ts
 * holds the pure transition table):
 *
 * - Only financial.purchase_orders "approve" can move Draft → Approved and
 *   Approved → Sent (including sending the PO by email).
 * - Nobody skips a step.
 * - Once a PO is Approved or later, only "approve" can change its content.
 *   A role with add/edit but no approve (e.g. an "AI Agent" role) can create
 *   and edit Drafts and nothing more.
 * - Changing an Approved PO's lines or amount sends it back to Draft, so it
 *   has to be approved again.
 * - Every status change is written to the activity feed: who, when, from, to.
 */
import { db } from "../db";
import * as schema from "@shared/schema";
import { eq } from "drizzle-orm";
import { userHasPermission } from "../middleware/auth";
import {
  canMovePOStatus,
  isApprovedOrLater,
  poMoveNeedsApprove,
  poStatusMoveError,
  PO_APPROVE_REQUIRED_MESSAGE,
  PO_EDIT_APPROVED_MESSAGE,
  PO_STATUS_LABELS,
} from "@shared/poStatus";

type LifecycleUser = {
  id?: string | null;
  roleId?: string | null;
  companyId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
} | null | undefined;

type LifecyclePO = {
  id: string;
  status: string | null;
  poType?: string | null;
  createdById?: string | null;
};

export const PO_PERMISSION_KEY = "financial.purchase_orders";

export function canApprovePOs(user: LifecycleUser): Promise<boolean> {
  return userHasPermission(user as any, PO_PERMISSION_KEY, "approve");
}

export type LifecycleRefusal = { status: 403 | 409; error: string; code: string };

/** Can `user` move `po` to `to`? null = yes. */
export async function checkPOStatusMove(
  user: LifecycleUser,
  po: LifecyclePO,
  to: string,
): Promise<LifecycleRefusal | null> {
  if (!canMovePOStatus(po.status, to)) {
    return { status: 409, error: poStatusMoveError(po.status, to), code: "PO_STATUS_STEP" };
  }
  if (poMoveNeedsApprove(po.status, to) && !(await canApprovePOs(user))) {
    return { status: 403, error: PO_APPROVE_REQUIRED_MESSAGE, code: "PO_APPROVE_REQUIRED" };
  }
  return null;
}

/**
 * Can `user` change this PO's content (lines, amount, details)? null = yes.
 * The status-based content lock (billed / paid / cancelled) is checked
 * separately by the routes; this is the approval rule on top of it.
 *
 * Site POs raised on site by someone with no PO permission at all keep their
 * existing exception: the person who raised one can keep editing it.
 */
export async function checkPOContentEdit(
  user: LifecycleUser,
  po: LifecyclePO,
): Promise<LifecycleRefusal | null> {
  if (!isApprovedOrLater(po.status)) return null;
  if (await canApprovePOs(user)) return null;
  const ownSitePO = po.poType === "site" && !!user?.id && po.createdById === user.id;
  if (ownSitePO && !(await userHasPermission(user as any, PO_PERMISSION_KEY, "edit"))) return null;
  return { status: 403, error: PO_EDIT_APPROVED_MESSAGE, code: "PO_APPROVED_LOCKED" };
}

/** The fields to write with a status move: stamps, and clears what no longer holds. */
export function statusMoveStamps(from: string | null, to: string, userId: string | null | undefined): Record<string, any> {
  const now = new Date();
  const out: Record<string, any> = { status: to };
  if (to === "approved") {
    out.approvedAt = now;
    out.approvedById = userId ?? null;
  }
  if (to === "draft" && from === "approved") {
    out.approvedAt = null;
    out.approvedById = null;
  }
  if (to === "sent" && from === "approved") out.sentAt = now;
  if (to === "cancelled") {
    out.cancelledAt = now;
    out.cancelledById = userId ?? null;
  }
  return out;
}

function nameOf(user: LifecycleUser): string {
  const n = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim();
  return n || "Someone";
}

/** Write one status change to the activity feed. Never throws. */
export async function logPOStatusChange(opts: {
  po: { id: string; poNumber?: string | null; projectId?: string | null; companyId?: string | null };
  from: string | null;
  to: string;
  user?: LifecycleUser;
  /** Who did it when it wasn't a person, e.g. "Linked bills" or "Xero". */
  source?: string;
  reason?: string | null;
}): Promise<void> {
  const { po, from, to, user, source, reason } = opts;
  if ((from ?? "draft") === to) return;
  try {
    const who = source ?? nameOf(user);
    const fromLabel = PO_STATUS_LABELS[from ?? "draft"] ?? from ?? "Draft";
    const toLabel = PO_STATUS_LABELS[to] ?? to;
    await db.insert(schema.activities).values({
      projectId: po.projectId ?? null,
      companyId: po.companyId ?? null,
      userId: source ? null : (user?.id ?? null),
      userName: who,
      activityType: "purchase_order",
      action: "status_changed",
      description: `${po.poNumber ?? "PO"}: ${fromLabel} → ${toLabel}${reason ? ` (${reason})` : ""}`,
      entityId: po.id,
      entityName: po.poNumber ?? null,
      metadata: { from: from ?? "draft", to, reason: reason ?? null, source: source ?? null },
    } as any);
  } catch (err) {
    console.error("[po-lifecycle] failed to log status change:", err);
  }
}

/**
 * Lines or amount changed on an Approved PO → back to Draft, so it has to be
 * approved again. Call after the change is written. Returns true if reverted.
 */
export async function revertApprovedPOToDraft(
  poId: string,
  user: LifecycleUser,
): Promise<boolean> {
  const [po] = await db.select().from(schema.purchaseOrders).where(eq(schema.purchaseOrders.id, poId)).limit(1);
  if (!po || po.status !== "approved") return false;
  await db.update(schema.purchaseOrders)
    .set({ status: "draft", approvedAt: null, approvedById: null, updatedAt: new Date() } as any)
    .where(eq(schema.purchaseOrders.id, poId));
  await logPOStatusChange({ po, from: "approved", to: "draft", user, reason: "lines or amount changed after approval" });
  return true;
}
