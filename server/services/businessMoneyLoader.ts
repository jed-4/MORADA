// Loads the company-dashboard money rows defined in shared/businessMoney.ts.
//
// Every query is scoped to the company's projects IN SQL — the endpoints this
// replaced read every tenant's invoices and bills and filtered in JS.
//
// Cost is counted by the Budget page's own helpers (shared/projectCost.ts:
// billCostExGstCents, timesheetLabourCents), so a project's all-time cost here
// equals its Budget page "Spent" (bills + labour) to the cent.
import { and, eq, gte, inArray, isNull, lte, ne, or, type SQL } from "drizzle-orm";
import { db } from "../db";
import {
  projects,
  clientInvoices,
  clientInvoicePayments,
  bills,
  billLineItems,
  billPayments,
  timesheets,
} from "@shared/schema";
import { ISSUED_INVOICE_STATUSES, CANCELLED_INVOICE_STATUS } from "@shared/invoiceMetrics";
import { billCostExGstCents, timesheetLabourCents } from "@shared/projectCost";
import { COST_BILL_STATUSES, exGstShareCents, type MoneyRow } from "@shared/businessMoney";

export interface DateRange {
  from: Date;
  to: Date;
}

export interface CompanyMoneyRows {
  /** Invoices issued to the client, by invoice date. */
  invoiced: MoneyRow[];
  /** Client payments received, by payment date. */
  collected: MoneyRow[];
  /** Bills (credits negative), by bill date — one row per bill. */
  bills: MoneyRow[];
  /** Approved labour not costed through a PO, by timesheet date. No GST, so ex == inc. */
  labour: MoneyRow[];
  /**
   * Bill payments made, by payment date. Includes business bills with no job
   * (rent, vehicles, overheads; projectId null) unless `projectIds` narrowed
   * the load: cash out is the whole company's.
   */
  billPayments: MoneyRow[];
}

export async function loadCompanyProjectIds(companyId: string): Promise<string[]> {
  const rows = await db.select({ id: projects.id }).from(projects).where(eq(projects.companyId, companyId));
  return rows.map((r) => r.id);
}

/**
 * Load the money rows for a company. `range` limits each row set by its own
 * date (invoice date, payment date, bill date, timesheet date); omit it for
 * all time. `projectIds` narrows to some of the company's projects — they
 * must already be known to belong to `companyId`.
 */
export async function loadCompanyMoneyRows(
  companyId: string,
  range?: DateRange,
  opts: { projectIds?: string[] } = {},
): Promise<CompanyMoneyRows> {
  const projectIds = opts.projectIds ?? (await loadCompanyProjectIds(companyId));
  const includeBusinessBills = opts.projectIds === undefined;
  if (projectIds.length === 0 && !includeBusinessBills) {
    return { invoiced: [], collected: [], bills: [], labour: [], billPayments: [] };
  }
  // A placeholder id keeps every `IN (...)` valid when the company has no jobs.
  const ids = projectIds.length > 0 ? projectIds : ["00000000-0000-0000-0000-000000000000"];
  const billPaymentScope: SQL = includeBusinessBills
    ? or(inArray(bills.projectId, ids), and(isNull(bills.projectId), eq(bills.companyId, companyId)))!
    : inArray(bills.projectId, ids);

  const within = (col: any) => (range ? [gte(col, range.from), lte(col, range.to)] : []);
  const billWhere = and(
    inArray(bills.projectId, ids),
    ...(COST_BILL_STATUSES ? [inArray(bills.status, COST_BILL_STATUSES as any)] : []),
    ...within(bills.billDate),
  );

  const [invoiceRows, paymentRows, billRows, billLineRows, labourRows, billPaymentRows] = await Promise.all([
    db
      .select({
        projectId: clientInvoices.projectId,
        invoiceDate: clientInvoices.invoiceDate,
        totalAmount: clientInvoices.totalAmount,
        gstAmount: clientInvoices.gstAmount,
      })
      .from(clientInvoices)
      .where(
        and(
          inArray(clientInvoices.projectId, ids),
          // Issued only: never a draft, never cancelled (void is stored as "cancelled").
          inArray(clientInvoices.status, Array.from(ISSUED_INVOICE_STATUSES)),
          ...within(clientInvoices.invoiceDate),
        ),
      ),
    db
      .select({
        projectId: clientInvoices.projectId,
        amount: clientInvoicePayments.amount,
        paymentDate: clientInvoicePayments.paymentDate,
        invoiceTotal: clientInvoices.totalAmount,
        invoiceGst: clientInvoices.gstAmount,
      })
      .from(clientInvoicePayments)
      .innerJoin(clientInvoices, eq(clientInvoicePayments.invoiceId, clientInvoices.id))
      .where(
        and(
          inArray(clientInvoices.projectId, ids),
          ne(clientInvoices.status, CANCELLED_INVOICE_STATUS),
          eq(clientInvoicePayments.isVoided, false),
          ...within(clientInvoicePayments.paymentDate),
        ),
      ),
    db
      .select({
        id: bills.id,
        projectId: bills.projectId,
        billType: bills.billType,
        taxMode: bills.taxMode,
        billDate: bills.billDate,
        subtotal: bills.subtotal,
        total: bills.total,
      })
      .from(bills)
      .where(billWhere),
    db
      .select({ billId: billLineItems.billId, total: billLineItems.total, tax: billLineItems.tax })
      .from(billLineItems)
      .innerJoin(bills, eq(billLineItems.billId, bills.id))
      .where(billWhere),
    db
      .select({
        projectId: timesheets.projectId,
        date: timesheets.date,
        total: timesheets.total,
        poStatus: timesheets.poStatus,
      })
      .from(timesheets)
      .where(
        and(
          inArray(timesheets.projectId, ids),
          eq(timesheets.status, "approved"),
          ...within(timesheets.date),
        ),
      ),
    db
      .select({
        projectId: bills.projectId,
        billType: bills.billType,
        amount: billPayments.amount,
        paymentDate: billPayments.paymentDate,
        subtotal: bills.subtotal,
        total: bills.total,
      })
      .from(billPayments)
      .innerJoin(bills, eq(billPayments.billId, bills.id))
      .where(
        and(
          billPaymentScope,
          eq(billPayments.isVoided, false),
          ...within(billPayments.paymentDate),
        ),
      ),
  ]);

  const billSign = (t: string | null) => (t === "credit" ? -1 : 1);
  const linesByBill = new Map<string, { total: number | null; tax: string | null }[]>();
  for (const l of billLineRows) {
    const arr = linesByBill.get(l.billId);
    if (arr) arr.push(l);
    else linesByBill.set(l.billId, [l]);
  }

  const labour: MoneyRow[] = [];
  for (const r of labourRows) {
    // Timesheets on a PO are costed through the subbie's bill (same rule as
    // the Budget page), so timesheetLabourCents returns 0 for them.
    const cents = timesheetLabourCents(r);
    if (cents === 0) continue;
    labour.push({ projectId: r.projectId, date: new Date(r.date), exGstCents: cents, incGstCents: cents });
  }

  return {
    invoiced: invoiceRows.map((r) => ({
      projectId: r.projectId,
      date: new Date(r.invoiceDate),
      exGstCents: (r.totalAmount || 0) - (r.gstAmount || 0),
      incGstCents: r.totalAmount || 0,
    })),
    collected: paymentRows.map((r) => ({
      projectId: r.projectId,
      date: new Date(r.paymentDate),
      exGstCents: exGstShareCents(r.amount || 0, r.invoiceTotal || 0, r.invoiceGst || 0),
      incGstCents: r.amount || 0,
    })),
    bills: billRows.map((r) => ({
      projectId: r.projectId,
      date: new Date(r.billDate),
      exGstCents: billCostExGstCents(r, linesByBill.get(r.id) ?? []),
      incGstCents: (r.total || 0) * billSign(r.billType),
    })),
    labour,
    billPayments: billPaymentRows.map((r) => {
      const s = billSign(r.billType);
      return {
        projectId: r.projectId,
        date: new Date(r.paymentDate),
        exGstCents: exGstShareCents(r.amount || 0, r.total || 0, (r.total || 0) - (r.subtotal || 0)) * s,
        incGstCents: (r.amount || 0) * s,
      };
    }),
  };
}
