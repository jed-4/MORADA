/// <reference types="node" />
/**
 * Which page a target opens (getId):
 *   npx tsx src/navigation/screenIds.test.ts
 */
import assert from 'node:assert';
import { screenIds } from './screenIds';

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

check('every new note is its own page; a saved note is found by its id', () => {
  const id = screenIds.NoteEditor;
  assert.notEqual(id({ params: { newNoteKey: 1 } }), id({ params: { newNoteKey: 2 } }));
  assert.equal(id({ params: { noteId: 'n' } }), 'n');
  // Photos shared in are cleared from the params once used: same page still.
  assert.equal(id({ params: { newNoteKey: 1, sharedImageUris: ['a'] } }), id({ params: { newNoteKey: 1 } }));
});

check('lists popped to on unfold (only twoPaneSelect sent) match by name', () => {
  assert.equal(screenIds.DefectsList({ params: { twoPaneSelect: 'd' } }), undefined);
  assert.equal(screenIds.Selections({ params: { twoPaneSelect: 's' } }), undefined);
});

check('the project-less Schedule is its own page', () => {
  assert.notEqual(screenIds.Schedule({}), undefined);
  assert.notEqual(screenIds.Schedule({}), screenIds.Schedule({ params: { projectId: 'p' } }));
});

check('shared files get a new form; the plain form for a job is found again', () => {
  const id = screenIds.ReceiptCapture;
  assert.notEqual(id({ params: { projectId: 'p' } }), id({ params: { projectId: 'p', sharedUris: ['f'] } }));
  assert.equal(id({ params: { projectId: 'p', projectName: 'x' } }), id({ params: { projectId: 'p' } }));
});

console.log(`${passed} passed`);
