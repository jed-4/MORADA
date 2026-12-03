import type { KPIPeriod } from "./kpiDefinitions";
import { DEFAULT_FY_START_MONTH, kpiPeriodRange } from "@shared/businessPeriod";

export interface PeriodRange {
  start: Date;
  end: Date;
}

/** Same window the server uses (shared/businessPeriod.ts): "year" = financial year to date. */
export function getPeriodRange(
  period: KPIPeriod,
  fyStartMonth: number = DEFAULT_FY_START_MONTH,
  now: Date = new Date(),
): PeriodRange {
  return kpiPeriodRange(period, now, fyStartMonth);
}

export function getPeriodLabel(period: KPIPeriod): string {
  if (period === "month") return "This month";
  if (period === "quarter") return "This quarter";
  return "Financial year to date";
}
