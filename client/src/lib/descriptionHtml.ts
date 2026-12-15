/**
 * Line descriptions (round 5 §8): small rich text — bold, italic, bullet
 * lists and line breaks, nothing else. Older rows hold pasted HTML (spans,
 * styles, &nbsp;) or plain text with newlines; both load into the editor and
 * come back out as the same small, sanitised HTML.
 *
 * Renderers: <RichText> for the grid's Description column, Scope, Client and
 * phone; htmlToLinesText (shared/notePreview) / pdfPlainText for anything
 * plain. No React here, so it can be tested with tsx.
 */
import DOMPurify from "dompurify";

export const DESCRIPTION_TAGS = ["p", "br", "strong", "b", "em", "i", "ul", "li"];

// Round 6 §5: Buildern-imported plain text often already holds entities
// ("Supply &amp; install", "&nbsp;"). An "&" that starts one is left alone —
// escaping it again showed a literal "&amp;" in the side panel.
const escapeHtml = (s: string) =>
  s
    .replace(/&(?!(?:[a-z][a-z0-9]{1,31}|#\d{1,7}|#x[0-9a-f]{1,6});)/gi, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

/** Plain text (no tags) → paragraphs and <br>, so its line breaks survive. */
export function toEditorHtml(stored: string | null | undefined): string {
  const v = stored ?? "";
  if (!v.trim()) return "";
  if (/<[a-z/][^>]*>/i.test(v)) return v;
  return v
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((para) => `<p>${escapeHtml(para).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** True when the editor left nothing behind ("<p></p>", "<p><br></p>", &nbsp;). */
export function isEmptyDescription(html: string | null | undefined): boolean {
  if (!html) return true;
  return !html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;| /gi, " ")
    .trim();
}

/** What gets saved: only the small tag set, no attributes; empty → "". */
export function cleanDescriptionHtml(html: string | null | undefined): string {
  if (isEmptyDescription(html)) return "";
  const clean = DOMPurify.sanitize(html ?? "", { ALLOWED_TAGS: DESCRIPTION_TAGS, ALLOWED_ATTR: [] });
  return String(clean).replace(/&nbsp;/g, " ").trim();
}
