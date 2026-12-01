/// <reference types="node" />
/**
 * Ticking tasks and checklists on the phone:
 *   npx tsx src/lib/taskSaver.test.ts
 */
import assert from 'node:assert';
import type { TaskStatusOption } from './taskStatus';
import { defaultStatusKey, doneStatusKey, isDoneStatus, statusAfterChecklistChange } from './taskStatus';

// Stand in for the network before the saver loads it.
type Call = { body: any; ok: (task: any) => void; fail: () => void };
const calls: Call[] = [];
const apiPath = require.resolve('../services/api');
require.cache[apiPath] = {
  id: apiPath, filename: apiPath, loaded: true, exports: {
    apiRequest: (_path: string, _method: string, body: any) => new Promise((resolve, reject) => {
      calls.push({ body, ok: task => resolve({ json: async () => task }), fail: () => reject(new Error('offline')) });
    }),
  },
} as any;
const saver: typeof import('./taskSaver') = require('./taskSaver');

const opts: TaskStatusOption[] = [
  { key: 'todo', name: 'To do', color: null, sortOrder: 0, isDefault: true },
  { key: 'waiting', name: 'Waiting', color: null, sortOrder: 1 },
  { key: 'cancelled', name: 'Cancelled', color: null, sortOrder: 2, isCompleted: true },
  { key: 'done', name: 'Done', color: null, sortOrder: 3, isCompleted: true },
];
const tick = () => new Promise(r => setTimeout(r, 0));
const items = (...done: boolean[]) => done.map((completed, i) => ({ id: `i${i}`, text: `${i}`, completed }));

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  calls.length = 0;
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (err: any) { console.error(`  ✗ ${name}\n    ${err?.message}`); process.exitCode = 1; }
}

(async () => {
  await check('done follows the flagged options, and "done" wins over "cancelled"', () => {
    assert.equal(doneStatusKey(opts), 'done');
    assert.equal(isDoneStatus('cancelled', opts), true);
    assert.equal(isDoneStatus('waiting', opts), false);
    assert.equal(defaultStatusKey(opts), 'todo');
    const unflagged = opts.map(o => ({ ...o, isCompleted: false }));
    assert.equal(doneStatusKey(unflagged), 'done');
    assert.equal(isDoneStatus('cancelled', unflagged), false);
  });

  await check('last tick completes; ticking never reopens; un-ticking does', () => {
    assert.equal(statusAfterChecklistChange(items(true, false), items(true, true), 'todo', opts), 'done');
    assert.equal(statusAfterChecklistChange(items(false, false), items(true, false), 'done', opts), null);
    assert.equal(statusAfterChecklistChange(items(true, true), items(true, false), 'done', opts), 'todo');
  });

  await check('two quick checklist taps from one screen state both count', async () => {
    const task = { id: 'a', status: 'todo', checklist: items(false, false, false) };
    const p1 = saver.toggleChecklistItem(task, { id: 'i0', index: 0 }, opts);
    await tick();
    const p2 = saver.toggleChecklistItem(task, { id: 'i1', index: 1 }, opts);
    assert.deepEqual(saver.withUnsaved(task).checklist!.map(i => i.completed), [true, true, false]);
    assert.equal(calls.length, 1, 'one request at a time');
    calls[0].ok({ id: 'a', status: 'todo', checklist: items(true, false, false) });
    await p1; await tick();
    assert.deepEqual(calls[1].body.checklist.map((i: any) => i.completed), [true, true, false]);
    assert.deepEqual(calls[1].body.checklistBase.map((i: any) => i.completed), [true, false, false]);
    calls[1].ok({ id: 'a', status: 'todo', checklist: items(true, true, false) });
    await p2;
  });

  await check('taps made together go as one change from where they started', async () => {
    const task = { id: 'b', status: 'todo', checklist: items(false, false) };
    const p1 = saver.toggleChecklistItem(task, { id: 'i0', index: 0 }, opts);
    const p2 = saver.toggleChecklistItem(task, { id: 'i1', index: 1 }, opts);
    assert.equal(saver.withUnsaved(task).status, 'done');
    await tick();
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].body.checklistBase, items(false, false));
    assert.deepEqual(calls[0].body.checklist, items(true, true));
    calls[0].ok({ id: 'b', status: 'done', checklist: items(true, true) });
    await Promise.all([p1, p2]);
  });

  await check('double tap on done goes done then back to where it was', async () => {
    const task = { id: 'c', status: 'waiting' };
    const one = saver.toggleTaskDone(task, opts);
    await tick();
    const two = saver.toggleTaskDone(task, opts);
    assert.deepEqual([one.done, two.done], [true, false]);
    assert.equal(saver.withUnsaved(task).status, 'waiting');
    assert.deepEqual(calls[0].body, { status: 'done' });
    calls[0].ok({ id: 'c', status: 'done' });
    await one.saved; await tick();
    assert.deepEqual(calls[1].body, { status: 'waiting', reopen: true });
    calls[1].ok({ id: 'c', status: 'waiting' });
    await two.saved;
  });

  await check('a failed save and everything stacked on it is put back', async () => {
    const task = { id: 'd', status: 'todo', checklist: items(false, false) };
    const p1 = saver.toggleChecklistItem(task, { id: 'i0', index: 0 }, opts);
    await tick();
    const p2 = saver.toggleTaskDone(task, opts).saved;
    const failed = Promise.allSettled([p1, p2]);
    calls[0].fail();
    assert.deepEqual((await failed).map(r => r.status), ['rejected', 'rejected']);
    await tick();
    assert.equal(calls.length, 1);
    assert.deepEqual(saver.withUnsaved(task), task);
  });

  await check('a later failure falls back to what did save', async () => {
    const task = { id: 'e', status: 'todo' };
    const seen: unknown[] = [];
    const stop = saver.onTaskChange((_id, f) => seen.push(f.status));
    const p1 = saver.saveTask(task, { status: 'waiting' });
    await tick();
    const p2 = saver.saveTask(saver.withUnsaved(task), { status: 'done' });
    calls[0].ok({ id: 'e', status: 'waiting' });
    await p1; await tick();
    calls[1].fail();
    await assert.rejects(p2);
    stop();
    assert.deepEqual(seen, ['waiting', 'done', 'done', 'waiting']);
  });

  await check('a list fetched before a save landed is fetched again', async () => {
    let n = 0;
    const task = { id: 'f', status: 'todo' };
    const p = saver.toggleTaskDone(task, opts).saved;
    await tick();
    const list = await saver.loadTasks(async () => {
      n++;
      if (n === 1) { calls[0].ok({ id: 'f', status: 'done' }); await p; return [task]; }
      return [{ ...task, status: 'done' }];
    });
    assert.equal(n, 2);
    assert.equal(list[0].status, 'done');
  });

  await check('a list that arrives mid-save keeps the tick', async () => {
    const task = { id: 'g', status: 'todo' };
    const p = saver.toggleTaskDone(task, opts).saved;
    const list = await saver.loadTasks(async () => [task]);
    assert.equal(list[0].status, 'done');
    calls[0].ok({ id: 'g', status: 'done' });
    await p;
  });

  console.log(`${passed} passed`);
})();
