/**
 * RFQ status roll-up and the figures every RFQ screen shows.
 * Run with: npx tsx --test server/__tests__/rfq-summary.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { deriveRfqStatus, isPastDue } from "@shared/rfqStatus";
import {
  allocateCents, formatRfqDate, rfqEstimateCents, rfqFigures, rfqItemTotalCents, supplierRfqs,
} from "@shared/rfqSummary";

const now = new Date("2026-12-29T03:00:00Z");
const past = "2026-12-01T13:00:00Z";
const future = "2027-01-20T13:00:00Z";
const R = (status: string, isExternal = false) => ({ status, isExternal }) as any;
const Q = (status = "pending") => ({ status }) as any;
const st = (recipients: any[], quotes: any[], extra: any = {}) => deriveRfqStatus({ recipients, quotes, now, ...extra });

test("a quote always beats Draft, even from someone never sent the RFQ", () => {
  assert.equal(st([R("not_sent")], [Q()]), "quoted");
  assert.equal(st([], [Q()]), "quoted");
});
test("awarded beats everything", () => assert.equal(st([R("sent")], [Q("accepted"), Q("declined")], { dueDate: past }), "accepted"));
test("sent, viewed and tracked-only are all out for quote", () => {
  assert.equal(st([R("sent")], []), "sent");
  assert.equal(st([R("viewed"), R("declined")], []), "sent");
  assert.equal(st([R("not_sent", true)], []), "sent");
});
test("saved as a draft, a tracked-only supplier doesn't make it out for quote", () =>
  assert.equal(st([R("not_sent", true)], [], { isDraft: true }), "draft"));
test("still waiting on someone past the due date stays out for quote", () =>
  assert.equal(st([R("sent")], [], { dueDate: past }), "sent"));
test("declined only when every supplier declined", () => {
  assert.equal(st([R("declined"), R("declined")], []), "declined");
  assert.equal(st([R("declined"), R("no_response")], [], { dueDate: future }), "sent");
});
test("past due with no quotes and nobody left is expired", () => {
  assert.equal(st([R("no_response")], [], { dueDate: past }), "expired");
  assert.equal(st([], [], { dueDate: past }), "expired");
  assert.equal(st([], [], { dueDate: future }), "draft");
});
test("the due day itself isn't overdue", () => {
  // Midnight starting 29 Dec in Sydney.
  assert.equal(isPastDue("2026-12-28T13:00:00Z", new Date("2026-12-29T07:00:00Z")), false);
  assert.equal(isPastDue("2026-12-28T13:00:00Z", new Date("2026-12-29T13:30:00Z")), true);
});

const rec = (id: string, over: any = {}) => ({ id, rfqId: "r", supplierId: null, supplierName: id, status: "sent", isExternal: false, quoteId: null, ...over });
const quo = (id: string, supplierName: string, totalAmount: number, over: any = {}) =>
  ({ id, rfqId: "r", supplierId: null, supplierName, totalAmount, status: "pending", createdAt: "2026-12-01", ...over });

test("suppliers are paired with their latest quote; strays keep a row", () => {
  const rows = supplierRfqs(
    [rec("A", { quoteId: "q2" }), rec("B", { isExternal: true, status: "not_sent" })] as any,
    [quo("q1", "A", 110000), quo("q2", "A", 99000, { createdAt: "2026-12-05" }), quo("q3", "Stray", 55000)] as any,
  );
  assert.deepEqual(rows.map((r) => [r.name, r.status, r.exGst]), [["A", "quoted", 90000], ["B", "tracked_only", null], ["Stray", "quoted", 50000]]);
});
test("lowest, range and variance are ex GST", () => {
  const rows = supplierRfqs([rec("A"), rec("B"), rec("C")] as any, [quo("1", "A", 808500), quo("2", "B", 858000)] as any);
  const f = rfqFigures(rows, 780000);
  assert.deepEqual([f.lowest?.name, f.lowestExGst, f.highestExGst, f.vsEstimate, f.quoted, f.total], ["A", 735000, 780000, -45000, 2, 3]);
});
test("a declined quote isn't the lowest unless it lost to an award", () => {
  const recs = [rec("A"), rec("B")] as any;
  const low = quo("1", "A", 11000, { status: "declined" });
  assert.equal(rfqFigures(supplierRfqs(recs, [low, quo("2", "B", 22000)] as any), null).lowest?.name, "B");
  assert.equal(rfqFigures(supplierRfqs(recs, [low, quo("2", "B", 22000, { status: "accepted" })] as any), null).lowest?.name, "A");
});
test("line totals: exact total wins, blank quantity counts once", () => {
  assert.equal(rfqItemTotalCents({ quantity: "3", unitPrice: 333, lineTotal: 1000 }), 1000);
  assert.equal(rfqItemTotalCents({ quantity: "2.50", unitPrice: 1000 } as any), 2500);
  assert.equal(rfqItemTotalCents({ quantity: null, unitPrice: 1000 } as any), 1000);
  assert.equal(rfqItemTotalCents({ quantity: "2", unitPrice: null } as any), null);
  assert.equal(rfqEstimateCents({ estimateExGst: null }, 0), null);
  assert.equal(rfqEstimateCents({ estimateExGst: 0 }, 500), 0);
});
test("splitting a price always adds back up", () => {
  for (const [total, w] of [[100, [1, 1, 1]], [735001, [5, 0, 3, 9]], [10, [0, 0]], [1, [2, 2]]] as [number, number[]][]) {
    assert.equal(allocateCents(total, w).reduce((a, b) => a + b, 0), total);
  }
});
test("dates are the Australian day on any clock", () => {
  assert.equal(formatRfqDate("2026-12-15T13:00:00Z"), "16 Dec 2026"); // Sydney midnight
  assert.equal(formatRfqDate("2026-12-03T16:00:00Z"), "04 Dec 2026"); // Perth midnight
  assert.equal(formatRfqDate("2026-12-16T00:00:00Z"), "16 Dec 2026"); // UTC midnight
  assert.equal(formatRfqDate(null), "");
});
