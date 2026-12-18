/**
 * Round 9 §2: the one "+ Add line" row, used by Details, Labour, the Estimate
 * items (Pricing) sheet and the templates built on them. Don't fork it.
 *
 * Resting: a short muted "+ Add line" (no cell borders), indented by the
 * caller to the Items column. Click (or Enter / typing while it has focus)
 * turns it into an editable cell with the 1.5px inset primary ring and the
 * placeholder "Item name". The r8 keyboard rules apply:
 *  - Enter adds the line and leaves a fresh empty cell to keep typing;
 *  - pasting several lines adds one line each;
 *  - Esc cancels; leaving with text adds it, leaving blank adds nothing.
 * Blanks are never saved. Hidden on a phone and when the sheet is read-only
 * (locked / archived / no permission) — the caller passes `readOnly`.
 */
import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { InlineText, CELL_RING, type FastNav } from "./InlineCells";

export const ADD_LINE_LABEL = "Add line";
export const ADD_LINE_PLACEHOLDER = "Item name";

export function AddLineGhost({
  onAdd,
  onPasteLines,
  readOnly,
  testId = "add-line",
  className,
  row,
  col = 0,
  onNav,
  resetKey,
  inputProps,
  editor,
}: {
  /** Called with the trimmed name; never with a blank. */
  onAdd: (name: string) => void;
  /** Two or more non-blank lines pasted: one line each. */
  onPasteLines?: (lines: string[]) => void;
  readOnly?: boolean;
  testId?: string;
  className?: string;
  /** Sheet keyboard position, so arrow keys from the rows above reach it. */
  row?: number;
  col?: number;
  onNav?: (dir: FastNav) => void;
  /** Change it (e.g. the selected group) to drop back to "+ Add line". */
  resetKey?: string;
  /** Extra data-* attributes for the input (a page-wide paste handler's marker). */
  inputProps?: Record<string, string>;
  /**
   * r10: open as the caller's own editor instead of the one-cell name input
   * (Labour opens a whole Item / No. men / Hours row). Same resting
   * "+ Add line"; `close` drops back to it.
   */
  editor?: (api: { close: () => void }) => ReactNode;
}) {
  const isMobile = useIsMobile();
  const [editing, setEditing] = useState<string | null>(null);
  const open = editing !== null && editing === (resetKey ?? "");
  if (readOnly || isMobile) return null;

  if (!open) {
    return (
      <AddLinePrompt
        onOpen={() => setEditing(resetKey ?? "")}
        row={row}
        col={col}
        className={className}
        testId={testId}
      />
    );
  }
  if (editor) return <>{editor({ close: () => setEditing(null) })}</>;
  return (
    <div className={cn("min-w-0 flex-1 rounded-sm bg-card px-1.5 py-[5px] shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]", CELL_RING, className)} data-testid={`${testId}-editing`}>
      <InlineText
        value=""
        placeholder={ADD_LINE_PLACEHOLDER}
        keepAfterCommit={false}
        autoFocus
        onCommit={onAdd}
        // Enter stays here for the next line (r8 D3); arrows go to the caller.
        onNav={dir => { if (dir !== "down") onNav?.(dir); }}
        onPasteLines={onPasteLines}
        onLeave={() => setEditing(null)}
        inputProps={inputProps}
        row={row}
        col={col}
        ariaLabel="New line name"
        className="text-sm leading-5"
        testId={`${testId}-input`}
      />
    </div>
  );
}

/**
 * The resting "+ Add line" itself. AddLineGhost (Details, Labour) and the
 * Pricing sheet's AddLineRow both rest on this one button.
 */
export function AddLinePrompt({ onOpen, row, col, className, testId = "add-line" }: {
  onOpen: () => void;
  row?: number;
  col?: number;
  className?: string;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      onKeyDown={e => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); }
      }}
      data-fe-row={row}
      data-fe-col={col}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded px-1.5 text-[13px] text-[#898680] outline-none transition-colors",
        "hover:text-[#6B6561] focus-visible:text-[#6B6561] focus-visible:ring-1 focus-visible:ring-primary/40",
        "dark:text-[#A39E98] dark:hover:text-[#D9D4CE] dark:focus-visible:text-[#D9D4CE]",
        className,
      )}
      data-testid={testId}
    >
      <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
      {ADD_LINE_LABEL}
    </button>
  );
}
