/**
 * Paste from a spreadsheet into the estimate grid. Run with:
 *   npx tsx client/src/components/estimates/__tests__/paste-lines.test.ts
 */
import assert from "node:assert/strict";
import { isLineBlock, matchUnit, parsePastedLines, parseSheetNumber, parseTsv, MAX_PASTE_ROWS } from "../pasteLines";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

test("rows and cells from Excel TSV, trailing newline dropped", () => {
  assert.deepEqual(parseTsv("Carpet\t19\tm2\t90.91\r\nUnderlay\t19\tm2\t12\r\n"), [
    ["Carpet", "19", "m2", "90.91"],
    ["Underlay", "19", "m2", "12"],
  ]);
});

test("quoted cell keeps its tab, newline and quotes", () => {
  assert.deepEqual(parseTsv('"Shower ""screen""\n900mm"\t1'), [['Shower "screen"\n900mm', "1"]]);
});

test("one cell is a value, not a block", () => {
  assert.equal(isLineBlock("Carpet"), false);
  assert.equal(isLineBlock("Carpet\n"), false);
  assert.equal(isLineBlock("Carpet\t19"), true);
  assert.equal(isLineBlock("Carpet\nUnderlay"), true);
});

test("numbers as spreadsheets format them", () => {
  assert.equal(parseSheetNumber("$1,234.50"), 1234.5);
  assert.equal(parseSheetNumber("(12.00)"), -12);
  assert.equal(parseSheetNumber("20%"), 20);
  assert.equal(parseSheetNumber("1 200"), 1200);
  assert.equal(parseSheetNumber(""), null);
  assert.equal(parseSheetNumber("abc"), null);
  assert.equal(parseSheetNumber("-"), null);
});

test("name, qty, unit, rate, markup in that order", () => {
  const { lines, skippedHeader } = parsePastedLines("Carpet\t19\tm²\t$90.91\t20%\nSkirting\t42\tlm\t8.5");
  assert.equal(skippedHeader, false);
  assert.deepEqual(lines, [
    { name: "Carpet", quantity: 19, unit: "m²", rate: 90.91, markupPercent: 20 },
    { name: "Skirting", quantity: 42, unit: "lm", rate: 8.5, markupPercent: null },
  ]);
});

test("a titles row is skipped", () => {
  const r = parsePastedLines("Item\tQty\tUnit\tRate\nCarpet\t19\tm2\t90.91");
  assert.equal(r.skippedHeader, true);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].name, "Carpet");
});

test("names only: qty 1, rate 0; blank rows skipped", () => {
  const r = parsePastedLines("Demolition\n\nSkip bin\n");
  assert.deepEqual(r.lines.map((l) => [l.name, l.quantity, l.rate]), [["Demolition", 1, 0], ["Skip bin", 1, 0]]);
});

test("rate rounds to cents", () => {
  assert.equal(parsePastedLines("A\t1\tea\t10.005\nB\t1").lines[0].rate, 10.01);
});

test("capped rows", () => {
  const text = Array.from({ length: MAX_PASTE_ROWS + 5 }, (_, i) => `L${i}\t1`).join("\n");
  const r = parsePastedLines(text);
  assert.equal(r.lines.length, MAX_PASTE_ROWS);
  assert.equal(r.truncated, 5);
});

test("units match the estimate's spelling", () => {
  const allowed = ["m²", "m³", "lm", "Each", "Hours"];
  assert.equal(matchUnit("M2", allowed), "m²");
  assert.equal(matchUnit("sqm", allowed), "m²");
  assert.equal(matchUnit("ea", allowed), "Each");
  assert.equal(matchUnit("hr", allowed), "Hours");
  assert.equal(matchUnit("bags", allowed), "bags");
  assert.equal(matchUnit("", allowed), "");
});

console.log(`paste lines: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
