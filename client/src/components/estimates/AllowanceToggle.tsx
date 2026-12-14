/**
 * The – / PC / PS allowance toggle (revamp §3.5, Figma "Allowance toggle").
 *
 * All three options are always visible. Only a click that lands ON an option
 * changes the value: the control's padding and the gaps between segments are
 * not buttons, so a stray click there — or a click meant to select the row —
 * saves nothing. That was the bug with the old single chip, which cycled on
 * any click anywhere in it.
 */
import React from "react";

export type AllowanceValue = "None" | "Prime Cost" | "Provisional Sum";

const OPTIONS: Array<{ value: AllowanceValue; label: string; title: string }> = [
  { value: "None", label: "–", title: "No allowance" },
  { value: "Prime Cost", label: "PC", title: "Prime Cost — the client picks the item; charged at cost + markup" },
  { value: "Provisional Sum", label: "PS", title: "Provisional Sum — the builder's estimate; reconciled to actual cost" },
];

/** The next value when the keyboard cycles it (Enter / Space on the cell). */
export function nextAllowance(current: string | null | undefined): AllowanceValue {
  return current === "Prime Cost" ? "Provisional Sum" : current === "Provisional Sum" ? "None" : "Prime Cost";
}

export function AllowanceToggle({
  value,
  onChange,
  lockedReason,
  onBlocked,
  className,
  testId,
}: {
  value: string | null | undefined;
  onChange: (next: AllowanceValue) => void;
  /** Set on a contracted estimate: options explain why instead of changing. */
  lockedReason?: string;
  onBlocked?: (reason: string) => void;
  className?: string;
  testId: string;
}) {
  const current: AllowanceValue =
    value === "Prime Cost" || value === "Provisional Sum" ? value : "None";
  return (
    <div
      role="radiogroup"
      aria-label="Allowance"
      title={lockedReason}
      // The frame itself is inert: clicks on padding/gaps stop here and save nothing.
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center gap-0 rounded-[5px] bg-[#F3EFEA] dark:bg-muted p-[2px] ${lockedReason ? "opacity-60" : ""} ${className ?? ""}`}
      data-testid={testId}
      data-value={current}
    >
      {OPTIONS.map((o) => {
        const active = o.value === current;
        const tone =
          !active ? "text-[#AAA6A0] dark:text-muted-foreground font-medium hover:text-foreground"
          : o.value === "Prime Cost" ? "bg-card shadow-[0_1px_2px_rgba(43,41,36,0.14)] text-[#5E4479] dark:text-primary font-semibold"
          : o.value === "Provisional Sum" ? "bg-card shadow-[0_1px_2px_rgba(43,41,36,0.14)] text-status-warning font-semibold"
          : "bg-card shadow-[0_1px_2px_rgba(43,41,36,0.14)] text-muted-foreground font-semibold";
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            title={lockedReason ?? o.title}
            className={`h-4 w-[18px] rounded-[4px] text-[10px] leading-none flex items-center justify-center transition-colors ${lockedReason ? "cursor-not-allowed" : ""} ${tone}`}
            onClick={(e) => {
              e.stopPropagation();
              if (lockedReason) { onBlocked?.(lockedReason); return; }
              if (!active) onChange(o.value);
            }}
            data-testid={`${testId}-${o.label === "–" ? "none" : o.label.toLowerCase()}`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
