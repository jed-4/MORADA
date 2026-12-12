// Supplier payment terms → bill due date.
//
// Terms can arrive as an enum key ("net_30", "on_receipt", "end_of_next_month")
// or free text ("Net 30", "COD", "EOM", "Net 60", "45"). This parser handles
// both, plus arbitrary "Net N", so it degrades gracefully as data varies.

import { addDays, addMonths, daysInMonth, makeKey, monthEnd, parseKey, type DateKey } from "./cashflow/dates";

// Canonical picker options for supplier payment terms. Values are the enum
// keys parsePaymentTerms understands. (Three page-local copies of this literal
// predate it — EditContactDialog, Trades, Suppliers — and should migrate here.)
export const PAYMENT_TERMS_OPTIONS = [
  { value: "on_receipt", label: "On Receipt" },
  { value: "net_7", label: "Net 7" },
  { value: "net_14", label: "Net 14" },
  { value: "net_30", label: "Net 30" },
  { value: "eom", label: "End of Month" },
  { value: "end_of_next_month", label: "End of Next Month" },
] as const;

export type ParsedTerms =
  | { kind: "days"; days: number }
  | { kind: "eom" } // end of the bill's month
  | { kind: "eonm" } // end of the month after the bill's month
  | { kind: "dom"; day: number } // day N of the bill's month
  | { kind: "donm"; day: number } // day N of the month after
  | { kind: "unknown" };

export function parsePaymentTerms(terms: string | null | undefined): ParsedTerms {
  if (!terms) return { kind: "unknown" };
  const t = terms.trim().toLowerCase().replace(/[\s_-]+/g, " ");

  if (["on receipt", "due on receipt", "cod", "net 0", "0"].includes(t)) return { kind: "days", days: 0 };
  if (["eonm", "end of next month"].includes(t)) return { kind: "eonm" };
  if (["eom", "end of month"].includes(t)) return { kind: "eom" };

  // "day_20_of_next_month" / "day 20 of month" — what a Settings → Payment
  // Terms option of type "of next / current month" becomes (termsFromOption).
  const dom = t.match(/^day (\d{1,2}) of (next )?month$/);
  if (dom) {
    const day = Math.min(31, Math.max(1, parseInt(dom[1], 10)));
    return dom[2] ? { kind: "donm", day } : { kind: "dom", day };
  }

  const net = t.match(/^net\s*(\d{1,3})$/);
  if (net) return { kind: "days", days: parseInt(net[1], 10) };

  const plain = t.match(/^(\d{1,3})$/);
  if (plain) return { kind: "days", days: parseInt(plain[1], 10) };

  return { kind: "unknown" };
}

// Compute the due date from a bill date + terms. Pure local-date math (no
// timezone surprises). Returns null when terms are unrecognised.
export function computeDueDate(billDate: Date, terms: string | null | undefined): Date | null {
  const parsed = parsePaymentTerms(terms);
  const y = billDate.getFullYear();
  const m = billDate.getMonth();
  const d = billDate.getDate();
  switch (parsed.kind) {
    case "days":
      return new Date(y, m, d + parsed.days);
    case "eom":
      return new Date(y, m + 1, 0); // day 0 of next month = last day of this month
    case "eonm":
      return new Date(y, m + 2, 0);
    case "dom": {
      const last = new Date(y, m + 1, 0).getDate();
      return new Date(y, m, Math.max(d, Math.min(parsed.day, last)));
    }
    case "donm": {
      const last = new Date(y, m + 2, 0).getDate();
      return new Date(y, m + 1, Math.min(parsed.day, last));
    }
    default:
      return null;
  }
}

/**
 * The due DAY for an invoice dated `invoiceKey` (YYYY-MM-DD) on these terms —
 * date-key math, so it reads the same on the server (UTC) and in the browser
 * (Sydney). Null when the terms are unrecognised (custom due date).
 */
export function dueKeyFromTerms(invoiceKey: DateKey, terms: string | null | undefined): DateKey | null {
  const parsed = parsePaymentTerms(terms);
  const { year, month, day } = parseKey(invoiceKey);
  switch (parsed.kind) {
    case "days":
      return addDays(invoiceKey, parsed.days);
    case "eom":
      return monthEnd(invoiceKey);
    case "eonm":
      return monthEnd(addMonths(makeKey(year, month, 1), 1));
    case "dom":
      // Day N of this month, never before the invoice itself.
      return makeKey(year, month, Math.max(day, Math.min(parsed.day, daysInMonth(year, month))));
    case "donm":
      return addMonths(makeKey(year, month, 1), 1, parsed.day);
    default:
      return null;
  }
}

/** A Settings → Payment Terms option as a terms string parsePaymentTerms reads. */
export function termsFromOption(opt: { dueValue: number; dueType: string }): string {
  const n = Math.max(0, Math.round(Number(opt.dueValue) || 0));
  if (opt.dueType === "of_current_month") return n >= 28 ? "eom" : `day_${n}_of_month`;
  if (opt.dueType === "of_next_month") return n >= 28 ? "end_of_next_month" : `day_${n}_of_next_month`;
  return n === 0 ? "on_receipt" : `net_${n}`;
}

// Human label for where a due date came from, e.g. "Net 30" / "End of month".
export function describePaymentTerms(terms: string | null | undefined): string | null {
  const parsed = parsePaymentTerms(terms);
  switch (parsed.kind) {
    case "days":
      return parsed.days === 0 ? "On receipt" : `Net ${parsed.days}`;
    case "eom":
      return "End of month";
    case "eonm":
      return "End of next month";
    case "dom":
      return `Day ${parsed.day} of the month`;
    case "donm":
      return `Day ${parsed.day} of next month`;
    default:
      return null;
  }
}
