// Run: npx tsx server/__tests__/receipt-bill.test.ts
import assert from "node:assert/strict";
import { isBareReceipt, receiptDueDate, receiptLine, supplierNameKey } from "../../shared/receiptBill";
import { computeBillTotalsCents } from "../../shared/billTotals";

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log(`ok - ${name}`); };

const phone = {
  billType: "receipt",
  billDate: "2026-12-10T00:00:00.000Z",
  total: 4250,
  tax: 386,
  notes: "  Screws and glue, level 1  ",
  costCodeId: "cc-1",
  lineCount: 0,
};

check("a bare phone receipt gets one inclusive line with its cost code", () => {
  const line = receiptLine(phone)!;
  assert.equal(line.total, 4250);
  assert.equal(line.unitPrice, 4250);
  assert.equal(line.quantity, 1);
  assert.equal(line.costCodeId, "cc-1");
  assert.equal(line.description, "Screws and glue, level 1");
  assert.equal(line.tax, "GST on expenses");
});

check("the line reproduces the amount the crew typed (inclusive mode)", () => {
  for (const total of [4250, 1, 99, 10000, 123457]) {
    const line = receiptLine({ ...phone, total })!;
    const t = computeBillTotalsCents([{ total: line.total, tax: line.tax }], "inclusive", 10, 0);
    assert.equal(t.total, total, `total ${total}`);
    assert.equal(t.subtotal + t.tax, total);
  }
});

check("GST-free receipt line", () => {
  assert.equal(receiptLine({ ...phone, tax: 0 })!.tax, "No GST");
});

check("no line for ordinary bills, receipts with lines, or nothing to charge", () => {
  assert.equal(receiptLine({ ...phone, billType: "bill" }), null);
  assert.equal(receiptLine({ ...phone, lineCount: 2 }), null);
  assert.equal(receiptLine({ ...phone, total: 0 }), null);
  assert.equal(isBareReceipt({ ...phone, lineCount: 1 }), false);
});

check("blank description falls back; very long is trimmed", () => {
  assert.equal(receiptLine({ ...phone, notes: "   " })!.description, "Receipt");
  assert.equal(receiptLine({ ...phone, notes: "x".repeat(900) })!.description.length, 500);
});

check("a receipt is due the day it's dated; an explicit due date wins; bills untouched", () => {
  assert.equal(receiptDueDate(phone), phone.billDate);
  assert.equal(receiptDueDate({ ...phone, dueDate: "2026-12-20" }), "2026-12-20");
  assert.equal(receiptDueDate({ ...phone, billType: "bill" }), null);
});

check("supplier names match ignoring case and spacing", () => {
  assert.equal(supplierNameKey("  Bunnings   Kiama "), supplierNameKey("bunnings kiama"));
  assert.notEqual(supplierNameKey("Bunnings Kiama"), supplierNameKey("Bunnings"));
  assert.equal(supplierNameKey(null), "");
});

console.log(`${n} checks, all passed`);
