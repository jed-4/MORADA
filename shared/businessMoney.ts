// Company-dashboard money definitions — the ONE place revenue, collected, cost
// and margin are defined for the Business → Overview widgets.
//
// These used to be re-derived inside every endpoint, and they disagreed: five
// "revenue" figures on three different bases (paid vs invoiced, inc vs ex GST,
// cancelled invoices counted), four margins, three cash figures. Jed's rulings
// (2026-10-23):
//
//   Revenue   = invoices ISSUED to the client, dated by invoice date.
//   Collected = client payments actually received, dated by payment date.
//   Cost      = APPROVED bills (awaiting payment or paid — unpaid bills are a
//               real cost) + APPROVED timesheet labour.
//   Margin    = (revenue − cost) / revenue, ALWAYS ex GST.
//   GST       = every money figure carries both bases; the dashboard has one
//               inc/ex switch.
//
// Every amount is integer CENTS. Each row carries both bases so the client can
// flip the switch without a refetch.

/** One dated money movement, in both GST bases. */
export interface MoneyRow {
  projectId: string | null;
  date: Date;
  exGstCents: number;
  incGstCents: number;
}

export interface MoneyPair {
  exGstCents: number;
  incGstCents: number;
}

export const ZERO_PAIR: MoneyPair = { exGstCents: 0, incGstCents: 0 };

/** Bill statuses that mean "approved": the cost is committed whether or not it's paid. */
export const APPROVED_BILL_STATUSES = ["awaiting_payment", "paid"] as const;

export function addPair(a: MoneyPair, b: MoneyPair): MoneyPair {
  return { exGstCents: a.exGstCents + b.exGstCents, incGstCents: a.incGstCents + b.incGstCents };
}

export function subPair(a: MoneyPair, b: MoneyPair): MoneyPair {
  return { exGstCents: a.exGstCents - b.exGstCents, incGstCents: a.incGstCents - b.incGstCents };
}

export function sumRows(rows: readonly MoneyRow[]): MoneyPair {
  let ex = 0;
  let inc = 0;
  for (const r of rows) {
    ex += r.exGstCents;
    inc += r.incGstCents;
  }
  return { exGstCents: ex, incGstCents: inc };
}

/** Rows with from <= date <= to. */
export function rowsInRange(rows: readonly MoneyRow[], from: Date, to: Date): MoneyRow[] {
  const f = from.getTime();
  const t = to.getTime();
  return rows.filter((r) => {
    const d = r.date.getTime();
    return d >= f && d <= t;
  });
}

/** Ex-GST gross margin as a percentage, or null when there's no revenue. */
export function marginPercent(revenueExGstCents: number, costExGstCents: number): number | null {
  if (revenueExGstCents <= 0) return null;
  return ((revenueExGstCents - costExGstCents) / revenueExGstCents) * 100;
}

/**
 * The ex-GST share of an inc-GST amount paid against an invoice, using that
 * invoice's own GST ratio (an invoice can be GST-free, so never assume /1.1).
 */
export function exGstShareCents(amountIncCents: number, invoiceTotalCents: number, invoiceGstCents: number): number {
  if (!invoiceTotalCents) return amountIncCents;
  return Math.round((amountIncCents * (invoiceTotalCents - invoiceGstCents)) / invoiceTotalCents);
}

/** Bucket key for a local-time month, e.g. "2026-10". */
export function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Sum rows per month key. */
export function sumByMonth(rows: readonly MoneyRow[]): Map<string, MoneyPair> {
  const out = new Map<string, MoneyPair>();
  for (const r of rows) {
    const k = monthKey(r.date);
    out.set(k, addPair(out.get(k) ?? ZERO_PAIR, r));
  }
  return out;
}

/** Sum rows per project (rows with no project are dropped). */
export function sumByProject(rows: readonly MoneyRow[]): Map<string, MoneyPair> {
  const out = new Map<string, MoneyPair>();
  for (const r of rows) {
    if (!r.projectId) continue;
    out.set(r.projectId, addPair(out.get(r.projectId) ?? ZERO_PAIR, r));
  }
  return out;
}

export type GstBasis = "ex" | "inc";

/** Pick the cents value for the dashboard's current GST basis. */
export function pickCents(pair: MoneyPair | null | undefined, basis: GstBasis): number | null {
  if (!pair) return null;
  return basis === "inc" ? pair.incGstCents : pair.exGstCents;
}
