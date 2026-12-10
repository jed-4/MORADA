// Run: npx tsx server/__tests__/reimbursement.test.ts
import assert from "node:assert/strict";
import { reimbursementOwed, reimbursementSettled } from "../../shared/reimbursement";

let n = 0;
const check = (name: string, fn: () => void) => { fn(); n++; console.log(`ok - ${name}`); };

check("ordinary bill is never owed", () => {
  assert.equal(reimbursementOwed({ paidByEmployee: false, status: "awaiting_payment" }), false);
  assert.equal(reimbursementOwed({ status: "draft" }), false);
  assert.equal(reimbursementSettled({ paidByEmployee: false, status: "paid" }), false);
});

check("paid-by-me receipt is owed until the bill is paid", () => {
  for (const status of ["draft", "needs_review", "awaiting_approval", "awaiting_payment"]) {
    assert.equal(reimbursementOwed({ paidByEmployee: true, status, reimbursementStatus: null }), true, status);
  }
  assert.equal(reimbursementOwed({ paidByEmployee: true, status: "paid", reimbursementStatus: null }), false);
  assert.equal(reimbursementSettled({ paidByEmployee: true, status: "paid" }), true);
});

check("claims settled the old way stay settled", () => {
  const old = { paidByEmployee: true, status: "draft", reimbursementStatus: "paid" };
  assert.equal(reimbursementOwed(old), false);
  assert.equal(reimbursementSettled(old), true);
});

check("approved-but-unpaid (old flow) is still owed", () => {
  assert.equal(reimbursementOwed({ paidByEmployee: true, status: "draft", reimbursementStatus: "approved" }), true);
});

console.log(`${n} checks, all passed`);
