/**
 * Note HTML → plain text, for list previews and the stored contentText.
 *
 * The old version stripped tags with a regex and stopped there, so entities
 * survived: "WINDOWS SPECS" showed a literal "&nbsp;" in the notes list.
 * This strips tags (block ends become spaces so words don't run together),
 * decodes entities, and collapses whitespace. No DOM, so the server and tests
 * use the same function as the browser.
 */
const NAMED: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'",
  ndash: "–", mdash: "—", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  bull: "•", middot: "·", times: "×", deg: "°", copy: "©", reg: "®", trade: "™",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, ent: string) => {
    const lower = ent.toLowerCase();
    if (lower.startsWith("#x")) {
      const code = parseInt(lower.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    if (lower.startsWith("#")) {
      const code = parseInt(lower.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[lower] ?? whole;
  });
}

export function htmlToPlainText(html: string | null | undefined): string {
  if (!html) return "";
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr|summary)>/gi, " ")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(text).replace(/[\s ]+/g, " ").trim();
}

/** One line for a notes list: prefer the HTML (always current), fall back to stored text. */
export function notePreviewText(
  note: { contentHtml?: string | null; contentText?: string | null; content?: string | null },
  max = 140,
): string {
  const text = note.contentHtml
    ? htmlToPlainText(note.contentHtml)
    : htmlToPlainText(note.contentText || note.content || "");
  return text.length > max ? text.slice(0, max).trimEnd() : text;
}
