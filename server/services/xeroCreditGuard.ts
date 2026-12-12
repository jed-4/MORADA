/**
 * Vendor credit identification at the Xero push boundary.
 *
 * `createBill`/`updateBill` hardcode `Type: "ACCPAY"`, so a vendor credit sent
 * down the bill path syncs to Xero as a normal supplier bill with positive
 * amounts — it *increases* payables instead of reducing them. That is what
 * this module originally existed to refuse.
 *
 * Credits now push properly, as `ACCPAYCREDIT` on `/CreditNotes`
 * (`xeroService.createCreditNote`), so the refusal is gone. The test itself
 * stays, because it is what routes the push down the credit-note path — and
 * the trap below is unchanged and still load-bearing.
 *
 * Trap: the test is `=== "credit"`, never `!== "bill"`. `billType: "receipt"`
 * is a worker reimbursement — a genuine payable that must keep pushing as
 * ACCPAY.
 */
export const CREDIT_NOT_SUPPORTED = "CREDIT_NOT_SUPPORTED";

export const CREDIT_NOT_SUPPORTED_MESSAGE =
  "Vendor credits can't sync to Xero yet — record the credit note in Xero directly.";

export function isVendorCredit(billType: string | null | undefined): boolean {
  return billType === "credit";
}

/**
 * Give a Xero credit note the shape the bill reconcile sweep reads.
 *
 * - InvoiceID: a credit note is linked by its CreditNoteID, stored in the
 *   bill's xeroInvoiceId, so the sweep matches on that.
 * - AmountPaid: credit notes have none. Xero settles them by allocation and
 *   reports what is left as RemainingCredit, so the used part is
 *   Total − RemainingCredit. Reading the missing field as 0 would wipe the
 *   paid figure on a credit that has been used. Voided and deleted credits
 *   are left alone — the sweep never takes figures from those.
 */
export function creditNoteAsInvoice(cn: any): any {
  const out: any = { ...cn, InvoiceID: cn.CreditNoteID ?? cn.InvoiceID };
  const status = String(cn.Status || "").toUpperCase();
  const dead = status === "VOIDED" || status === "DELETED";
  if (cn.AmountPaid == null && !dead && typeof cn.RemainingCredit === "number") {
    const used = Math.round(((cn.Total || 0) - cn.RemainingCredit) * 100) / 100;
    out.AmountPaid = Math.max(0, used);
  }
  return out;
}
