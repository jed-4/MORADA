/**
 * Hiding pay on timesheets. One place, so every timesheet response strips the
 * same fields: `total` is hours × rate and a split carries its own rate and
 * total, so each of them gives the rate away just as hourlyRate does.
 *
 * Fields are removed, not zeroed: a $0 would read as a real figure. Nothing is
 * lost on the way back in — the server re-prices a non-admin's save from the
 * person's profile and re-stamps splits from their timesheet.
 */
export function stripSplitPay(split: any): any {
  const { hourlyRate, total, ...rest } = split;
  return rest;
}

export function stripTimesheetPay(ts: any): any {
  const { hourlyRate, total, totalCost, costPerHour, ...rest } = ts;
  return Array.isArray(rest.costCodeSplits)
    ? { ...rest, costCodeSplits: rest.costCodeSplits.map(stripSplitPay) }
    : rest;
}

/**
 * Pages that put labour into a money document (an allowance, a variation, a
 * cost-plus claim) need the dollars to add it up, so a role permitted to do
 * that keeps the totals and loses only the hourly rate — as it always has.
 */
export function stripTimesheetRateOnly(ts: any): any {
  const { hourlyRate, totalCost, costPerHour, ...rest } = ts;
  return rest;
}

/** An allowance allocation's dollars ÷ its hours is a rate as well. */
export function stripAllocationPay(allocation: any): any {
  const { amount, chargeRateCents, costRateCents, ...rest } = allocation;
  return rest;
}
