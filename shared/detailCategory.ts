/**
 * Estimates round 8: category status and Required / Not required, shared by
 * Details and Labour. Pure, so the tests can run it.
 */
import { detailProgress } from "./detailTick";

type TickRow = { required?: boolean | null; completed?: boolean | null };
type NamedTickRow = TickRow & { categoryName?: string | null };

/**
 * Details, before anyone sets the chip: a category reads as not required when
 * it has no real items yet, or when every item was marked not required (the r7 C4
 * rule; a null row counts as required). Once the chip is set, the stored flag wins.
 */
export function inferredDetailRequired(rows: NamedTickRow[]): boolean {
  const named = rows.filter((r) => String(r.categoryName ?? "").trim());
  if (named.length === 0) return false;
  return !named.every((r) => r.required === false);
}

export function detailCategoryRequired(rows: NamedTickRow[], flag: boolean | null | undefined): boolean {
  return typeof flag === "boolean" ? flag : inferredDetailRequired(rows);
}

/** Complete = every required item is ticked Done (and there is at least one). */
export function detailCategoryComplete(rows: TickRow[]): boolean {
  const { done, total } = detailProgress(rows);
  return total > 0 && done === total;
}

/** Done / total over the required categories only (header + toolbar counts). */
export function requiredProgress<R extends NamedTickRow>(
  rowsByCat: Map<string, R[]>,
  isRequired: (cat: string) => boolean,
): { done: number; total: number } {
  let done = 0;
  let total = 0;
  for (const [cat, rows] of Array.from(rowsByCat.entries())) {
    if (!isRequired(cat)) continue;
    const p = detailProgress(rows);
    done += p.done;
    total += p.total;
  }
  return { done, total };
}

/**
 * "Mark all done": what to send, and how to put it back. The undo restores
 * each row's own Required / Done pair, so rows are grouped by that pair (at
 * most four bulk writes, never one per row).
 */
export function markAllDonePlan<R extends NamedTickRow & { id: string }>(rows: R[]): {
  ids: string[];
  undo: { ids: string[]; changes: { required: boolean | null; completed: boolean } }[];
} {
  const named = rows.filter((r) => String(r.categoryName ?? "").trim());
  const ids = named.filter((r) => !(r.completed && r.required !== false)).map((r) => r.id);
  const groups = new Map<string, { ids: string[]; changes: { required: boolean | null; completed: boolean } }>();
  for (const r of named) {
    if (!ids.includes(r.id)) continue;
    const changes = { required: r.required ?? null, completed: !!r.completed };
    const k = JSON.stringify(changes);
    const g = groups.get(k) ?? { ids: [], changes };
    g.ids.push(r.id);
    groups.set(k, g);
  }
  return { ids, undo: Array.from(groups.values()) };
}

// ── Labour ────────────────────────────────────────────────────────────────

type LabourCat = { isRequired?: boolean | null; status?: string | null; totalHours?: number | string | null };

/** A labour category is required unless flagged off (or the old 'not_required' status). */
export function labourCategoryRequired(c: LabourCat): boolean {
  return c.isRequired !== false && c.status !== "not_required";
}

/** Job total over required categories, and how many were left out. */
export function labourJobTotal(cats: LabourCat[]): { hours: number; notRequired: number } {
  let hours = 0;
  let notRequired = 0;
  for (const c of cats) {
    if (labourCategoryRequired(c)) hours += Number(c.totalHours) || 0;
    else notRequired++;
  }
  return { hours, notRequired };
}

/** Labour's chip: only the two states now (Required is its own chip). */
export function labourCategoryStatus(s: string | null | undefined): "complete" | "not_complete" {
  return s === "complete" ? "complete" : "not_complete";
}

// ── Fast entry ──────────────────────────────────────────────────────────────

/** Pasted text → one item per non-blank line (trimmed). */
export function pastedItemLines(text: string, max = 500): string[] {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/\t+/g, " ").trim())
    .filter(Boolean)
    .slice(0, max);
}

/**
 * Round 9 §1.3: a Details group's state follows its items. A group with a
 * stored flag (r8, 0181) keeps it until someone ticks an item, then the flag
 * is brought into line with the items:
 *  - an item ticked Required in a group stored Not required → the group is Required;
 *  - the last Required item unticked in a group stored Required → Not required.
 * Returns the flag to store, or null when nothing needs writing. Opening a
 * group never calls this, so existing estimates keep their saved state.
 */
export function groupFlagAfterItemTick(
  rowsAfter: NamedTickRow[],
  flag: boolean | null | undefined,
  tickedRequired: boolean,
): boolean | null {
  if (typeof flag !== "boolean") return null; // no stored flag: already derived from items
  if (tickedRequired && flag === false) return true;
  if (!tickedRequired && flag === true && !inferredDetailRequired(rowsAfter)) return false;
  return null;
}

/**
 * Round 9 §1.4: the Required state a Details item starts with when it comes
 * from a template. "Starts as Required" (enote_templates.is_required) loads
 * Required; everything else loads Not required (false, not null, so it reads
 * as Not required under the r8 "null = required" rule).
 */
export function templateItemStartsRequired(isRequired: boolean | null | undefined): boolean {
  return isRequired === true;
}
