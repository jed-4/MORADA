/**
 * Labour rules (Details + Labour tune-up §11). Pure, so tests can run them.
 *
 * A row COUNTS only when it has an item, a number of men and hours: a
 * template row with 0 hours is a prompt, not work, so it adds nothing and is
 * drawn muted. Total = men × hours.
 */

export interface LabourRowLike {
  description?: string | null;
  numMen?: number | null;
  hoursPerMan?: number | null;
}

export function labourRowCounts(t: LabourRowLike): boolean {
  return !!String(t.description ?? "").trim() && Number(t.numMen) > 0 && Number(t.hoursPerMan) > 0;
}

/** Men × hours for a row that counts, else 0. */
export function labourRowTotal(t: LabourRowLike): number {
  return labourRowCounts(t) ? Number(t.numMen) * Number(t.hoursPerMan) : 0;
}

export function labourHours(rows: LabourRowLike[]): number {
  return rows.reduce((n, r) => n + labourRowTotal(r), 0);
}

export type LabourStatus = "not_required" | "not_complete" | "complete";

export const LABOUR_STATUS_LABEL: Record<LabourStatus, string> = {
  not_required: "Not required",
  not_complete: "Not complete",
  complete: "Complete",
};

/** The stored status, read safely (anything unknown is "not complete"). */
export function labourStatusOf(s: string | null | undefined): LabourStatus {
  return s === "not_required" || s === "complete" ? s : "not_complete";
}

/** "1,234.5" — hours to one decimal place, no trailing ".0". */
export function formatHours(h: number): string {
  const r = Math.round(h * 10) / 10;
  return r.toLocaleString("en-AU", { maximumFractionDigits: 1 });
}
