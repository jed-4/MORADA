/// <reference types="node" />
/** npx tsx src/lib/unsentMessages.test.ts */
import assert from 'node:assert';
import {
  clearUnsentMessages, deliveredTempIds, onlyChannel, rememberUnsent, seenBefore, unsentFor, updateUnsentOffScreen,
} from './unsentMessages';

let passed = 0;
function check(name: string, fn: () => void) {
  clearUnsentMessages();
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, s)).toISOString();
const msg = (id: string, content: string, s: number, extra: any = {}) =>
  ({ id, channelId: 'c', userId: 'me', content, createdAt: at(s), ...extra });
const temp = (id: string, content: string, s: number, extra: any = {}) => msg(id, content, s, { pending: true, ...extra });
const none = new Set<string>();

check('an older message with the same text is not the answer', () => {
  assert.deepEqual([...deliveredTempIds([temp('t', 'ok', 40)], [msg('s', 'ok', 2)], none)], []);
});
check('a server copy created after it is', () => {
  assert.deepEqual([...deliveredTempIds([temp('t', 'ok', 40)], [msg('s', 'ok', 41)], none)], ['t']);
});
check('a phone clock a few seconds ahead still matches', () => {
  assert.deepEqual([...deliveredTempIds([temp('t', 'ok', 40)], [msg('s', 'ok', 32)], none)], ['t']);
});
check('one server message answers for one temp', () => {
  assert.deepEqual([...deliveredTempIds([temp('a', 'ok', 40), temp('b', 'ok', 41)], [msg('s', 'ok', 42)], none)], ['a']);
});
check('a message we already knew is never the answer', () => {
  assert.deepEqual([...deliveredTempIds([temp('t', 'ok', 40)], [msg('s', 'ok', 38)], new Set(['s']))], []);
});
check('failed messages are never dropped', () => {
  assert.deepEqual([...deliveredTempIds([msg('t', 'ok', 40, { failed: true })], [msg('s', 'ok', 41)], none)], []);
});
check("someone else's identical text is not yours", () => {
  assert.deepEqual([...deliveredTempIds([temp('t', 'ok', 40)], [msg('s', 'ok', 41, { userId: 'you' })], none)], []);
});
check('unsent messages are there when you come back, for you only', () => {
  rememberUnsent('me', 'c', [msg('s', 'hi', 1), temp('t', 'ok', 2)]);
  assert.deepEqual(unsentFor('me', 'c').map(m => m.id), ['t']);
  assert.deepEqual([...seenBefore('me', 'c')], ['s']);
  assert.equal(unsentFor('you', 'c').length, 0);
  assert.equal(unsentFor('me', 'd').length, 0);
});
check('a send that fails after you left shows as failed on return', () => {
  rememberUnsent('me', 'c', [temp('t', 'ok', 2)]);
  updateUnsentOffScreen(prev => prev.map(m => (m.id === 't' ? { ...m, pending: false, failed: true } : m)), none);
  assert.equal(unsentFor('me', 'c')[0].failed, true);
});
check('a send that works after you left is removed, and adds nothing elsewhere', () => {
  rememberUnsent('me', 'c', [temp('t', 'ok', 2)]);
  rememberUnsent('me', 'd', [temp('u', 'yo', 2, { channelId: 'd' })]);
  updateUnsentOffScreen(prev => [...prev.filter(m => m.id !== 't'), msg('s', 'ok', 3)], none);
  assert.equal(unsentFor('me', 'c').length, 0);
  assert.deepEqual(unsentFor('me', 'd').map(m => m.id), ['u']);
});
check('a thread on screen looks after itself', () => {
  rememberUnsent('me', 'c', [temp('t', 'ok', 2)]);
  updateUnsentOffScreen(() => [], new Set(['me:c']));
  assert.equal(unsentFor('me', 'c').length, 1);
});
check("another channel's message can't land here", () => {
  assert.deepEqual(onlyChannel([msg('a', 'x', 1), msg('b', 'y', 2, { channelId: 'd' })], 'c').map(m => m.id), ['a']);
});

console.log(`${passed} passed`);
