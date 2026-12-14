/** The line side panel's extra links (revamp §4.3) — server/services/estimateLineLinks.ts fills these. */
export interface LineRfqLink { id: string; number: string; title: string; status: string }

export interface EstimateLineLinks {
  /** itemId → RFQs the line is on (newest number first). */
  rfqs: Record<string, LineRfqLink[]>;
  /** priceListItemId → supplier name (the item's own supplier, else its list's). */
  priceListSuppliers: Record<string, string>;
}
