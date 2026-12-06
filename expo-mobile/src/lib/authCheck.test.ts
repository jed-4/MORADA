/// <reference types="node" />
/**
 * Phone sign-in check: only a 401 counts as signed out. Pure, so:
 *   npx tsx src/lib/authCheck.test.ts
 */
import assert from 'node:assert';
import { isSignedOutError, withAuthRetry } from './authCheck';

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });
const noSleep = async () => {};

(async () => {
  await check('401 is signed out', () => {
    assert.equal(isSignedOutError(httpError(401)), true);
  });

  await check('500, 503, 403 and network errors are NOT signed out', () => {
    assert.equal(isSignedOutError(httpError(500)), false);
    assert.equal(isSignedOutError(httpError(503)), false);
    assert.equal(isSignedOutError(httpError(403)), false);
    assert.equal(isSignedOutError(new TypeError('Network request failed')), false);
    assert.equal(isSignedOutError(new Error('Request timed out. Check your connection.')), false);
    assert.equal(isSignedOutError(undefined), false);
  });

  await check('a transient failure is retried and the user comes back', async () => {
    let calls = 0;
    const user = await withAuthRetry(async () => {
      calls++;
      if (calls < 3) throw httpError(503);
      return { id: 'u1' };
    }, noSleep);
    assert.deepEqual(user, { id: 'u1' });
    assert.equal(calls, 3);
  });

  await check('a 401 is not retried', async () => {
    let calls = 0;
    await assert.rejects(
      withAuthRetry(async () => { calls++; throw httpError(401); }, noSleep),
      (err: any) => err.status === 401,
    );
    assert.equal(calls, 1);
  });

  await check('gives up after the last delay and rethrows the transient error', async () => {
    let calls = 0;
    const slept: number[] = [];
    await assert.rejects(
      withAuthRetry(
        async () => { calls++; throw new TypeError('Network request failed'); },
        async (ms) => { slept.push(ms); },
        [10, 20],
      ),
      (err: any) => !isSignedOutError(err),
    );
    assert.equal(calls, 3);
    assert.deepEqual(slept, [10, 20]);
  });

  console.log(`\n${passed} passed`);
})();
