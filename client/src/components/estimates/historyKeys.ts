/** Keyboard rules for estimate Undo/Redo (revamp §3.4). Pure, so it is testable. */

/**
 * What an Undo/Redo keystroke means for the estimate, or null when it isn't
 * the estimate's to handle. Typing in any field — a cell editor, the Add line
 * row, a dialog input — keeps the field's own text undo: there ⌘Z must never
 * create, remove or revert a line (§3.4).
 */
export function historyKeyAction(e: {
  key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean;
  target: EventTarget | null;
}): "undo" | "redo" | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  const isUndo = k === "z" && !e.shiftKey;
  const isRedo = (k === "z" && e.shiftKey) || (k === "y" && e.ctrlKey && !e.metaKey);
  if (!isUndo && !isRedo) return null;
  const t = e.target as HTMLElement | null;
  if (t && typeof t.closest === "function"
    && t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return null;
  return isUndo ? "undo" : "redo";
}
