// Run: npx tsx server/__tests__/po-status.test.ts
import assert from "node:assert";
import {
  canMovePOStatus, poStatusMoveError, poMoveNeedsApprove,
  isCommittedPOStatus, isDraftPOStatus, isApprovedOrLater, COMMITTED_PO_STATUSES,
} from "../../shared/poStatus";

let failed = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e: any) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};

console.log("No skipping");
check("Draft only goes to Approved", () => {
  assert.ok(canMovePOStatus("draft", "approved"));
  for (const to of ["sent", "accepted", "invoiced", "partially_paid", "paid"])
    assert.ok(!canMovePOStatus("draft", to), `draft → ${to}`);
});
check("Approved only goes to Sent (or back to Draft)", () => {
  assert.ok(canMovePOStatus("approved", "sent"));
  assert.ok(canMovePOStatus("approved", "draft"));
  for (const to of ["accepted", "invoiced", "partially_paid", "paid"])
    assert.ok(!canMovePOStatus("approved", to), `approved → ${to}`);
});
check("after Sent, every step forward is allowed (Accepted is optional)", () => {
  const order = ["sent", "accepted", "invoiced", "partially_paid", "paid"];
  for (let i = 0; i < order.length; i++)
    for (let j = i + 1; j < order.length; j++)
      assert.ok(canMovePOStatus(order[i], order[j]), `${order[i]} → ${order[j]}`);
});
check("no step backwards", () => {
  assert.ok(!canMovePOStatus("sent", "draft"));
  assert.ok(!canMovePOStatus("sent", "approved"));
  assert.ok(!canMovePOStatus("invoiced", "sent"));
  assert.ok(!canMovePOStatus("accepted", "sent"));
  assert.ok(!canMovePOStatus("partially_paid", "invoiced"));
});
check("same status is a harmless no-op", () => {
  assert.ok(canMovePOStatus("invoiced", "invoiced"));
});
check("a missing status counts as draft", () => {
  assert.ok(canMovePOStatus(null, "approved"));
  assert.ok(!canMovePOStatus(null, "sent"));
});
check("the pre-May pending_approval behaves as Draft", () => {
  assert.ok(canMovePOStatus("pending_approval", "approved"));
  assert.ok(!canMovePOStatus("pending_approval", "sent"));
});

console.log("Cancel");
check("cancel from every status", () => {
  for (const s of ["draft", "approved", "sent", "accepted", "invoiced", "partially_paid", "paid"])
    assert.ok(canMovePOStatus(s, "cancelled"), s);
});
check("nothing leaves cancelled", () => {
  assert.ok(!canMovePOStatus("cancelled", "draft"));
  assert.ok(!canMovePOStatus("cancelled", "paid"));
});
check("unknown status is refused", () => {
  assert.ok(!canMovePOStatus("sent", "acknowledged"));
});

console.log("Approve permission");
check("needed for → Approved and Approved → Sent only", () => {
  assert.ok(poMoveNeedsApprove("draft", "approved"));
  assert.ok(poMoveNeedsApprove("approved", "sent"));
  assert.ok(!poMoveNeedsApprove("approved", "draft"));
  assert.ok(!poMoveNeedsApprove("sent", "accepted"));
  assert.ok(!poMoveNeedsApprove("draft", "cancelled"));
  assert.ok(!poMoveNeedsApprove("approved", "approved"));
});

console.log("Committed");
check("Approved through Paid commit; Draft and Cancelled never", () => {
  for (const s of ["approved", "sent", "accepted", "invoiced", "partially_paid", "paid"]) assert.ok(isCommittedPOStatus(s), s);
  for (const s of ["draft", "pending_approval", "cancelled", null]) assert.ok(!isCommittedPOStatus(s), String(s));
  assert.ok(!COMMITTED_PO_STATUSES.includes("draft"));
});
check("drafts and approved-or-later", () => {
  assert.ok(isDraftPOStatus("draft") && isDraftPOStatus("pending_approval") && isDraftPOStatus(null));
  assert.ok(!isDraftPOStatus("approved"));
  assert.ok(isApprovedOrLater("approved") && isApprovedOrLater("paid"));
  assert.ok(!isApprovedOrLater("draft") && !isApprovedOrLater("cancelled"));
});

console.log("Messages");
check("errors read plainly", () => {
  assert.equal(poStatusMoveError("invoiced", "sent"), "A purchase order can't go back from Invoiced to Sent.");
  assert.match(poStatusMoveError("draft", "sent"), /has to be approved/);
  assert.match(poStatusMoveError("approved", "accepted"), /has to be sent/);
  assert.match(poStatusMoveError("cancelled", "draft"), /is cancelled/);
});

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
