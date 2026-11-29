import assert from "node:assert/strict";
import { detailProgress, detailTickFields, detailTickOf } from "../../shared/detailTick";

assert.equal(detailTickOf({ required: null, completed: false }), "required");
assert.equal(detailTickOf({ required: true, completed: false }), "required");
assert.equal(detailTickOf({ required: null, completed: true }), "completed");
assert.equal(detailTickOf({ required: false, completed: true }), "not_required"); // ruled out wins
for (const t of ["required", "completed", "not_required"] as const) assert.equal(detailTickOf(detailTickFields(t)), t);
assert.deepEqual(
  detailProgress([{ required: null }, { required: true, completed: true }, { required: false, completed: true }]),
  { done: 1, total: 2 },
);
assert.deepEqual(detailProgress([{ required: false }]), { done: 0, total: 0 });
console.log("detail tick: passed");
