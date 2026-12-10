/**
 * Company dashboard (Business → Overview) money definitions and date windows.
 *
 *   shared/businessMoney.ts  — revenue / collected / cost / margin
 *   shared/businessPeriod.ts — YTD and "year" are the FINANCIAL year (1 July)
 *   shared/projectCost.ts    — billCostExGstCents / timesheetLabourCents, so the
 *                              dashboard's cost equals the Budget page's Spent
 *
 * Run: npx tsx server/__tests__/business-money.test.ts
 */
import assert from "node:assert";
import {
  sumRows,
  rowsInRange,
  sumByMonth,
  sumByProject,
  marginPercent,
  exGstShareCents,
  addPair,
  subPair,
  compareWorstMarginFirst,
  type MoneyRow,
} from "@shared/businessMoney";
import {
  businessPeriodRange,
  financialYearEnd,
  financialYearLabel,
  financialYearMonths,
  financialYearStart,
  fyStartMonthFrom,
  kpiPeriodRange,
  sameTimeLastYearRange,
  parseBusinessPeriod,
} from "@shared/businessPeriod";
import {
  allocateLabourCents,
  billCostExGstCents,
  computeProjectCost,
  timesheetLabourCents,
} from "@shared/projectCost";

let passed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}`);
    throw err;
  }
}

const row = (projectId: string | null, ymd: string, ex: number, inc: number): MoneyRow => {
  const [y, m, d] = ymd.split("-").map(Number);
  return { projectId, date: new Date(y, m - 1, d), exGstCents: ex, incGstCents: inc };
};
const day = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

console.log("money definitions");

check("a GST-free invoice's payment stays whole ex GST", () => {
  assert.strictEqual(exGstShareCents(50_000, 100_000, 0), 50_000);
});

check("a part payment takes the invoice's own GST ratio", () => {
  // $11,000 inc ($1,000 GST); $5,500 paid → $5,000 ex.
  assert.strictEqual(exGstShareCents(550_000, 1_100_000, 100_000), 500_000);
});

check("a zero-total invoice doesn't divide by zero", () => {
  assert.strictEqual(exGstShareCents(1_000, 0, 0), 1_000);
});

check("margin is ex GST, null without revenue, negative on a loss", () => {
  assert.strictEqual(marginPercent(100_000, 75_000), 25);
  assert.strictEqual(marginPercent(0, 10_000), null);
  assert.strictEqual(marginPercent(100_000, 120_000), -20);
});

check("margin does not move when the GST switch flips (it never reads inc)", () => {
  const revenue = sumRows([row("p1", "2026-10-01", 10_000_000, 11_000_000)]);
  const cost = sumRows([row("p1", "2026-10-02", 6_000_000, 6_600_000)]);
  assert.strictEqual(marginPercent(revenue.exGstCents, cost.exGstCents), 40);
  // The inc figures would give the same answer only by coincidence of a
  // uniform 10%; labour has no GST, so inc-based margins drift.
  const labour = sumRows([row("p1", "2026-10-03", 1_000_000, 1_000_000)]);
  const total = addPair(cost, labour);
  assert.strictEqual(marginPercent(revenue.exGstCents, total.exGstCents), 30);
  assert.notStrictEqual(((revenue.incGstCents - total.incGstCents) / revenue.incGstCents) * 100, 30);
});

check("unpaid bills count as cost (margin doesn't wait for payment)", () => {
  const revenue = sumRows([row("p1", "2026-10-01", 10_000_000, 11_000_000)]);
  const bills = sumRows([
    row("p1", "2026-10-02", 2_000_000, 2_200_000), // paid
    row("p1", "2026-10-03", 4_000_000, 4_400_000), // awaiting payment
  ]);
  const labour = sumRows([row("p1", "2026-10-04", 1_000_000, 1_000_000)]);
  assert.strictEqual(marginPercent(revenue.exGstCents, addPair(bills, labour).exGstCents), 30);
});

check("range is inclusive at both ends", () => {
  const rows = [row(null, "2026-09-30", 1, 1), row(null, "2026-10-01", 2, 2), row(null, "2026-10-31", 4, 4), row(null, "2026-11-01", 8, 8)];
  const inOct = rowsInRange(rows, new Date(2026, 9, 1), new Date(2026, 9, 31, 23, 59, 59, 999));
  assert.strictEqual(sumRows(inOct).exGstCents, 6);
});

check("month buckets use local time keys", () => {
  const byMonth = sumByMonth([row(null, "2026-10-01", 1, 1), row(null, "2026-10-31", 2, 2), row(null, "2026-11-01", 4, 4)]);
  assert.deepStrictEqual(byMonth.get("2026-10"), { exGstCents: 3, incGstCents: 3 });
  assert.deepStrictEqual(byMonth.get("2026-11"), { exGstCents: 4, incGstCents: 4 });
});

check("project buckets drop project-less rows", () => {
  const byProject = sumByProject([row("a", "2026-10-01", 1, 1), row(null, "2026-10-01", 9, 9), row("a", "2026-10-02", 2, 2)]);
  assert.strictEqual(byProject.size, 1);
  assert.deepStrictEqual(byProject.get("a"), { exGstCents: 3, incGstCents: 3 });
});

check("net position subtracts both bases", () => {
  assert.deepStrictEqual(
    subPair({ exGstCents: 1_000, incGstCents: 1_100 }, { exGstCents: 400, incGstCents: 440 }),
    { exGstCents: 600, incGstCents: 660 },
  );
});

console.log("cost agrees with the Budget page");

check("a bill's cost is the sum of its lines ex GST; no lines → subtotal; credits negative", () => {
  const bill = { billType: "bill", taxMode: "exclusive", subtotal: 30_000 };
  const lines = [
    { total: 10_000, tax: "GST on expenses" },
    { total: 20_000, tax: "GST on expenses" },
  ];
  assert.strictEqual(billCostExGstCents(bill, lines), 30_000);
  assert.strictEqual(billCostExGstCents(bill, []), 30_000);
  assert.strictEqual(billCostExGstCents({ ...bill, billType: "credit" }, lines), -30_000);
  assert.strictEqual(billCostExGstCents({ ...bill, billType: "credit" }, []), -30_000);
});

check("an inc-GST bill's lines are stripped of GST, not the subtotal", () => {
  const bill = { billType: "bill", taxMode: "inclusive", subtotal: 99_999 };
  // $110 inc GST → $100 ex.
  assert.strictEqual(billCostExGstCents(bill, [{ total: 11_000, tax: "GST on expenses" }]), 10_000);
});

check("PO-costed timesheets cost nothing here (their cost is the subbie's bill)", () => {
  assert.strictEqual(timesheetLabourCents({ total: "480.00", poStatus: null }), 48_000);
  assert.strictEqual(timesheetLabourCents({ total: "480.00", poStatus: "on_po" }), 0);
  assert.strictEqual(timesheetLabourCents({ total: "480.00", poStatus: "awaiting_po" }), 0);
});

check("per-bill + per-timesheet totals equal computeProjectCost's Spent to the cent", () => {
  const bills = [
    { id: "b1", billType: "bill", taxMode: "exclusive", subtotal: 12_345 },
    { id: "b2", billType: "bill", taxMode: "inclusive", subtotal: 0 },
    { id: "b3", billType: "credit", taxMode: "exclusive", subtotal: 1_001 },
    { id: "b4", billType: "bill", taxMode: "exclusive", subtotal: 7_777 }, // no lines
  ];
  const billLines = [
    { billId: "b1", costCodeId: "cc1", total: 10_000, tax: "GST on expenses" },
    { billId: "b1", costCodeId: null, total: 2_345, tax: "GST Free Expenses" },
    { billId: "b2", costCodeId: "cc2", total: 3_333, tax: "GST on expenses" },
    { billId: "b2", costCodeId: "cc1", total: 6_667, tax: "GST on expenses" },
    { billId: "b3", costCodeId: "cc1", total: 1_001, tax: "GST on expenses" },
  ];
  const timesheets = [
    { id: "t1", total: "123.45", costCodeId: "cc1", workItemId: null, poStatus: null },
    { id: "t2", total: "300", costCodeId: null, workItemId: null, poStatus: "on_po" },
    { id: "t3", total: "99.99", costCodeId: null, workItemId: null, poStatus: null },
  ];
  const splits = [
    { timesheetId: "t1", costCodeId: "cc1", total: "60", duration: "2" },
    { timesheetId: "t1", costCodeId: "cc2", total: "63.45", duration: "2" },
  ];
  const budget = computeProjectCost({
    costCodes: [
      { id: "cc1", code: "100", title: "One", categoryId: null },
      { id: "cc2", code: "200", title: "Two", categoryId: null },
    ],
    categories: [],
    estimateItems: [],
    variationItems: [],
    bills,
    billLines,
    labour: allocateLabourCents({ timesheets, splits, workItemCostCode: new Map() }),
    committed: [],
  });

  const dashBills = bills.reduce((s, b) => s + billCostExGstCents(b, billLines.filter((l) => l.billId === b.id)), 0);
  const dashLabour = timesheets.reduce((s, t) => s + timesheetLabourCents(t), 0);
  assert.strictEqual(dashBills, budget.totals.billsCents);
  assert.strictEqual(dashLabour, budget.totals.labourCents);
  assert.strictEqual(dashBills + dashLabour, budget.totals.spentCents);
});

console.log("financial year (YTD from 1 July)");

check("the financial year starts on 1 July", () => {
  assert.strictEqual(ymd(financialYearStart(day("2026-12-03"))), "2026-07-01");
  assert.strictEqual(ymd(financialYearStart(day("2026-07-01"))), "2026-07-01");
  // 30 June is the LAST day of the previous financial year.
  assert.strictEqual(ymd(financialYearStart(day("2026-06-30"))), "2025-07-01");
  assert.strictEqual(ymd(financialYearStart(day("2027-01-15"))), "2026-07-01");
});

check("the financial year ends on 30 June, and is named by that year", () => {
  const end = financialYearEnd(day("2026-12-03"));
  assert.strictEqual(ymd(end), "2027-06-30");
  assert.strictEqual(end.getHours(), 23);
  assert.strictEqual(financialYearLabel(day("2026-12-03")), "FY27");
  assert.strictEqual(financialYearLabel(day("2026-06-30")), "FY26");
});

check("YTD starts on 1 July, never 1 January", () => {
  const { from, to } = businessPeriodRange("ytd", new Date(2026, 11, 3, 10, 0));
  assert.strictEqual(ymd(from), "2026-07-01");
  assert.strictEqual(ymd(to), "2026-12-03");
  const jan = businessPeriodRange("ytd", new Date(2027, 1, 10));
  assert.strictEqual(ymd(jan.from), "2026-07-01");
});

check("'year' is the whole financial year", () => {
  const { from, to } = businessPeriodRange("year", day("2026-12-03"));
  assert.strictEqual(ymd(from), "2026-07-01");
  assert.strictEqual(ymd(to), "2027-06-30");
});

check("the KPI tiles' 'year' is financial year to date", () => {
  const now = new Date(2026, 11, 3, 10, 0);
  const { start, end } = kpiPeriodRange("year", now);
  assert.strictEqual(ymd(start), "2026-07-01");
  // End of today, the same as the Financial Summary's ranges.
  assert.strictEqual(end.getTime(), new Date(2026, 11, 3, 23, 59, 59, 999).getTime());
});

check("last year is like for like: same window, cut off at today's date", () => {
  const now = new Date(2026, 11, 8, 10, 0);
  const y = sameTimeLastYearRange("year", now);
  assert.strictEqual(ymd(y.start), "2025-07-01");
  assert.strictEqual(ymd(y.end), "2025-12-08");
  assert.strictEqual(y.end.getHours(), 23);
  assert.strictEqual(ymd(y.fullEnd), "2026-06-30");
  const q = sameTimeLastYearRange("quarter", now);
  assert.deepStrictEqual([ymd(q.start), ymd(q.end), ymd(q.fullEnd)], ["2025-10-01", "2025-12-08", "2025-12-31"]);
  const m = sameTimeLastYearRange("month", now);
  assert.deepStrictEqual([ymd(m.start), ymd(m.end), ymd(m.fullEnd)], ["2025-12-01", "2025-12-08", "2025-12-31"]);
});

check("29 Feb compares with 28 Feb last year", () => {
  const r = sameTimeLastYearRange("month", new Date(2028, 1, 29, 9));
  assert.deepStrictEqual([ymd(r.start), ymd(r.end), ymd(r.fullEnd)], ["2027-02-01", "2027-02-28", "2027-02-28"]);
});

check("a financial year starting in January", () => {
  const r = sameTimeLastYearRange("year", new Date(2026, 11, 8), 1);
  assert.deepStrictEqual([ymd(r.start), ymd(r.end), ymd(r.fullEnd)], ["2025-01-01", "2025-12-08", "2025-12-31"]);
});

check("month and quarter windows", () => {
  assert.strictEqual(ymd(businessPeriodRange("month", day("2026-12-03")).from), "2026-12-01");
  assert.strictEqual(ymd(businessPeriodRange("quarter", day("2026-12-03")).from), "2026-10-01");
  assert.strictEqual(ymd(kpiPeriodRange("quarter", day("2026-08-20")).start), "2026-07-01");
});

check("revenue-trends YTD buckets run July to this month", () => {
  const months = financialYearMonths(day("2026-12-03")).map(ymd);
  assert.deepStrictEqual(months, ["2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
  assert.deepStrictEqual(financialYearMonths(day("2026-07-15")).map(ymd), ["2026-07-01"]);
});

check("the company's Financial Year Start setting is honoured; default is July", () => {
  assert.strictEqual(fyStartMonthFrom("07-01"), 7);
  assert.strictEqual(fyStartMonthFrom(null), 7);
  assert.strictEqual(fyStartMonthFrom("garbage"), 7);
  assert.strictEqual(fyStartMonthFrom("13-01"), 7);
  assert.strictEqual(fyStartMonthFrom("04-01"), 4);
  assert.strictEqual(ymd(financialYearStart(day("2026-12-03"), 4)), "2026-04-01");
});

check("an unknown period means YTD", () => {
  assert.strictEqual(parseBusinessPeriod(undefined), "ytd");
  assert.strictEqual(parseBusinessPeriod("calendar"), "ytd");
  assert.strictEqual(parseBusinessPeriod("year"), "year");
});

check("Profitability lists the worst jobs first, uninvoiced jobs at the top", () => {
  const jobs = [
    { name: "healthy", margin: 32, costs: 100 },
    { name: "loss", margin: -12.5, costs: 50 },
    { name: "uninvoiced small", margin: null, costs: 10 },
    { name: "uninvoiced big", margin: null, costs: 900 },
    { name: "thin", margin: 4, costs: 70 },
  ];
  assert.deepStrictEqual(
    [...jobs].sort(compareWorstMarginFirst).map((j) => j.name),
    ["uninvoiced big", "uninvoiced small", "loss", "thin", "healthy"],
  );
});

console.log(`\nbusiness-money: ${passed} passed`);
