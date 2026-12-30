/**
 * What a document's PDF is called: "22-Boanyo-VAR-014.pdf".
 *
 * Project first, then the document's own number, once. The number usually says
 * what it is already ("VAR-014"), so the type is only added when it doesn't.
 */

// "Point" and "Hill" are left out: they are as often part of the street's name.
const STREET_TYPES = new Set((
  "st street rd road ave av avenue dr drive drv ct court cres crescent pl place pde parade ln lane tce terrace " +
  "way hwy highway cct circuit bvd blvd boulevard cl close gr grove esp esplanade sq square"
).split(" "));

// Built from strings: the project's compile target rejects /u on a literal.
const NOT_NAME = new RegExp("[^\\p{L}\\p{N}.]+", "gu");
const LETTER = new RegExp("\\p{L}", "u");
const DIGIT_LETTER = new RegExp("\\d\\p{L}", "u");

/** Letters, numbers, dots and hyphens only, which every operating system can save. */
const clean = (s: string | null | undefined) =>
  (s ?? "").normalize("NFKD").replace(/[\u0300-\u036f'’]/g, "").replace(NOT_NAME, "-").replace(/^[-.]+|[-.]+$/g, "");

/** "22 Boanyo Avenue, Kiama" → "22-Boanyo". A name that isn't an address is kept whole. */
export function projectShortName(name: string | null | undefined): string {
  let words = clean(name).split("-").filter(Boolean);
  if (/^\d/.test(words[0] ?? "")) {
    const street = words.findIndex((w, i) => i >= 2 && STREET_TYPES.has(w.toLowerCase().replace(/\.$/, "")));
    if (street > 0 && words[street - 1].toLowerCase() !== "the") words = words.slice(0, street);
  }
  let out = "";
  for (const w of words) {
    if (out && out.length + w.length > 40) break;
    out += (out ? "-" : "") + w;
  }
  return out.slice(0, 60);
}

export function documentFileName({ project, number, type }: {
  project?: string | null;
  number?: string | null;
  /** Used when the number has no letters of its own: "PO" makes 0042 into PO-0042. */
  type: string;
}): string {
  const short = projectShortName(project);
  let ref = clean(number?.replace(/\s+/g, ""));
  if (!ref) ref = type;
  else if (!LETTER.test(ref)) ref = `${type}-${ref}`;
  // Older numbers start with the project ("30G-RFQ-007"); the project is already in front.
  const [lead, ...rest] = ref.split("-");
  const flat = short.replace(/-/g, "").toLowerCase();
  if (DIGIT_LETTER.test(lead) && LETTER.test(rest.join("")) && flat.startsWith(lead.toLowerCase())) ref = rest.join("-");
  return `${[short, ref].filter(Boolean).join("-")}.pdf`;
}
