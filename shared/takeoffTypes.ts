/**
 * What a take-off item measures.
 *
 *   area     trace around it                 m²
 *   linear   trace along it                  lm
 *   wall     trace along it, × a height      m²   (wall tiles, linings)
 *   count    click each one                  each
 *   manual   type the figure
 *
 * Wall used to be a Linear item with a height. Those rows (and the same items
 * in saved templates) are read as `wall` rather than rewritten, so nothing had
 * to be migrated; saving one through Edit stores the new type.
 */
export function resolveTakeoffType(type: string, heightMm?: number | null): string {
  return type === "linear" && heightMm ? "wall" : type;
}

export function withTakeoffType<T extends { measurementType: string; heightMm?: number | null }>(m: T): T {
  const measurementType = resolveTakeoffType(m.measurementType, m.heightMm);
  return measurementType === m.measurementType ? m : { ...m, measurementType };
}

/** Drawn as a run of points, and each mark measured as a length. */
export function isLineTakeoffType(type: string): boolean {
  return type === "linear" || type === "wall";
}

/**
 * Whether marks drawn as one type still mean something as the other. A wall and
 * a linear item are both lengths; a polygon's area is not.
 */
export function takeoffMarksSurvive(from: string, to: string): boolean {
  return from === to || (isLineTakeoffType(from) && isLineTakeoffType(to));
}

const LABELS: Record<string, string> = { wall: "vertical wall" };

/** How a type reads in running text ("linear", "vertical wall"). */
export function takeoffTypeLabel(type: string): string {
  return LABELS[type] ?? type;
}
