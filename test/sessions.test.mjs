import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HiveError, HiveStore } from '../lib/store.js';
import {
  listSubagentSessions,
  readSubagentTranscript,
  requireSubagentSession,
  transcriptFromSnapshot,
} from '../lib/session-bridge.js';

const T = 1797848444000;

function sampleEvents() {
  return [
    { type: 'subagent/descriptor', seq: 0, time: T, data: { label: '回归测试子智能体', mode: 'continuable' } },
    {
      type: 'user/message', seq: 10, time: T + 100,
      data: { content: [{ type: 'text', text: 'Agent lead sent a message: 请检查 H-122 的回归测试注册流程。' }] },
    },
    {
      type: 'user/message', seq: 11, time: T + 110,
      data: { content: [{ type: 'text', text: '<system-reminder>不应展示的系统提醒</system-reminder>' }] },
    },
    {
      type: 'assistant/message', seq: 20, time: T + 200,
      data: {
        message: {
          content: [
            { type: 'reasoning', text: '这是一段不应展示的私有推理。' },
            { type: 'text', text: '我会先读取注册流程的测试。' },
            { type: 'tool-call', id: 'c1', name: 'read_file', arguments: '{"path":"tests/register.js"}' },
          ],
        },
      },
    },
    {
      type: 'tool/call', seq: 21, time: T + 210,
      data: { callId: 'c1', name: 'read_file', arguments: '{"path":"tests/register.js"}' },
    },
    {
      type: 'tool/result', seq: 22, time: T + 220,
      data: { message: { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: '两个用例通过。' }] } },
    },
    { type: 'turn/end', seq: 23, time: T + 230, data: { turn: 1, reason: { kind: 'completed' } } },
  ];
}

function fakeQuery() {
  const headers = {
    'sub-1': {
      id: 'sub-1', origin: 'subagent', createdAt: T, parentSession: 'main-1',
      cwd: 'C:/workspace', delegationDepth: 1, agentPreset: 'standard',
    },
    'sub-2': {
      id: 'sub-2', origin: 'subagent', createdAt: T + 1000, parentSession: 'main-1',
      cwd: 'C:/workspace', delegationDepth: 1, agentPreset: 'standard',
    },
    'main-1': { id: 'main-1', origin: undefined, createdAt: T - 1000, cwd: 'C:/workspace' },
  };
  const reads = [];
  const query = {
    async listSessions() {
      return [
        { header: headers['main-1'], live: true, persisted: true },
        { header: headers['sub-2'], live: false, persisted: true },
        { header: headers['sub-1'], live: true, persisted: true },
      ];
    },
    async readSession(id) {
      reads.push(id);
      if (!headers[id]) throw new Error('not found');
      let events = id === 'main-1' ? [] : sampleEvents();
      if (id === 'sub-2') {
        events = sampleEvents().map((event) => (
          event.type === 'user/message'
            ? { ...event, data: { content: [{ type: 'text', text: '请检查登录页。' }] } }
            : event
        ));
      }
      return { session: headers[id], inheritedEventCount: 0, events };
    },
    async readTitle(id) {
      return id === 'sub-1' ? { title: '回归测试审查' } : undefined;
    },
    reads,
  };
  return query;
}

test('listSubagentSessions returns only real subagent rows with linked/matched hints', async () => {
  const query = fakeQuery();
  const task = { id: 'H-122', title: '回归测试注册流程', sessionIds: ['sub-2'] };
  const result = await listSubagentSessions(query, task, 'c:\\WORKSPACE\\');
  assert.equal(result.available, true);
  assert.equal(result.totalSubagentSessions, 2);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].id, 'sub-2', 'linked sessions sort first');
  assert.equal(result.items[0].linked, true);
  assert.equal(result.items[0].matched, false);
  assert.equal(result.items[1].id, 'sub-1');
  assert.equal(result.items[1].matched, true);
  assert.equal(result.items[1].title, '回归测试审查');
  assert.equal(result.items[1].label, '回归测试子智能体');
  assert.equal(result.items[1].summary, '请检查 H-122 的回归测试注册流程。');
  assert.ok(!result.items.some((item) => item.id === 'main-1'), 'root sessions are never listed');
});

test('listSubagentSessions degrades cleanly without a session query service', async () => {
  const result = await listSubagentSessions(undefined, { id: 'H-122', title: 'x', sessionIds: [] });
  assert.equal(result.available, false);
  assert.deepEqual(result.items, []);
  assert.match(result.message, /sessionQuery/);
});

test('transcriptFromSnapshot keeps visible chat and tool data but never reasoning', () => {
  const transcript = transcriptFromSnapshot(
    { session: { id: 'sub-1', origin: 'subagent', createdAt: T }, events: sampleEvents() },
    { title: '回归测试审查' },
  );
  assert.equal(transcript.id, 'sub-1');
  assert.equal(transcript.title, '回归测试审查');
  assert.equal(transcript.totalEntries, 3, 'user + assistant text + tool call');
  assert.deepEqual(transcript.messages.map((item) => item.role), ['user', 'assistant', 'tool']);
  assert.equal(transcript.messages[1].text, '我会先读取注册流程的测试。');
  assert.equal(transcript.messages[2].name, 'read_file');
  assert.equal(transcript.messages[2].arguments, '{"path":"tests/register.js"}');
  assert.equal(transcript.messages[2].result, '两个用例通过。');
  assert.equal(transcript.messages[2].isError, false);
  assert.ok(!JSON.stringify(transcript).includes('私有推理'));
  assert.ok(!JSON.stringify(transcript).includes('系统提醒'));
});

test('foreign or unscoped sessions cannot bypass workspace filtering through links or direct reads', async () => {
  const query = fakeQuery();
  const result = await listSubagentSessions(query, { sessionIds: ['sub-1'] }, 'C:/workspace-other');
  assert.deepEqual(result.items, []);
  assert.equal(result.totalSubagentSessions, 0);
  assert.deepEqual(query.reads, []);
  await assert.rejects(readSubagentTranscript(query, 'sub-1', 'C:/other'), { code: 'NOT_FOUND' });
  await assert.rejects(requireSubagentSession(query, 'sub-1'), { code: 'VALIDATION' });
  query.readSession = async (id) => ({ session: { id, origin: 'subagent' }, events: [] });
  assert.deepEqual((await listSubagentSessions(query, {}, 'C:/workspace')).items, []);
});

test('readSubagentTranscript rejects main sessions and missing sessions', async () => {
  const query = fakeQuery();
  await assert.rejects(
    () => requireSubagentSession(query, 'main-1', 'C:/workspace'),
    (error) => error instanceof HiveError && error.code === 'VALIDATION',
  );
  await assert.rejects(
    () => requireSubagentSession(query, 'missing', 'C:/workspace'),
    (error) => error instanceof HiveError && error.code === 'NOT_FOUND',
  );
  await assert.rejects(
    () => requireSubagentSession(undefined, 'sub-1'),
    (error) => error instanceof HiveError && error.code === 'SESSION_UNAVAILABLE',
  );
  await assert.rejects(
    () => readSubagentTranscript(query, 'main-1', 'C:/workspace'),
    (error) => error instanceof HiveError && error.code === 'VALIDATION',
  );
  const transcript = await readSubagentTranscript(query, 'sub-1', 'C:/workspace');
  assert.equal(transcript.title, '回归测试审查');
  assert.equal(transcript.messages.length, 3);
});

test('linking/unlinking a session is versioned, idempotent and persisted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hive-session-link-'));
  try {
    let now = new Date('2026-12-21T08:00:00.000Z');
    const store = new HiveStore({ dataDir: dir, now: () => new Date(now) });
    let task = store.snapshot().tasks.find((item) => item.id === 'H-122');
    assert.deepEqual(task.sessionIds, []);
    const linked = store.applyAction('task.linkSession', {
      id: task.id, sessionId: 'sub-1', sessionTitle: '回归测试审查', expectedVersion: task.version,
    }, 'link-1');
    assert.deepEqual(linked.task.sessionIds, ['sub-1']);
    assert.equal(linked.task.version, task.version + 1);
    assert.equal(linked.event.kind, 'task.session.linked');
    assert.match(linked.event.text, /回归测试审查/);
    const again = store.applyAction('task.linkSession', {
      id: task.id, sessionId: 'sub-1', sessionTitle: '回归测试审查', expectedVersion: linked.task.version,
    });
    assert.equal(again.task.version, linked.task.version, 'duplicate link is a no-op');
    assert.equal(store.getTaskDetail(task.id).events.filter((event) => event.kind === 'task.session.linked').length, 1);

    const reopened = new HiveStore({ dataDir: dir, now: () => new Date(now) });
    assert.deepEqual(reopened.snapshot().tasks.find((item) => item.id === 'H-122').sessionIds, ['sub-1']);
    task = reopened.snapshot().tasks.find((item) => item.id === 'H-122');
    const unlinked = reopened.applyAction('task.unlinkSession', {
      id: task.id, sessionId: 'sub-1', sessionTitle: '回归测试审查', expectedVersion: task.version,
    });
    assert.deepEqual(unlinked.task.sessionIds, []);
    assert.equal(unlinked.event.kind, 'task.session.unlinked');

    // Older data files did not have sessionIds: loading them keeps working.
    const file = path.join(dir, 'workspace.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const item of raw.tasks) delete item.sessionIds;
    fs.writeFileSync(file, JSON.stringify(raw), 'utf8');
    const migrated = new HiveStore({ dataDir: dir, now: () => new Date(now) });
    assert.ok(migrated.snapshot().tasks.every((item) => Array.isArray(item.sessionIds)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
