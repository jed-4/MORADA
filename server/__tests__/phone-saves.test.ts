/**
 * Phone saves: one record per request id, and diary times with no time zone.
 *
 * Run with:  npx tsx server/__tests__/phone-saves.test.ts
 */
import assert from "node:assert";
import { isIdClash, requestRecordId } from "../requestIds";
import { diaryMoment, safeTimezone } from "../diaryTime";

// Same request → same id; anything else → another id.
const id = requestRecordId("timesheet", "u1", "req-12345");
assert.match(id!, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
assert.equal(requestRecordId("timesheet", "u1", " req-12345 "), id);
assert.notEqual(requestRecordId("timesheet", "u2", "req-12345"), id);
assert.notEqual(requestRecordId("clock-in", "u1", "req-12345"), id);
assert.notEqual(requestRecordId("timesheet", "u1", "req-12346"), id);
// Old app versions send none; junk is ignored; nobody signed in gets none.
for (const raw of [undefined, null, "", "short", 12345678, {}, "x".repeat(201)]) {
  assert.equal(requestRecordId("timesheet", "u1", raw), null);
}
assert.equal(requestRecordId("timesheet", undefined, "req-12345"), null);

// Only the id's own constraint counts (a bill number clash is a different thing).
assert.equal(isIdClash({ code: "23505", constraint: "bills_pkey" }, "bills"), true);
assert.equal(isIdClash({ message: "x", cause: { code: "23505", constraint: "bills_pkey" } }, "bills"), true);
assert.equal(isIdClash({ code: "23505", constraint: "bills_bill_number_unique" }, "bills"), false);
assert.equal(isIdClash({ code: "23503", constraint: "bills_pkey" }, "bills"), false);
assert.equal(isIdClash(undefined, "bills"), false);

// Zoneless = the company's clock, daylight saving included.
const at = (raw: unknown, tz: string | null = "Australia/Sydney") => diaryMoment(raw, tz);
assert.equal(at("2026-12-01T14:30:00"), "2026-12-01T03:30:00.001Z"); // AEDT
assert.equal(at("2026-07-01T14:30:00"), "2026-07-01T04:30:00.001Z"); // AEST
assert.equal(at("2026-07-01T07:05"), "2026-06-30T21:05:00.001Z");
assert.equal(at("2026-12-01T14:30:00", "Australia/Perth"), "2026-12-01T06:30:00.001Z");
assert.equal(at("2026-12-01T14:30:00", "America/New_York"), "2026-12-01T19:30:00.001Z");
// Around the changes: 4 Oct 2026 clocks go forward at 2 am, 5 Apr 2026 back at 3 am.
assert.equal(at("2026-10-04T01:30:00"), "2026-10-03T15:30:00.001Z");
assert.equal(at("2026-10-04T03:30:00"), "2026-10-03T16:30:00.001Z");
assert.equal(at("2026-04-05T04:00:00"), "2026-04-04T18:00:00.001Z");
// Already a moment, a date, or not a time at all: untouched.
for (const raw of ["2026-12-01T03:30:00.123Z", "2026-12-01T14:30:00+11:00", "2026-12-01", "2026-13-01T10:00:00", "nope", undefined, 5]) {
  assert.equal(at(raw), raw);
}
assert.equal(safeTimezone("Not/AZone"), "Australia/Sydney");
assert.equal(safeTimezone(null), "Australia/Sydney");
assert.equal(at("2026-12-01T14:30:00", "Not/AZone"), "2026-12-01T03:30:00.001Z");

console.log("phone-saves: all checks passed");
