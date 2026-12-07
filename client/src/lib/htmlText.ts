/**
 * Rich-text fields (estimate line descriptions, notes) are stored as HTML.
 * Where a page shows them as a single line of plain text, render the words,
 * not the markup: "<p>Shower Arm &amp; Head Set</p>" → "Shower Arm & Head Set".
 *
 * Plain text passes through unchanged, so this is safe on fields that are
 * sometimes HTML and sometimes not. Block ends become a space so two
 * paragraphs don't run together; runs of whitespace collapse to one.
 *
 * DOMParser builds an inert document — no scripts run, no images load — so
 * this is safe on untrusted markup. Output is text, never injected as HTML.
 */
export function htmlToInlineText(html: string | null | undefined): string {
  if (!html) return "";
  if (!/[<&]/.test(html)) return html.trim();
  const spaced = html.replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>|<br\s*\/?>/gi, "$& ");
  const text =
    typeof DOMParser === "undefined"
      ? spaced.replace(/<[^>]*>/g, "")
      : new DOMParser().parseFromString(spaced, "text/html").body.textContent ?? "";
  return text.replace(/\s+/g, " ").trim();
}
