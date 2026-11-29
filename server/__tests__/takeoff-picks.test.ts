/** Run with: npx tsx server/__tests__/takeoff-picks.test.ts */
import assert from "node:assert/strict";
import { placeTakeoffRef, recordTakeoffPick, startTakeoffPicks, takeoffTextToFormula } from "../../shared/takeoffPicks";
import { templateLoadedToast } from "../../client/src/components/estimates/templateLoadedToast";

let passed = 0, failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};
const names = new Map([["a", "Tiles"], ["b", "Tiles"], ["c", "Skirting"]]);
const byName = new Map([["Tiles", ["a", "b"]], ["Skirting", ["c"]]]);

test("a waiting line: picking one of two same-named items links that one", () => {
  const p = startTakeoffPicks("{Tiles} * 1.1", names);
  assert.equal(takeoffTextToFormula("{Tiles} * 1.1", byName, p).ok, false);
  recordTakeoffPick(p, "Tiles", "b");
  assert.equal(p.touched, true);
  assert.deepEqual(takeoffTextToFormula("{Tiles} * 1.1", byName, p), { ok: true, formula: "{takeoff:b} * 1.1" });
});
test("a linked line keeps its own item when only the sum changes", () => {
  const p = startTakeoffPicks("{takeoff:b}", names);
  assert.deepEqual(takeoffTextToFormula("{Tiles} * 2", byName, p), { ok: true, formula: "{takeoff:b} * 2" });
  assert.equal(p.touched, false);
});
test("a linked line can be moved to the other item of the same name", () => {
  const p = startTakeoffPicks("{takeoff:a}", names);
  recordTakeoffPick(p, "Tiles", "b");
  assert.deepEqual(takeoffTextToFormula("{Tiles}", byName, p), { ok: true, formula: "{takeoff:b}" });
});
test("a pick in one edit does not reach the next", () => {
  const p = startTakeoffPicks(null, names);
  recordTakeoffPick(p, "Tiles", "a");
  assert.equal(takeoffTextToFormula("{Tiles}", byName, startTakeoffPicks(null, names)).ok, false);
});
test("two different items of one name in one formula are refused, not merged", () => {
  const p = startTakeoffPicks("{takeoff:a} + {takeoff:b}", names);
  assert.equal(takeoffTextToFormula("{Tiles} + {Tiles} + 1", byName, p).ok, false);
});
test("placing a reference", () => {
  const at = (v: string, s: number, e: number, n: string) => placeTakeoffRef(v, s, e, n).value;
  assert.equal(at("1", 0, 1, "Tiles"), "{Tiles}");
  assert.equal(at("", 0, 0, "Tiles"), "{Tiles}");
  assert.equal(at("{Tiles} * 1.1", 0, 13, "Tiles"), "{Tiles} * 1.1"); // was doubled
  assert.equal(at("{tiles} * 1.1", 0, 13, "Tiles"), "{Tiles} * 1.1");
  assert.equal(at("{Tiles} * 1.1", 0, 13, "Skirting"), "{Skirting}");
  assert.equal(at("{Tiles} * 1.1", 3, 3, "Skirting"), "{Skirting} * 1.1");
  assert.equal(at("2 * {wal", 8, 8, "Tiles"), "2 * {Tiles}");
  assert.equal(at("2 * { + {Skirting}", 5, 5, "Tiles"), "2 * {Tiles} + {Skirting}");
  assert.equal(at("{Tiles} + ", 10, 10, "Skirting"), "{Tiles} + {Skirting}");
  assert.equal(at("ROUND()", 6, 6, "Tiles"), "ROUND({Tiles})");
});
test("load message", () => {
  const d = (w: string[], a: string[], waiting: number) => templateLoadedToast({ linked: 1, waiting, waitingFor: w, ambiguous: a }).description;
  assert.equal(d([], [], 0), "1 line linked to the take-off.");
  assert.equal(d(["Cornice"], [], 1), "1 line linked to the take-off · 1 not linked yet. Waiting to be measured: Cornice.");
  assert.equal(d([], ["Tiles"], 1), '1 line linked to the take-off · 1 not linked yet. More than one take-off item is called "Tiles" — pick the right one on those lines.');
  assert.match(d(["Cornice"], ["Tiles"], 2), /Cornice\. More than one .*"Tiles"/);
});
console.log(`take-off picks: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
