/**
 * The undo shortcut as this computer spells it (round 3 §9): ⌘Z on a Mac /
 * iPhone / iPad, Ctrl+Z everywhere else. One function so the ⋮ menu and the
 * History popover never disagree.
 */
export function isApplePlatform(platform?: string): boolean {
  const p = platform ?? (typeof navigator !== "undefined" ? navigator.platform || navigator.userAgent : "");
  return /Mac|iPhone|iPad|iPod/i.test(p);
}

export function undoShortcutLabel(platform?: string): string {
  return isApplePlatform(platform) ? "⌘Z" : "Ctrl+Z";
}

/**
 * The empty History text (round 3 §9). An estimate older than the start of
 * history recording says when recording began, instead of "No changes yet".
 */
export function emptyHistoryText(
  estimateCreatedAt: string | Date | null | undefined,
  recordedFrom: string | Date | null | undefined,
  formatDate: (d: Date) => string,
): string {
  const from = recordedFrom ? new Date(recordedFrom) : null;
  const created = estimateCreatedAt ? new Date(estimateCreatedAt) : null;
  if (from && created && !Number.isNaN(from.getTime()) && created.getTime() < from.getTime()) {
    return `History is recorded from ${formatDate(from)} onwards.`;
  }
  return "No changes yet. Edits, moves and deletes show here.";
}
