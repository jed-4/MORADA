/**
 * The allowance chip (revamp §3.5; one button since round 5 §10).
 *
 * One 24px chip that cycles on click: "—" (faint, none) → PC → PS → "—".
 * PC wears the plum tint (#87749A), PS the green (#3B8160), both readable at
 * a glance. The grid cell and the side panel use this same chip. Disabled on
 * a read-only estimate (locked, contracted, archived) — the tooltip says why.
 *
 * The old three-way toggle existed because an even older chip cycled on any
 * click anywhere in its cell; this one is only the chip itself, and the cell
 * around it stops the click so it never selects the row.
 */
import React from "react";

export type AllowanceValue = "None" | "Prime Cost" | "Provisional Sum";

export const ALLOWANCE_CHIP_TOOLTIP = "Allowance: none / Prime cost / Provisional sum · click to change";

/** The next value on a click, or Enter / Space on the cell: — → PC → PS → —. */
export function nextAllowance(current: string | null | undefined): AllowanceValue {
  return current === "Prime Cost" ? "Provisional Sum" : current === "Provisional Sum" ? "None" : "Prime Cost";
}

const LOOK: Record<AllowanceValue, { label: string; cls: string; name: string }> = {
  None: { label: "—", name: "none", cls: "bg-transparent text-[#C9C5BF] dark:text-[#6B6561] border-[#E5E2DC] dark:border-[#4A4641] hover:text-[#6B6561] hover:border-[#C9C5BF]" },
  "Prime Cost": { label: "PC", name: "Prime cost", cls: "bg-[#87749A]/15 text-[#5E4479] dark:text-[#C9B8DB] border-[#87749A]/40" },
  "Provisional Sum": { label: "PS", name: "Provisional sum", cls: "bg-[#3B8160]/15 text-[#2F6B4F] dark:text-[#8FD1AE] border-[#3B8160]/40" },
};

export function AllowanceToggle({
  value,
  onChange,
  lockedReason,
  className,
  testId,
}: {
  value: string | null | undefined;
  onChange: (next: AllowanceValue) => void;
  /** Set on a read-only estimate: the chip is disabled and says why. */
  lockedReason?: string;
  /** Kept for callers; a disabled chip no longer fires it. */
  onBlocked?: (reason: string) => void;
  className?: string;
  testId: string;
}) {
  const current: AllowanceValue =
    value === "Prime Cost" || value === "Provisional Sum" ? value : "None";
  const look = LOOK[current];
  return (
    <button
      type="button"
      disabled={!!lockedReason}
      title={lockedReason ? `${lockedReason}` : `${ALLOWANCE_CHIP_TOOLTIP} (now: ${look.name})`}
      aria-label={`Allowance: ${look.name}. Click to change.`}
      onClick={(e) => { e.stopPropagation(); if (!lockedReason) onChange(nextAllowance(current)); }}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`box-border inline-flex h-6 min-w-[32px] shrink-0 items-center justify-center rounded-[6px] border px-1.5 text-[11px] font-semibold leading-none transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${look.cls} ${className ?? ""}`}
      data-testid={testId}
      data-value={current}
    >
      {look.label}
    </button>
  );
}
