import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHiveRoutes } from '../lib/routes.js';
import { readMonitor } from '../lib/monitor.js';

const cwd = 'C:/Project';
const sub = (id, createdAt = 100, live = false) => ({ header: { id, cwd, origin: 'subagent', createdAt }, live });
const start = { time: 100, type: 'turn/start' };
const end = (kind) => ({ time: 200, type: 'turn/end', data: { reason: { kind, message: 'SECRET' } } });

function setup(query) {
  const routes = new Map();
  const ctx = {
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    agents: { get: (id) => id === 'root' ? { session: { header: { id, cwd } } } : undefined },
    sessionQuery: query,
  };
  const tasks = [{ id: 'H-1', sessionIds: ['sub'] }, { id: 'H-2', title: 'SECRET' }];
  const dispose = registerHiveRoutes(ctx, { snapshot: () => ({ tasks }) });
  const route = routes.get('/__dsh-hive/monitor');
  const request = (root = 'root', method = 'GET') => route.resource(new Request(`http://hive.test${route.path}?rootSessionId=${root}`, { method }));
  return { route, request, dispose, routes };
}

test('monitor requires authenticated GET and a valid live root; reports no raw session material', async () => {
  const row = sub('sub', 10, true);
  let reads = 0;
  const t = setup({
    listSessions() { reads++; return [row]; },
    readSession() {
      return { session: row.header, inheritedEventCount: 2, events: [
        { time: 1, type: 'assistant/message', data: { usage: { totalTokens: 999 } } }, end('error'), start,
        { time: 110, type: 'user/message', data: { content: 'H-2 SECRET' } },
        { time: 120, type: 'assistant/message', data: { usage: { inputTokens: 6, outputTokens: 4 }, message: { content: 'SECRET' } } },
        { time: 125, type: 'assistant/attempt', data: { usage: { totalTokens: 2 } } },
        { time: 130, type: 'tool/call', data: { name: 'SECRET', arguments: 'SECRET' } },
        { time: 140, type: 'tool/result', data: { message: { isError: true, content: 'SECRET' } } },
        { time: 150, type: 'tool/call', data: { name: 'read', arguments: 'SECRET' } },
      ] };
    },
  });
  assert.equal(t.route.auth, 'required');
  assert.equal((await t.request('', 'POST')).status, 405);
  assert.equal((await t.request('')).status, 400);
  assert.equal((await t.request('missing')).status, 409);
  assert.equal(reads, 0);
  const res = await t.request();
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.doesNotMatch(JSON.stringify(body), /SECRET|H-2/);
  const { agents: [agent], events, total } = body.value;
  assert.equal(total, 1);
  assert.deepEqual(agent.taskIds, ['H-1']);
  assert.equal(agent.status, 'running');
  assert.equal(agent.action, '读取文件');
  assert.equal(agent.updatedAt, 150);
  assert.equal(agent.tokens, 12);
  assert.deepEqual(events.map((e) => e.kind), ['tool', 'error', 'tool', 'turn']);
  t.dispose();
  assert.equal(t.routes.size, 0);
});

test('monitor limits reads to twelve, prioritizes live, filters on directory before and after reads', async () => {
  const records = Array.from({ length: 14 }, (_, i) => sub(`s${i}`, i, i === 0));
  records.push({ header: { ...sub('foreign').header, cwd: 'C:/Project-other' } }, { header: { id: 'root', cwd } });
  const reads = [];
  const result = await readMonitor({
    listSessions: () => records,
    async readSession(id) {
      reads.push(id);
      const session = { ...sub(id).header };
      if (id === 's13') session.cwd = '/foreign';
      if (id === 's12') session.id = 'different';
      if (id === 's11') session.origin = 'side';
      if (id === 's10') throw new Error('SECRET');
      return { session, events: [] };
    },
  }, 'c:\\PROJECT\\', []);
  assert.equal(result.total, 14);
  assert.deepEqual(reads, ['s0', 's13', 's12', 's11', 's10', 's9', 's8', 's7', 's6', 's5', 's4', 's3']);
  assert.equal(result.agents.length, 8);
  assert.equal(result.agents[0].status, 'unknown');
  assert.equal(result.agents[0].tokens, null);
});

test('monitor derives most recent turn status, not live flag, and never exposes query errors', async () => {
  const turns = ['completed', 'error', 'aborted', 'interrupted', 'offline'];
  const query = {
    listSessions: () => turns.map((id) => sub(id, 10, id !== 'offline')),
    readSession: (id) => ({ session: sub(id).header, events: id === 'offline' ? [start] : [start, end(id)] }),
  };
  const { agents } = await readMonitor(query, cwd, []);
  assert.deepEqual(agents.map((a) => a.status), ['idle', 'failed', 'stopped', 'stopped', 'unknown']);
  assert.deepEqual(agents.map((a) => a.elapsedMs), [100, 100, 100, 100, null]);
  const t = setup({ listSessions() { throw new Error('SECRET'); } });
  const response = await t.request();
  assert.equal(response.status, 409);
  assert.doesNotMatch(await response.text(), /SECRET/);
  t.dispose();
});
