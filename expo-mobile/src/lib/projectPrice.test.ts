/// <reference types="node" />
/**
 * The project price: contract + approved variations, or nothing.
 *   npx tsx src/lib/projectPrice.test.ts
 */
import assert from 'node:assert';
import { approvedVariationsByProject, approvedVariationsTotalCents, contractBaseCents, revisedPriceCents } from './projectPrice';

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

const frozen = { contractedAt: '2026-01-01', contractedTotalExGstCents: 100, contractedTotalIncGstCents: 110, contractPrice: 999 };

check('a frozen contract beats the live contract price', () => assert.equal(contractBaseCents(frozen), 110));
check('frozen totals without contractedAt are ignored', () => assert.equal(contractBaseCents({ ...frozen, contractedAt: null }), 999));
check('a half-written freeze falls back to the contract price', () => {
  assert.equal(contractBaseCents({ ...frozen, contractedTotalExGstCents: null }), 999);
  assert.equal(contractBaseCents({ ...frozen, contractedTotalIncGstCents: null }), 999);
});
check('only approved and released variations count', () =>
  assert.equal(approvedVariationsTotalCents([
    { status: 'approved', totalAmount: 10 }, { status: 'released', totalAmount: -3 }, { status: 'pending', totalAmount: 100 },
    { status: 'draft', totalAmount: 100 }, { status: 'rejected', totalAmount: 100 }, { status: null, totalAmount: 100 }, { status: 'approved', totalAmount: null },
  ]), 7));
check('the list totals match the single-project total', () => {
  const list = [{ projectId: 'a', status: 'approved', totalAmount: 5 }, { projectId: 'b', status: 'released', totalAmount: 7 }, { projectId: 'a', status: 'released', totalAmount: 1 }, { projectId: 'a', status: 'draft', totalAmount: 9 }];
  const by = approvedVariationsByProject(list);
  assert.deepEqual(by, { a: 6, b: 7 });
  assert.equal(by.a, approvedVariationsTotalCents(list.filter(v => v.projectId === 'a')));
});
check('revised = base + approved', () => assert.equal(revisedPriceCents(frozen, 40), 150));
check('unknown variations give no price', () => assert.equal(revisedPriceCents(frozen, null), null));
check('no contract gives no price, even with variations', () => {
  assert.equal(revisedPriceCents({}, 5000), null);
  assert.equal(revisedPriceCents({ contractPrice: 0 }, 5000), null);
  assert.equal(revisedPriceCents({ contractPrice: null }, 0), null);
});

console.log(`${passed} passed`);
