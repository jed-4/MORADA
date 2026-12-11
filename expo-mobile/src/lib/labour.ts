/** Shared hour formatting for Labour hours (P17) and Labour code detail (P18). */

export const hoursNum = (v?: string | null) => parseFloat(v || '0') || 0;

/** "1.8", "20.5", "0": one decimal at most, no unit. */
export const fmtHours = (n: number) =>
  (Math.round(n * 10) / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });

/** Hours booked past the budget (a code with no budget but time booked counts too). */
export const isOverBudget = (budgeted: number, used: number) => {
  // Compare at display precision, so "48 / 48h" never shows red with "+0h over".
  const r = (n: number) => Math.round(n * 10) / 10;
  return r(used) > r(budgeted) && r(used) > 0;
};

/** "Labour – Framing" → "Framing": the screen is already about labour. */
export const shortLabourTitle = (t: string) => t.replace(/^labour\s*[–—-]\s*/i, '');

/** The fields of GET /api/projects/:id/timesheets that decide which code an hour belongs to. */
export interface LabourTimesheet {
  duration: string;
  status: string;
  costCodeId: string | null;
  costCodeSplits?: { costCodeId: string; duration: string }[];
  /** Cost code of the linked estimate work item (mobile clock-ins). Missing on older servers. */
  resolvedCostCodeId?: string | null;
}

/**
 * Hours this timesheet booked to the code. Same rule as the server's labour
 * budget (server/storage.ts recalculateLabourHoursBudget): split rows win;
 * otherwise the timesheet's own cost code; otherwise the cost code of its
 * linked work item, which the server resolves. Only submitted and approved
 * time counts, so the list adds up to "Used".
 */
export function hoursForCode(ts: LabourTimesheet, costCodeId: string): number {
  if (ts.status !== 'submitted' && ts.status !== 'approved') return 0;
  const splits = ts.costCodeSplits ?? [];
  if (splits.length > 0) {
    return splits.filter(s => s.costCodeId === costCodeId).reduce((sum, s) => sum + hoursNum(s.duration), 0);
  }
  return (ts.costCodeId || ts.resolvedCostCodeId) === costCodeId ? hoursNum(ts.duration) : 0;
}

/** True when the server sent no resolvedCostCodeId, so some hours can't be matched to a code. */
export const missesResolvedCodes = (list: LabourTimesheet[]) => list.some(t => t.resolvedCostCodeId === undefined);
