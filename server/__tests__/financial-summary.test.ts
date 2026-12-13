/**
 * Financial Summary widget maths (shared/financialSummary.ts) and the Xero
 * → plain-shape readers (server/services/financialSummary.ts).
 *
 * Run: npx tsx server/__tests__/financial-summary.test.ts
 */
import assert from "node:assert";
import {
  buildFinancialSummary,
  DEFAULT_FS_SETTINGS,
  fyStartKey,
  lastMondayOf,
  mondayOf,
  readFsSettings,
  readFsSections,
  sectionsFromParam,
  sectionsToParam,
  xeroPartsFor,
  ALL_FS_SECTIONS_ON,
  type FinancialSummaryRaw,
  type OpenDoc,
} from "@shared/financialSummary";
import { toGstDoc, toOpenDoc, xeroDateKey } from "../services/financialSummaryReaders";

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

const TODAY = "2026-12-08"; // a Tuesday
const doc = (contact: string, dueDate: string, dollars: number): OpenDoc => ({
  id: `${contact}-${dueDate}`,
  contact,
  reference: null,
  date: dueDate,
  dueDate,
  amountDueCents: dollars * 100,
});
const raw = (over: Partial<FinancialSummaryRaw> = {}): FinancialSummaryRaw => ({
  bankAccounts: [
    { id: "a", name: "Everyday", balanceCents: 10_000_000 },
    { id: "b", name: "Tax", balanceCents: 2_000_000 },
  ],
  mondayCents: { a: 9_000_000, b: 2_000_000 },
  receivables: [],
  bills: [],
  pnl: null,
  gstSales: [],
  gstPurchases: [],
  ...over,
});

console.log("dates");
check("weeks start on Monday", () => {
  assert.strictEqual(mondayOf("2026-12-08"), "2026-12-07");
  assert.strictEqual(mondayOf("2026-12-07"), "2026-12-07");
  assert.strictEqual(mondayOf("2026-12-13"), "2026-12-07"); // Sunday
});
check("'last Monday' on a Monday is the week before", () => {
  assert.strictEqual(lastMondayOf("2026-12-08"), "2026-12-07");
  assert.strictEqual(lastMondayOf("2026-12-07"), "2026-11-30");
});
check("Xero date formats", () => {
  assert.strictEqual(xeroDateKey("/Date(1765152000000+0000)/"), "2025-12-08");
  assert.strictEqual(xeroDateKey("2026-12-10T00:00:00"), "2026-12-10");
  assert.strictEqual(xeroDateKey(null), null);
});

console.log("settings");
check("odd saved values fall back to the defaults", () => {
  assert.deepStrictEqual(readFsSettings(undefined), DEFAULT_FS_SETTINGS);
  assert.strictEqual(readFsSettings({ weeks: 5 }).weeks, 6);
  assert.strictEqual(readFsSettings({ weeks: "12" }).weeks, 12);
  assert.strictEqual(readFsSettings({ bufferCents: -1 }).bufferCents, 5_000_000);
});

console.log("sections");
check("all on by default; odd values mean on; at least one stays on", () => {
  assert.deepStrictEqual(readFsSections(undefined), ALL_FS_SECTIONS_ON);
  assert.deepStrictEqual(readFsSections({ cash: "no" }), ALL_FS_SECTIONS_ON);
  assert.strictEqual(readFsSections({ pnl: false }).pnl, false);
  const allOff = { cash: false, forecast: false, comingIn: false, goingOut: false, pnl: false };
  assert.deepStrictEqual(readFsSections(allOff), ALL_FS_SECTIONS_ON);
  assert.deepStrictEqual(sectionsFromParam(""), ALL_FS_SECTIONS_ON);
});
check("the query param round-trips", () => {
  const s = { ...ALL_FS_SECTIONS_ON, comingIn: false, pnl: false };
  assert.strictEqual(sectionsToParam(s), "cash,forecast,goingOut");
  assert.deepStrictEqual(sectionsFromParam(sectionsToParam(s)), s);
});
check("only the Xero reads the sections need", () => {
  const off = { cash: false, forecast: false, comingIn: false, goingOut: false, pnl: false };
  const parts = (on: Partial<typeof off>) => Array.from(xeroPartsFor({ ...off, ...on })).sort();
  assert.deepStrictEqual(parts({ pnl: true }), ["gst", "pnl"]);
  assert.deepStrictEqual(parts({ cash: true }), ["banks", "banksMonday"]);
  assert.deepStrictEqual(parts({ comingIn: true, goingOut: true }), ["bills", "receivables"]);
  assert.deepStrictEqual(parts({ forecast: true }), ["banks", "bills", "receivables"]);
});

console.log("forecast");
check("cash total, overdue lands in week 1, past the horizon is left out", () => {
  const f = buildFinancialSummary(
    raw({
      receivables: [doc("Harlow", "2026-11-01", 1000), doc("Pryor", "2026-12-16", 500), doc("Late", "2027-03-01", 9999)],
      bills: [doc("Timber", "2026-12-10", 300), doc("Concrete", "2026-12-21", 20_000)],
    }),
    { today: TODAY, settings: DEFAULT_FS_SETTINGS },
  );
  assert.strictEqual(f.cash.totalCents, 12_000_000);
  const w = f.forecast.weeks;
  assert.strictEqual(w.length, 6);
  assert.strictEqual(w[0].start, "2026-12-07");
  assert.deepStrictEqual([w[0].inCents, w[0].outCents], [100_000, 30_000]);
  assert.strictEqual(w[1].inCents, 50_000);
  assert.strictEqual(w[2].outCents, 2_000_000);
  assert.strictEqual(w[0].closeCents, 12_070_000);
  assert.strictEqual(w[2].closeCents, 12_070_000 + 50_000 - 2_000_000);
  assert.deepStrictEqual(f.forecast.lowest, { index: 2, closeCents: 10_120_000 });
  assert.strictEqual(f.forecast.counts.receivables, 2);
});
check("claims and overheads only when switched on", () => {
  const claims = [{ date: "2026-12-14", amountCents: 1_000_000, label: "Stage 3" }];
  const overheads = [{ date: "2026-12-09", amountCents: -200_000, label: "Rent" }];
  const off = buildFinancialSummary(raw(), { today: TODAY, settings: DEFAULT_FS_SETTINGS, claims, overheads });
  assert.strictEqual(off.forecast.weeks[1].inCents, 0);
  const on = buildFinancialSummary(raw(), {
    today: TODAY,
    settings: { ...DEFAULT_FS_SETTINGS, claims: true, overheads: true },
    claims,
    overheads,
  });
  assert.strictEqual(on.forecast.weeks[1].inCents, 1_000_000);
  assert.strictEqual(on.forecast.weeks[0].outCents, 200_000);
  assert.deepStrictEqual([on.forecast.claimsCents, on.forecast.overheadsCents], [1_000_000, 200_000]);
});

console.log("coming in / going out");
check("aging buckets by days past due; top debtors grouped by contact", () => {
  const f = buildFinancialSummary(
    raw({
      receivables: [
        doc("Harlow", "2026-12-10", 400), // current, due this week
        doc("Harlow", "2026-11-20", 100), // 18 days
        doc("Pryor", "2026-10-20", 300), // 49 days
        doc("Nguyen", "2026-09-01", 50), // 98 days
        doc("Small", "2026-12-30", 10),
      ],
    }),
    { today: TODAY, settings: DEFAULT_FS_SETTINGS },
  );
  const c = f.comingIn;
  assert.strictEqual(c.owedCents, 86_000);
  assert.strictEqual(c.dueThisWeekCents, 40_000);
  assert.deepStrictEqual(c.aging, { currentCents: 41_000, d1to30Cents: 10_000, d31to60Cents: 30_000, d60plusCents: 5_000 });
  assert.deepStrictEqual(
    c.top.map((p) => [p.name, p.amountCents, p.daysOverdue]),
    [["Harlow", 50_000, 18], ["Pryor", 30_000, 49], ["Nguyen", 5_000, 98]],
  );
});
check("bills: this week includes overdue; next week is Mon–Sun after", () => {
  const f = buildFinancialSummary(
    raw({
      bills: [
        doc("Old", "2026-11-30", 100),
        doc("Timber", "2026-12-10", 912),
        doc("Roof", "2026-12-13", 495),
        doc("Next", "2026-12-14", 200),
        doc("Later", "2026-12-21", 999),
      ],
    }),
    { today: TODAY, settings: DEFAULT_FS_SETTINGS },
  );
  const g = f.goingOut;
  assert.deepStrictEqual([g.thisWeekCents, g.thisWeekCount], [150_700, 3]);
  assert.deepStrictEqual([g.nextWeekCents, g.nextWeekCount], [20_000, 1]);
  assert.deepStrictEqual(g.top.map((b) => b.name), ["Timber", "Roof", "Old"]);
  assert.strictEqual(g.top[2].overdue, true);
});

console.log("GST");
const sale = toGstDoc({
  DateString: "2026-10-15T00:00:00",
  Total: 1100,
  TotalTax: 100,
  Payments: [{ Date: "/Date(1764806400000+0000)/", Amount: 550 }], // 4 Dec 2025 — outside
})!;
check("readers: open docs need an amount due; GST docs keep payments", () => {
  assert.strictEqual(toOpenDoc({ AmountDue: 0, DateString: "2026-12-01T00:00:00" }), null);
  const d = toOpenDoc({ AmountDue: 12.5, DateString: "2026-12-01T00:00:00", Contact: { Name: " Kiama " } })!;
  assert.deepStrictEqual([d.contact, d.dueDate, d.amountDueCents], ["Kiama", "2026-12-01", 1250]);
  assert.strictEqual(sale.payments.length, 1);
});
check("cash basis: GST share of payments made in the BAS period", () => {
  const f = buildFinancialSummary(
    raw({
      gstSales: [
        { date: "2026-09-20", totalCents: 110_000, taxCents: 10_000, payments: [{ date: "2026-10-05", amountCents: 55_000 }] },
        { date: "2026-11-01", totalCents: 220_000, taxCents: 20_000, payments: [] },
      ],
      gstPurchases: [
        { date: "2026-10-10", totalCents: 33_000, taxCents: 3_000, payments: [{ date: "2026-10-12", amountCents: 33_000 }] },
      ],
    }),
    { today: TODAY, settings: DEFAULT_FS_SETTINGS, gst: { frequency: "quarterly", viaAgent: false, basis: "cash" } },
  );
  assert.deepStrictEqual([f.gst!.start, f.gst!.end], ["2026-10-01", "2026-12-31"]);
  assert.deepStrictEqual([f.gst!.collectedCents, f.gst!.paidCents, f.gst!.setAsideCents], [5_000, 3_000, 2_000]);
});
check("accrual basis: GST on documents dated in the period", () => {
  const f = buildFinancialSummary(
    raw({
      gstSales: [
        { date: "2026-09-20", totalCents: 110_000, taxCents: 10_000, payments: [] },
        { date: "2026-11-01", totalCents: 220_000, taxCents: 20_000, payments: [] },
      ],
    }),
    { today: TODAY, settings: DEFAULT_FS_SETTINGS, gst: { frequency: "quarterly", viaAgent: false, basis: "accrual" } },
  );
  assert.strictEqual(f.gst!.setAsideCents, 20_000);
});

console.log("accounts + buffer");
check("cash position = Cashflow's operating accounts (else all); the widget only picks what's listed", () => {
  const all = buildFinancialSummary(raw(), { today: TODAY, settings: DEFAULT_FS_SETTINGS });
  assert.strictEqual(all.cash.accountSource, "all");
  assert.strictEqual(all.cash.totalCents, 12_000_000);
  assert.strictEqual(all.cash.lastMondayCents, 11_000_000);
  assert.strictEqual(all.cash.accounts.length, 2);
  const cf = buildFinancialSummary(raw(), { today: TODAY, settings: DEFAULT_FS_SETTINGS, cashflowAccountIds: ["b"] });
  assert.strictEqual(cf.cash.accountSource, "cashflow");
  assert.strictEqual(cf.cash.totalCents, 2_000_000);
  assert.strictEqual(cf.cash.operatingCount, 1);
  // Both still listed; only "b" counts.
  assert.deepStrictEqual(cf.cash.accounts.map((a) => [a.id, a.inCashPosition]), [["a", false], ["b", true]]);
  // The widget's own ticks change what's LISTED, never the cash position.
  const w = buildFinancialSummary(raw(), {
    today: TODAY,
    settings: { ...DEFAULT_FS_SETTINGS, accountIds: ["a"] },
    cashflowAccountIds: ["b"],
  });
  assert.strictEqual(w.cash.totalCents, 2_000_000);
  assert.deepStrictEqual(w.cash.accounts.map((a) => a.id), ["a"]);
  assert.strictEqual(w.cash.allAccounts.length, 2);
  // An account that's gone from Xero falls back rather than showing $0.
  const gone = buildFinancialSummary(raw(), { today: TODAY, settings: DEFAULT_FS_SETTINGS, cashflowAccountIds: ["zz"] });
  assert.strictEqual(gone.cash.accountSource, "all");
  assert.strictEqual(gone.cash.totalCents, 12_000_000);
});
check("operating cash names its accounts; All accounts adds up every account", () => {
  const f = buildFinancialSummary(raw(), {
    today: TODAY,
    settings: { ...DEFAULT_FS_SETTINGS, showAllTotal: false },
    cashflowAccountIds: ["a"],
    adjustments: [{ id: "1", accountId: "b", amountCents: -500_000, note: null, createdAt: "2026-12-10T00:00:00Z", doneAt: null }],
  });
  assert.strictEqual(f.cash.totalCents, 10_000_000);
  assert.deepStrictEqual(f.cash.operatingNames, ["Everyday"]);
  assert.strictEqual(f.cash.allCount, 2);
  assert.strictEqual(f.cash.allTotalCents, 11_500_000); // 100k + (20k − 5k adjustment)
  assert.strictEqual(f.cash.showAllTotal, false);
  assert.strictEqual(readFsSettings({}).showAllTotal, true);
});

check("Accounting settings: short names show everywhere; hidden accounts leave lists and All accounts", () => {
  const f = buildFinancialSummary(raw(), {
    today: TODAY,
    settings: DEFAULT_FS_SETTINGS,
    cashflowAccountIds: ["a"],
    adjustments: [{ id: "1", accountId: "a", amountCents: -100_000, note: null, createdAt: "2026-12-10T00:00:00Z", doneAt: null }],
    accountSettings: [
      { accountId: "a", purpose: "operating", displayName: "  Ops  ", hidden: false },
      { accountId: "b", purpose: "savings", displayName: null, hidden: true },
    ],
  });
  assert.deepStrictEqual(f.cash.operatingNames, ["Ops"]);
  assert.deepStrictEqual(f.cash.accounts.map((a) => a.id), ["a"]); // b hidden
  assert.strictEqual(f.cash.accounts[0].xeroName, "Everyday");
  assert.strictEqual(f.cash.accounts[0].purpose, "operating");
  assert.strictEqual(f.cash.allCount, 1);
  assert.strictEqual(f.cash.allTotalCents, 9_900_000);
  assert.strictEqual(f.cash.adjustments[0].accountName, "Ops");
  // The picker still gets every account, hidden flagged.
  assert.strictEqual(f.cash.allAccounts.find((a) => a.id === "b")?.hidden, true);
  // A hidden account that is operating still counts in operating cash.
  const g = buildFinancialSummary(raw(), {
    today: TODAY,
    settings: DEFAULT_FS_SETTINGS,
    cashflowAccountIds: ["b"],
    accountSettings: [{ accountId: "b", purpose: "other", displayName: null, hidden: true }],
  });
  assert.strictEqual(g.cash.totalCents, 2_000_000);
});

check("open cash adjustments move the counted balance; Xero's stays beside it; done ones don't count", () => {
  const adj = (id: string, accountId: string, amountCents: number, doneAt: string | null = null) =>
    ({ id, accountId, amountCents, note: "to offset", createdAt: "2026-12-10T00:00:00Z", doneAt });
  const f = buildFinancialSummary(raw(), {
    today: TODAY,
    settings: DEFAULT_FS_SETTINGS,
    adjustments: [adj("1", "a", -3_000_000), adj("2", "a", -500_000), adj("3", "b", -1_000_000, "2026-12-11T00:00:00Z")],
  });
  const a = f.cash.accounts.find((x) => x.id === "a")!;
  assert.strictEqual(a.balanceCents, 6_500_000);
  assert.strictEqual(a.bankCents, 10_000_000);
  assert.strictEqual(a.adjustCents, -3_500_000);
  const b = f.cash.accounts.find((x) => x.id === "b")!;
  assert.strictEqual(b.balanceCents, 2_000_000); // done = Xero covers it
  assert.strictEqual(f.cash.totalCents, 8_500_000);
  assert.strictEqual(f.cash.bankTotalCents, 12_000_000);
  assert.strictEqual(f.cash.adjustments.length, 2);
  assert.strictEqual(f.cash.adjustments[0].accountName, "Everyday");
  // The forecast starts from the adjusted cash position.
  assert.strictEqual(f.forecast.weeks[0].closeCents - f.forecast.weeks[0].inCents + f.forecast.weeks[0].outCents, 8_500_000);
});
check("buffer measures one account when chosen, else the cash position", () => {
  const t = buildFinancialSummary(raw(), { today: TODAY, settings: DEFAULT_FS_SETTINGS });
  assert.deepStrictEqual(t.cash.buffer, { accountId: null, name: "Operating cash", balanceCents: 12_000_000 });
  const ops = buildFinancialSummary(raw(), { today: TODAY, settings: { ...DEFAULT_FS_SETTINGS, bufferAccountId: "b" } });
  assert.deepStrictEqual(ops.cash.buffer, { accountId: "b", name: "Tax", balanceCents: 2_000_000 });
});
check("account settings read defensively", () => {
  const r = readFsSettings({ accountIds: ["a", "a", 3, ""], bufferAccountId: "b", cashView: "tiles" });
  assert.deepStrictEqual(r.accountIds, ["a"]);
  assert.strictEqual(r.bufferAccountId, "b");
  assert.strictEqual(r.cashView, "tiles");
  assert.strictEqual(r.showCashPosition, true);
  assert.strictEqual(readFsSettings({ showCashPosition: false }).showCashPosition, false);
  assert.deepStrictEqual(readFsSettings({ accountIds: "a,b" }).accountIds, ["a", "b"]);
  assert.strictEqual(readFsSettings({ accountIds: [] }).accountIds, null);
  assert.strictEqual(readFsSettings({ cashView: "pie" }).cashView, "total");
});
check("sections: the widget's own beat the old per-user choice", () => {
  const own = readFsSettings({ sections: { cash: true, forecast: false, comingIn: false, goingOut: false, pnl: false } }, { cash: false });
  assert.strictEqual(own.sections.cash, true);
  assert.strictEqual(own.sections.forecast, false);
  const legacy = readFsSettings({}, { pnl: false });
  assert.strictEqual(legacy.sections.pnl, false);
});
check("financial year start", () => {
  assert.strictEqual(fyStartKey("2026-12-10", 7), "2026-07-01");
  assert.strictEqual(fyStartKey("2026-03-10", 7), "2025-07-01");
  assert.strictEqual(fyStartKey("2026-07-01", 7), "2026-07-01");
  assert.strictEqual(fyStartKey("2026-03-10", 1), "2026-01-01");
});

console.log(`financial-summary: ${passed} passed`);
