// What a phone receipt (POST /api/bills, billType "receipt", no lines) needs
// filled in so it behaves like any other bill. The phone sends a header only:
// total / subtotal / tax, notes, costCodeId and a supplier. Before this:
//  - the bill page showed Total $0.00 (its header is computed from lines);
//  - the cost code was dropped (bills have no header cost code; lines do);
//  - it could not be approved (approval needs a due date).
// Pure, so it is tested without a database.

export interface ReceiptHeaderInput {
  billType?: string | null;
  billDate?: string | Date | null;
  dueDate?: string | Date | null;
  total?: number | null; // cents inc GST
  tax?: number | null; // cents
  notes?: string | null;
  costCodeId?: string | null;
  lineCount: number;
}

export interface ReceiptLine {
  lineType: "custom";
  description: string;
  costCodeId: string | null;
  quantity: number;
  unitPrice: number;
  total: number;
  tax: "GST on expenses" | "No GST";
  order: number;
}

export function isBareReceipt(input: ReceiptHeaderInput): boolean {
  return input.billType === "receipt" && input.lineCount === 0;
}

/** A receipt is paid at the counter, so it is due the day it's dated. */
export function receiptDueDate(input: ReceiptHeaderInput): string | Date | null {
  if (input.billType !== "receipt") return input.dueDate ?? null;
  return input.dueDate ?? input.billDate ?? null;
}

/**
 * The one line a bare receipt gets: what was bought, against the cost code the
 * crew picked, for the amount they entered. The amount is inc GST, so the bill
 * must be taxMode "inclusive" for the totals to come back the same.
 */
export function receiptLine(input: ReceiptHeaderInput): ReceiptLine | null {
  if (!isBareReceipt(input)) return null;
  const total = Math.round(Number(input.total ?? 0));
  if (!Number.isFinite(total) || total <= 0) return null;
  const description = (input.notes ?? "").trim() || "Receipt";
  return {
    lineType: "custom",
    description: description.length > 500 ? `${description.slice(0, 497)}...` : description,
    costCodeId: input.costCodeId || null,
    quantity: 1,
    unitPrice: total,
    total,
    // The phone always splits GST out of the amount; a receipt sent with no
    // tax at all is GST-free.
    tax: (input.tax ?? 0) > 0 ? "GST on expenses" : "No GST",
    order: 0,
  };
}

/** Name → key for matching a typed supplier to a contact: case and spacing ignored. */
export function supplierNameKey(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}
