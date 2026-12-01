/// <reference types="node" />
/**
 * A saved navigation state must never trap you:
 *   npx tsx src/navigation/restoredState.test.ts
 */
import assert from 'node:assert';
import { cleanRestoredState } from './restoredState';

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

const app = (projects: any, params?: any) => ({
  index: 0,
  routes: [{ name: 'Main', state: { index: 1, routes: [{ name: 'Workspace' }, { name: 'Projects', params, state: projects }] } }],
});
const projectsOf = (s: any) => s.routes[0].state.routes[1];
const names = (s: any) => projectsOf(s).state.routes.map((r: any) => r.name);

check('a capture form that was the only page becomes the projects list', () => {
  const out = cleanRestoredState(app({ index: 0, routes: [{ name: 'DefectCapture', params: { projectId: 'p' } }] }));
  assert.deepEqual(names(out), ['ProjectsList']);
  assert.equal(projectsOf(out).state.index, 0);
});

check('a defect that was the only page gets the list underneath, and stays open', () => {
  const out = cleanRestoredState(app({ index: 0, routes: [{ name: 'DefectDetail', params: { defectId: 'd' } }] }));
  assert.deepEqual(names(out), ['ProjectsList', 'DefectDetail']);
  assert.equal(projectsOf(out).state.index, 1);
});

check('a healthy stack is reopened as it was', () => {
  const out = cleanRestoredState(app({ index: 2, routes: [{ name: 'ProjectsList' }, { name: 'ProjectDetail' }, { name: 'DefectsList' }] }));
  assert.deepEqual(names(out), ['ProjectsList', 'ProjectDetail', 'DefectsList']);
  assert.equal(projectsOf(out).state.index, 2);
});

check('a form on top of a project reopens on the project', () => {
  const out = cleanRestoredState(app({ index: 2, routes: [{ name: 'ProjectsList' }, { name: 'ProjectDetail' }, { name: 'ReceiptCapture' }] }));
  assert.deepEqual(names(out), ['ProjectsList', 'ProjectDetail']);
  assert.equal(projectsOf(out).state.index, 1);
});

check('used "open this screen" params are dropped from the tab', () => {
  const out = cleanRestoredState(app({ index: 0, routes: [{ name: 'ProjectsList' }] }, { screen: 'DefectCapture', params: { projectId: 'p' } }));
  assert.equal(projectsOf(out).params, undefined);
});

check('a trapped form saved without a stack opens the list instead', () => {
  const out = cleanRestoredState(app(undefined, { screen: 'DefectCapture', params: { projectId: 'p' } }));
  assert.equal(projectsOf(out).params, undefined);
});

check('params of pages themselves are kept', () => {
  const out = cleanRestoredState(app({ index: 1, routes: [{ name: 'ProjectsList' }, { name: 'ProjectDetail', params: { projectId: 'p' } }] }));
  assert.deepEqual(projectsOf(out).state.routes[1].params, { projectId: 'p' });
});

check('an empty or missing state passes through', () => {
  assert.equal(cleanRestoredState(undefined), undefined);
});

console.log(`${passed} passed`);
