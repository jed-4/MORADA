/**
 * Paste from Excel / Google Sheets into the estimate grid (revamp §3.3).
 *
 * A spreadsheet copies a block as TSV: rows on newlines, cells on tabs, and
 * any cell holding a tab, newline or quote wrapped in double quotes. A block
 * becomes one line per row, read in a fixed column order:
 *
 *   name · qty · unit · rate · markup (optional)
 *
 * Pure, so it can be tested without the grid.
 */

export interface PastedLine {
  name: string;
  /** Blank in the sheet → 1: a typed line is one of something. */
  quantity: number;
  /** As written; the caller matches it against the estimate's units. */
  unit: string;
  /** Ex GST, dollars (estimate_items price fields are dollars). */
  rate: number;
  /** Percent (20 = 20%), or null when the column is blank or missing. */
  markupPercent: number | null;
}

export interface PasteParse {
  lines: PastedLine[];
  /** The first row read as column titles and was left out. */
  skippedHeader: boolean;
  /** Rows beyond the cap that were dropped. */
  truncated: number;
}

/** A paste larger than this is almost certainly the wrong clipboard. */
export const MAX_PASTE_ROWS = 200;

/** Split TSV text into rows of cells, honouring spreadsheet quoting. */
export function parseTsv(text: string): string[][] {
  const src = text.replace(/\r\n?/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  let quoted = false;
  let cellStart = true;
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cellStart) { quoted = true; cellStart = false; i++; continue; }
    if (ch === "\t") { row.push(cell); cell = ""; cellStart = true; i++; continue; }
    if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; cellStart = true; i++; continue; }
    cell += ch; cellStart = false; i++;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  // A copied block ends with a newline; a trailing blank row is not a line.
  while (rows.length && rows[rows.length - 1].every((c) => c.trim() === "")) rows.pop();
  return rows;
}

/**
 * A number as a spreadsheet shows it: "$1,234.50", "(12.00)", "20%", "1 200".
 * null when the cell is blank or not a number.
 */
export function parseSheetNumber(raw: string | undefined): number | null {
  if (raw == null) return null;
  let s = raw.trim();
  if (s === "" || s === "-" || s === "–") return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/[$\s,%]/g, "").replace(/^A\$|^AUD/i, "");
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); }
  if (!/^\d*\.?\d+$|^\d+\.$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/**
 * Is this clipboard a block of lines, rather than one value for one cell?
 * One cell (no tab, no newline) is a value: the caller pastes it into the cell.
 */
export function isLineBlock(text: string): boolean {
  const rows = parseTsv(text);
  return rows.length > 1 || (rows.length === 1 && rows[0].length > 1);
}

export function parsePastedLines(text: string): PasteParse {
  const rows = parseTsv(text);
  let skippedHeader = false;
  // Titles row: nothing after the name reads as a number, but something is there.
  if (rows.length > 1) {
    const rest = rows[0].slice(1, 5);
    const anyText = rest.some((c) => c.trim() !== "");
    const anyNumber = rest.some((c) => parseSheetNumber(c) !== null);
    if (anyText && !anyNumber) { rows.shift(); skippedHeader = true; }
  }
  const lines: PastedLine[] = [];
  for (const r of rows) {
    const [name = "", qty, unit = "", rate, markup] = r;
    if (r.every((c) => c.trim() === "")) continue;
    lines.push({
      name: name.trim().replace(/\s*\n\s*/g, " "),
      quantity: parseSheetNumber(qty) ?? 1,
      unit: unit.trim(),
      rate: Math.round((parseSheetNumber(rate) ?? 0) * 100) / 100,
      markupPercent: parseSheetNumber(markup),
    });
  }
  const truncated = Math.max(0, lines.length - MAX_PASTE_ROWS);
  return { lines: lines.slice(0, MAX_PASTE_ROWS), skippedHeader, truncated };
}

const UNIT_ALIASES: Record<string, string> = {
  m2: "m²", sqm: "m²", "sq m": "m²", "m^2": "m²",
  m3: "m³", cum: "m³", "m^3": "m³",
  ea: "each", no: "each", nr: "each",
  lm: "lm", "lin m": "lm",
  hr: "hour", hrs: "hours", hour: "hour",
};

/**
 * The estimate's own spelling of a typed unit ("M2" → "m²" when the estimate
 * lists m²). A unit the estimate doesn't list is kept as typed.
 */
export function matchUnit(raw: string, allowed: string[]): string {
  const typed = raw.trim();
  if (!typed) return "";
  const fold = (s: string) => s.trim().toLowerCase().replace(/²/g, "2").replace(/³/g, "3");
  const exact = allowed.find((u) => fold(u) === fold(typed));
  if (exact) return exact;
  const alias = UNIT_ALIASES[typed.toLowerCase()];
  if (alias) {
    const viaAlias = allowed.find((u) => fold(u) === fold(alias));
    if (viaAlias) return viaAlias;
    // "hour" ↔ "hours", "each" ↔ "Each"
    const loose = allowed.find((u) => fold(u).replace(/s$/, "") === fold(alias).replace(/s$/, ""));
    if (loose) return loose;
  }
  return typed;
}
