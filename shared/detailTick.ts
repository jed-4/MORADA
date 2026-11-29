/**
 * The one tick on a Details row. It is two stored columns read together:
 *
 *   required      in the job, still to do   (soft tick)   required true OR null
 *   completed     done                      (green tick)  completed
 *   not_required  ruled out                 (−)           required false
 *
 * `null` (never touched — seeded rows, rows added by hand) reads as required:
 * a row nobody has ruled out is still to be looked at. Ruled out wins over
 * done, so a row can't be both.
 */
export type DetailTick = "required" | "completed" | "not_required";
type TickRow = { required?: boolean | null; completed?: boolean | null };

export function detailTickOf(r: TickRow): DetailTick {
  if (r.required === false) return "not_required";
  return r.completed ? "completed" : "required";
}

/** What to store for a tick. Always both columns, so no stale half survives. */
export function detailTickFields(t: DetailTick): { required: boolean; completed: boolean } {
  return { required: t !== "not_required", completed: t === "completed" };
}

/** Done out of what's in the job; ruled-out rows are in neither number. */
export function detailProgress(rows: TickRow[]): { done: number; total: number } {
  const ticks = rows.map(detailTickOf).filter((t) => t !== "not_required");
  return { done: ticks.filter((t) => t === "completed").length, total: ticks.length };
}
