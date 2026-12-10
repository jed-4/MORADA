// A receipt the worker paid for themselves ("Paid by me" on the phone) is a
// normal bill: it is approved and paid like any other, in Xero or with Record
// Payment. Paying the bill IS paying the worker back. These two rules are the
// only place that decides it, so the list chip, the bill page and the
// Reimbursements tab can never disagree.

export interface ReimbursableBillLike {
  paidByEmployee?: boolean | null;
  status?: string | null;
  reimbursementStatus?: string | null;
}

/** Still owed to the person who paid: the red "Reimburse" chip. */
export function reimbursementOwed(bill: ReimbursableBillLike): boolean {
  if (!bill.paidByEmployee) return false;
  // reimbursementStatus "paid" also covers claims settled the old way (the
  // Reimbursements tab's Mark paid), whose bill was never itself paid.
  return bill.status !== "paid" && bill.reimbursementStatus !== "paid";
}

/** Paid back: the bill page says "Reimbursed to …". */
export function reimbursementSettled(bill: ReimbursableBillLike): boolean {
  return !!bill.paidByEmployee && !reimbursementOwed(bill);
}
