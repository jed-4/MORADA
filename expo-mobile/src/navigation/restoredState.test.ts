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

const tabs = (more: any) => ({ index: 0, routes: [{ name: 'Main', state: { index: 1, routes: [{ name: 'Workspace' }, { name: 'More', ...more }] } }] });
const moreOf = (s: any) => s.routes[0].state.routes[1];

check('the share modal and a second copy of the app are dropped, keeping the one in front', () => {
  const out: any = cleanRestoredState({ index: 2, routes: [{ name: 'Main', key: 'a' }, { name: 'ShareTarget' }, { name: 'Main', key: 'b' }] });
  assert.deepEqual(out, { index: 0, routes: [{ name: 'Main', key: 'b' }] });
});

check('closed on the share modal: reopens on the app behind it', () => {
  const out: any = cleanRestoredState({ index: 1, routes: [{ name: 'Main', key: 'a' }, { name: 'ShareTarget' }] });
  assert.deepEqual(out, { index: 0, routes: [{ name: 'Main', key: 'a' }] });
});

check('only the share modal saved: the app opens fresh', () => {
  assert.deepEqual(cleanRestoredState({ index: 0, routes: [{ name: 'ShareTarget' }] }), { index: 0, routes: [{ name: 'Main' }] });
});

check('More reopens on its front page only', () => {
  const out = cleanRestoredState(tabs({ state: { index: 2, routes: [{ name: 'Timesheets' }, { name: 'Tasks' }, { name: 'Notes', params: { x: 1 } }] } }));
  assert.deepEqual(moreOf(out).state, { index: 0, routes: [{ name: 'Notes', params: { x: 1 } }] });
});

check('More > Diary entry does not open the form again at launch', () => {
  const live = cleanRestoredState(tabs({ state: { index: 0, routes: [{ name: 'SiteDiaryList', params: { openCreate: 5 } }] } }));
  assert.equal(moreOf(live).state.routes[0].params, undefined);
  const unshown = cleanRestoredState(tabs({ params: { screen: 'SiteDiaryList', params: { openCreate: 5 } } }));
  assert.deepEqual(moreOf(unshown).params, { screen: 'SiteDiaryList', params: undefined });
});

check('an empty or missing state passes through', () => {
  assert.equal(cleanRestoredState(undefined), undefined);
});

console.log(`${passed} passed`);
