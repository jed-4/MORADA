/// <reference types="node" />
/** TZ=Australia/Sydney npx tsx src/lib/dates.test.ts */
import assert from 'node:assert';
import { calendarDayOf, dateStrOf, daysAround, localNoonISO, momentISO, toLocalDateStr } from './dates';

assert.equal(calendarDayOf('2026-12-01T00:00:00.000Z'), '2026-12-01');
assert.equal(calendarDayOf('2026-12-01'), '2026-12-01');
assert.equal(calendarDayOf(null), '');
assert.equal(toLocalDateStr(new Date(localNoonISO('2026-12-01'))), '2026-12-01');
// The server files a timesheet under this moment's day in the company's zone.
if (process.env.TZ === 'Australia/Sydney') {
  const day = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(localNoonISO('2026-12-01')));
  assert.equal(day('Australia/Sydney'), '2026-12-01');
  assert.equal(day('Australia/Perth'), '2026-12-01');
  // 8am in Sydney is still yesterday in UTC.
  assert.equal(toLocalDateStr(new Date('2026-11-30T21:00:00Z')), '2026-12-01');
}
// Diary moments always say which time zone they are in.
assert.match(momentISO(), /\.\d{3}Z$/);
assert.ok(!momentISO(new Date('2026-12-01T03:30:00.000Z')).endsWith('.000Z'));
assert.equal(momentISO('2026-12-01T03:30:00.000Z'), '2026-12-01T03:30:00.000Z');
assert.equal(momentISO('2026-12-01'), '2026-12-01');
assert.equal(momentISO('nonsense'), 'nonsense');
assert.equal(dateStrOf(momentISO('2026-12-01T23:30:00')), '2026-12-01');
assert.equal(dateStrOf(momentISO('2026-12-01T00:10:00')), '2026-12-01');
if (process.env.TZ === 'Australia/Sydney') {
  assert.equal(momentISO('2026-12-01T14:30:00'), '2026-12-01T03:30:00.001Z');
}
assert.deepEqual(daysAround('2026-12-01'), ['2026-12-01', '2026-11-30', '2026-12-02']);
console.log('dates ok');
