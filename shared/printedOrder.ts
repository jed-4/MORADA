/**
 * The order a stored proposal PDF lists its allowances in.
 *
 * A sent PDF is the client's copy and never changes; how the app orders an
 * estimate's lines has. The order a document went out in is recorded nowhere
 * but in the document, so the Client tab reads it back from there.
 *
 * Pure: it takes the PDF's text runs in printing order (pdf.js gives them that
 * way) and returns the rows re-ordered. It never adds, drops or re-prices one.
 */

export interface PrintedRow {
  name: string;
  kind?: string | null;
  quantity?: number | null;
  amountCents?: number | null;
  unitIncCents?: number | null;
  unitExCents?: number | null;
}

/** No spaces or punctuation: wrapping, hyphenation and ligature gaps fall away. */
const key = (s: string | null | undefined) =>
  String(s ?? "").replace(/<[^>]*>/g, " ").normalize("NFKC").toLowerCase().replace(/[\s!-/:-@[-`{-~\u00a0-\u00bf\u2000-\u206f]/g, "");

const START = "item(?:qty|unit|amount)";
const END = "totalallowances";

/**
 * `rows` in the order the document prints them, or null when the document has
 * no allowance schedule that can be read (the caller keeps its own order).
 *
 * A row the document does not have — added to the estimate since — stays after
 * the row it follows now.
 */
export function rowsInPrintedOrder<R extends PrintedRow>(rows: R[], runs: string[]): R[] | null {
  if (rows.length === 0) return null;
  let text = "";
  const starts: number[] = [];
  for (const run of runs) {
    const k = key(run);
    if (!k) continue;
    starts.push(text.length);
    text += k;
  }
  // The schedule runs from its column headings to its total.
  const end = text.lastIndexOf(END);
  if (end < 0) return null;
  let from = -1;
  const heading = new RegExp(START, "g");
  for (let m = heading.exec(text); m && m.index < end; m = heading.exec(text)) from = m.index + 4;
  if (from < 0) return null;

  const left = new Set(rows.map((_, i) => i));
  const keys = rows.map((r) => key(r.name || "Untitled"));
  const figures = rows.map((r) =>
    [r.unitExCents, r.unitIncCents, r.amountCents].filter((c): c is number => typeof c === "number").map((c) => key((c / 100).toFixed(2))),
  );
  const printed: number[] = [];
  let at = from;
  for (const start of starts) {
    if (start < at || start >= end) continue;
    // The longest name that fits: "Tapware ensuite" over "Tapware".
    let best = -1;
    let bestFit = -1;
    for (const i of Array.from(left)) {
      const name = keys[i];
      if (!name || !text.startsWith(name, start)) continue;
      const after = text.slice(start + name.length, start + name.length + 80);
      // What follows a name is its type or a figure. Anything else is a note
      // that happens to open with the same words.
      const kind = key(rows[i].kind);
      if (!(kind && after.startsWith(kind)) && !/^\d/.test(after)) continue;
      // Two lines can share a name; whose figure comes first tells them apart.
      const near = figures[i].map((f) => after.indexOf(f)).filter((n) => n >= 0);
      const fit = name.length * 100 + (near.length ? 100 - Math.min(...near) : 0);
      if (fit > bestFit) { best = i; bestFit = fit; }
    }
    if (best < 0) continue;
    printed.push(best);
    left.delete(best);
    at = start + keys[best].length;
  }
  // Too little recognised to call it this document's order.
  if (printed.length * 2 < rows.length) return null;

  const out = [...printed];
  for (let i = 0; i < rows.length; i++) {
    if (!left.has(i)) continue;
    const before = i > 0 ? out.indexOf(i - 1) : -1;
    out.splice(before + 1, 0, i);
  }
  return out.map((i) => rows[i]);
}
