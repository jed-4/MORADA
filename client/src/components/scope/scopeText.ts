// Scope descriptions as plain lines. Pure string work (no DOM), so the rules
// can be tested without a browser.
import { decodeEntities, toEditorHtml } from "@shared/notePreview";
import type { ChecklistItem } from "./types";

/** Anything stored (HTML, plain text, old editor JSON) as HTML the app can show. */
export const descriptionHtml = (raw: unknown): string => toEditorHtml(raw);

/** A description's lines: one per paragraph, bullet, heading or line break. */
export function descriptionLines(raw: unknown): string[] {
  const html = descriptionHtml(raw);
  if (!html) return [];
  const text = html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    // Source line breaks are only layout in HTML; real ones are tags.
    .replace(/\s+/g, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|li|ul|ol|h[1-6]|blockquote|pre|tr|table|hr|section|summary|details)\b[^>]*>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<[^>]*>/g, "");
  return decodeEntities(text)
    .split("\n")
    .map((l) => l.replace(/[\s\u00a0]+/g, " ").trim())
    .filter(Boolean);
}

/** One row's preview: "Jackhammer · Temporary lights", never "JackhammerTemporary lights". */
export const descriptionPreview = (raw: unknown): string => descriptionLines(raw).join(" · ");

interface TextItem {
  itemType?: string | null;
  description?: string | null;
  checklistItems?: unknown;
}

const linesOf = (item: TextItem): ChecklistItem[] =>
  (item.itemType || "").toLowerCase() === "checklist" && Array.isArray(item.checklistItems)
    ? (item.checklistItems as ChecklistItem[])
    : [];

/** "N lines" on a row: description lines plus checklist lines. */
export const itemLineCount = (item: TextItem): number =>
  descriptionLines(item.description).length + linesOf(item).length;

/** Only a row with something to open gets a chevron. A checklist always does (its "Add" row). */
export const isExpandable = (item: TextItem): boolean =>
  (item.itemType || "").toLowerCase() === "checklist" || descriptionLines(item.description).length > 0;
