/// <reference types="node" />
/** TZ=Australia/Sydney npx tsx src/lib/dates.test.ts */
import assert from 'node:assert';
import { calendarDayOf, localNoonISO, toLocalDateStr } from './dates';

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
console.log('dates ok');
