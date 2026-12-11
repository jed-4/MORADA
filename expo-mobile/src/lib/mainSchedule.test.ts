/// <reference types="node" />
/**
 * Est. completion comes from the project's main schedule only:
 *   npx tsx src/lib/mainSchedule.test.ts
 */
import assert from 'node:assert';
import { mainScheduleEnd, pickMainSchedule } from './mainSchedule';

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

const main = { id: 'main', scheduleCategory: 'construction' };
const old = { id: 'old', scheduleCategory: 'construction', isArchived: true, isOnline: true };
const pre = { id: 'pre', scheduleCategory: 'preconstruction', isOnline: true };
const item = (scheduleId: string, endDate: string, status = 'not_started') => ({ scheduleId, endDate, status });

check('an archived schedule with a later finish is ignored', () =>
  assert.equal(mainScheduleEnd([old, main], [item('old', '2030-01-01T00:00:00Z'), item('main', '2027-03-04T00:00:00Z')]), '2027-03-04'));
check('cancelled items are ignored', () =>
  assert.equal(mainScheduleEnd([main], [item('main', '2027-01-01'), item('main', '2029-01-01', 'cancelled')]), '2027-01-01'));
check('an empty schedule loses to one with items', () =>
  assert.equal(mainScheduleEnd([pre, main], [item('main', '2027-01-01')]), '2027-01-01'));
check('online beats offline when both have items', () =>
  assert.equal(pickMainSchedule([main, pre], () => true)?.id, 'pre'));
check('oldest, then id, settles a tie', () => {
  assert.equal(pickMainSchedule([{ id: 'b', createdAt: '2026-02-01' }, { id: 'c', createdAt: '2026-01-01' }], () => true)?.id, 'c');
  assert.equal(pickMainSchedule([{ id: 'b' }, { id: 'a' }], () => true)?.id, 'a');
});
check('no schedules, or nothing left on it, gives no date', () => {
  assert.equal(mainScheduleEnd([], []), '');
  assert.equal(mainScheduleEnd([main], [item('main', '2027-01-01', 'cancelled')]), '');
});
check('schedule list unavailable: one schedule is safe, several are not', () => {
  assert.equal(mainScheduleEnd(null, [item('x', '2027-01-01')]), '2027-01-01');
  assert.equal(mainScheduleEnd(null, [item('x', '2027-01-01'), item('y', '2030-01-01')]), '');
});

console.log(`${passed} passed`);
