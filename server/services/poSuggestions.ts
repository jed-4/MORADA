import { db } from "../db";
import * as schema from "@shared/schema";
import { and, eq, gte, isNull, or, inArray, sql } from "drizzle-orm";
import { recomputePOStatusFromBills } from "./poStatusFromBills";
import { storage } from "../storage";
import { poUnbilled } from "@shared/cashflow/jobCosts";

import { extractPONumbers, poNumberKey } from "@shared/poNumber";
export { extractPONumbers, poNumberKey };

/** Same key worked out in SQL, so a PO can be found by the key of its number. */
const poNumberKeySql = sql`regexp_replace(regexp_replace(regexp_replace(upper(${schema.purchaseOrders.poNumber}), '[^A-Z0-9]', '', 'g'), '^(SPO|SP|PO|SO|LP)([0-9]{4})0*([0-9]+)$', '\\1\\2\\3'), '^([A-Z]{0,4}[0-9]{2,8}[A-Z]{1,9})0*([0-9]+)$', '\\1\\2')`;

export type SuggestSignals = {
  poNumberExact: boolean;     // PO# extracted from text/filename matches PO.poNumber exactly
  supplierMatch: boolean;     // PO supplier == bill supplier
  amountWithinTolerance: boolean; // bill total within 2% of PO total
  dateProximityDays: number | null; // days between bill date and PO date (lower = better)
};

export type SuggestCandidate = {
  poId: string;
  poNumber: string;
  score: number;
  signals: SuggestSignals;
};

export type SuggestResult = {
  candidates: SuggestCandidate[];
  topAuto: SuggestCandidate | null; // null unless safe to auto-apply
};

type BillLike = {
  id: string;
  companyId?: string | null;
  supplierId?: string | null;
  total?: number | null;          // cents (bills.total is always cents)
  billDate?: Date | string | null;
  ocrData?: any;                  // may include rawText, filenames
  attachmentUrls?: any;           // may include filenames
};

function collectSearchText(bill: BillLike, extraText?: string): string {
  const parts: string[] = [];
  if (extraText) parts.push(extraText);
  const ocr: any = bill.ocrData || {};
  if (typeof ocr.rawText === "string") parts.push(ocr.rawText);
  if (typeof ocr.invoiceNumber === "string") parts.push(ocr.invoiceNumber);
  // The order / PO reference the bill reader pulls off the invoice (works for
  // photos and scans too, which have no rawText).
  if (typeof ocr.purchaseOrderNumber === "string") parts.push(ocr.purchaseOrderNumber);
  const atts: any[] = Array.isArray(bill.attachmentUrls) ? bill.attachmentUrls : [];
  for (const a of atts) {
    if (typeof a === "string") parts.push(a);
    else if (a && typeof a === "object" && typeof a.filename === "string") parts.push(a.filename);
  }
  return parts.join(" \n ");
}


/**
 * Rank candidate POs for a bill using:
 *   +100  PO number exact match (text/filename)
 *   +60   supplier match (required for a result to be returned)
 *   +40   amount within 2% of PO total
 *   +20   amount within 10% of PO total
 *   +10   bill date within 60 days of PO date
 *
 * Filters POs: same companyId, status sent/invoiced/partially_paid, not cancelled/paid/draft.
 * Returns top 3 candidates plus `topAuto` when (PO# exact && supplier match) — caller may
 * link without confirmation.
 */
export async function suggestPOsForBill(
  bill: BillLike,
  opts: { extraText?: string } = {},
): Promise<SuggestResult> {
  const companyId = bill.companyId;
  if (!companyId) return { candidates: [], topAuto: null };

  const searchText = collectSearchText(bill, opts.extraText);
  const detectedNumbers = extractPONumbers(searchText);

  // Pull a candidate pool: same company, open-ish status, created in the last
  // ~120 days OR same supplier as the bill, plus any PO whose number was
  // detected on the bill (so a stale/closed PO can still surface).
  //
  // The 120-day / same-supplier filter keeps the candidate set bounded so
  // ranking doesn't drown in old POs (architect callout from #298 review).
  const cutoff = new Date(Date.now() - 120 * 24 * 60 * 60 * 1000);
  const openConditions = and(
    eq(schema.purchaseOrders.companyId, companyId),
    or(
      // Approved = signed off, not sent yet; a bill can still arrive for it.
      eq(schema.purchaseOrders.status, "approved" as any),
      eq(schema.purchaseOrders.status, "sent" as any),
      eq(schema.purchaseOrders.status, "accepted" as any),
      eq(schema.purchaseOrders.status, "invoiced" as any),
      eq(schema.purchaseOrders.status, "partially_paid" as any),
    ),
    or(
      gte(schema.purchaseOrders.createdAt, cutoff),
      bill.supplierId
        ? eq(schema.purchaseOrders.supplierId, bill.supplierId)
        : sql`false`,
    ),
  );

  const OPEN_STATUSES = ["approved", "sent", "accepted", "invoiced", "partially_paid"] as const;
  const openPOs = await db.select().from(schema.purchaseOrders).where(openConditions);
  let detectedPOs: typeof openPOs = [];
  if (detectedNumbers.length > 0) {
    // Detected POs surface for display even when not in the "open" pool, but
    // we still exclude cancelled/draft so we never rank closed/unsent POs.
    detectedPOs = await db
      .select()
      .from(schema.purchaseOrders)
      .where(and(
        eq(schema.purchaseOrders.companyId, companyId),
        inArray(poNumberKeySql, detectedNumbers),
      ));
  }

  const byId = new Map<string, any>();
  for (const po of [...openPOs, ...detectedPOs]) byId.set(po.id, po);

  const billTotal = typeof bill.total === "number" ? bill.total : 0;
  const billDate = bill.billDate ? new Date(bill.billDate as any) : null;

  // Pre-compute remaining-unbilled per candidate PO so the amount signal still
  // fires on partially billed POs (where po.total is much larger than the new
  // bill but the *outstanding* balance matches).
  const candidatePOIds = Array.from(byId.keys());
  const remainingByPOId = new Map<string, number>();
  if (candidatePOIds.length > 0) {
    const linked = await db
      .select({
        poId: schema.bills.matchedSitePOId,
        total: schema.bills.total,
        tax: schema.bills.tax,
        billType: schema.bills.billType,
      })
      .from(schema.bills)
      .where(and(
        inArray(schema.bills.matchedSitePOId, candidatePOIds),
      ));
    const billsByPO = new Map<string, { total: number; tax: number; billType: string | null }[]>();
    for (const row of linked) {
      if (!row.poId) continue;
      const list = billsByPO.get(row.poId) ?? [];
      list.push({ total: Number(row.total) || 0, tax: Number(row.tax) || 0, billType: row.billType });
      billsByPO.set(row.poId, list);
    }
    // Same rule as the cashflow forecast's committed cost: vendor credits
    // don't count as billed (poStatusFromBills skips them too).
    for (const id of candidatePOIds) {
      const po = byId.get(id);
      const unbilled = poUnbilled(
        { total: Number(po?.total) || 0, gstAmount: Number(po?.gstAmount) || 0 },
        billsByPO.get(id) ?? [],
      );
      remainingByPOId.set(id, unbilled.incCents);
    }
  }

  const candidates: SuggestCandidate[] = [];
  for (const po of byId.values()) {
    if (po.status === "cancelled") continue;

    const supplierMatch = !!(bill.supplierId && po.supplierId && bill.supplierId === po.supplierId);
    const poKey = poNumberKey(po.poNumber);
    const poNumberExact = !!poKey && detectedNumbers.includes(poKey);

    let amountWithin2 = false;
    let amountWithin10 = false;
    if (billTotal > 0) {
      const checkRatio = (denominator: number) => {
        if (!denominator || denominator <= 0) return;
        const ratio = billTotal / denominator;
        if (ratio >= 0.98 && ratio <= 1.02) amountWithin2 = true;
        else if (ratio >= 0.9 && ratio <= 1.1) amountWithin10 = true;
      };
      checkRatio(typeof po.total === "number" ? po.total : 0);
      // Fall back to remaining-unbilled (handles partially billed POs).
      checkRatio(remainingByPOId.get(po.id) || 0);
    }

    let dateProximityDays: number | null = null;
    if (billDate && po.poDate) {
      const poDate = new Date(po.poDate as any);
      dateProximityDays = Math.abs(billDate.getTime() - poDate.getTime()) / (1000 * 60 * 60 * 24);
    }
    const dateWithin60 = dateProximityDays !== null && dateProximityDays <= 60;

    // Supplier match is a hard requirement UNLESS the PO number matches exactly
    // (an exact PO# is an authoritative signal even if the bill's supplier
    // hasn't been resolved yet).
    if (!supplierMatch && !poNumberExact) continue;

    let score = 0;
    if (poNumberExact) score += 100;
    if (supplierMatch) score += 60;
    if (amountWithin2) score += 40;
    else if (amountWithin10) score += 20;
    if (dateWithin60) score += 10;

    candidates.push({
      poId: po.id,
      poNumber: po.poNumber,
      score,
      signals: {
        poNumberExact,
        supplierMatch,
        amountWithinTolerance: amountWithin2,
        dateProximityDays,
      },
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates.slice(0, 3);

  // Auto-apply requires the high-confidence trifecta:
  //   1) PO number was extracted from the bill and matches a PO exactly,
  //   2) the PO supplier matches the bill supplier,
  //   3) the PO is in an open status (sent / invoiced / partially_paid).
  // Anything weaker shows as a suggestion chip for the user to confirm.
  const topCand = top[0];
  let topAuto: SuggestCandidate | null = null;
  if (topCand && topCand.signals.poNumberExact && topCand.signals.supplierMatch) {
    const po = byId.get(topCand.poId);
    if (po && (OPEN_STATUSES as readonly string[]).includes(String(po.status))) {
      topAuto = topCand;
    }
  }

  return { candidates: top, topAuto };
}

/**
 * Apply suggestions to a bill: persist the ranked PO IDs as `suggestedSitePOIds`
 * (legacy column name, now PO-type-agnostic) and, if a top candidate is safe to
 * auto-link, set `matchedSitePOId` and recompute the linked PO's status.
 *
 * Returns the actions taken so callers can log/report.
 */
export async function applyPOSuggestionsToBill(
  bill: BillLike & { matchedSitePOId?: string | null },
  opts: { extraText?: string; autoApply?: boolean } = {},
): Promise<{ matchedPOId: string | null; suggestedPOIds: string[] }> {
  // Don't re-suggest if the bill is already linked
  if (bill.matchedSitePOId) {
    return { matchedPOId: bill.matchedSitePOId, suggestedPOIds: [] };
  }

  const { candidates, topAuto } = await suggestPOsForBill(bill, { extraText: opts.extraText });
  const suggestedPOIds = candidates.map(c => c.poId);
  const autoApply = opts.autoApply !== false;

  if (autoApply && topAuto) {
    await storage.updateBill(bill.id, {
      matchedSitePOId: topAuto.poId,
      suggestedSitePOIds: [],
    } as any);
    try {
      await recomputePOStatusFromBills(topAuto.poId);
    } catch (e) {
      console.error("[applyPOSuggestionsToBill] recompute failed:", e);
    }
    return { matchedPOId: topAuto.poId, suggestedPOIds: [] };
  }

  // Always persist suggestedSitePOIds — even an empty array — so a re-run that
  // finds no candidates clears stale chips from previous runs.
  await storage.updateBill(bill.id, { suggestedSitePOIds: suggestedPOIds } as any);
  return { matchedPOId: null, suggestedPOIds };
}
