/**
 * The header's one chip style (revamp round 2 §4; round 5 §2): Rev, status
 * and lock all wear it, so they share one top and one height.
 *
 * 24px tall INCLUDING its 1px border (box-border, so the border never grows
 * it), padding 0 8px, 12px/500, a 6px coloured dot. leading-none + items-center
 * centres the text without line-height pushing the box. Whatever wraps a chip
 * (a menu trigger, a tooltip span) must be inline-flex too — an inline wrapper
 * sits on the text baseline and drops the chip ~1.5px.
 */
export const HEADER_CHIP =
  "box-border inline-flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] border border-[#E5E2DC] dark:border-[#4A4641] bg-[#F1EFEA] dark:bg-[#36332F] px-2 text-[12px] font-medium leading-none align-middle text-[#2C2825] dark:text-foreground whitespace-nowrap";

export const HEADER_CHIP_DOT = "h-1.5 w-1.5 shrink-0 rounded-full";

/** A chip-shaped placeholder while the status loads (round 5 §4: no "Draft" flash). */
export const HEADER_CHIP_SKELETON =
  "box-border inline-flex h-6 w-16 shrink-0 animate-pulse rounded-[6px] border border-[#E5E2DC] dark:border-[#4A4641] bg-[#F1EFEA] dark:bg-[#36332F] align-middle";
