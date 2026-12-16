/**
 * Scope page — the labour line under a scope group (stage).
 *
 * A group can be linked to one or more labour cost codes (stored on the stage
 * as `scope_stages.labour_trackers`). The line reads:
 *   "Labour · 126 Demolition  96.5 / 337 h · 30% complete"
 *
 * Every figure comes from the Budget → Forecast row for that code
 * (`ProjectCostRow.labour`, built by computeProjectCost / buildLabourForecast in
 * shared/projectCost.ts). Nothing is recalculated here, so the line and the
 * Forecast tab can never disagree:
 *   hours used     = labour.hoursSpent     (approved staff timesheets)
 *   budgeted hours = labour.budgetedHours  (the Forecast's hours column)
 *   % complete     = labour.percentComplete (the Forecast's "% done")
 *
 * HOURS ONLY. `toScopeLabourCode` copies no cents, so the API that serves this
 * line can't leak $ to a role that may see hours but not costs.
 */
import type { ProjectCostRow } from "./projectCost";

export interface ScopeLabourCode {
  costCodeId: string;
  /** "126 Demolition" (the Forecast's "126 - Demolition" without the dash). */
  label: string;
  categoryId: string | null;
  hoursSpent: number;
  budgetedHours: number;
  percentComplete: number | null;
}

/** "126 - Demolition" → "126 Demolition". */
export const scopeLabourLabel = (forecastLabel: string) => forecastLabel.replace(/^(\S+)\s+-\s+/, "$1 ");

/** The labour-flagged cost rows from the Forecast, as hours-only codes. */
export function toScopeLabourCodes(rows: ProjectCostRow[]): ScopeLabourCode[] {
  return rows
    .filter((r) => r.kind === "costCode" && r.costCodeId && r.labour)
    .map((r) => ({
      costCodeId: r.costCodeId!,
      label: scopeLabourLabel(r.label),
      categoryId: r.categoryId,
      hoursSpent: r.labour!.hoursSpent,
      budgetedHours: r.labour!.budgetedHours,
      percentComplete: r.labour!.percentComplete,
    }));
}

/**
 * Colour thresholds, in percentage points of "hours used %" ahead of
 * "% complete". Amber past `amberPoints`, red past `redPoints`.
 */
export const SCOPE_LABOUR_THRESHOLDS = { amberPoints: 10, redPoints: 25 } as const;

export type ScopeLabourTone = "neutral" | "amber" | "red";

export interface ScopeLabourSummary {
  codes: ScopeLabourCode[];
  hoursSpent: number;
  budgetedHours: number;
  /** Budget-weighted % complete; null unless every linked code has one. */
  percentComplete: number | null;
  /** hours used ÷ budgeted, as a %; null with no budget. */
  usedPercent: number | null;
  tone: ScopeLabourTone;
}

/**
 * red     — hours used past budget, or used % more than 25 points ahead of % complete
 * amber   — used % more than 10 points ahead of % complete
 * neutral — otherwise. With no % complete, only over-budget colours (red).
 */
export function scopeLabourTone(
  hoursSpent: number,
  budgetedHours: number,
  percentComplete: number | null,
  t: { amberPoints: number; redPoints: number } = SCOPE_LABOUR_THRESHOLDS,
): ScopeLabourTone {
  if (hoursSpent > budgetedHours) return "red";
  if (percentComplete == null || budgetedHours <= 0) return "neutral";
  // Rounded so an exact boundary (55 h of 100 at 30%) isn't tipped by float noise.
  const ahead = Math.round(((hoursSpent / budgetedHours) * 100 - percentComplete) * 100) / 100;
  if (ahead > t.redPoints) return "red";
  if (ahead > t.amberPoints) return "amber";
  return "neutral";
}

/** Sum the linked codes. Codes the user can't see are simply absent. */
export function summariseScopeLabour(codes: ScopeLabourCode[]): ScopeLabourSummary | null {
  if (codes.length === 0) return null;
  const hoursSpent = codes.reduce((s, c) => s + c.hoursSpent, 0);
  const budgetedHours = codes.reduce((s, c) => s + c.budgetedHours, 0);
  let percentComplete: number | null = null;
  if (codes.every((c) => c.percentComplete != null)) {
    percentComplete = codes.length === 1
      ? codes[0].percentComplete
      : budgetedHours > 0
        ? Math.round((codes.reduce((s, c) => s + c.percentComplete! * c.budgetedHours, 0) / budgetedHours) * 100) / 100
        : null;
  }
  return {
    codes,
    hoursSpent,
    budgetedHours,
    percentComplete,
    usedPercent: budgetedHours > 0 ? (hoursSpent / budgetedHours) * 100 : null,
    tone: scopeLabourTone(hoursSpent, budgetedHours, percentComplete),
  };
}
