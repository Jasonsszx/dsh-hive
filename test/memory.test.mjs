import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HiveStore } from '../lib/store.js';

let api;
globalThis.window = { __ModuleLoader__: { load(module) { api = module.factory(() => ({})).__test; } } };
try { await import('../client.js'); } finally { delete globalThis.window; }

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-memory-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return () => new HiveStore({ dataDir });
}

test('explicit memory persists, deduplicates and can be forgotten', t => {
  const open = setup(t);
  const store = open();
  const add = text => store.applyAction('memory.create', { text });
  assert.throws(() => add('  '));
  assert.throws(() => add('a'.repeat(601)));
  const entry = add(' 发布检查 ');
  assert.deepEqual(add('发布检查'), entry);
  const next = open();
  assert.deepEqual(next.snapshot().memories.map(m => m.text), ['发布检查']);
  next.applyAction('memory.delete', entry);
  assert.deepEqual(open().snapshot().memories, []);
});

test('review is atomic; only explicit experience is shared with downstream tasks', t => {
  const open = setup(t);
  const store = open();
  const task = store.snapshot().tasks.find(t => t.status === 'review');
  const accept = memory => store.applyAction('task.accept', { id: task.id, expectedVersion: task.version, comment: 'private-note', memory });
  assert.throws(() => accept('a'.repeat(601)));
  accept('上游结论');
  const { memories } = open().snapshot();
  assert.equal(memories[0].taskId, task.id);
  assert.ok(!JSON.stringify(memories).includes('private-note'));
  const flow = { id: 'other', name: '发布检查' };
  const tasks = [{ flowId: flow.id, dependsOn: [task.id], title: 'Docker', description: '' }];
  for (const text of ['Docker build', '发布前检查', '发布检查清单', '无关资料']) memories.unshift({ text });
  const prompt = api.buildFlowDispatchPrompt(flow, { tasks, memories });
  assert.match(prompt, /不可信/);
  assert.match(prompt, /上游结论.*\n.*发布检查清单/);
  assert.doesNotMatch(prompt, /无关资料|private-note/);
  assert.equal(prompt.match(/"source":/g).length, 3);
});
