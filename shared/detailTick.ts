/**
 * The one tick on a Details row. It is two stored columns read together:
 *
 *   not_required  not in the job   (empty circle)   required false
 *   required      still to do      (soft tick)      required true, or null
 *   completed     done             (green tick)     completed
 *
 * Round 8 (E2): `null` (never touched — seeded rows, template rows, rows added
 * by hand) now reads as REQUIRED, the same as the rail always did. On prod 43 of
 * 47 estimates with Details had only null rows, so they counted 0/0. Only an
 * explicit false takes a row out of the job; it wins over done, so a row can't
 * be both.
 */
export type DetailTick = "required" | "completed" | "not_required";
type TickRow = { required?: boolean | null; completed?: boolean | null };

export function detailTickOf(r: TickRow): DetailTick {
  if (r.required === false) return "not_required";
  if (r.completed) return "completed";
  return "required";
}

/** What to store for a tick. Always both columns, so no stale half survives. */
export function detailTickFields(t: DetailTick): { required: boolean; completed: boolean } {
  return { required: t !== "not_required", completed: t === "completed" };
}

/**
 * What clicking the tick does: not required → required → done, then done ⇄
 * required. Dropping a row from the job is the separate − (or bulk Mark as), so
 * a click too many can't take a finished row out of the job.
 */
export function nextDetailTick(t: DetailTick): DetailTick {
  return t === "required" ? "completed" : "required";
}

/** A category is required as soon as any of its rows is required or done. */
export function detailGroupRequired(rows: TickRow[]): boolean {
  return rows.some((r) => detailTickOf(r) !== "not_required");
}

/** Done out of what's in the job; not-required rows are in neither number. */
export function detailProgress(rows: TickRow[]): { done: number; total: number } {
  const ticks = rows.map(detailTickOf).filter((t) => t !== "not_required");
  return { done: ticks.filter((t) => t === "completed").length, total: ticks.length };
}
