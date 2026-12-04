/**
 * Client-invoice tax rates — shared/xeroSalesTax.
 *
 * The bug (2026-12-04): a blank $0 custom line, flagged no-GST, was pushed as
 * TaxType "NONE". The Lighthouse Xero org has no "NONE" rate, so approving the
 * invoice failed with `Tax rate "NONE" is not configured on this Xero
 * organisation` even though every real line was GST on Income.
 */
import assert from "node:assert";
import {
  isBlankZeroLine,
  pickGstFreeSalesTaxType,
  resolveSalesLineTaxType,
} from "@shared/xeroSalesTax";

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message}`);
  }
}

// A typical AU org: no "NONE".
const AU = ["OUTPUT", "EXEMPTOUTPUT", "BASEXCLUDED", "INPUT", "EXEMPTEXPENSES"];

check("GST-free picks the org's own rate, never NONE when it's missing", () => {
  assert.strictEqual(pickGstFreeSalesTaxType(AU), "EXEMPTOUTPUT");
  assert.strictEqual(pickGstFreeSalesTaxType(["OUTPUT", "BASEXCLUDED"]), "BASEXCLUDED");
  assert.strictEqual(pickGstFreeSalesTaxType(["OUTPUT", "NONE"]), "NONE");
  assert.strictEqual(pickGstFreeSalesTaxType(null), "EXEMPTOUTPUT");
  assert.strictEqual(pickGstFreeSalesTaxType([]), "EXEMPTOUTPUT");
});

check("the reported invoice: no-GST line with no rate → EXEMPTOUTPUT, not NONE", () => {
  assert.strictEqual(resolveSalesLineTaxType({ taxType: null, taxable: false }, AU), "EXEMPTOUTPUT");
});

check("legacy NONE on an org without it is swapped for the org's GST-free rate", () => {
  assert.strictEqual(resolveSalesLineTaxType({ taxType: "NONE", taxable: false }, AU), "EXEMPTOUTPUT");
});

check("a valid own rate is kept", () => {
  assert.strictEqual(resolveSalesLineTaxType({ taxType: "BASEXCLUDED", taxable: false }, AU), "BASEXCLUDED");
  assert.strictEqual(resolveSalesLineTaxType({ taxType: "OUTPUT", taxable: true }, AU), "OUTPUT");
});

check("GST lines with no rate go out as OUTPUT", () => {
  assert.strictEqual(resolveSalesLineTaxType({ taxType: null, taxable: true }, AU), "OUTPUT");
});

check("a rate that disagrees with the GST cents is not trusted", () => {
  // GST was charged, so a GST-free rate would put Xero's total out by the GST.
  assert.strictEqual(resolveSalesLineTaxType({ taxType: "EXEMPTOUTPUT", taxable: true }, AU), "OUTPUT");
  assert.strictEqual(resolveSalesLineTaxType({ taxType: "OUTPUT", taxable: false }, AU), "EXEMPTOUTPUT");
});

check("unknown rate list: own rate kept (Xero judges, as before)", () => {
  assert.strictEqual(resolveSalesLineTaxType({ taxType: "NONE", taxable: false }, null), "NONE");
  assert.strictEqual(resolveSalesLineTaxType({ taxType: null, taxable: false }, null), "EXEMPTOUTPUT");
});

check("blank $0 custom line is detected", () => {
  // Exactly the snapshot line on the reported invoice.
  assert.ok(isBlankZeroLine({ source: "custom", description: "Custom Item", label: "Custom Item", amountExCents: 0, amountIncCents: 0 }));
  assert.ok(isBlankZeroLine({ source: "custom", description: "", label: null, amountExCents: 0, amountIncCents: 0 }));
});

check("named, described or priced lines are never dropped", () => {
  assert.ok(!isBlankZeroLine({ source: "custom", description: "Site clean", label: "Site clean", amountExCents: 0, amountIncCents: 0 }));
  assert.ok(!isBlankZeroLine({ source: "custom", description: "Custom Item", label: "Custom Item", amountExCents: 5000, amountIncCents: 5500 }));
  assert.ok(!isBlankZeroLine({ source: "variation", description: "", label: null, amountExCents: 0, amountIncCents: 0 }));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
