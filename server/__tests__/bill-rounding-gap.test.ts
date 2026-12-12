/**
 * Rounding derived from an invoice's printed total.
 *
 * When the AI reads a bill, the rounding is set so the lines meet the invoice
 * total. It used to clamp the gap to ±5c, so a bill whose lines were $3 short
 * still got +5c rounding — on top of the real mismatch. Only a gap of 5c or
 * less is rounding; a bigger one is left alone for the mismatch warning.
 *
 * Run with:  npx tsx server/__tests__/bill-rounding-gap.test.ts
 */

import assert from "node:assert";
import { roundingForDocumentGap, MAX_ROUNDING_CENTS } from "@shared/billTotals";

let passed = 0;
let failed = 0;

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`  ✗ ${name}\n      ${err?.message || err}`);
  }
}

console.log("\nRounding from the invoice total\n");

test("no gap, no rounding", () => {
  assert.strictEqual(roundingForDocumentGap(0), 0);
});

test("a gap of up to 5c either way is rounding", () => {
  assert.strictEqual(roundingForDocumentGap(1), 1);
  assert.strictEqual(roundingForDocumentGap(-3), -3);
  assert.strictEqual(roundingForDocumentGap(MAX_ROUNDING_CENTS), MAX_ROUNDING_CENTS);
  assert.strictEqual(roundingForDocumentGap(-MAX_ROUNDING_CENTS), -MAX_ROUNDING_CENTS);
});

test("a gap over 5c adds nothing — it is a mismatch, not rounding", () => {
  assert.strictEqual(roundingForDocumentGap(6), 0);
  assert.strictEqual(roundingForDocumentGap(-6), 0);
  assert.strictEqual(roundingForDocumentGap(300), 0, "a $3 gap used to add +5c");
  assert.strictEqual(roundingForDocumentGap(-1042), 0);
});

test("junk input is no rounding", () => {
  assert.strictEqual(roundingForDocumentGap(NaN), 0);
  assert.strictEqual(roundingForDocumentGap(2.4), 2);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
