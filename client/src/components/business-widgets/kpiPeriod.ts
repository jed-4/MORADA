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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2025-07-01" → a local date (not UTC, which would shift the day). */
function parseYmd(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** "1 – 8 Dec 2025", "1 Jul – 8 Dec 2025", "1 Jul 2025 – 8 Mar 2026". */
export function formatDateSpan(fromYmd: string, toYmd: string): string | null {
  const a = parseYmd(fromYmd);
  const b = parseYmd(toYmd);
  if (!a || !b) return null;
  const end = `${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  if (a.getFullYear() !== b.getFullYear()) return `${a.getDate()} ${MONTHS[a.getMonth()]} ${a.getFullYear()} – ${end}`;
  if (a.getMonth() !== b.getMonth()) return `${a.getDate()} ${MONTHS[a.getMonth()]} – ${end}`;
  return `${a.getDate()} – ${end}`;
}

/** The last-year column's header: like-for-like, so "YTD" / "same time". */
export function lastYearColumnLabel(period: KPIPeriod): string {
  return period === "year" ? "Last FY YTD" : "Same time LY";
}

/** "Full year" / "Full quarter" / "Full month", for the tooltip. */
export function fullPeriodWord(period: KPIPeriod): string {
  return period === "year" ? "Full year" : period === "quarter" ? "Full quarter" : "Full month";
}
