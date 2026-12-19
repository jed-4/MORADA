/**
 * Proposal numbers: `PR26-027` (two-digit year, a number padded to three).
 *
 * Numbers issued before this were `PROP-2026-0026`. They are never rewritten —
 * they are printed on documents clients hold — but they share one sequence
 * with the new ones, so the number after PROP-2026-0026 is PR26-027.
 * Both forms are read here and nowhere else.
 */
export interface ParsedProposalNumber {
  year: number;
  seq: number;
}

const CURRENT = /^PR(\d{2})-(\d{1,9})$/;
const LEGACY = /^PROP-(\d{4})-(\d{1,9})$/;

/** Year and sequence of either form, or null for anything else (a typed-in number). */
export function parseProposalNumber(value: string | null | undefined): ParsedProposalNumber | null {
  const v = (value ?? "").trim().toUpperCase();
  const current = CURRENT.exec(v);
  if (current) return { year: 2000 + Number(current[1]), seq: Number(current[2]) };
  const legacy = LEGACY.exec(v);
  return legacy ? { year: Number(legacy[1]), seq: Number(legacy[2]) } : null;
}

/** 2026, 27 → "PR26-027". Past 999 it simply grows: "PR26-1000". */
export function formatProposalNumber(year: number, seq: number): string {
  return `PR${String(year % 100).padStart(2, "0")}-${String(seq).padStart(3, "0")}`;
}

/** The number after the highest one already used that year, in either form. */
export function nextProposalNumber(existing: Array<string | null | undefined>, year: number): string {
  let max = 0;
  for (const n of existing) {
    const p = parseProposalNumber(n);
    if (p && p.year === year && p.seq > max) max = p.seq;
  }
  return formatProposalNumber(year, max + 1);
}

/**
 * What to sort a proposal number by: year then sequence, whichever form it is
 * in, so PROP-2026-0026 sits directly before PR26-027. Anything else sorts
 * after them, as written.
 */
export function proposalNumberSortKey(value: string | null | undefined): string {
  const p = parseProposalNumber(value);
  return p ? `${p.year}-${String(p.seq).padStart(9, "0")}` : value ?? "";
}
