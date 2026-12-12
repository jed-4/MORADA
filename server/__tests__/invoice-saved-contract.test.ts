/**
 * A draft with no live contract price keeps its saved contract amounts, and a
 * save can't zero them — shared/invoiceSavedContract.
 */
import assert from "node:assert";
import { contractClaimWipedMessage, savedContractCents, savedContractRowCents } from "@shared/invoiceSavedContract";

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

// INV-1005 on 54 Francis as saved.
const saved = [
  { source: "contract", claimPct: 10, amountIncCents: 3389509 },
  { source: "variation", claimPct: 100, amountIncCents: 110000 },
];

check("saved contract cents counts contract lines only", () => {
  assert.strictEqual(savedContractCents(saved), 3389509);
  assert.strictEqual(savedContractCents(null), 0);
});

check("rows pair with saved lines in order, skipping 0% rows", () => {
  const rows = [{ id: "a", claimPercent: 0 }, { id: "b", claimPercent: 10 }];
  assert.deepStrictEqual(savedContractRowCents(rows, saved), { a: 0, b: 3389509 });
});

check("rows that no longer line up with the snapshot give null", () => {
  const rows = [{ id: "a", claimPercent: 10 }, { id: "b", claimPercent: 5 }];
  assert.strictEqual(savedContractRowCents(rows, saved), null);
  assert.strictEqual(savedContractRowCents(rows, []), null);
});

check("a save that zeroes a saved contract claim is refused", () => {
  const msg = contractClaimWipedMessage(
    { lineBreakdown: saved },
    { lineBreakdown: [saved[1]], contractClaimRows: [{ claimPercent: 10 }] },
  );
  assert.ok(msg && msg.includes("Contract"));
});

check("normal saves pass", () => {
  // Same money.
  assert.strictEqual(contractClaimWipedMessage({ lineBreakdown: saved }, { lineBreakdown: saved, contractClaimRows: [{ claimPercent: 10 }] }), null);
  // Claim removed on purpose (0%).
  assert.strictEqual(contractClaimWipedMessage({ lineBreakdown: saved }, { lineBreakdown: [], contractClaimRows: [{ claimPercent: 0 }] }), null);
  // No snapshot in the save (status-only PATCH).
  assert.strictEqual(contractClaimWipedMessage({ lineBreakdown: saved }, { contractClaimRows: [{ claimPercent: 10 }] }), null);
  // Never had contract money.
  assert.strictEqual(contractClaimWipedMessage({ lineBreakdown: [] }, { lineBreakdown: [], contractClaimRows: [{ claimPercent: 10 }] }), null);
});

console.log(`\n${passed} passed`);
