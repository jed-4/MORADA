/// <reference types="node" />
/** Saving once however often it is sent: npx tsx src/services/saveRequest.test.ts */
import assert from 'node:assert';
import { fingerprint, markSent, needsUpdate, requestIdFor, type SaveRequest } from './saveRequest';

// The upload stamp on a photo isn't content.
const entry = (title: string, uploadedAt = 't1') => ({ title, fieldValues: { p: [{ objectPath: '/objects/1', uploadedAt }] } });
assert.equal(fingerprint(entry('a', 't1')), fingerprint(entry('a', 't2')));
assert.notEqual(fingerprint(entry('a')), fingerprint(entry('b')));

/** One attempt: what came back, and whether an update has to follow. */
const attempt = (r: SaveRequest, body: unknown, replayed: boolean) => {
  const before = r.sentAs;
  markSent(r, body);
  return needsUpdate(replayed, before, body);
};
// Sent once: nothing to follow.
assert.equal(attempt({ clientRequestId: 'x' }, entry('a'), false), false);
// Answer lost, sent again unchanged: the entry is already right.
let r: SaveRequest = { clientRequestId: 'x' };
attempt(r, entry('a'), false);
assert.equal(attempt(r, entry('a', 'later'), true), false);
// Answer lost, changed, sent again: the change must follow.
r = { clientRequestId: 'x' };
attempt(r, entry('a'), false);
assert.equal(attempt(r, entry('b'), true), true);
// ...and if that update's answer is lost too, it goes again.
assert.equal(attempt(r, entry('b'), true), true);
// What went out was forgotten (edited mid-send): update to be sure.
assert.equal(attempt({ clientRequestId: 'x' }, entry('a'), true), true);

// A copy found on the phone: what the server has stands.
assert.equal(attempt({ clientRequestId: 'x', sentAs: 'keep' }, entry('a'), true), false);
// More than one version may have gone out: update to be sure.
assert.equal(attempt({ clientRequestId: 'x', sentAs: 'mixed' }, entry('a'), true), true);

// The id stays while the content does.
let n = 0;
const ref = { current: null as { key: string; id: string } | null };
const make = () => `id${++n}`;
assert.equal(requestIdFor(ref, { a: 1 }, make), 'id1');
assert.equal(requestIdFor(ref, { a: 1 }, make), 'id1');
assert.equal(requestIdFor(ref, { a: 2 }, make), 'id2');
console.log('saveRequest ok');
