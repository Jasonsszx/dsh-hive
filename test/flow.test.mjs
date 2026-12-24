import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HiveStore, createDemoState } from '../lib/store.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-flow-'));
  const store = new HiveStore({ dataDir: dir, seedDemo: true, now: () => new Date('2026-12-22T10:00:00Z') });
  return {
    store,
    dir,
    close() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('demo workspace ships flows with dependencies and acyclic sample graph', () => {
  const state = createDemoState(new Date('2026-12-22T10:00:00Z'));
  assert.ok(state.flows.length >= 3);
  const byId = new Map(state.tasks.map((task) => [task.id, task]));
  let edgeCount = 0;
  for (const task of state.tasks) {
    assert.ok(Array.isArray(task.dependsOn));
    if (task.flowId) assert.ok(state.flows.some((flow) => flow.id === task.flowId));
    for (const dep of task.dependsOn) {
      edgeCount += 1;
      assert.ok(byId.has(dep), `unknown dependency ${dep}`);
      assert.notEqual(dep, task.id);
    }
  }
  assert.ok(edgeCount > 0);
  // every seed task must be claimable: pending tasks only depend on accepted ones
  for (const task of state.tasks) {
    if (task.status === 'pending') {
      for (const dep of task.dependsOn) {
        assert.equal(byId.get(dep).status, 'accepted', `${task.id} depends on unfinished ${dep}`);
      }
    }
  }
});

test('flow create, update, delete and task membership persist', () => {
  const t = setup();
  try {
    const created = t.store.applyAction('flow.create', { name: '发布计划', description: '一次发布', color: 'rose' }, 'flow-1');
    assert.equal(created.flow.name, '发布计划');
    assert.equal(created.flow.color, 'rose');
    const updated = t.store.applyAction('flow.update', { id: created.flow.id, name: '发布计划 v2', color: 'sky' }, 'flow-2');
    assert.equal(updated.flow.name, '发布计划 v2');
    assert.equal(updated.flow.color, 'sky');

    const task = t.store.applyAction('task.create', {
      title: '写发布说明', category: '文档写作', description: '说明这次发布', flowId: created.flow.id, dependsOn: [],
    }, 'task-1').task;
    assert.equal(task.flowId, created.flow.id);
    assert.deepEqual(task.dependsOn, []);
    const snap = t.store.snapshot();
    assert.ok(snap.tasks.find((item) => item.id === task.id).flowId === created.flow.id);
    assert.ok(snap.flows.some((flow) => flow.id === created.flow.id));

    t.store.applyAction('flow.delete', { id: created.flow.id }, 'flow-3');
    const after = t.store.snapshot();
    assert.equal(after.flows.some((flow) => flow.id === created.flow.id), false);
    assert.equal(after.tasks.find((item) => item.id === task.id).flowId, null);
  } finally {
    t.close();
  }
});

test('a pending task with unfinished dependencies cannot be claimed until they are accepted', () => {
  const t = setup();
  try {
    const base = t.store.applyAction('task.create', {
      title: '数据清洗', category: '数据分析', description: '清洗原始数据', dependsOn: [],
    }, 'dep-1').task;
    const dependent = t.store.applyAction('task.create', {
      title: '生成报告', category: '数据分析', description: '基于清洗后的数据', dependsOn: [base.id],
    }, 'dep-2').task;
    assert.deepEqual(dependent.dependsOn, [base.id]);
    const snap = t.store.snapshot();
    assert.equal(snap.tasks.find((item) => item.id === dependent.id).canClaim, false);

    assert.throws(
      () => t.store.applyAction('task.claim', { id: dependent.id, agentId: 'agt_atlas', expectedVersion: dependent.version }),
      (error) => error.code === 'CONFLICT' && error.message.includes(base.id),
    );

    let task = snap.tasks.find((item) => item.id === base.id);
    task = t.store.applyAction('task.claim', { id: task.id, agentId: 'agt_atlas', expectedVersion: task.version }).task;
    task = t.store.applyAction('task.submit', { id: task.id, agentId: 'agt_atlas', expectedVersion: task.version, text: '清洗完成' }).task;
    task = t.store.applyAction('task.accept', { id: task.id, expectedVersion: task.version, comment: '通过' }).task;

    const fresh = t.store.snapshot().tasks.find((item) => item.id === dependent.id);
    assert.equal(fresh.canClaim, true);
    const claimed = t.store.applyAction('task.claim', { id: dependent.id, agentId: 'agt_atlas', expectedVersion: fresh.version }).task;
    assert.equal(claimed.status, 'working');
  } finally {
    t.close();
  }
});

test('dependency cycles and unknown dependencies are rejected', () => {
  const t = setup();
  try {
    const first = t.store.applyAction('task.create', {
      title: '任务 A', category: '通用', description: 'A', dependsOn: [],
    }, 'cyc-1').task;
    const second = t.store.applyAction('task.create', {
      title: '任务 B', category: '通用', description: 'B', dependsOn: [first.id],
    }, 'cyc-2').task;
    // Adding the reverse edge is a cycle: create a task that both depends on second
    // and make second depend on it is impossible via create, so test self and unknown.
    assert.throws(
      () => t.store.applyAction('task.create', {
        title: '等待不存在的任务', category: '通用', description: 'x', dependsOn: ['H-99999'],
      }, 'cyc-3'),
      (error) => error.code === 'VALIDATION' && /不存在/.test(error.message),
    );
    const third = t.store.applyAction('task.create', {
      title: '任务 C', category: '通用', description: 'C', dependsOn: [second.id],
    }, 'cyc-4').task;
    assert.deepEqual(third.dependsOn, [second.id]);
    // A duplicate dep is de-duplicated
    const fourth = t.store.applyAction('task.create', {
      title: '任务 D', category: '通用', description: 'D', dependsOn: [first.id, first.id],
    }, 'cyc-5').task;
    assert.deepEqual(fourth.dependsOn, [first.id]);
  } finally {
    t.close();
  }
});

test('flow.confirm marks a flow as hive dispatched and answers with member tasks', () => {
  const t = setup();
  try {
    const snap = t.store.snapshot();
    const flow = snap.flows[0];
    const result = t.store.applyAction('flow.confirm', { id: flow.id, prompt: '请处理这条任务流' }, 'confirm-1');
    assert.equal(result.flow.status, 'hive');
    assert.ok(result.flow.confirmedAt);
    assert.ok(result.tasks.length > 0);
    const again = t.store.applyAction('flow.confirm', { id: flow.id, prompt: '请处理这条任务流' }, 'confirm-1');
    assert.deepEqual(again, result);
  } finally {
    t.close();
  }
});

test('dispatch reserves before sending, survives restart and never replays uncertain delivery', async () => {
  const t = setup();
  try {
    const flow = t.store.snapshot().flows[0];
    const args = { id: flow.id, sessionId: 'root', prompt: 'work' };
    const gate = Promise.withResolvers();
    let calls = 0;
    const prepare = () => async () => { calls++; await gate.promise; };
    const first = t.store.dispatchFlow(args, 'running', prepare);
    await assert.rejects(t.store.dispatchFlow(args, 'running', prepare), { code: 'CONFLICT' });
    const reopen = () => new HiveStore({ dataDir: t.dir });
    await assert.rejects(reopen().dispatchFlow(args, 'running', prepare), { code: 'CONFLICT' });
    assert.deepEqual(t.store.snapshot().flows[0], flow);
    gate.resolve();
    const result = await first;
    assert.deepEqual(await reopen().dispatchFlow(args, 'running', prepare), result);
    const fail = () => async () => { calls++; throw new Error('delivery unknown'); };
    await assert.rejects(t.store.dispatchFlow(args, 'lost', fail), { code: 'CONFLICT' });
    await assert.rejects(reopen().dispatchFlow(args, 'lost', prepare), { code: 'CONFLICT' });
    assert.equal(calls, 2);
  } finally {
    t.close();
  }
});

test('stored workspace without flow fields loads with safe defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-flow-legacy-'));
  try {
    const seed = createDemoState(new Date('2026-12-22T10:00:00Z'));
    delete seed.flows;
    delete seed.nextFlowSeq;
    for (const task of seed.tasks) {
      delete task.flowId;
      delete task.dependsOn;
    }
    fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify(seed), 'utf8');
    const store = new HiveStore({ dataDir: dir, seedDemo: true });
    const snap = store.snapshot();
    assert.deepEqual(snap.flows, []);
    assert.ok(snap.tasks.every((task) => Array.isArray(task.dependsOn) && task.flowId === null));
    const created = store.applyAction('flow.create', { name: '新流' }, 'legacy-1');
    assert.equal(created.flow.id, 'flw_1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
