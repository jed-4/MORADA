/**
 * The "Total Ex GST" column of an exported estimate/template sheet.
 *
 * An assembly line holds no money of its own — its components do — so the sheet
 * showed it at $0 with the cost scattered below. Here the assembly row carries
 * what its components add up to and those components leave the cell BLANK, so
 * the column reads properly and still sums to the builder cost, never twice.
 *
 * Export-only. The importer has no field by this name and must not gain one:
 * the rolled-up figure read back as a cost would be counted on top of the
 * components it came from. That is also why an assembly row's Unit Cost goes
 * out empty rather than rolled up.
 */
export const SHEET_TOTAL_HEADER = "Total Ex GST";

export function sheetTotals<T extends { id: string; parentItemId?: string | null; assemblyId?: string | null }>(
  lines: T[],
  costOf: (line: T) => number,
): Map<string, number | ""> {
  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const assemblies = new Set(lines.filter((l) => l.assemblyId && !l.parentItemId).map((l) => l.id));
  const rolled = new Map<string, number>();
  lines.forEach((l) => {
    if (l.parentItemId && assemblies.has(l.parentItemId)) {
      rolled.set(l.parentItemId, (rolled.get(l.parentItemId) ?? 0) + costOf(l));
    }
  });
  return new Map(lines.map((l): [string, number | ""] => {
    if (assemblies.has(l.id)) return [l.id, round2(rolled.get(l.id) ?? 0)];
    if (l.parentItemId && assemblies.has(l.parentItemId)) return [l.id, ""];
    return [l.id, round2(costOf(l))];
  }));
}
