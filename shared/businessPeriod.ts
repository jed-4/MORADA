// Date windows for the company dashboard (Business → Overview).
//
// "Year" means the FINANCIAL year everywhere on the dashboard — in Australia
// 1 July to 30 June (Jed, 2026-12-03). Some widgets used to start "YTD" on
// 1 January. The start month comes from the company's Financial Year Start
// setting (company_settings.fiscal_year_start, default "07-01"), so a company
// with a different year still gets its own.
//
// Server and client both import this, so a widget's label and the server's
// date range cannot disagree.

/** July. */
export const DEFAULT_FY_START_MONTH = 7;

/** "07-01" → 7. Anything unreadable falls back to July. */
export function fyStartMonthFrom(setting: string | null | undefined): number {
  const m = parseInt(String(setting ?? "").split("-")[0] || "", 10);
  return m >= 1 && m <= 12 ? m : DEFAULT_FY_START_MONTH;
}

/** Midnight on the first day of the financial year `now` falls in. */
export function financialYearStart(now: Date = new Date(), fyStartMonth: number = DEFAULT_FY_START_MONTH): Date {
  const month = now.getMonth() + 1;
  const year = month >= fyStartMonth ? now.getFullYear() : now.getFullYear() - 1;
  return new Date(year, fyStartMonth - 1, 1);
}

/** The last millisecond of the financial year `now` falls in (30 June 23:59:59.999 for July). */
export function financialYearEnd(now: Date = new Date(), fyStartMonth: number = DEFAULT_FY_START_MONTH): Date {
  const start = financialYearStart(now, fyStartMonth);
  return new Date(start.getFullYear() + 1, start.getMonth(), 1, 0, 0, 0, -1);
}

/**
 * Financial-year label, named by the year it ENDS in, as the ATO does:
 * 1 Jul 2026 – 30 Jun 2027 is "FY27".
 */
export function financialYearLabel(now: Date = new Date(), fyStartMonth: number = DEFAULT_FY_START_MONTH): string {
  const end = financialYearEnd(now, fyStartMonth);
  return `FY${String(end.getFullYear()).slice(-2)}`;
}

export type BusinessPeriod = "month" | "quarter" | "ytd" | "year";

export function parseBusinessPeriod(value: unknown): BusinessPeriod {
  return value === "month" || value === "quarter" || value === "year" ? value : "ytd";
}

/**
 * month   = 1st of this month → end of today
 * quarter = 1st of this quarter → end of today (calendar quarters line up with
 *           financial-year quarters when the year starts in Jan/Apr/Jul/Oct)
 * ytd     = start of this financial year → end of today
 * year    = the whole financial year (to 30 June)
 */
export function businessPeriodRange(
  period: BusinessPeriod,
  now: Date = new Date(),
  fyStartMonth: number = DEFAULT_FY_START_MONTH,
): { from: Date; to: Date } {
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  switch (period) {
    case "month":
      return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: endOfToday };
    case "quarter":
      return { from: new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1), to: endOfToday };
    case "year":
      return { from: financialYearStart(now, fyStartMonth), to: financialYearEnd(now, fyStartMonth) };
    case "ytd":
    default:
      return { from: financialYearStart(now, fyStartMonth), to: endOfToday };
  }
}

/**
 * The KPI tiles' periods: month and quarter to date, and "year" = financial
 * year to date. `end` is now.
 */
export function kpiPeriodRange(
  period: "month" | "quarter" | "year",
  now: Date = new Date(),
  fyStartMonth: number = DEFAULT_FY_START_MONTH,
): { start: Date; end: Date } {
  // End of today, the same as the Financial Summary's ranges, so a figure
  // dated later today is in both.
  const end = endOfDay(now);
  if (period === "month") return { start: new Date(now.getFullYear(), now.getMonth(), 1), end };
  if (period === "quarter") return { start: new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1), end };
  return { start: financialYearStart(now, fyStartMonth), end };
}

/** First-of-month dates from the start of the financial year to this month, inclusive. */
export function financialYearMonths(now: Date = new Date(), fyStartMonth: number = DEFAULT_FY_START_MONTH): Date[] {
  const out: Date[] = [];
  const thisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  let cursor = financialYearStart(now, fyStartMonth);
  while (cursor <= thisMonth) {
    out.push(cursor);
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
  }
  return out;
}

/** 23:59:59.999 on `d`'s day. */
function endOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}

/**
 * `d` one year earlier, same day and month. 29 Feb becomes 28 Feb, since
 * last year had no 29th.
 */
export function sameDayLastYear(d: Date): Date {
  const year = d.getFullYear() - 1;
  const lastDay = new Date(year, d.getMonth() + 1, 0).getDate();
  return new Date(year, d.getMonth(), Math.min(d.getDate(), lastDay), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds());
}

/**
 * The KPI widget's last-year comparison, like for like (Jed, 2026-12-08).
 * The current period runs only to today, so comparing it with a whole
 * previous period made every year look worse until 30 June.
 *
 *   year    : 1 Jul – 8 Dec 2025 vs 1 Jul – 8 Dec 2026 (financial year to date)
 *   quarter : 1 Oct – 8 Dec 2025 vs 1 Oct – 8 Dec 2026 (same quarter, last year)
 *   month   : 1 – 8 Dec 2025 vs 1 – 8 Dec 2026 (same month, last year)
 *
 * `start`–`end` is that window. `fullStart`–`fullEnd` is the whole of last
 * year's matching period (the full FY, quarter or month), for the tooltip.
 */
export function sameTimeLastYearRange(
  period: "month" | "quarter" | "year",
  now: Date = new Date(),
  fyStartMonth: number = DEFAULT_FY_START_MONTH,
): { start: Date; end: Date; fullStart: Date; fullEnd: Date } {
  const { start: curStart } = kpiPeriodRange(period, now, fyStartMonth);
  const start = new Date(curStart.getFullYear() - 1, curStart.getMonth(), 1);
  const end = endOfDay(sameDayLastYear(now));
  const months = period === "month" ? 1 : period === "quarter" ? 3 : 12;
  const fullEnd = new Date(start.getFullYear(), start.getMonth() + months, 1, 0, 0, 0, -1);
  return { start, end, fullStart: start, fullEnd };
}
