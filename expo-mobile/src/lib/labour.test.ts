/// <reference types="node" />
/**
 * Which hours belong to a labour code:
 *   npx tsx src/lib/labour.test.ts
 */
import assert from 'node:assert';
import { hoursForCode, missesResolvedCodes } from './labour';

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

const ts = { duration: '8.00', status: 'approved', costCodeId: null as string | null, resolvedCostCodeId: null as string | null };

check('splits win over the timesheet code', () => {
  const t = { ...ts, costCodeId: 'a', costCodeSplits: [{ costCodeId: 'b', duration: '3' }, { costCodeId: 'b', duration: '1' }] };
  assert.equal(hoursForCode(t, 'b'), 4);
  assert.equal(hoursForCode(t, 'a'), 0);
});
check('own code wins over the resolved one', () => {
  const t = { ...ts, costCodeId: 'a', resolvedCostCodeId: 'b' };
  assert.equal(hoursForCode(t, 'a'), 8);
  assert.equal(hoursForCode(t, 'b'), 0);
});
check('a clock-in with no code uses the resolved one', () => assert.equal(hoursForCode({ ...ts, resolvedCostCodeId: 'b' }, 'b'), 8));
check('draft and rejected time never counts', () => {
  assert.equal(hoursForCode({ ...ts, costCodeId: 'a', status: 'draft' }, 'a'), 0);
  assert.equal(hoursForCode({ ...ts, costCodeId: 'a', status: 'rejected' }, 'a'), 0);
});
check('an older server is told apart from "no code"', () => {
  assert.equal(missesResolvedCodes([ts]), false);
  assert.equal(missesResolvedCodes([{ duration: '1', status: 'approved', costCodeId: 'a' }]), true);
});

console.log(`${passed} passed`);
