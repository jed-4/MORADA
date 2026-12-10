/**
 * The only writer of a selection's sign-offs. Locks the selection row, asks the
 * pure rules for the next state, then writes the state, the option flags and the
 * history event together — so an approval can't exist without its record, and
 * two people approving at once can't both win.
 */
import { and, asc, eq, ne } from "drizzle-orm";
import { db } from "../db";
import * as schema from "@shared/schema";
import { optionClientPriceCents } from "@shared/selectionPricing";
import { changeRequestRefusal, procurementOf, setProcurement, type SignoffResult, type SignoffState } from "@shared/selectionSignoff";

export interface SignoffActor {
  side: "client" | "team";
  via: "portal" | "link" | "app" | "on_behalf";
  id: string | null;
  name: string;
}

export type SignoffOutcome =
  | { ok: true; selection: schema.Selection; option: schema.SelectionOption | null; approved: boolean; previous: SignoffState }
  | { ok: false; code: 400 | 404 | 409; error: string };

export const signoffStateOf = (s: schema.Selection): SignoffState => ({
  status: s.status,
  procurementStatus: s.procurementStatus,
  clientOptionId: s.clientSignedOptionId,
  teamOptionId: s.teamSignedOptionId,
});

export async function applySignoff(input: {
  selectionId: string;
  optionId?: string;
  actor: SignoffActor;
  note?: string | null;
  changes?: unknown;
  /** Whether a client could see the price they signed. */
  showPrice?: boolean;
  decide: (state: SignoffState, optionId: string) => SignoffResult;
}): Promise<SignoffOutcome> {
  return await db.transaction(async (tx) => {
    const [sel] = await tx.select().from(schema.selections)
      .where(eq(schema.selections.id, input.selectionId)).for("update");
    if (!sel) return { ok: false as const, code: 404 as const, error: "Selection not found" };

    let option: schema.SelectionOption | null = null;
    if (input.optionId) {
      const [row] = await tx.select().from(schema.selectionOptions).where(and(
        eq(schema.selectionOptions.id, input.optionId),
        eq(schema.selectionOptions.selectionId, sel.id),
      ));
      if (!row || (input.actor.side === "client" && row.visibleToClient === false)) {
        return { ok: false as const, code: 404 as const, error: "Option not found" };
      }
      option = row;
    }

    const previous = signoffStateOf(sel);
    const result = input.decide(previous, input.optionId ?? "");
    if (!result.ok) return result;
    if (sel.changeRequestedAt && (result.event === "team_approved" || result.event === "client_approved_on_behalf")) {
      return { ok: false as const, code: 409 as const, error: "The client has asked for a change. Accept or decline it first." };
    }

    const now = new Date();
    const { next } = result;
    const onBehalf = result.event === "client_approved_on_behalf";
    const actorName = onBehalf ? `${input.actor.name} (on the client's behalf)` : input.actor.name;

    // A side's details move only when that side's signed option changes.
    const clientSame = next.clientOptionId === previous.clientOptionId;
    const teamSame = next.teamOptionId === previous.teamOptionId;
    const [updated] = await tx.update(schema.selections).set({
      status: next.status,
      clientSignedOptionId: next.clientOptionId,
      ...(clientSame ? {} : {
        clientSignedAt: next.clientOptionId ? now : null,
        clientSignedBy: next.clientOptionId ? actorName : null,
      }),
      teamSignedOptionId: next.teamOptionId,
      ...(teamSame ? {} : {
        teamSignedAt: next.teamOptionId ? now : null,
        teamSignedBy: next.teamOptionId ? input.actor.name : null,
      }),
      changeRequestedAt: null,
      changeRequestedBy: null,
      changeRequestReason: null,
      updatedAt: now,
    } as any).where(eq(schema.selections.id, sel.id)).returning();

    // `isSelectedByClient` is what POs, invoices and allowances read as "the
    // chosen option". It follows whichever option is currently signed.
    const leading = next.clientOptionId ?? next.teamOptionId;
    const cleared = { isSelectedByClient: false, approvedAt: null, approvedById: null, approvedBy: null, lockedAt: null, updatedAt: now };
    await tx.update(schema.selectionOptions).set(cleared).where(and(
      eq(schema.selectionOptions.selectionId, sel.id),
      ...(leading ? [ne(schema.selectionOptions.id, leading)] : []),
    ));
    if (leading) {
      await tx.update(schema.selectionOptions).set(result.approved
        ? {
            isSelectedByClient: true, approvedAt: now, lockedAt: now, updatedAt: now,
            approvedById: input.actor.side === "team" ? input.actor.id : null,
            approvedBy: updated.teamSignedBy ?? input.actor.name,
          }
        : { ...cleared, isSelectedByClient: true },
      ).where(eq(schema.selectionOptions.id, leading));
    }

    await tx.insert(schema.selectionEvents).values({
      projectId: sel.projectId,
      selectionId: sel.id,
      type: result.event,
      side: input.actor.side,
      via: input.actor.via,
      actorId: input.actor.id,
      actorName: input.actor.name,
      optionId: option?.id ?? null,
      optionName: option?.name ?? null,
      // What the client was actually shown, so null when prices were hidden.
      priceCents: option && (input.actor.side === "team" || input.showPrice) ? optionClientPriceCents(option) : null,
      note: input.note?.trim() || null,
      changes: input.changes ?? null,
    } as any);

    return { ok: true as const, selection: updated, option, approved: result.approved, previous };
  });
}

/**
 * Moves an approved selection along: not ordered, ordered, on site, installed.
 * Going back clears the dates it no longer has; going back to not ordered also
 * lets go of the purchase order, which itself is left as it is.
 */
export async function applyProcurement(input: {
  selectionId: string;
  to: unknown;
  actor: SignoffActor;
  purchaseOrderId?: string;
  note?: string | null;
}): Promise<ChangeRequestOutcome> {
  return await db.transaction(async (tx) => {
    const [sel] = await tx.select().from(schema.selections)
      .where(eq(schema.selections.id, input.selectionId)).for("update");
    if (!sel) return { ok: false as const, code: 404 as const, error: "Selection not found" };

    const result = setProcurement({ ...signoffStateOf(sel), changeRequestedAt: sel.changeRequestedAt }, input.to);
    if (!result.ok) return result;
    const from = procurementOf(sel);
    const { to } = result;
    if (from === to) return { ok: true as const, selection: sel };

    const now = new Date();
    const [updated] = await tx.update(schema.selections).set({
      procurementStatus: to,
      orderedAt: to === "not_ordered" ? null : sel.orderedAt ?? now,
      receivedAt: to === "on_site" ? sel.receivedAt ?? now : to === "installed" ? sel.receivedAt : null,
      installedAt: to === "installed" ? now : null,
      ...(to === "not_ordered" ? { purchaseOrderId: null } : {}),
      ...(input.purchaseOrderId ? { purchaseOrderId: input.purchaseOrderId } : {}),
      updatedAt: now,
    } as any).where(eq(schema.selections.id, sel.id)).returning();
    await tx.insert(schema.selectionEvents).values({
      projectId: sel.projectId, selectionId: sel.id, type: "procurement_changed",
      side: input.actor.side, via: input.actor.via, actorId: input.actor.id, actorName: input.actor.name,
      note: input.note?.trim() || null,
      changes: [{ field: "procurementStatus", from, to }],
    } as any);
    return { ok: true as const, selection: updated };
  });
}

type ChangeRequestOutcome =
  | { ok: true; selection: schema.Selection }
  | { ok: false; code: 400 | 404 | 409; error: string };

async function writeChangeRequest(
  selectionId: string,
  actor: SignoffActor,
  reason: string | null | undefined,
  type: "change_requested" | "change_request_declined",
): Promise<ChangeRequestOutcome> {
  return await db.transaction(async (tx) => {
    const [sel] = await tx.select().from(schema.selections)
      .where(eq(schema.selections.id, selectionId)).for("update");
    if (!sel) return { ok: false as const, code: 404 as const, error: "Selection not found" };

    const asking = type === "change_requested";
    const refusal = asking
      ? changeRequestRefusal({ ...signoffStateOf(sel), changeRequestedAt: sel.changeRequestedAt }, reason)
      : !sel.changeRequestedAt ? { code: 409 as const, error: "There's no change request to decline." }
      : !reason?.trim() ? { code: 400 as const, error: "Give the client a reason." }
      : null;
    if (refusal) return { ok: false as const, ...refusal };

    const now = new Date();
    const text = reason!.trim().slice(0, 2000);
    const [updated] = await tx.update(schema.selections).set({
      changeRequestedAt: asking ? now : null,
      changeRequestedBy: asking ? actor.name : null,
      changeRequestReason: asking ? text : null,
      updatedAt: now,
    } as any).where(eq(schema.selections.id, selectionId)).returning();
    await tx.insert(schema.selectionEvents).values({
      projectId: sel.projectId, selectionId, type,
      side: actor.side, via: actor.via, actorId: actor.id, actorName: actor.name, note: text,
    } as any);
    return { ok: true as const, selection: updated };
  });
}

/** The client asks to change an option they approved. It stays locked meanwhile. */
export const requestChange = (selectionId: string, actor: SignoffActor, reason: unknown) =>
  writeChangeRequest(selectionId, actor, typeof reason === "string" ? reason : null, "change_requested");

/** The team says no. Accepting is undoApproval, which reopens the selection. */
export const declineChange = (selectionId: string, actor: SignoffActor, reason: unknown) =>
  writeChangeRequest(selectionId, actor, typeof reason === "string" ? reason : null, "change_request_declined");

export async function getSelectionEvents(selectionId: string): Promise<schema.SelectionEvent[]> {
  return await db.select().from(schema.selectionEvents)
    .where(eq(schema.selectionEvents.selectionId, selectionId))
    .orderBy(asc(schema.selectionEvents.createdAt));
}
