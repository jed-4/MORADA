/**
 * Which ⌘Z / Ctrl+Z presses undo the estimate. Run with:
 *   npx tsx client/src/components/estimates/__tests__/history-keys.test.ts
 */
import assert from "node:assert/strict";
import { historyKeyAction } from "../historyKeys";

let passed = 0;
let failed = 0;
const test = (name: string, fn: () => void) => {
  try { fn(); passed++; } catch (e) { failed++; console.error(`✗ ${name}\n`, e); }
};

/** A stand-in element: `closest` answers whether it sits inside a field. */
const el = (insideField: boolean) => ({ closest: (sel: string) => (insideField && sel.includes("input") ? {} : null) }) as any;
const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }>, target: any) =>
  ({ key: k, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, target, ...mods });

test("⌘Z on the grid undoes", () => {
  assert.equal(historyKeyAction(key("z", { metaKey: true }, el(false))), "undo");
});
test("Ctrl+Z undoes, Ctrl+Shift+Z and Ctrl+Y redo", () => {
  assert.equal(historyKeyAction(key("z", { ctrlKey: true }, el(false))), "undo");
  assert.equal(historyKeyAction(key("Z", { ctrlKey: true, shiftKey: true }, el(false))), "redo");
  assert.equal(historyKeyAction(key("y", { ctrlKey: true }, el(false))), "redo");
});
test("⌘Z in the Add line row (an input) is left to the field: no line is created or undone", () => {
  assert.equal(historyKeyAction(key("z", { metaKey: true }, el(true))), null);
  assert.equal(historyKeyAction(key("z", { ctrlKey: true, shiftKey: true }, el(true))), null);
});
test("plain Z, or Alt combos, do nothing", () => {
  assert.equal(historyKeyAction(key("z", {}, el(false))), null);
  assert.equal(historyKeyAction(key("z", { metaKey: true, altKey: true }, el(false))), null);
  assert.equal(historyKeyAction(key("y", { metaKey: true }, el(false))), null);
});
test("a window-level event with no element target still works", () => {
  assert.equal(historyKeyAction(key("z", { metaKey: true }, {})), "undo");
  assert.equal(historyKeyAction(key("z", { metaKey: true }, null)), "undo");
});

console.log(`history keys: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
