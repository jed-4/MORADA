/**
 * Accepting a quote: the one place it happens.
 *
 * GET .../accept-plan says what each tick box in the confirmation would do;
 * POST .../accept does exactly that, in one transaction, so an RFQ can't end
 * up awarded with half a purchase order. Emails go out only after it commits.
 */
import { takeNumber } from "./documentNumbers";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import * as schema from "@shared/schema";
import { db } from "../db";
import { storage } from "../storage";
import { userHasPermission } from "../middleware/auth";
import { PO_PERMISSION_KEY } from "./poLifecycle";
import * as estimateHistory from "./estimateHistory";
import { allocateCents, quoteAmounts, rfqItemTotalCents, supplierRfqs, type SupplierRfq } from "@shared/rfqSummary";
import { canonicalEstimateStatus } from "@shared/estimateStatus";
import { estimateLineToPOLine } from "@shared/estimateToPO";
import { centsToDollars, formatCents, type Cents } from "@shared/money";
import { isLumpSumLine, resolveEstimateStoredPrice } from "@shared/pricing";
import type { EstimateItem, Rfq, RfqItem, RfqQuote } from "@shared/schema";

export class RfqAcceptError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

interface Option { allowed: boolean; reason: string | null }

export interface RfqAcceptPlan {
  supplierName: string;
  exGst: Cents;
  incGst: Cents;
  purchaseOrder: Option;
  estimate: Option & {
    estimateName: string | null;
    lineCount: number;
    /** What those lines cost now, and what they would cost (cents ex GST). */
    fromExGst: Cents;
    toExGst: Cents;
    /** RFQ lines that aren't in the estimate, so their share isn't written to it. */
    unlinkedCount: number;
  };
  notify: { recipientId: string; name: string; email: string }[];
  notNotified: { name: string; reason: string }[];
}

interface Loaded {
  plan: RfqAcceptPlan;
  rfq: Rfq;
  quote: RfqQuote;
  items: RfqItem[];
  row: SupplierRfq;
  lines: { item: EstimateItem; share: Cents }[];
  estimate: schema.Estimate | null;
}

/** Each RFQ line's share of the accepted price, by its estimate (evenly if none has one). */
function sharesOf(items: RfqItem[], exGst: Cents): Cents[] {
  const weights = items.map((i) => Math.max(0, rfqItemTotalCents(i) ?? 0));
  return allocateCents(exGst, weights.some((w) => w > 0) ? weights : items.map(() => 1));
}

async function load(rfq: Rfq, quoteId: string, user: any): Promise<Loaded> {
  const { items, recipients, quotes } = await storage.getRfqBundle({ companyId: rfq.companyId, rfqId: rfq.id });
  const quote = quotes.find((q) => q.id === quoteId);
  if (!quote) throw new RfqAcceptError(404, "Quote not found");
  if (quotes.some((q) => q.status === "accepted")) throw new RfqAcceptError(409, "A quote has already been accepted on this RFQ");
  const rows = supplierRfqs(recipients, quotes);
  const row = rows.find((r) => r.quote?.id === quoteId);
  if (!row) throw new RfqAcceptError(409, "This supplier has sent a newer quote. Accept that one instead.");
  const { exGst, incGst } = quoteAmounts(quote);

  const linkedIds = Array.from(new Set(items.map((i) => i.estimateItemId).filter((id): id is string => !!id)));
  const [canAddPO, linked] = await Promise.all([
    userHasPermission(user, PO_PERMISSION_KEY, "add"),
    linkedIds.length
      ? db.select().from(schema.estimateItems).where(inArray(schema.estimateItems.id, linkedIds))
      : Promise.resolve([] as EstimateItem[]),
  ]);

  const purchaseOrder: Option = !rfq.projectId
    ? { allowed: false, reason: "This RFQ isn't on a project yet" }
    : !canAddPO
      ? { allowed: false, reason: "You don't have permission to create purchase orders" }
      : { allowed: true, reason: null };

  // ── estimate lines ──
  const estimateIds = Array.from(new Set(linked.map((l) => l.estimateId)));
  const estimate = estimateIds.length === 1 ? (await storage.getEstimate(estimateIds[0])) ?? null : null;
  const shares = sharesOf(items, exGst);
  const byLine = new Map<string, Cents>();
  items.forEach((i, n) => {
    if (i.estimateItemId) byLine.set(i.estimateItemId, (byLine.get(i.estimateItemId) ?? 0) + shares[n]);
  });
  const lines = linked.map((item) => ({ item, share: byLine.get(item.id) ?? 0 }));
  const status = canonicalEstimateStatus(estimate?.status);
  const cannotPrice = lines.find(({ item }) =>
    item.assemblyId || (!isLumpSumLine(item.unitCostExTax, item.priceIncTax) && !(item.quantity > 0)));

  let reason: string | null = null;
  if (lines.length === 0) reason = "No scope lines came from an estimate";
  else if (estimateIds.length > 1) reason = "The scope lines come from more than one estimate";
  else if (!estimate || estimate.projectId !== rfq.projectId) reason = "The estimate isn't on this project any more";
  else if (status === "contract") reason = "The estimate is contracted, so its prices can't change. A purchase order carries the accepted price into the budget.";
  else if (status === "archived") reason = "The estimate is archived";
  else if (estimate.isLocked) reason = "The estimate is locked. Unlock it to update its prices.";
  else if (cannotPrice) {
    reason = cannotPrice.item.assemblyId
      ? `“${cannotPrice.item.name}” is an assembly. Its price comes from its parts.`
      : `“${cannotPrice.item.name}” has no quantity to price`;
  }

  // ── who hears they missed out ──
  const notify: RfqAcceptPlan["notify"] = [];
  const notNotified: RfqAcceptPlan["notNotified"] = [];
  for (const other of rows) {
    if (other.key === row.key) continue;
    const r = other.recipient;
    if (!r || r.isExternal) notNotified.push({ name: other.name, reason: "Tracked only" });
    else if (!r.supplierEmail) notNotified.push({ name: other.name, reason: "No email" });
    else if (r.status === "not_sent" && !other.quote) notNotified.push({ name: other.name, reason: "Never sent" });
    else if (other.status === "declined") notNotified.push({ name: other.name, reason: "Already declined" });
    else notify.push({ recipientId: r.id, name: other.name, email: r.supplierEmail });
  }

  return {
    rfq, quote, items, row, lines, estimate,
    plan: {
      supplierName: row.name, exGst, incGst, purchaseOrder,
      estimate: {
        allowed: !reason,
        reason,
        estimateName: estimate?.name ?? null,
        lineCount: lines.length,
        fromExGst: lines.reduce((n, l) => n + estimateLineToPOLine(l.item, "exclusive").total, 0),
        toExGst: lines.reduce((n, l) => n + l.share, 0),
        unlinkedCount: items.filter((i) => !i.estimateItemId || !linked.some((l) => l.id === i.estimateItemId)).length,
      },
      notify,
      notNotified,
    },
  };
}

export async function rfqAcceptPlan(rfq: Rfq, quoteId: string, user: any): Promise<RfqAcceptPlan> {
  return (await load(rfq, quoteId, user)).plan;
}

/** The estimate line re-priced so its cost is exactly `share` cents ex GST. */
function repriced(item: EstimateItem, share: Cents, taxRate: number) {
  const ex = centsToDollars(share);
  const base = { unitCostIncTax: null, priceListItemId: null };
  if (isLumpSumLine(item.unitCostExTax, item.priceIncTax)) {
    // A lump sum's stored price is its sell price, so its own markup goes back on.
    const sell = ex * (1 + (item.markupPercent ?? 0) / 100) * (1 + taxRate / 100);
    return { ...base, ...resolveEstimateStoredPrice({
      unitCostExTax: 0, quantity: item.quantity, markupPercent: item.markupPercent, projectMarkupPercent: null,
      taxRate, wastagePercent: item.wastagePercent, existingPriceIncTax: sell,
    }) };
  }
  const unitCostExTax = ex / (item.quantity * (1 + (item.wastagePercent ?? 0) / 100));
  return { ...base, unitCostExTax, ...resolveEstimateStoredPrice({
    unitCostExTax, quantity: item.quantity, markupPercent: item.markupPercent, projectMarkupPercent: null,
    taxRate, wastagePercent: item.wastagePercent,
  }) };
}

export interface RfqAcceptOptions {
  quoteId: string;
  /** The ex-GST price the person was shown. A different price now = refuse. */
  expectedExGst: Cents;
  createPurchaseOrder?: boolean;
  updateEstimate?: boolean;
}

export async function acceptRfqQuote(
  rfqIn: Rfq,
  opts: RfqAcceptOptions,
  user: any,
  actor: estimateHistory.HistoryActor,
): Promise<{ plan: RfqAcceptPlan; purchaseOrder: { id: string; poNumber: string } | null; estimateId: string | null }> {
  const { rfq, quote, items, row, lines, estimate, plan } = await load(rfqIn, opts.quoteId, user);
  if (plan.exGst !== opts.expectedExGst) {
    throw new RfqAcceptError(409, `This quote is now ${formatCents(plan.exGst, { alwaysShowDecimals: true })} ex GST. Check it and accept again.`);
  }
  if (opts.createPurchaseOrder && !plan.purchaseOrder.allowed) throw new RfqAcceptError(400, plan.purchaseOrder.reason!);
  if (opts.updateEstimate && !plan.estimate.allowed) throw new RfqAcceptError(400, plan.estimate.reason!);

  // ── what the PO needs, read before the transaction opens ──
  let scopeStageId: string | null = null;
  const costCodeOf = new Map<string, string>();
  if (opts.createPurchaseOrder) {
    const estimateCode = new Map(lines.map((l) => [l.item.id, l.item.costCode]));
    const wanted = items.map((i) => i.costCodeId || (i.estimateItemId && estimateCode.get(i.estimateItemId)) || "").filter(Boolean);
    const [stages, codes] = await Promise.all([
      rfq.stage
        ? db.select({ id: schema.scopeStages.id, name: schema.scopeStages.name }).from(schema.scopeStages)
            .where(and(eq(schema.scopeStages.projectId, rfq.projectId!), eq(schema.scopeStages.companyId, rfq.companyId)))
        : Promise.resolve([]),
      // An estimate line's cost code is free text that usually holds an id: keep only real ones.
      wanted.length
        ? db.select({ id: schema.costCodes.id }).from(schema.costCodes)
            .where(and(inArray(schema.costCodes.id, wanted), eq(schema.costCodes.companyId, rfq.companyId)))
        : Promise.resolve([]),
    ]);
    scopeStageId = stages.find((s) => s.name.trim().toLowerCase() === rfq.stage!.trim().toLowerCase())?.id ?? null;
    const real = new Set(codes.map((c) => c.id));
    for (const i of items) {
      const code = i.costCodeId || (i.estimateItemId ? estimateCode.get(i.estimateItemId) : null);
      if (code && real.has(code)) costCodeOf.set(i.id, code);
    }
  }

  const now = new Date();
  const purchaseOrder = await db.transaction(async (tx) => {
    // One accept at a time: the second waits here, then sees the first's quote.
    await tx.execute(sql`SELECT id FROM rfqs WHERE id = ${rfq.id} FOR UPDATE`);
    const [already] = await tx.select({ id: schema.rfqQuotes.id }).from(schema.rfqQuotes)
      .where(and(eq(schema.rfqQuotes.rfqId, rfq.id), eq(schema.rfqQuotes.status, "accepted"))).limit(1);
    if (already) throw new RfqAcceptError(409, "A quote has already been accepted on this RFQ");

    let po: { id: string; poNumber: string } | null = null;
    if (opts.createPurchaseOrder) {
      const { exGst, gst, incGst } = quoteAmounts(quote);
      [po] = await tx.insert(schema.purchaseOrders).values({
        companyId: rfq.companyId,
        projectId: rfq.projectId!,
        scopeStageId,
        // In this transaction: an accept that fails gives the number back.
        poNumber: await takeNumber(tx, "purchase_order", rfq.companyId, rfq.projectId),
        poType: "main",
        status: "draft",
        supplierId: row.recipient?.supplierId ?? quote.supplierId,
        supplierName: row.name,
        title: rfq.title,
        description: `From ${rfq.rfqNumber}${quote.quoteReference ? ` · quote ${quote.quoteReference}` : ""}`,
        scope: rfq.scope,
        requiredByDate: rfq.deadline,
        gstMode: "exclusive",
        subtotal: exGst,
        gstAmount: gst,
        total: incGst,
        isFixedPrice: true,
        sourceEstimateId: estimate?.id ?? null,
        sourceQuoteIds: [quote.id],
        createdById: user.id,
      }).returning({ id: schema.purchaseOrders.id, poNumber: schema.purchaseOrders.poNumber });

      const known = new Set(lines.map((l) => l.item.id));
      const source = items.length ? items : [null];
      const shares = items.length ? sharesOf(items, exGst) : [exGst];
      const gsts = allocateCents(gst, shares);
      await tx.insert(schema.purchaseOrderItems).values(source.map((i, n) => {
        const qty = i ? Number(i.quantity ?? 1) || 1 : 1;
        return {
          purchaseOrderId: po!.id,
          description: i?.description ?? rfq.title,
          quantity: String(qty),
          unit: i?.unit ?? null,
          unitPrice: Math.round(shares[n] / qty),
          total: shares[n],
          gstAmount: gsts[n],
          costCodeId: i ? costCodeOf.get(i.id) ?? null : null,
          sourceEstimateItemId: i?.estimateItemId && known.has(i.estimateItemId) ? i.estimateItemId : null,
          displayOrder: n,
        };
      }));
    }

    if (opts.updateEstimate) {
      for (const { item, share } of lines) {
        await tx.update(schema.estimateItems)
          .set({ ...repriced(item, share, estimate!.taxRate ?? 10), updatedAt: now })
          .where(eq(schema.estimateItems.id, item.id));
      }
    }

    await tx.update(schema.rfqQuotes)
      .set({ status: "declined", declinedAt: now, updatedAt: now })
      .where(and(eq(schema.rfqQuotes.rfqId, rfq.id), ne(schema.rfqQuotes.id, quote.id), ne(schema.rfqQuotes.status, "declined")));
    await tx.update(schema.rfqQuotes)
      .set({ status: "accepted", acceptedAt: now, declinedAt: null, convertedToPurchaseOrderId: po?.id ?? null, updatedAt: now })
      .where(eq(schema.rfqQuotes.id, quote.id));
    // Everyone else is out of the running, so nothing chases them again.
    await tx.update(schema.rfqRecipients)
      .set({ status: "declined", updatedAt: now })
      .where(and(
        eq(schema.rfqRecipients.rfqId, rfq.id),
        ne(schema.rfqRecipients.status, "not_sent"),
        row.recipient ? ne(schema.rfqRecipients.id, row.recipient.id) : undefined,
      ));
    if (row.recipient) {
      await tx.update(schema.rfqRecipients)
        .set({ status: "quoted", quoteId: quote.id, respondedAt: row.recipient.respondedAt ?? now, updatedAt: now })
        .where(eq(schema.rfqRecipients.id, row.recipient.id));
    }
    await tx.update(schema.rfqs).set({ status: "accepted", isDraft: false, updatedAt: now }).where(eq(schema.rfqs.id, rfq.id));
    return po;
  });

  if (opts.updateEstimate) {
    void estimateHistory.recordHistory(estimate!.id, actor, async () => ({
      kind: "line_edit",
      changes: estimateHistory.rowChanges(
        lines.map((l) => l.item) as any,
        await estimateHistory.linesByIds(lines.map((l) => l.item.id)),
      ),
    }));
  }
  return { plan, purchaseOrder, estimateId: opts.updateEstimate ? estimate!.id : null };
}
