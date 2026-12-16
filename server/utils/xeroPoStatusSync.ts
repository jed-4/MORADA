import { storage } from "../storage";
import { xeroService } from "../services/xeroService";
import { poStatusRank } from "@shared/poStatus";
import { logPOStatusChange } from "../services/poLifecycle";

export type XeroPoStatus =
  | "DRAFT"
  | "SUBMITTED"
  | "AUTHORISED"
  | "BILLED"
  | "DELETED";

export type BuildProPoStatus =
  | "draft"
  | "approved"
  | "sent"
  | "accepted"
  | "invoiced"
  | "partially_paid"
  | "paid"
  | "cancelled";

export function mapXeroPoStatusToBuildPro(
  xeroStatus: string | null | undefined,
  currentBuildProStatus?: BuildProPoStatus | string,
): BuildProPoStatus | null {
  if (!xeroStatus) return null;
  const s = xeroStatus.toUpperCase();
  switch (s) {
    case "DRAFT":
      return "draft";
    case "SUBMITTED":
      // SUBMITTED in Xero means "awaiting approval" — not approved yet, so
      // it stays a Draft here (it used to jump to "sent", which also put it
      // in the forecast before anyone had approved it).
      return "draft";
    case "AUTHORISED":
      // Authorised in Xero = approved. Morada pushes POs to Xero as DRAFT
      // and Xero never sends one, so this is Approved, not Sent. The
      // monotonic guard below means a PO already Sent or later stays put.
      return "approved";
    case "BILLED":
      // Xero "BILLED" means a bill exists against the PO. In BuildPro
      // collapsed flow that's "invoiced".
      return "invoiced";
    case "DELETED":
      return "cancelled";
    default:
      return null;
  }
}

export interface SyncResult {
  poId: string;
  xeroStatus: string | null;
  buildProStatus: string | null;
  changed: boolean;
  error?: string;
}

/**
 * Apply an already-fetched Xero purchase order's status to a local PO. Split
 * out of syncOneXeroPurchaseOrder so the batch poller can reuse the exact same
 * mapping + monotonic-rank guard WITHOUT making a Xero call per PO.
 * `po` only needs { id, status, xeroStatus }.
 */
async function applyXeroPoStatusToLocal(po: any, xeroPo: any): Promise<SyncResult> {
  const poId = po.id as string;
  const xeroStatus: string | null = xeroPo?.Status ?? null;
  const mapped = mapXeroPoStatusToBuildPro(xeroStatus, po.status as any);

  const updates: Record<string, any> = {
    xeroLastSyncAt: new Date(),
  };
  if (xeroStatus) updates.xeroStatus = xeroStatus;
  let changed = false;

  // Only auto-promote BuildPro status if the Xero status maps cleanly AND
  // the BuildPro PO is not already in a state past the one Xero reports.
  // Cancelled and invoiced from Xero always win.
  if (mapped) {
    const current = po.status as string;
    // Monotonic-rank guard: Xero may only move the PO forward in the
    // 6-state lifecycle (draft→sent→invoiced→…→paid), or force it to
    // cancelled (Xero DELETED). This prevents Xero from downgrading
    // local 'partially_paid'/'paid' back to 'invoiced' when Xero's PO
    // endpoint still reports BILLED (Xero doesn't track payment state
    // on the PO itself). 'sent' is NOT protected so the natural
    // sent→invoiced promotion from Xero BILLED still flows through.
    const xeroForcesOverride = mapped === "cancelled";
    const canPromote = current !== "cancelled" && poStatusRank(mapped) > Math.max(0, poStatusRank(current));
    if (mapped !== current && (xeroForcesOverride || canPromote)) {
      updates.status = mapped;
      changed = true;
    }
  }

  if (xeroStatus && xeroStatus !== (po as any).xeroStatus) {
    changed = true;
  }

  try {
    await storage.updatePurchaseOrder(poId, updates as any);
    if (updates.status && updates.status !== po.status) {
      await logPOStatusChange({ po, from: po.status, to: updates.status, source: "Xero" });
    }
  } catch (err: any) {
    return {
      poId,
      xeroStatus,
      buildProStatus: updates.status ?? po.status,
      changed: false,
      error: err?.message || "DB update failed",
    };
  }

  return {
    poId,
    xeroStatus,
    buildProStatus: updates.status ?? po.status,
    changed,
  };
}

export async function syncOneXeroPurchaseOrder(
  poId: string,
  connectionId: string,
): Promise<SyncResult> {
  const po = await storage.getPurchaseOrder(poId);
  if (!po) {
    return { poId, xeroStatus: null, buildProStatus: null, changed: false, error: "PO not found" };
  }
  if (!(po as any).xeroPurchaseOrderId) {
    return { poId, xeroStatus: null, buildProStatus: po.status, changed: false, error: "Not linked to Xero" };
  }

  let xeroPo: any;
  try {
    xeroPo = await xeroService.getPurchaseOrder(
      connectionId,
      (po as any).xeroPurchaseOrderId,
    );
  } catch (err: any) {
    return {
      poId,
      xeroStatus: null,
      buildProStatus: po.status,
      changed: false,
      error: err?.message || "Xero fetch failed",
    };
  }

  return applyXeroPoStatusToLocal(po, xeroPo);
}

let lastPollAt = 0;
const POLL_INTERVAL_MS = 10 * 60 * 1000;

export async function pollXeroPurchaseOrderStatuses(): Promise<void> {
  const now = Date.now();
  if (now - lastPollAt < POLL_INTERVAL_MS) return;
  lastPollAt = now;

  try {
    console.log("[XeroPoSync] Polling Xero for linked PO status updates...");
    const { db } = await import("../db");
    const { xeroConnections, purchaseOrders } = await import("@shared/schema");
    const { and, isNotNull, ne, sql } = await import("drizzle-orm");

    const allConnections = await db.select().from(xeroConnections);
    let totalChecked = 0;
    let totalChanged = 0;
    let totalCalls = 0;

    for (const connection of allConnections) {
      const companyId = connection.companyId;
      // Only POs that are linked to Xero and not yet in a final BuildPro state.
      const rows = await db
        .select({
          id: purchaseOrders.id,
          status: purchaseOrders.status,
          xeroStatus: purchaseOrders.xeroStatus,
          xeroPurchaseOrderId: purchaseOrders.xeroPurchaseOrderId,
        })
        .from(purchaseOrders)
        .where(
          and(
            isNotNull(purchaseOrders.xeroPurchaseOrderId),
            ne(purchaseOrders.companyId, "" as any),
            sql`${purchaseOrders.companyId} = ${companyId}`,
            sql`${purchaseOrders.status} NOT IN ('paid','cancelled')`,
          ),
        );

      if (rows.length === 0) continue;

      // Fetch every (non-deleted) Xero PO for this tenant in ONE paged call and
      // match locally — instead of a Xero GET per PO. With dozens of open POs
      // that's ~1 call vs ~40, which is what was burning Xero's ~60/min budget
      // and starving the interactive bill-import preview (429s).
      const xeroPoMap = new Map<string, any>();
      let listFailed = false;
      try {
        // Background poll must fail fast on 429 — never sit in a 60s retry loop
        // that keeps Xero's per-minute budget saturated and starves the
        // interactive bill-import preview. If rate-limited, skip this cycle and
        // try again at the next interval.
        const xeroPos = await xeroService.listAllPurchaseOrders(connection.id, { maxRetries: 0 });
        totalCalls++;
        for (const xpo of xeroPos) {
          if (xpo?.PurchaseOrderID) xeroPoMap.set(xpo.PurchaseOrderID, xpo);
        }
      } catch (err) {
        listFailed = true;
        console.error("[XeroPoSync] Bulk PO list failed:", err);
      }

      for (const row of rows) {
        totalChecked++;
        try {
          const matched = xeroPoMap.get((row as any).xeroPurchaseOrderId);
          if (matched) {
            const result = await applyXeroPoStatusToLocal(row, matched);
            if (result.changed) totalChanged++;
          } else if (!listFailed) {
            // Linked PO missing from the active list → likely DELETED in Xero.
            // Targeted per-PO fetch (rare). Skipped entirely when the bulk list
            // failed so we never replace one call with dozens during a 429 storm.
            const result = await syncOneXeroPurchaseOrder(row.id, connection.id);
            totalCalls++;
            if (result.changed) totalChanged++;
          }
        } catch (err) {
          console.error(`[XeroPoSync] Failed to sync PO ${row.id}:`, err);
        }
      }
    }

    console.log(
      `[XeroPoSync] Poll complete: ${totalChecked} checked, ${totalChanged} updated, ${totalCalls} Xero call(s).`,
    );
  } catch (err) {
    console.error("[XeroPoSync] Poll failed:", err);
  }
}
