// "Show margin / markup line" switched OFF on a variation document.
//
// The document-level markup normally prints as its own row above the Subtotal.
// With the line off, the client must see neither the row nor any sign there is
// one: every price is raised by its own share of the markup, and the rows still
// add up to the SAME Subtotal, GST and Total, to the cent.
//
// This runs on the server (portal, signed-in client, phone) before anything is
// sent, and in the builder's own preview and PDF, so all of them agree.

import { type Cents, gstSplit } from "./money";

export interface RolledVariation {
  variation: any;
  items: any[];
  bills: any[];
  labourExCents: Cents;
  /** The labour row inc GST, exact. Undefined when nothing was rolled. */
  labourIncCents?: Cents;
}

interface Row {
  ex: number;
  inc: number;
  marked: boolean;
  write: (ex: number, inc: number) => void;
}

const incOf = (ex: number, taxable: boolean) => (taxable ? ex + Math.round(ex * 0.1) : ex);

/** A bill's ex-GST cents, by the same rule as computeVariationTotals. */
function billEx(bill: any, total: number): number {
  const parts =
    typeof bill.subtotal === "number" && typeof bill.tax === "number" && bill.subtotal + bill.tax === total;
  return parts ? bill.subtotal : gstSplit(total).exGst;
}

/**
 * Spread the variation's banked markup over the rows it was charged on.
 *
 * Takes the builder's FULL rows (hidden lines included). Returns copies; the
 * inputs are never changed. With no markup it returns them as they are, so
 * running it twice is harmless.
 */
export function rollVariationMarkup(input: {
  variation: any;
  items: any[];
  bills?: any[];
  labourExCents?: Cents;
}): RolledVariation {
  const { variation, items, bills = [], labourExCents = 0 } = input;
  const markup = Math.round(variation?.globalMarkupAmount ?? 0);
  if (markup === 0) return { variation, items, bills, labourExCents };

  const factor = 1 + (variation.globalMarkupPercent ?? 0) / 100;
  const outItems = items.map((i) => ({ ...i }));
  const outBills = bills.map((b) => ({ ...b }));
  let labourEx = labourExCents;
  let labourInc = incOf(labourExCents, true);

  const rows: Row[] = [];
  for (const item of outItems) {
    const ex =
      typeof item.totalPrice === "number"
        ? Math.round(item.totalPrice)
        : Math.round((item.quantity ?? 1) * (item.unitPrice ?? 0));
    rows.push({
      ex,
      inc: incOf(ex, item.taxable !== false),
      marked: item.itemType !== "allowance" || item.applyGlobalMarkup === true,
      write: (newEx, newInc) => {
        const qty = Number(item.quantity ?? 1);
        item.totalPrice = newEx;
        item.totalIncCents = newInc;
        item.unitPrice = qty > 0 ? Math.round(newEx / qty) : newEx;
      },
    });
  }
  for (const bill of outBills) {
    const total = Math.round(bill.total ?? bill.totalAmount ?? 0);
    rows.push({
      ex: billEx(bill, total),
      inc: total,
      marked: true,
      write: (newEx, newInc) => {
        bill.subtotal = newEx;
        bill.tax = newInc - newEx;
        bill.total = newInc;
        if (bill.totalAmount !== undefined) bill.totalAmount = newInc;
      },
    });
  }
  if (labourExCents !== 0) {
    rows.push({
      ex: labourEx,
      inc: labourInc,
      marked: true,
      write: (ex, inc) => {
        labourEx = ex;
        labourInc = inc;
      },
    });
  }

  const next = rows.map((r) =>
    r.marked ? { ex: Math.round(r.ex * factor), inc: Math.round(r.inc * factor) } : { ex: r.ex, inc: r.inc },
  );

  // Rounding each row leaves a cent or two over. The biggest marked-up row
  // takes it, where it shows least, so the page adds up exactly.
  let biggest = -1;
  rows.forEach((r, i) => {
    if (r.marked && (biggest < 0 || Math.abs(r.ex) > Math.abs(rows[biggest].ex))) biggest = i;
  });
  if (biggest >= 0) {
    next[biggest].ex += (variation.subtotal ?? 0) - next.reduce((s, r) => s + r.ex, 0);
    next[biggest].inc += (variation.totalAmount ?? 0) - next.reduce((s, r) => s + r.inc, 0);
  }
  rows.forEach((r, i) => {
    if (r.marked) r.write(next[i].ex, next[i].inc);
  });

  return {
    variation: { ...variation, globalMarkupAmount: 0, globalMarkupPercent: null },
    items: outItems,
    bills: outBills,
    labourExCents: labourEx,
    labourIncCents: labourInc,
  };
}
