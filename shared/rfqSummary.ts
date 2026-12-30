/**
 * The figures an RFQ shows — one set of rules for the register, the RFQ page,
 * the phone views and the server, so the same number never differs by screen.
 *
 * Everything compared is EX GST. A quote is STORED inc GST
 * (rfq_quotes.total_amount), so it is converted here and nowhere else.
 */
import { gstSplit, toNumber, type Cents } from "./money";
import type { Rfq, RfqItem, RfqQuote, RfqRecipient } from "./schema";

/** An RFQ number as one unbroken string. Older ones were saved with a space ("30 G-RFQ-007"). */
export const rfqNumberText = (n: string | null | undefined): string => (n ?? "").replace(/\s+/g, "");

/** One line's estimate, cents ex GST. Null when it has no price. */
export function rfqItemTotalCents(
  item: Pick<RfqItem, "quantity" | "unitPrice"> & Partial<Pick<RfqItem, "lineTotal">>,
): Cents | null {
  if (item.lineTotal !== null && item.lineTotal !== undefined) return item.lineTotal;
  if (item.unitPrice === null || item.unitPrice === undefined) return null;
  const blankQty = item.quantity === null || item.quantity === undefined || item.quantity === "";
  return Math.round((blankQty ? 1 : toNumber(item.quantity)) * item.unitPrice);
}

export function sumRfqItemsCents(items: Parameters<typeof rfqItemTotalCents>[0][]): Cents {
  return items.reduce((n, i) => n + (rfqItemTotalCents(i) ?? 0), 0);
}

/** What we expect to pay, cents ex GST: the typed figure, else the lines. Null when there's neither. */
export function rfqEstimateCents(
  rfq: Pick<Rfq, "estimateExGst">,
  itemsTotalCents: Cents,
): Cents | null {
  if (rfq.estimateExGst !== null && rfq.estimateExGst !== undefined) return rfq.estimateExGst;
  return itemsTotalCents > 0 ? itemsTotalCents : null;
}

export function quoteAmounts(quote: Pick<RfqQuote, "totalAmount">): { exGst: Cents; gst: Cents; incGst: Cents } {
  return { ...gstSplit(quote.totalAmount), incGst: quote.totalAmount };
}

export type SupplierRfqStatus =
  | "not_sent" | "tracked_only" | "sent" | "viewed" | "quoted" | "declined" | "no_response" | "awarded";

export const SUPPLIER_STATUS_LABEL: Record<SupplierRfqStatus, string> = {
  not_sent: "Not sent",
  tracked_only: "Tracked only",
  sent: "Sent",
  viewed: "Viewed",
  quoted: "Quoted",
  declined: "Declined",
  no_response: "No response",
  awarded: "Awarded",
};

/** One supplier RFQ: the request and the quote that answers it. */
export interface SupplierRfq {
  key: string;
  rfqId: string;
  name: string;
  /** Null only for an old quote logged before supplier RFQs existed. */
  recipient: RfqRecipient | null;
  quote: RfqQuote | null;
  status: SupplierRfqStatus;
  exGst: Cents | null;
  gst: Cents | null;
  incGst: Cents | null;
}

function supplierStatus(r: RfqRecipient | null, q: RfqQuote | null): SupplierRfqStatus {
  if (q?.status === "accepted") return "awarded";
  if (q?.status === "declined" || r?.status === "declined") return "declined";
  if (q || r?.status === "quoted") return "quoted";
  if (!r) return "not_sent";
  if (r.status === "no_response") return "no_response";
  if (r.isExternal) return "tracked_only";
  return r.status as SupplierRfqStatus;
}

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function quoteBelongsTo(quote: Pick<RfqQuote, "id" | "supplierId" | "supplierName">, r: Pick<RfqRecipient, "quoteId" | "supplierId" | "supplierName">): boolean {
  if (r.quoteId === quote.id) return true;
  if (quote.supplierId && r.supplierId) return quote.supplierId === r.supplierId;
  return !!norm(quote.supplierName) && norm(quote.supplierName) === norm(r.supplierName);
}

/**
 * Pair every supplier with the quote that counts: the accepted one, else the
 * latest logged. Older quotes from the same supplier are superseded. A quote
 * with no supplier row still gets a row, so it can't disappear.
 */
export function supplierRfqs(recipients: RfqRecipient[], quotes: RfqQuote[]): SupplierRfq[] {
  const when = (q: RfqQuote) => new Date(q.createdAt).getTime();
  const best = (list: RfqQuote[], linkedId?: string | null) =>
    list.find((q) => q.status === "accepted") ??
    list.find((q) => q.id === linkedId) ??
    [...list].sort((a, b) => when(b) - when(a))[0] ?? null;

  const used = new Set<string>();
  const make = (recipient: RfqRecipient | null, quote: RfqQuote | null): SupplierRfq => ({
    key: recipient?.id ?? `quote-${quote!.id}`,
    rfqId: recipient?.rfqId ?? quote!.rfqId,
    name: recipient?.supplierName || quote?.supplierName || "Unnamed supplier",
    recipient,
    quote,
    status: supplierStatus(recipient, quote),
    ...(quote ? quoteAmounts(quote) : { exGst: null, gst: null, incGst: null }),
  });

  const rows = recipients.map((r) => {
    const mine = quotes.filter((q) => !used.has(q.id) && quoteBelongsTo(q, r));
    mine.forEach((q) => used.add(q.id));
    return make(r, best(mine, r.quoteId));
  });
  const orphans = new Map<string, RfqQuote[]>();
  for (const q of quotes) {
    if (used.has(q.id)) continue;
    const k = q.supplierId || norm(q.supplierName) || q.id;
    orphans.set(k, [...(orphans.get(k) ?? []), q]);
  }
  for (const list of Array.from(orphans.values())) rows.push(make(null, best(list)));
  return rows;
}

export interface RfqFigures {
  quoted: number;
  total: number;
  lowest: SupplierRfq | null;
  /** The accepted quote, once there is one. */
  awarded: SupplierRfq | null;
  lowestExGst: Cents | null;
  highestExGst: Cents | null;
  estimate: Cents | null;
  /** lowest − estimate: negative is under. Null without both. */
  vsEstimate: Cents | null;
}

export function rfqFigures(rows: SupplierRfq[], estimate: Cents | null): RfqFigures {
  const priced = rows.filter((r) => r.exGst !== null);
  const awarded = priced.find((r) => r.status === "awarded") ?? null;
  // A quote someone turned down isn't the one to beat — unless it's an awarded
  // RFQ (where the rest were declined by the award) or there's nothing else.
  const live = awarded ? priced : priced.filter((r) => r.status !== "declined");
  const pool = [...(live.length ? live : priced)].sort((a, b) => a.exGst! - b.exGst!);
  const lowest = pool[0] ?? null;
  return {
    quoted: priced.length,
    total: rows.length,
    lowest,
    awarded,
    lowestExGst: lowest?.exGst ?? null,
    highestExGst: pool.length > 1 ? pool[pool.length - 1].exGst : null,
    estimate,
    vsEstimate: lowest && estimate !== null ? lowest.exGst! - estimate : null,
  };
}

/** Split `total` cents across `weights` so the parts add up exactly. */
export function allocateCents(total: Cents, weights: number[]): Cents[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, f: v - Math.floor(v) })).sort((a, b) => b.f - a.f);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * A calendar date (due, work deadline, received, valid until) as "04 Dec 2026".
 *
 * These are stored as an Australian midnight, which is the PREVIOUS day in UTC
 * — so the server's emails, and a supplier in Perth reading a Sydney date,
 * would be a day early. Twelve hours on, the UTC date is the right day
 * whichever Australian midnight it was, and whoever is reading.
 */
export function formatRfqDate(value: Date | string | null | undefined): string {
  if (!value) return "";
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return "";
  const d = new Date(t + 12 * 3_600_000);
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** A moment (sent, viewed, accepted) as the reader's own day, same format. */
export function formatRfqMoment(value: Date | string | null | undefined): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
