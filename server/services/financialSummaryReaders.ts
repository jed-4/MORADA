// Xero JSON → the plain shapes in shared/financialSummary.ts. No database or
// network here, so the tests can import it.

import type { DateKey } from "@shared/cashflow/dates";
import type { GstDoc, OpenDoc } from "@shared/financialSummary";

export const toCents = (dollars: unknown): number => Math.round((Number(dollars) || 0) * 100);

/** Xero sends "/Date(1765152000000+0000)/" and, on invoices, "2026-12-08T00:00:00". */
export function xeroDateKey(value: unknown): DateKey | null {
  if (typeof value !== "string" || !value) return null;
  const ms = /\/Date\((-?\d+)/.exec(value);
  if (ms) {
    // Xero dates are midnight UTC of the calendar date.
    const d = new Date(Number(ms[1]));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
  }
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(value);
  return iso ? iso[1] : null;
}

export function toOpenDoc(inv: any): OpenDoc | null {
  const amountDueCents = toCents(inv?.AmountDue);
  if (amountDueCents <= 0) return null;
  const date = xeroDateKey(inv.DateString) ?? xeroDateKey(inv.Date);
  if (!date) return null;
  const dueDate = xeroDateKey(inv.DueDateString) ?? xeroDateKey(inv.DueDate) ?? date;
  return {
    id: String(inv.InvoiceID ?? ""),
    contact: String(inv.Contact?.Name ?? "").trim(),
    reference: inv.Reference ? String(inv.Reference) : inv.InvoiceNumber ? String(inv.InvoiceNumber) : null,
    date,
    dueDate,
    amountDueCents,
  };
}

export function toGstDoc(inv: any): GstDoc | null {
  const date = xeroDateKey(inv?.DateString) ?? xeroDateKey(inv?.Date);
  if (!date) return null;
  return {
    date,
    totalCents: toCents(inv.Total),
    taxCents: toCents(inv.TotalTax),
    payments: (Array.isArray(inv.Payments) ? inv.Payments : [])
      .map((p: any) => ({ date: xeroDateKey(p?.Date), amountCents: toCents(p?.Amount) }))
      .filter((p: { date: DateKey | null }) => !!p.date) as GstDoc["payments"],
  };
}

/**
 * Xero's monthly P&L summed over the months from..to. Net = gross profit
 * less the overhead accounts. Shared with /api/business/pnl so both agree.
 */
export function summarisePnl(
  report: {
    incomeTotals?: Record<string, number>;
    directCostTotals?: Record<string, number>;
    byAccount?: Record<string, any>;
  },
  fromYM: string,
  toYM: string,
): { revenue: number; cogs: number; grossProfit: number; overheads: number; netProfit: number } {
  const inRange = (ym: string) => ym >= fromYM && ym <= toYM;
  const sum = (obj: Record<string, number> | undefined): number =>
    Object.entries(obj || {}).reduce((s, [ym, v]) => (inRange(ym) ? s + (Number(v) || 0) : s), 0);
  const revenue = sum(report.incomeTotals);
  const cogs = sum(report.directCostTotals);
  const overheads = Object.values(report.byAccount || {}).reduce((s: number, acc: any) => s + sum(acc?.amounts), 0);
  const grossProfit = revenue - cogs;
  return { revenue, cogs, grossProfit, overheads, netProfit: grossProfit - overheads };
}

