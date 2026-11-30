import assert from "node:assert/strict";
import { SHEET_TOTAL_HEADER, sheetTotals } from "../../shared/estimateSheetTotals";
import { ESTIMATE_EXPORT_HEADERS, autoDetectColumnMapping } from "../../shared/import";

const lines = [
  { id: "asm", assemblyId: "lib", cost: 0 },
  { id: "c1", parentItemId: "asm", cost: 100.105 },
  { id: "c2", parentItemId: "asm", cost: 50 },
  { id: "plain", cost: 20 },
  { id: "parent", cost: 30 },
  { id: "sub", parentItemId: "parent", cost: 5 },
];
const t = sheetTotals(lines as any, (l: any) => l.cost);
assert.equal(t.get("asm"), 150.11);           // what its components add up to
assert.equal(t.get("c1"), "");                // blank, or the column doubles
assert.equal(t.get("c2"), "");
assert.equal(t.get("plain"), 20);
assert.equal(t.get("parent"), 30);            // an ordinary sub-item keeps its own
assert.equal(t.get("sub"), 5);
const sum = Array.from(t.values()).reduce<number>((s, v) => s + (v === "" ? 0 : v), 0);
assert.ok(Math.abs(sum - 205.11) < 0.005, `column sums once: ${sum}`);

// The importer must never read the total as a cost.
const mapped = autoDetectColumnMapping([...ESTIMATE_EXPORT_HEADERS, SHEET_TOTAL_HEADER]);
assert.equal(mapped.unitCostExTax, "Unit Cost");
assert.ok(!Object.values(mapped).includes(SHEET_TOTAL_HEADER));
console.log("estimate sheet totals: passed");
