/// <reference types="node" />
/** Offline queue rules: npx tsx src/services/queueMerge.test.ts */
import assert from 'node:assert';
import {
  activeFromQueue, applyOutcome, isPermanentStatus, isQueuedClockId, queuedClockId, isVisibleTo, mergeById, mergeSavedQueue, nextToSend, snapshotOf,
  TIMESHEET_TYPES, withoutFailed, type QueueItem,
} from './queueMerge';

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

const item = (id: string, over: Partial<QueueItem> = {}): QueueItem =>
  ({ id, type: 'clock-in', payload: { n: 1 }, retryCount: 0, status: 'pending', ...over });
const ids = (q: QueueItem[]) => q.map(a => a.id);
const known = (a: QueueItem) => JSON.stringify(a.payload);
const none = new Set<string>();

// ── whose ──
check('you see yours and untagged legacy items, not others', () => {
  assert.equal(isVisibleTo({ userId: 'a' }, 'a'), true);
  assert.equal(isVisibleTo({}, 'a'), true);
  assert.equal(isVisibleTo({ userId: 'b' }, 'a'), false);
  assert.equal(isVisibleTo({ userId: 'b' }, null), false);
});
check('the drain sends in order, skipping others, failed and tried', () => {
  const note = { type: 'log-hours' };
  const q = [item('1', { ...note, userId: 'b' }), item('2', { ...note, status: 'failed' }), item('3', note), item('4', { ...note, userId: 'a' })];
  assert.equal(nextToSend(q, 'a', none)?.id, '3');
  assert.equal(nextToSend(q, 'a', new Set(['3']))?.id, '4');
  assert.equal(nextToSend(q, 'a', new Set(['3', '4'])), undefined);
  assert.equal(nextToSend(q, 'b', none)?.id, '1');
});

// ── clocked in with no signal ──
const clockIn = (id: string, over: Partial<QueueItem> = {}) =>
  item(id, { payload: { projectId: 'p', costCodeId: 'c', clientTime: `2026-12-01T0${id}:00:00.000Z`, clientRequestId: `req-${id}` }, ...over });
const clockOut = (id: string, timesheetId: string, over: Partial<QueueItem> = {}) =>
  item(id, { type: 'clock-out', payload: { timesheetId }, ...over });
check('a queued clock-in is what you are clocked in on, until its clock-out', () => {
  const inn = clockIn('1');
  const now = activeFromQueue([inn], null);
  assert.equal(now?.id, queuedClockId(inn));
  assert.equal(isQueuedClockId(now?.id), true);
  assert.equal((now as any).clockInTime, '2026-12-01T01:00:00.000Z');
  assert.equal(activeFromQueue([inn, clockOut('2', now!.id)], null), null);
});
check('clocking in again ends the one before; a failed clock-in is not one', () => {
  const server = { id: 'ts1' };
  assert.equal(activeFromQueue([clockIn('1')], server)?.id, 'queued:req-1');
  assert.equal(activeFromQueue([clockIn('1'), clockIn('2')], server)?.id, 'queued:req-2');
  assert.equal(activeFromQueue([clockIn('1', { status: 'failed' })], server), server);
  assert.equal(activeFromQueue([clockOut('1', 'ts1')], server), null);
  assert.equal(activeFromQueue([clockOut('1', 'other')], server), server);
});
check('a clock-in queued by an older version works too', () => {
  const old = item('offline_1', { payload: { projectId: null, clientTime: 't' } });
  assert.equal(queuedClockId(old), 'queued:offline_1');
});
check('the clock-out waits for its clock-in, then takes its timesheet', () => {
  const inn = clockIn('1');
  const out = clockOut('2', queuedClockId(inn));
  const other = item('3', { type: 'log-hours' });
  const q = [inn, out, other];
  assert.equal(nextToSend(q, 'a', none)?.id, '1');
  assert.equal(nextToSend(q, 'a', new Set(['1']))?.id, '3'); // to be retried: the rest carries on
  const after = applyOutcome(q, '1', { result: 'success', createdId: 'ts9', knownPayload: known(inn), maxRetries: 5 });
  assert.deepEqual(ids(after), ['2', '3']);
  assert.equal(after[0].payload.timesheetId, 'ts9');
  assert.equal(nextToSend(after, 'a', new Set(['1']))?.id, '2');
});
check('a refused clock-in takes its clock-out with it, and only that one', () => {
  const inn = clockIn('1');
  const q = [inn, clockOut('2', queuedClockId(inn)), clockOut('3', 'ts1'), clockIn('4')];
  const after = applyOutcome(q, '1', { result: 'permanent', error: 'Too old', knownPayload: known(inn), maxRetries: 5 });
  assert.deepEqual(after.map(a => a.status), ['failed', 'failed', 'pending', 'pending']);
  assert.equal(after[1].error, 'Too old');
  // Retried one at a time: still not sent before it.
  const onlyOut = after.map(a => (a.id === '2' ? { ...a, status: 'pending' as const } : a));
  assert.equal(nextToSend(onlyOut, 'a', none)?.id, '3');
});
check('a retry leaves the clock-out waiting', () => {
  const inn = clockIn('1');
  const q = [inn, clockOut('2', queuedClockId(inn))];
  const after = applyOutcome(q, '1', { result: 'retry', knownPayload: known(inn), maxRetries: 5 });
  assert.deepEqual(after.map(a => a.status), ['pending', 'pending']);
});
check('clock actions never overtake one that has to be retried', () => {
  const q = [clockIn('1'), clockIn('2'), item('3', { type: 'log-hours' })];
  assert.equal(nextToSend(q, 'a', new Set(['1']))?.id, '3');
  const others = [clockIn('1', { userId: 'b' }), clockIn('2', { userId: 'a' })];
  assert.equal(nextToSend(others, 'a', new Set(['1']))?.id, '2');
});

// ── saving a list back ──
check("saving your list leaves other people's items", () => {
  const all = [item('a1', { userId: 'a' }), item('b1', { userId: 'b' })];
  const mine = [all[0]];
  assert.deepEqual(ids(mergeSavedQueue(snapshotOf(mine), [], all)), ['b1']);
});
check('items queued since you read it are kept', () => {
  const mine = [item('1')];
  assert.deepEqual(ids(mergeSavedQueue(snapshotOf(mine), mine, [item('1'), item('2')])), ['1', '2']);
});
check('an item the drain has sent does not come back', () => {
  const mine = [item('1'), item('2')];
  assert.deepEqual(ids(mergeSavedQueue(snapshotOf(mine), mine, [item('2')])), ['2']);
});
check('your edit wins; an untouched item keeps what the drain saved', () => {
  const read = [item('1'), item('2')];
  const base = snapshotOf(read);
  const next = [{ ...read[0], payload: { n: 2 } }, read[1]];
  const out = mergeSavedQueue(base, next, [item('1'), item('2', { retryCount: 3 })]);
  assert.equal(out[0].payload.n, 2);
  assert.equal(out[1].retryCount, 3);
});
check('with no snapshot nothing is removed', () => {
  assert.deepEqual(ids(mergeSavedQueue(null, [item('3')], [item('1')])), ['1', '3']);
});

// ── recording a send ──
check('a success removes only that item', () => {
  const a = item('1');
  assert.deepEqual(ids(applyOutcome([a, item('2')], '1', { result: 'success', knownPayload: known(a), maxRetries: 5 })), ['2']);
});
check('an expired session changes nothing', () => {
  const q = [item('1'), item('2')];
  assert.equal(applyOutcome(q, '1', { result: 'pause', knownPayload: known(q[0]), maxRetries: 5 }), q);
});
check('a refusal fails that item with the reason', () => {
  const a = item('1');
  const [out] = applyOutcome([a], '1', { result: 'permanent', error: 'No', knownPayload: known(a), maxRetries: 5 });
  assert.equal(out.status, 'failed');
  assert.equal(out.error, 'No');
});
check('retries count up, then give up', () => {
  const a = item('1', { retryCount: 3 });
  const [b] = applyOutcome([a], '1', { result: 'retry', knownPayload: known(a), maxRetries: 5 });
  assert.deepEqual([b.status, b.retryCount], ['pending', 4]);
  const [c] = applyOutcome([b], '1', { result: 'retry', knownPayload: known(b), maxRetries: 5 });
  assert.equal(c.status, 'failed');
});
check('a diary entry edited while it was sending follows as an edit', () => {
  const sent = item('1', { type: 'create-diary-entry', payload: { title: 'old' } });
  const stored = { ...sent, payload: { title: 'new', _offlineId: 'o', _storageKey: 's' } };
  const [out] = applyOutcome([stored], '1', { result: 'success', createdId: 'srv', knownPayload: known(sent), maxRetries: 5 });
  assert.equal(out.type, 'edit-diary-entry');
  assert.deepEqual(out.payload, { title: 'new', id: 'srv' });
});
check('a failure of the old version keeps the edited one waiting', () => {
  const sent = item('1', { type: 'create-diary-entry', payload: { title: 'old' } });
  const stored = { ...sent, payload: { title: 'new' } };
  const [out] = applyOutcome([stored], '1', { result: 'permanent', knownPayload: known(sent), maxRetries: 5 });
  assert.equal(out.status, 'pending');
});
check('an item removed while it was sending stays removed', () => {
  assert.deepEqual(applyOutcome([item('2')], '1', { result: 'retry', knownPayload: '{}', maxRetries: 5 }).map(a => a.id), ['2']);
});

// ── discard ──
check('Discard on Timesheets keeps failed diaries, receipts and other people', () => {
  const q = [
    item('1', { status: 'failed' }),
    item('2', { status: 'failed', type: 'create-diary-entry' }),
    item('3', { status: 'failed', type: 'create-receipt' }),
    item('4', { type: 'log-hours' }),
    item('5', { status: 'failed', userId: 'b' }),
  ];
  assert.deepEqual(ids(withoutFailed(q, TIMESHEET_TYPES, 'a')), ['2', '3', '4', '5']);
});

// ── errors ──
check('401 is never permanent; 403 only with a session', () => {
  assert.equal(isPermanentStatus(401, true), false);
  assert.equal(isPermanentStatus(403, false), false);
  assert.equal(isPermanentStatus(403, true), true);
  assert.equal(isPermanentStatus(400, true), true);
  assert.equal(isPermanentStatus(429, true), false);
  assert.equal(isPermanentStatus(500, true), false);
});
check('joining put-aside diary copies never duplicates', () => {
  assert.deepEqual(mergeById([{ id: 'a', v: 1 }], [{ id: 'a', v: 2 }, { id: 'b', v: 3 }]), [{ id: 'a', v: 1 }, { id: 'b', v: 3 }]);
});

console.log(`${passed} passed`);
