/**
 * Estimates round 8 (Figma 209-13658): edit in place, no boxed input.
 *
 * The cell itself gets a 1.5px inset plum ring while you type and the row a
 * faint tint; the text doesn't move (same font, size, padding and line height
 * at rest and while editing — it is the same element). Keys are spreadsheet
 * style: Enter saves and moves down, Tab / Shift+Tab move across, Esc puts the
 * text back. Several pasted lines become several rows.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { pastedItemLines } from "@shared/detailCategory";

/** On the cell: the ring while its input has focus. */
export const CELL_RING = "focus-within:shadow-[inset_0_0_0_1.5px_hsl(var(--primary))]";
/** On the row: the faint tint while one of its cells is being edited. */
export const ROW_EDIT_TINT = "focus-within:bg-[#F6F3EE] dark:focus-within:bg-[#24221F]";
/** The computed (read-only) column: Labour's Total. */
export const COMPUTED_COL = "bg-[#F6F3EE] text-[#6B6561] dark:bg-[#24221F] dark:text-[#A39E98]";

export type FastNav = "down" | "right" | "left";

/** Focus the cell at (row, col) inside `root`: its input if it has one, else the cell. */
export function focusFastEntry(root: HTMLElement | null, row: number, col: number): boolean {
  const el = root?.querySelector<HTMLElement>(`[data-fe-row="${row}"][data-fe-col="${col}"]`);
  if (!el) return false;
  const input = el.matches("input,textarea") ? el : el.querySelector<HTMLElement>("input,textarea");
  (input ?? el).focus();
  return true;
}

const TEXT = "block w-full min-w-0 resize-none overflow-hidden border-0 bg-transparent p-0 outline-none focus:outline-none focus:ring-0 placeholder:text-[#898680]";

export function InlineText({
  value,
  placeholder,
  disabled,
  onCommit,
  onEmpty,
  onNav,
  onPasteLines,
  className,
  testId,
  row,
  col,
  ariaLabel,
  keepAfterCommit = true,
  inputProps,
  autoFocus,
  onLeave,
}: {
  value: string;
  placeholder?: string;
  disabled?: boolean;
  /** Called with the trimmed text when it changed and isn't blank. */
  onCommit: (next: string) => void;
  /** The text was cleared and the cell left: the caller asks (never saves a blank). */
  onEmpty?: () => void;
  onNav?: (dir: FastNav) => void;
  /** Two or more non-blank lines pasted. */
  onPasteLines?: (lines: string[]) => void;
  className?: string;
  testId?: string;
  row?: number;
  col?: number;
  ariaLabel?: string;
  /** Ghost row: false clears the text after a commit. */
  keepAfterCommit?: boolean;
  /** Extra data-* attributes for the input (e.g. a page-wide paste handler's marker). */
  inputProps?: Record<string, string>;
  /** Focus on mount (an inserted row). */
  autoFocus?: boolean;
  /** Called after the cell is left (blur, Enter, Esc) — e.g. to drop an inserted draft row. */
  onLeave?: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const skipBlur = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);
  useEffect(() => { if (autoFocus) ref.current?.focus(); }, [autoFocus]);
  // Grow with the text (wraps like the resting text does).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  const commit = () => {
    const next = draft.trim();
    if (next === value.trim()) { setDraft(value); return; }
    if (!next) {
      setDraft(value);
      onEmpty?.();
      return;
    }
    onCommit(next);
    if (!keepAfterCommit) setDraft("");
  };

  if (disabled) {
    return (
      <span className={cn("block whitespace-pre-wrap break-words", className)} data-testid={testId}>
        {value || <span className="text-[#898680]">{""}</span>}
      </span>
    );
  }
  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      placeholder={placeholder}
      aria-label={ariaLabel ?? placeholder}
      spellCheck
      {...inputProps}
      data-fe-row={row}
      data-fe-col={col}
      data-testid={testId}
      className={cn(TEXT, className)}
      onFocus={() => { focused.current = true; setDraft(value); }}
      onChange={e => setDraft(e.target.value.replace(/\r?\n/g, " "))}
      onBlur={() => {
        focused.current = false;
        if (skipBlur.current) { skipBlur.current = false; onLeave?.(); return; }
        commit();
        onLeave?.();
      }}
      onPaste={e => {
        if (!onPasteLines) return;
        const lines = pastedItemLines(e.clipboardData.getData("text"));
        if (lines.length < 2) return;
        e.preventDefault();
        onPasteLines(lines);
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
          e.preventDefault();
          commit();
          skipBlur.current = true;
          onNav?.("down");
          if (!onNav) (e.target as HTMLTextAreaElement).blur();
          // Whatever got focus next, our blur already committed.
          requestAnimationFrame(() => { skipBlur.current = false; });
          return;
        }
        if (e.key === "Tab" && onNav) {
          e.preventDefault();
          commit();
          skipBlur.current = true;
          onNav(e.shiftKey ? "left" : "right");
          requestAnimationFrame(() => { skipBlur.current = false; });
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          setDraft(value);
          skipBlur.current = true;
          (e.target as HTMLTextAreaElement).blur();
          requestAnimationFrame(() => { skipBlur.current = false; });
        }
      }}
    />
  );
}

/** A plain number cell (No. men, Hours): right aligned, select-all on focus, same ring. */
export function InlineNumber({
  value,
  disabled,
  onCommit,
  onNav,
  className,
  testId,
  row,
  col,
  ariaLabel,
  blank = "–",
}: {
  value: number | null | undefined;
  disabled?: boolean;
  onCommit: (next: number) => void;
  onNav?: (dir: FastNav) => void;
  className?: string;
  testId?: string;
  row?: number;
  col?: number;
  ariaLabel?: string;
  /** Shown at rest for 0 / empty. */
  blank?: string;
}) {
  const shown = value === null || value === undefined || Number(value) === 0 ? "" : String(value);
  const [draft, setDraft] = useState(shown);
  const [focused, setFocused] = useState(false);
  const skipBlur = useRef(false);
  useEffect(() => { if (!focused) setDraft(shown); }, [shown, focused]);
  const commit = () => {
    const t = draft.trim();
    const n = t === "" ? 0 : Number(t);
    if (!Number.isFinite(n) || n < 0) { setDraft(shown); return; }
    if (n !== (Number(value) || 0)) onCommit(n);
  };
  const cls = cn("block w-full min-w-0 border-0 bg-transparent p-0 text-right tabular-nums outline-none focus:outline-none focus:ring-0", className);
  if (disabled) return <span className={cls} data-testid={testId}>{shown || blank}</span>;
  return (
    <input
      inputMode="decimal"
      value={focused ? draft : (shown || blank)}
      aria-label={ariaLabel}
      data-fe-row={row}
      data-fe-col={col}
      data-testid={testId}
      className={cn(cls, !focused && !shown && "text-[#898680]")}
      onFocus={e => { setFocused(true); setDraft(shown); const el = e.target; requestAnimationFrame(() => el.select()); }}
      onChange={e => setDraft(e.target.value)}
      onBlur={() => {
        setFocused(false);
        if (skipBlur.current) { skipBlur.current = false; return; }
        commit();
      }}
      onKeyDown={e => {
        if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
          e.preventDefault(); commit(); skipBlur.current = true;
          if (onNav) onNav("down"); else (e.target as HTMLInputElement).blur();
          requestAnimationFrame(() => { skipBlur.current = false; });
        } else if (e.key === "Tab" && onNav) {
          e.preventDefault(); commit(); skipBlur.current = true;
          onNav(e.shiftKey ? "left" : "right");
          requestAnimationFrame(() => { skipBlur.current = false; });
        } else if (e.key === "Escape") {
          e.preventDefault(); e.stopPropagation(); setDraft(shown); skipBlur.current = true;
          (e.target as HTMLInputElement).blur();
          requestAnimationFrame(() => { skipBlur.current = false; });
        }
      }}
    />
  );
}
