import { displayToFormula, normaliseTakeoffName } from "./quantityFormula";

/**
 * Which take-off item each `{name}` means, while ONE quantity cell is edited.
 *
 * A cell shows names and stores ids, and two items can share a name. These
 * belong to a single edit: kept for the whole page they leaked, so a pick on
 * one line decided which item another line's identical name meant.
 */
export interface TakeoffPicks {
  ids: Map<string, string>;
  /** Names that have meant more than one item during this edit. */
  shared: Set<string>;
  /** True once the person has chosen something from the list. */
  touched: boolean;
}

/** Start an edit: every link the line already has keeps its own item. */
export function startTakeoffPicks(
  formula: string | null | undefined,
  names: Map<string, string>,
): TakeoffPicks {
  const picks: TakeoffPicks = { ids: new Map(), shared: new Set(), touched: false };
  for (const m of Array.from((formula ?? "").matchAll(/\{takeoff:([0-9a-zA-Z_-]+)\}/g))) {
    const name = names.get(m[1])?.trim();
    if (!name) continue;
    const before = picks.ids.get(name);
    if (before && before !== m[1]) picks.shared.add(name);
    picks.ids.set(name, m[1]);
  }
  return picks;
}

export function recordTakeoffPick(picks: TakeoffPicks, rawName: string, id: string): void {
  const name = rawName.trim();
  const before = picks.ids.get(name);
  if (before && before !== id) picks.shared.add(name);
  picks.ids.set(name, id);
  picks.touched = true;
}

/**
 * What the cell says → what is stored.
 *
 * A formula using one name twice, where the name has meant two different
 * items, can't be read back from text. Refused rather than guessed.
 */
export function takeoffTextToFormula(
  text: string,
  byName: Map<string, string[]>,
  picks: TakeoffPicks,
): { ok: true; formula: string } | { ok: false; error: string } {
  const counts = new Map<string, number>();
  for (const m of Array.from(text.matchAll(/\{([^{}]*)\}/g))) {
    const name = m[1].trim();
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  for (const name of Array.from(picks.shared)) {
    if ((counts.get(name) ?? 0) > 1) {
      return { ok: false, error: `This uses two take-off items called "${name}" — rename one in the take-off first` };
    }
  }
  return displayToFormula(text, byName, picks.ids);
}

/**
 * Put a picked item's reference into the cell's text.
 *
 *  - caret inside `{…}`, closed or half typed → that reference is replaced
 *  - empty, or a bare number (the untouched default) → replaced
 *  - everything selected, and the formula already uses that name → the name
 *    stays where it is and now means the picked item (`* 1.1` survives)
 *  - otherwise → at the caret, over any selection
 */
export function placeTakeoffRef(
  value: string,
  start: number,
  end: number,
  name: string,
): { value: string; caret: number } {
  const ref = `{${name}}`;
  if (!value.trim() || /^\s*-?\d+(\.\d+)?\s*$/.test(value)) return { value: ref, caret: ref.length };

  if (start === 0 && end === value.length && end > 0) {
    const key = normaliseTakeoffName(name);
    let found = false;
    const next = value.replace(/\{([^{}]*)\}/g, (all, raw: string) => {
      if (normaliseTakeoffName(raw) !== key) return all;
      found = true;
      return ref;
    });
    if (found) return { value: next, caret: next.length };
  }

  const open = start > 0 ? value.lastIndexOf("{", start - 1) : -1;
  if (start === end && open >= 0 && !value.slice(open, start).includes("}")) {
    const rest = /^[^{}]*\}/.exec(value.slice(start));
    const after = rest ? start + rest[0].length : start;
    return { value: value.slice(0, open) + ref + value.slice(after), caret: open + ref.length };
  }
  return { value: value.slice(0, start) + ref + value.slice(end), caret: start + ref.length };
}
