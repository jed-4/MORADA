// Loads the company-dashboard money rows defined in shared/businessMoney.ts.
//
// Every query is scoped to the company's projects IN SQL — the endpoints this
// replaces read every tenant's invoices and bills and filtered in JS.
import { and, eq, gte, inArray, isNull, lte, ne } from "drizzle-orm";
import { db } from "../db";
import {
  projects,
  clientInvoices,
  clientInvoicePayments,
  bills,
  billPayments,
  timesheets,
} from "@shared/schema";
import { ISSUED_INVOICE_STATUSES, CANCELLED_INVOICE_STATUS } from "@shared/invoiceMetrics";
import { timesheetTotalExGstCents } from "@shared/money";
import { APPROVED_BILL_STATUSES, exGstShareCents, type MoneyRow } from "@shared/businessMoney";

export interface DateRange {
  from: Date;
  to: Date;
}

export interface CompanyMoneyRows {
  /** Invoices issued to the client, by invoice date. */
  invoiced: MoneyRow[];
  /** Client payments received, by payment date. */
  collected: MoneyRow[];
  /** Approved bills (credits negative), by bill date. */
  bills: MoneyRow[];
  /** Approved employee labour, by timesheet date. No GST, so ex == inc. */
  labour: MoneyRow[];
  /** Bill payments made, by payment date. */
  billPayments: MoneyRow[];
}

export async function loadCompanyProjectIds(companyId: string): Promise<string[]> {
  const rows = await db.select({ id: projects.id }).from(projects).where(eq(projects.companyId, companyId));
  return rows.map((r) => r.id);
}

/**
 * Load the money rows for a company. `range` limits each row set by its own
 * date (invoice date, payment date, bill date, timesheet date); omit it for
 * all time.
 */
export async function loadCompanyMoneyRows(
  companyId: string,
  range?: DateRange,
  opts: { projectIds?: string[] } = {},
): Promise<CompanyMoneyRows> {
  const projectIds = opts.projectIds ?? (await loadCompanyProjectIds(companyId));
  if (projectIds.length === 0) {
    return { invoiced: [], collected: [], bills: [], labour: [], billPayments: [] };
  }

  const within = (col: any) => (range ? [gte(col, range.from), lte(col, range.to)] : []);

  const [invoiceRows, paymentRows, billRows, labourRows, billPaymentRows] = await Promise.all([
    db
      .select({
        projectId: clientInvoices.projectId,
        status: clientInvoices.status,
        invoiceDate: clientInvoices.invoiceDate,
        totalAmount: clientInvoices.totalAmount,
        gstAmount: clientInvoices.gstAmount,
      })
      .from(clientInvoices)
      .where(
        and(
          inArray(clientInvoices.projectId, projectIds),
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
          inArray(clientInvoices.projectId, projectIds),
          ne(clientInvoices.status, CANCELLED_INVOICE_STATUS),
          eq(clientInvoicePayments.isVoided, false),
          ...within(clientInvoicePayments.paymentDate),
        ),
      ),
    db
      .select({
        projectId: bills.projectId,
        billType: bills.billType,
        billDate: bills.billDate,
        subtotal: bills.subtotal,
        total: bills.total,
      })
      .from(bills)
      .where(
        and(
          inArray(bills.projectId, projectIds),
          inArray(bills.status, [...APPROVED_BILL_STATUSES]),
          ...within(bills.billDate),
        ),
      ),
    db
      .select({ projectId: timesheets.projectId, date: timesheets.date, total: timesheets.total })
      .from(timesheets)
      .where(
        and(
          inArray(timesheets.projectId, projectIds),
          eq(timesheets.status, "approved"),
          // A subcontractor timesheet on a PO is billed — its cost arrives as a
          // bill, so counting the timesheet too would double it (same rule as
          // cashflowService).
          isNull(timesheets.poStatus),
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
          inArray(bills.projectId, projectIds),
          eq(billPayments.isVoided, false),
          ...within(billPayments.paymentDate),
        ),
      ),
  ]);

  const billSign = (t: string | null) => (t === "credit" ? -1 : 1);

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
    bills: billRows.map((r) => {
      const s = billSign(r.billType);
      return {
        projectId: r.projectId,
        date: new Date(r.billDate),
        exGstCents: (r.subtotal || 0) * s,
        incGstCents: (r.total || 0) * s,
      };
    }),
    labour: labourRows.map((r) => {
      const cents = timesheetTotalExGstCents(r);
      return { projectId: r.projectId, date: new Date(r.date), exGstCents: cents, incGstCents: cents };
    }),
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
