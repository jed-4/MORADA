// Run: npx tsx server/__tests__/po-number-match.test.ts
// Suppliers write our PO numbers however they like; matching is by key.
import assert from "node:assert";
import { extractPONumbers, poNumberKey } from "../../shared/poNumber";

let failed = 0;
const check = (name: string, fn: () => void) => {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e: any) { failed++; console.error(`  ✗ ${name}\n    ${e.message}`); }
};

const SITE = poNumberKey("SP-2612-001");
const MAIN = poNumberKey("PO-2026-111");

console.log("Keys of stored numbers");
check("site PO", () => assert.equal(SITE, "SP26121"));
check("main PO", () => assert.equal(MAIN, "PO2026111"));
check("a custom number is not one of ours", () => assert.equal(poNumberKey("Smith job 4"), null));
check("empty", () => assert.equal(poNumberKey(""), null));

console.log("How suppliers write them");
for (const written of [
  "SP-2612-001", "SP2612001", "sp2612001", "SP 2612 001", "SP-2612001", "SP2612-001",
  "SP-2612-1", "SP 2612/001", "Your ref: SP2612001", "ORDER NO:SP 2612 001", "PO#: SP-2612-001.",
]) {
  check(JSON.stringify(written), () => assert.deepEqual(extractPONumbers(written), [SITE]));
}
check("main PO with a slash and a hash", () => assert.deepEqual(extractPONumbers("Order: PO# 2026/111"), [MAIN]));
check("lower-case main PO with no separators", () => assert.deepEqual(extractPONumbers("po2026111"), [MAIN]));

console.log("Job-number format");
for (const [written, want] of [["6702-PO-001", "6702-PO-001"], ["Your order 6702-SPO-012", "6702-SPO-012"], ["6702-SUB-003", "6702-SUB-003"]]) {
  check(written, () => assert.deepEqual(extractPONumbers(written), [poNumberKey(want)]));
}

console.log("Things that aren't PO numbers");
check("PO Box", () => assert.deepEqual(extractPONumbers("PO Box 1234, Kiama NSW 2533"), []));
check("plain invoice number", () => assert.deepEqual(extractPONumbers("Invoice 2612001"), []));
check("no text", () => assert.deepEqual(extractPONumbers(""), []));

console.log("Several on one invoice");
check("deduplicated, both kept", () => {
  assert.deepEqual(extractPONumbers("SP2612001 and again SP-2612-001, also PO-2026-111").sort(), [MAIN, SITE].sort());
});

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
