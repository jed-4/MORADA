/**
 * Company-dashboard money definitions (shared/businessMoney.ts).
 *
 * Run with:  NODE_ENV=test npx tsx server/__tests__/business-money.test.ts
 */
process.env.NODE_ENV = process.env.NODE_ENV || "test";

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
  type MoneyRow,
} from "@shared/businessMoney";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const row = (projectId: string | null, ymd: string, ex: number, inc: number): MoneyRow => {
  const [y, m, d] = ymd.split("-").map(Number);
  return { projectId, date: new Date(y, m - 1, d), exGstCents: ex, incGstCents: inc };
};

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

check("margin is ex GST and null without revenue", () => {
  assert.strictEqual(marginPercent(100_000, 75_000), 25);
  assert.strictEqual(marginPercent(0, 10_000), null);
  // A loss reads negative, not clamped.
  assert.strictEqual(marginPercent(100_000, 120_000), -20);
});

check("unpaid approved bills count as cost (margin doesn't wait for payment)", () => {
  // Revenue $100k ex; bills $60k approved (only $20k paid) + $10k labour.
  const revenue = sumRows([row("p1", "2026-10-01", 10_000_000, 11_000_000)]);
  const bills = sumRows([
    row("p1", "2026-10-02", 2_000_000, 2_200_000), // paid
    row("p1", "2026-10-03", 4_000_000, 4_400_000), // awaiting payment
  ]);
  const labour = sumRows([row("p1", "2026-10-04", 1_000_000, 1_000_000)]);
  const cost = addPair(bills, labour);
  assert.strictEqual(marginPercent(revenue.exGstCents, cost.exGstCents), 30);
});

check("credit bills reduce cost (the loader signs them negative)", () => {
  const bills = sumRows([row("p1", "2026-10-02", 1_000_000, 1_100_000), row("p1", "2026-10-05", -200_000, -220_000)]);
  assert.deepStrictEqual(bills, { exGstCents: 800_000, incGstCents: 880_000 });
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

console.log(`\nbusiness-money: ${passed} passed`);
