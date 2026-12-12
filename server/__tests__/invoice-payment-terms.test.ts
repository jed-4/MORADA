/**
 * Client invoice payment terms: due = invoice date + terms, including when a
 * linked schedule item moves the invoice date — shared/paymentTerms +
 * shared/invoiceScheduleDates.
 */
import assert from "node:assert";
import { dueKeyFromTerms, termsFromOption, describePaymentTerms } from "@shared/paymentTerms";
import { dueDateFromTerms, followedDates } from "@shared/invoiceScheduleDates";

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

const key = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

check("net / on receipt / end of month", () => {
  assert.strictEqual(dueKeyFromTerms("2026-08-31", "net_7"), "2026-09-07");
  assert.strictEqual(dueKeyFromTerms("2026-08-31", "on_receipt"), "2026-08-31");
  assert.strictEqual(dueKeyFromTerms("2026-08-31", "Net 14"), "2026-09-14");
  assert.strictEqual(dueKeyFromTerms("2026-02-10", "eom"), "2026-02-28");
  assert.strictEqual(dueKeyFromTerms("2026-01-31", "end_of_next_month"), "2026-02-28");
});

check("day N of (next) month", () => {
  assert.strictEqual(dueKeyFromTerms("2026-08-10", "day_20_of_next_month"), "2026-09-20");
  assert.strictEqual(dueKeyFromTerms("2026-01-15", "day_31_of_next_month"), "2026-02-28");
  assert.strictEqual(dueKeyFromTerms("2026-08-10", "day_20_of_month"), "2026-08-20");
  // Never due before the invoice itself.
  assert.strictEqual(dueKeyFromTerms("2026-08-25", "day_20_of_month"), "2026-08-25");
});

check("custom / unknown terms give no due date", () => {
  assert.strictEqual(dueKeyFromTerms("2026-08-31", null), null);
  assert.strictEqual(dueKeyFromTerms("2026-08-31", "whenever"), null);
  assert.strictEqual(dueDateFromTerms(null, "net_7"), null);
});

check("Settings options become terms strings", () => {
  assert.strictEqual(termsFromOption({ dueValue: 7, dueType: "days" }), "net_7");
  assert.strictEqual(termsFromOption({ dueValue: 0, dueType: "days" }), "on_receipt");
  assert.strictEqual(termsFromOption({ dueValue: 20, dueType: "of_next_month" }), "day_20_of_next_month");
  assert.strictEqual(termsFromOption({ dueValue: 31, dueType: "of_current_month" }), "eom");
  assert.strictEqual(describePaymentTerms("day_20_of_next_month"), "Day 20 of next month");
});

check("schedule item on 31 Aug, Net 7, no due date yet → 31 Aug, due 7 Sep", () => {
  const next = followedDates({ invoiceDate: "2026-12-12T00:00:00.000Z", dueDate: null, paymentTerms: "net_7" }, "2026-08-31");
  assert.ok(next);
  assert.strictEqual(key(next!.invoiceDate), "2026-08-31");
  assert.strictEqual(key(next!.dueDate), "2026-09-07");
});

check("already on the item's date but due date wrong → due date fixed", () => {
  const next = followedDates({ invoiceDate: "2026-08-31T00:00:00.000Z", dueDate: null, paymentTerms: "net_7" }, "2026-08-31");
  assert.strictEqual(key(next!.dueDate), "2026-09-07");
  assert.strictEqual(followedDates({ invoiceDate: "2026-08-31T00:00:00.000Z", dueDate: "2026-09-07T00:00:00.000Z", paymentTerms: "net_7" }, "2026-08-31"), null);
});

check("no terms: the old keep-the-gap behaviour is unchanged", () => {
  const next = followedDates({ invoiceDate: "2026-12-12T00:00:00.000Z", dueDate: "2026-12-26T00:00:00.000Z" }, "2026-08-31");
  assert.strictEqual(key(next!.dueDate), "2026-09-14");
  const none = followedDates({ invoiceDate: "2026-12-12T00:00:00.000Z", dueDate: null }, "2026-08-31");
  assert.strictEqual(none!.dueDate, null);
});

console.log(`\n${passed} passed`);
