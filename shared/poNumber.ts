// PO numbers as suppliers write them. Pure, so it can be tested without a database.

/**
 * PO numbers issued before the standard format. Covers any PO type:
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

/**
 * The standard format: 6702-PO-001, 6702-SPO-001, 6702-SUB-001. The type code
 * can be changed in Settings, so any letters are read here. That picks up dates
 * and other numbers too, which is harmless: they match no PO.
 */
const JOB_NUMBER_RE = /\b([A-Z]{0,4}\d{2,8}[A-Z]?)[\s._\/-]*([A-Z]{1,8})[\s#:._\/-]*(\d{1,6})(?![A-Z0-9])/gi;
const JOB_KEY_PARTS_RE = /^([A-Z]{0,4}\d{2,8}[A-Z]{1,9})0*(\d+)$/;

/** The matching key for a PO number as stored or as written, or null when it isn't one of ours. */
export function poNumberKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const flat = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = flat.match(PO_KEY_PARTS_RE);
  if (m) return `${m[1]}${m[2]}${m[3]}`;
  const job = flat.match(JOB_KEY_PARTS_RE);
  return job ? `${job[1]}${job[2]}` : null;
}


/** Keys of every PO number written in the text (see poNumberKey). */
export function extractPONumbers(text: string): string[] {
  if (!text) return [];
  const keys = new Set<string>();
  for (const m of Array.from(text.matchAll(PO_NUMBER_RE))) {
    const key = poNumberKey(`${m[1]}${m[2]}${m[3]}`);
    if (key) keys.add(key);
  }
  for (const m of Array.from(text.matchAll(JOB_NUMBER_RE))) {
    const key = poNumberKey(`${m[1]}${m[2]}${m[3]}`);
    if (key) keys.add(key);
  }
  return Array.from(keys);
}

/** Which of the three runs of numbers a PO belongs to. */
export type POKind = "po" | "site" | "sub";
export const PO_KIND_LABELS: Record<POKind, string> = { po: "PO", site: "Site PO", sub: "Sub PO" };
export function poKind(po: { poType?: string | null; isSubPo?: boolean | null }): POKind {
  return po.poType === "site" ? "site" : po.isSubPo ? "sub" : "po";
}
