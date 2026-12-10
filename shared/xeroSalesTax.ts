/**
 * Xero sales tax rates for client-invoice lines (ACCREC).
 *
 * Why this exists: a GST-free line used to be pushed as TaxType "NONE". Many
 * AU Xero organisations have no "NONE" rate — theirs is "GST Free Income"
 * (EXEMPTOUTPUT) or "BAS Excluded" (BASEXCLUDED) — so the push failed with
 * `Tax rate "NONE" is not configured on this Xero organisation`. Bills hit the
 * same wall and were fixed in #249; this is the sales-side equivalent.
 *
 * Shared so the invoice screen and the push routes pick the same rate.
 */

/** Only these sales rates carry 10% GST; every other rate is 0%. */
export const GST_BEARING_SALES_TAX_TYPES: ReadonlySet<string> = new Set(["OUTPUT", "OUTPUT2"]);

/** GST-free sales rates, most preferred first. "NONE" is last: many orgs lack it. */
export const GST_FREE_SALES_TAX_CANDIDATES = ["EXEMPTOUTPUT", "BASEXCLUDED", "NONE"] as const;

/** Used when the org's rate list is unknown (Xero unreachable). */
export const FALLBACK_SALES_TAX_RATES: Array<{ taxType: string; name: string }> = [
  { taxType: "OUTPUT", name: "GST on Income" },
  { taxType: "EXEMPTOUTPUT", name: "GST Free Income" },
];

const toSet = (available?: Iterable<string> | null): Set<string> | null => {
  if (!available) return null;
  const s = new Set(available);
  return s.size > 0 ? s : null;
};

/** The org's GST-free sales rate. Unknown list → EXEMPTOUTPUT (every AU org has it). */
export function pickGstFreeSalesTaxType(available?: Iterable<string> | null): string {
  const set = toSet(available);
  if (!set) return "EXEMPTOUTPUT";
  return GST_FREE_SALES_TAX_CANDIDATES.find((c) => set.has(c)) ?? "EXEMPTOUTPUT";
}

/**
 * The TaxType a line should be pushed under. A line's own rate wins when the
 * org has it. Otherwise the line's GST flag decides: GST → OUTPUT, no GST →
 * the org's GST-free rate. That keeps the rate consistent with the GST cents
 * already stored on the line, so Xero's total still matches Morada's.
 */
export function resolveSalesLineTaxType(
  line: { taxType?: string | null; taxable: boolean },
  available?: Iterable<string> | null,
): string {
  const set = toSet(available);
  const own = line.taxType || null;
  if (own && (!set || set.has(own)) && GST_BEARING_SALES_TAX_TYPES.has(own) === line.taxable) return own;
  return line.taxable ? "OUTPUT" : pickGstFreeSalesTaxType(set);
}

/**
 * A line nobody filled in: custom, $0 and no name or description (the screen
 * labels those "Custom Item"). It adds nothing to the invoice, so it is never
 * sent to Xero.
 */
export function isBlankZeroLine(line: {
  source: string;
  description?: string | null;
  label?: string | null;
  amountExCents: number;
  amountIncCents: number;
}): boolean {
  if (line.source !== "custom") return false;
  if (line.amountExCents !== 0 || line.amountIncCents !== 0) return false;
  const blank = (s?: string | null) => !s || !s.trim() || s.trim() === "Custom Item";
  return blank(line.description) && blank(line.label);
}
