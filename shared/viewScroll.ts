/**
 * Round 9b §3 — Pricing ↔ Client keeps your place. Pure, so it's tested with tsx.
 *
 * Each view remembers where it was left (its scrollTop and the group at its
 * top). Switching:
 *  - if the group at the top of the view you're leaving is the one the other
 *    view was left on, the other view goes back to EXACTLY where it was;
 *  - otherwise it scrolls so that group — or the nearest one it shows — is at
 *    the top. Client shows top-level sections only, so a subgroup maps to its
 *    section; a group Client doesn't show maps to the nearest one it does.
 */

export interface ViewPlace {
  scrollTop: number;
  /** The group whose heading is at (or just above) the top of the view. */
  anchor: string | null;
}

/** The anchor at the top: the last heading at or above the view's top, else the first. */
export function anchorAtTop(headings: Array<{ id: string; top: number }>, viewTop: number, slack = 4): string | null {
  if (headings.length === 0) return null;
  let pick = headings[0].id;
  for (const h of headings) {
    if (h.top <= viewTop + slack) pick = h.id;
    else break;
  }
  return pick;
}

/**
 * Which heading in the target view stands for `anchor`. `order` is every
 * group in tree order (the order the Pricing grid shows them); `parentOf`
 * maps a group to its parent. Tries the group, then its ancestors, then the
 * nearest group before it, then the nearest after it.
 */
export function matchAnchor(
  anchor: string | null,
  targetIds: ReadonlySet<string>,
  order: readonly string[],
  parentOf: (id: string) => string | null | undefined,
): string | null {
  if (!anchor) return null;
  let cur: string | null | undefined = anchor;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    if (targetIds.has(cur)) return cur;
    seen.add(cur);
    cur = parentOf(cur);
  }
  const i = order.indexOf(anchor);
  if (i < 0) return null;
  for (let j = i - 1; j >= 0; j--) if (targetIds.has(order[j])) return order[j];
  for (let j = i + 1; j < order.length; j++) if (targetIds.has(order[j])) return order[j];
  return null;
}

export type ArrivePlan = { kind: "restore"; scrollTop: number } | { kind: "anchor"; id: string } | { kind: "stay" };

/** Where the view you're switching to should land. */
export function planArrival(leaving: ViewPlace, arrivingSaved: ViewPlace | undefined, matched: string | null): ArrivePlan {
  if (arrivingSaved && arrivingSaved.anchor && arrivingSaved.anchor === matched) {
    return { kind: "restore", scrollTop: arrivingSaved.scrollTop };
  }
  if (matched) return { kind: "anchor", id: matched };
  if (arrivingSaved) return { kind: "restore", scrollTop: arrivingSaved.scrollTop };
  return { kind: "stay" };
}
