// Company-dashboard money definitions — the ONE place revenue, collected, cost
// and margin are defined for the Business → Overview widgets.
//
// These used to be re-derived inside every endpoint, and they disagreed: five
// "revenue" figures on three different bases (paid vs invoiced, inc vs ex GST,
// cancelled invoices counted), four margins, three cash figures. Jed's rulings
// (2026-10-23):
//
//   Revenue   = invoices ISSUED to the client, dated by invoice date.
//               Cancelled (void) invoices never count.
//   Collected = client payments actually received, dated by payment date.
//   Cost      = bills + approved timesheet labour, counted EXACTLY as the
//               Budget page counts them (shared/projectCost.ts): bill lines ex
//               GST (subtotal when a bill has no lines), credits negative;
//               timesheets on a PO excluded because their cost arrives as a bill.
//               Unpaid bills are a real cost.
//   Margin    = (revenue − cost) / revenue, ALWAYS ex GST.
//   Cash      = the reconciled Xero balance.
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

/**
 * Which bill statuses count as cost. `null` = every status, which is what the
 * Budget page counts (Jed, 2026-11-21: "bills count whatever status"), so a
 * project's dashboard cost equals its Budget page "Spent" to the cent.
 *
 * The 2026-10-23 dashboard ruling counted APPROVED bills only
 * (["awaiting_payment", "paid"]). Setting that here makes the dashboard
 * exclude bills still in draft / review / approval — and then it no longer
 * matches the Budget page while any such bill exists.
 */
export const COST_BILL_STATUSES: readonly string[] | null = null;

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

/**
 * Project Profitability order: worst first. Jobs with costs but nothing
 * invoiced (margin null) lead, then lowest margin; ties go to the bigger cost.
 * It used to sort best first and keep 8, which hid every loss-maker.
 */
export function compareWorstMarginFirst(
  a: { margin: number | null; costs: number },
  b: { margin: number | null; costs: number },
): number {
  return (a.margin ?? -Infinity) - (b.margin ?? -Infinity) || b.costs - a.costs;
}
