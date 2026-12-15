/**
 * Round 6 §1: a panel or dialog opened from the ⋮ menu must outlive the menu.
 *
 * Radix closes the menu on the same click and hands focus back to the ⋮
 * button; a popover that had just opened saw that focus "outside" itself and
 * closed in under 150ms (History, Revisions, Layout & settings). So:
 *  - `afterMenu(fn)` opens it on the frame after the menu has gone;
 *  - the ⋮ menu's `onCloseAutoFocus` is `keepFocusOff` (no hand-back);
 *  - panels pass `ignoreMenuHandoff` as onFocusOutside / onInteractOutside,
 *    so focus or a press on the ⋮ button itself never closes them.
 */
export function afterMenu(fn: () => void): void {
  setTimeout(() => requestAnimationFrame(() => fn()), 0);
}

export function keepFocusOff(e: Event): void {
  e.preventDefault();
}

/** True for the ⋮ button or anything still inside a closing menu. */
export function isMenuHandoffTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.('[data-testid="button-estimate-more"],[role="menu"]');
}

export function ignoreMenuHandoff(e: { target: EventTarget | null; preventDefault: () => void; detail?: { originalEvent?: Event } }): void {
  const t = e.detail?.originalEvent?.target ?? e.target;
  if (isMenuHandoffTarget(t)) e.preventDefault();
}
