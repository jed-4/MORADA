import assert from "node:assert/strict";
import { detailGroupRequired, detailProgress, detailTickFields, detailTickOf, nextDetailTick } from "../../shared/detailTick";

assert.equal(detailTickOf({ required: null, completed: false }), "not_required"); // rows start not required
assert.equal(detailTickOf({}), "not_required");
assert.equal(detailTickOf({ required: true, completed: false }), "required");
assert.equal(detailTickOf({ required: null, completed: true }), "completed");
assert.equal(detailTickOf({ required: false, completed: true }), "not_required"); // ruled out wins
for (const t of ["required", "completed", "not_required"] as const) assert.equal(detailTickOf(detailTickFields(t)), t);
assert.deepEqual(
  detailProgress([{ required: null }, { required: true }, { required: true, completed: true }, { required: false, completed: true }]),
  { done: 1, total: 2 },
);
assert.deepEqual(detailProgress([{ required: false }]), { done: 0, total: 0 });

// The click cycle, from a row nobody has touched.
assert.equal(nextDetailTick(detailTickOf({ required: null })), "required");
assert.equal(nextDetailTick("required"), "completed");
assert.equal(nextDetailTick("completed"), "required"); // reopens, never drops the row

// A category follows its rows.
assert.equal(detailGroupRequired([]), false);
assert.equal(detailGroupRequired([{ required: null }, { required: false, completed: true }]), false);
assert.equal(detailGroupRequired([{ required: null }, { required: true }]), true);
assert.equal(detailGroupRequired([{ required: true, completed: true }]), true);
assert.equal(detailGroupRequired([{ required: null, completed: true }]), true);
console.log("detail tick: passed");
