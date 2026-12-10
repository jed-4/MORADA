// PO numbers as suppliers write them. Pure, so it can be tested without a database.

/**
 * PO number patterns BuildPro generates today. Covers any PO type:
 *   PO-2025-001    main / supplier PO
 *   SP-2612-001    site PO (SP-YYMM-SEQ)
 *   SO-2025-001    subcontractor / sub-order
 *   LP-2025-001    labour PO
 *
 * Suppliers rarely copy a PO number the way we print it: "SP2612001",
 * "sp 2612 001", "SP-2612-1", "PO# 2026/111". So matching is by KEY, not by
 * text: the prefix letters, the four-digit block and the sequence without its
 * leading zeros ("SP26121" for all of the above). A key is only ever looked up
 * against real POs, so a stray match in an address finds nothing.
 */
export const PO_NUMBER_RE = /\b(SPO|SP|PO|SO|LP)[\s#:._\/-]*(\d{4})[\s._\/-]*(\d{1,5})(?!\d)/gi;
const PO_KEY_PARTS_RE = /^(SPO|SP|PO|SO|LP)(\d{4})0*(\d+)$/;

/** The matching key for a PO number as stored or as written, or null when it isn't one of ours. */
export function poNumberKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = value.toUpperCase().replace(/[^A-Z0-9]/g, "").match(PO_KEY_PARTS_RE);
  return m ? `${m[1]}${m[2]}${m[3]}` : null;
}


/** Keys of every PO number written in the text (see poNumberKey). */
export function extractPONumbers(text: string): string[] {
  if (!text) return [];
  const keys = new Set<string>();
  for (const m of Array.from(text.matchAll(PO_NUMBER_RE))) {
    const key = poNumberKey(`${m[1]}${m[2]}${m[3]}`);
    if (key) keys.add(key);
  }
  return Array.from(keys);
}
