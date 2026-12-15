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

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The HTML to open a note with. Notes written on the phone (and older seed
 * data) only carry plain-text `content`, with an empty `contentHtml` — the
 * editor used to open those blank. Falls back to the plain text, escaped, one
 * paragraph per line.
 */
export function noteBodyHtml(note: {
  contentHtml?: string | null;
  contentText?: string | null;
  content?: string | null;
}): string {
  if (note.contentHtml && note.contentHtml.trim()) return note.contentHtml;
  const text = note.contentText || note.content || "";
  if (!text.trim()) return "";
  return text
    .split(/\r?\n/)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
}

/** Plain text → one escaped paragraph per line. */
export function plainTextToHtml(text: string): string {
  if (!text || !text.trim()) return "";
  return text
    .split(/\r?\n/)
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join("");
}

type PmNode = { type?: string; text?: string; content?: PmNode[] };

const BLOCK_TYPES = new Set([
  "paragraph", "heading", "listItem", "taskItem", "blockquote", "codeBlock", "detailsSummary",
]);

/** Text of a ProseMirror / TipTap JSON document, one entry per block. */
function pmJsonLines(node: PmNode, out: string[] = []): string[] {
  if (!node || typeof node !== "object") return out;
  if (node.type && BLOCK_TYPES.has(node.type) && !node.content?.some((c) => c.type && BLOCK_TYPES.has(c.type))) {
    const text = (node.content ?? []).map((c) => (typeof c.text === "string" ? c.text : "")).join("");
    out.push(text);
    return out;
  }
  for (const child of node.content ?? []) pmJsonLines(child, out);
  return out;
}

/**
 * What the rich-text editor should open, from whatever a record stored:
 * HTML (as is), plain text (paragraphs), a ProseMirror/TipTap JSON document —
 * as an object or a JSON string — (its text, one paragraph per block), or
 * nothing. Never throws: legacy minutes and notes must open, not crash.
 */
export function toEditorHtml(raw: unknown): string {
  try {
    if (raw == null) return "";
    if (typeof raw === "object") {
      const lines = pmJsonLines(raw as PmNode);
      return lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("");
    }
    const s = String(raw);
    const t = s.trim();
    if (!t) return "";
    if (t.startsWith("{") && t.includes('"type"')) {
      try {
        return toEditorHtml(JSON.parse(t));
      } catch {
        return plainTextToHtml(s);
      }
    }
    // Has at least one real tag → HTML. Otherwise it's text that may contain
    // a stray "<" (e.g. "< 2m") and must be escaped.
    if (/<\/?[a-z][\w-]*[^>]*>/i.test(t)) return s;
    return plainTextToHtml(s);
  } catch {
    return "";
  }
}

/** The note's text split into lines at block boundaries (paragraphs, headings, list items, <br>). */
function noteLines(note: { contentHtml?: string | null; contentText?: string | null; content?: string | null }): string[] {
  const raw = note.contentHtml || note.contentText || note.content || "";
  const marked = String(raw)
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr|summary)>/gi, "\n");
  return marked
    .split(/\n+/)
    .map((l) => htmlToPlainText(l))
    .filter(Boolean);
}

/** A stored title that means "none": empty, or the "Untitled" placeholder new notes are saved with. */
export function hasRealTitle(title: string | null | undefined): boolean {
  const t = String(title ?? "").trim();
  return !!t && t.toLowerCase() !== "untitled";
}

/**
 * What a note is called in lists and crumbs: its title, or — when it has none
 * (old phone notes, a quick note never named) — the first line of its text,
 * cut at `max`. Never "Untitled" while there's text to show.
 */
export function noteDisplayTitle(
  note: { title?: string | null; contentHtml?: string | null; contentText?: string | null; content?: string | null },
  max = 80,
): string {
  if (hasRealTitle(note.title)) return String(note.title).trim();
  const first = noteLines(note)[0] ?? "";
  if (!first) return "New note";
  return first.length > max ? `${first.slice(0, max).trimEnd()}…` : first;
}

/**
 * The preview line under a list title. When the title was borrowed from the
 * first line of text, the preview starts after it so the row doesn't repeat.
 */
export function noteRowPreview(
  note: { title?: string | null; contentHtml?: string | null; contentText?: string | null; content?: string | null },
  max = 140,
): string {
  if (hasRealTitle(note.title)) return notePreviewText(note, max);
  const rest = noteLines(note).slice(1).join(" ");
  return rest.length > max ? rest.slice(0, max).trimEnd() : rest;
}

/** Lines that only label the text below them ("Notes", "Summary") or are a bare link. */
const FILLER_LINE = /^(?:(?:meeting\s+)?notes|minutes|summary|agenda|attendees|action items)\s*:?$|^https?:\/\/\S+$/i;

/**
 * One line to show under a minute's name in a list: the first line of its
 * notes that says something — not the title again, not a "Notes" heading or
 * a bare link — cut at `max`. Empty when there is nothing to show.
 */
export function minuteRowPreview(
  minute: { title?: string | null; contentHtml?: string | null; contentText?: string | null; aiSummary?: string | null },
  max = 160,
): string {
  // The summary says what the meeting was about — use it when there is one.
  const summary = stripMarkdown(htmlToPlainText(minute.aiSummary)).replace(/\s+/g, " ").trim();
  if (summary) return summary.length > max ? `${summary.slice(0, max).trimEnd()}…` : summary;
  const title = String(minute.title ?? "").trim().toLowerCase();
  // Headings only name a section ("1. Progress Update") — read past them.
  const html = String(minute.contentHtml ?? "");
  const body = /<h[1-6][\s>]/i.test(html)
    ? { contentHtml: html.replace(/<h([1-6])[^>]*>[\s\S]*?<\/h\1>/gi, " ") }
    : minute;
  const line = noteLines(body).map(stripMarkdown).find((l) => {
    const t = l.trim();
    return t && t.toLowerCase() !== title && !FILLER_LINE.test(t);
  }) ?? "";
  return line.length > max ? `${line.slice(0, max).trimEnd()}…` : line;
}

/**
 * Markdown marks taken off one line of text: headings, list bullets, quotes,
 * bold / italic / code marks, and links (their text kept). Plain text passes
 * through unchanged.
 */
export function stripMarkdown(line: string): string {
  return String(line ?? "")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\s][^*_]*?)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .trim();
}

/**
 * A note with nothing in it: no real title, no text, no picture or table in
 * the body. A brand-new note left like this is thrown away when you leave it
 * (POST /api/notes/:id/discard-empty), so blank "Untitled" notes don't pile up.
 */
export function isBlankNote(note: {
  title?: string | null;
  contentHtml?: string | null;
  contentText?: string | null;
  content?: string | null;
}): boolean {
  if (hasRealTitle(note.title)) return false;
  if (notePreviewText(note).trim()) return false;
  return !/<(img|table|hr|iframe|video)\b/i.test(note.contentHtml || "");
}

/** A note id made by the browser, so a new note opens before the server answers. */
export const CLIENT_NOTE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * HTML → text that keeps its line breaks (estimates round 3 §6): Scope,
 * Client and PDF show a line's description under its name, line by line.
 * Tags stripped, entities decoded ("Bonds, Levy&#39;s &amp; Permits" →
 * "Bonds, Levy's & Permits"), spaces collapsed within a line, blank lines dropped.
 * Plain text without "<" or "&" comes back as it was (trimmed).
 */
export function htmlToLinesText(html: string | null | undefined): string {
  if (!html) return "";
  if (!/[<&]/.test(html)) return html.trim();
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|blockquote|pre|tr|summary)>/gi, "\n")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(text)
    .split(/\r?\n/)
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** A one-line name: tags and entities out ("Levy&#39;s &amp; Permits" → "Levy's & Permits"). */
export function plainName(name: string | null | undefined): string {
  if (!name) return "";
  return /[<&]/.test(name) ? htmlToPlainText(name) : name.trim();
}
