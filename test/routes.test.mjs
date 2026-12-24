import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { registerHiveRoutes } from '../lib/routes.js';
import { HiveStore } from '../lib/store.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hive-routes-'));
  const store = new HiveStore({ dataDir: dir, now: () => new Date('2026-12-21T08:00:00.000Z') });
  const routes = new Map();
  const webServer = {
    register(route) {
      assert.equal(routes.has(route.path), false, `duplicate route ${route.path}`);
      routes.set(route.path, route);
      return () => routes.delete(route.path);
    },
  };
  const headers = {
    'sub-1': {
      id: 'sub-1', origin: 'subagent', createdAt: 1797848444000,
      cwd: 'C:/workspace', parentSession: 'main-1', delegationDepth: 1,
    },
    'main-1': { id: 'main-1', createdAt: 1797848000000, cwd: 'C:/workspace' },
    other: { id: 'other', origin: 'subagent', cwd: 'C:/workspace-other' },
  };
  const subagentEvents = [
    { type: 'subagent/descriptor', seq: 0, time: 1797848444000, data: { label: '回归测试子智能体' } },
    {
      type: 'user/message', seq: 1, time: 1797848444001,
      data: { content: [{ type: 'text', text: '请检查回归测试注册流程。' }] },
    },
    {
      type: 'assistant/message', seq: 2, time: 1797848444002,
      data: { message: { content: [{ type: 'reasoning', text: '隐藏推理' }, { type: 'text', text: '正在读取测试。' }] } },
    },
    { type: 'tool/call', seq: 3, time: 1797848444003, data: { callId: 'call-1', name: 'read_file', arguments: '{}' } },
    {
      type: 'tool/result', seq: 4, time: 1797848444004,
      data: { message: { role: 'tool', toolCallId: 'call-1', content: [{ type: 'text', text: 'ok' }] } },
    },
  ];
  const sessionQuery = {
    async listSessions() {
      return [
        { header: headers['sub-1'], live: false, persisted: true },
        { header: headers['main-1'], live: true, persisted: true },
      ];
    },
    async readSession(id) {
      if (!headers[id]) throw new Error('not found');
      return { session: headers[id], events: id === 'sub-1' ? subagentEvents : [] };
    },
    async readTitle(id) {
      return id === 'sub-1' ? { title: '回归测试审查' } : undefined;
    },
  };
  const webCtx = {
    get(name) {
      if (name === 'webServer') return webServer;
      if (name === 'sessionQuery') return sessionQuery;
      if (name === 'agents') return { get: (id) => id === 'main-1' ? { session: { header: headers[id] } } : undefined };
      return undefined;
    },
    logger: { warn() {} },
  };
  const dispose = registerHiveRoutes(webCtx, store);
  return { dir, store, routes, dispose, sessionQuery };
}

test('snapshot and task resource routes return JSON envelopes', async () => {
  const t = setup();
  try {
    const snapshotRoute = t.routes.get('/__dsh-hive/snapshot');
    assert.equal(snapshotRoute.auth, 'required');
    const response = await snapshotRoute.resource(new Request('http://hive.test/__dsh-hive/snapshot'));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.value.stats.total, 11);
    assert.equal(body.value.stats.acceptedPct, 27);
    assert.ok(body.value.recentTransitions.length > 0);
    for (const event of body.value.recentTransitions) {
      assert.deepEqual(Object.keys(event).sort(), ['actor', 'kind', 'seq', 'taskId', 'ts']);
    }

    const taskRoute = t.routes.get('/__dsh-hive/task');
    assert.equal(taskRoute.auth, 'required');
    const missing = await taskRoute.resource(new Request('http://hive.test/__dsh-hive/task'));
    assert.equal(missing.status, 400);
    assert.equal((await missing.json()).ok, false);
    const detail = await taskRoute.resource(new Request('http://hive.test/__dsh-hive/task?id=H-125&limit=2'));
    assert.equal(detail.status, 200);
    const detailBody = await detail.json();
    assert.equal(detailBody.value.task.id, 'H-125');
    assert.equal(detailBody.value.events.length, 2);
    assert.equal(detailBody.value.hasMore, true);
    const notFound = await taskRoute.resource(new Request('http://hive.test/__dsh-hive/task?id=H-999'));
    assert.equal(notFound.status, 404);
  } finally {
    t.dispose();
    fs.rmSync(t.dir, { recursive: true, force: true });
  }
});

test('action route rejects cross-site writes and invalid JSON, then applies a valid action', async () => {
  const t = setup();
  const actionRoute = t.routes.get('/__dsh-hive/action');
  assert.equal(actionRoute.auth, 'required');
  const server = http.createServer((request, response) => {
    actionRoute.handler(request, response).catch((error) => {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: String(error) }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = `http://127.0.0.1:${address.port}/__dsh-hive/action`;
  const post = (body, headers = {}) =>
    fetch(base, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-dsh-hive-request': '1',
        'sec-fetch-site': 'same-origin',
        ...headers,
      },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  try {
    const noMarker = await post({ type: 'task.create', payload: {} }, { 'x-dsh-hive-request': '' });
    assert.equal(noMarker.status, 403);
    const crossSite = await post({ type: 'task.create', payload: {} }, { 'sec-fetch-site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    const wrongType = await post({ type: 'task.create', payload: {} }, { 'content-type': 'text/plain' });
    assert.equal(wrongType.status, 415);
    const badJson = await post('{not json');
    assert.equal(badJson.status, 400);
    const badAction = await post({ type: 'task.create', payload: { title: ' ', category: 'x', description: 'x' } });
    assert.equal(badAction.status, 400);
    const badActionBody = await badAction.json();
    assert.equal(badActionBody.code, 'VALIDATION');
    assert.ok(badActionBody.fields.title);

    const valid = await post({
      type: 'task.create',
      payload: { title: '通过 HTTP 新建', category: '测试', description: '验证路由。' },
      requestId: 'route-create-1',
    });
    assert.equal(valid.status, 200);
    const validBody = await valid.json();
    assert.equal(validBody.ok, true);
    assert.equal(validBody.value.task.id, 'H-129');
    const replay = await post({
      type: 'task.create',
      payload: { title: '另一条', category: '测试', description: '不应重放。' },
      requestId: 'route-create-1',
    });
    const replayBody = await replay.json();
    assert.equal(replayBody.value.task.id, 'H-129');
    assert.equal(t.store.snapshot().stats.total, 12);

    const conflict = await post({
      type: 'task.claim',
      payload: { id: 'H-128', agentId: 'agt_atlas', expectedVersion: 999 },
      requestId: 'route-claim-1',
    });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, 'CONFLICT');

    const taskBeforeLink = t.store.snapshot().tasks.find((item) => item.id === 'H-122');
    const badLink = await post({
      type: 'task.linkSession',
      payload: { id: 'H-122', rootSessionId: 'main-1', sessionId: 'main-1', sessionTitle: '根会话', expectedVersion: taskBeforeLink.version },
      requestId: 'route-link-bad',
    });
    assert.equal(badLink.status, 400, 'a root session cannot be linked');
    const foreign = await post({ type: 'task.linkSession', payload: {
      id: 'H-122', rootSessionId: 'main-1', sessionId: 'other', expectedVersion: taskBeforeLink.version,
    } });
    assert.equal(foreign.status, 404);
    const goodLink = await post({
      type: 'task.linkSession',
      payload: { id: 'H-122', rootSessionId: 'main-1', sessionId: 'sub-1', sessionTitle: '回归测试审查', expectedVersion: taskBeforeLink.version },
      requestId: 'route-link-good',
    });
    assert.equal(goodLink.status, 200);
    const goodLinkBody = await goodLink.json();
    assert.deepEqual(t.store.getTaskDetail('H-122').task.sessionIds, ['sub-1']);
    assert.doesNotMatch(JSON.stringify(goodLinkBody), /sub-1|回归测试审查/);
    const detail = await t.routes.get('/__dsh-hive/task').resource(new Request('http://hive.test/__dsh-hive/task?id=H-122'));
    assert.doesNotMatch(await detail.text(), /sub-1|回归测试审查/);

    const wrongMethod = await fetch(base, { method: 'GET', headers: { 'x-dsh-hive-request': '1' } });
    assert.equal(wrongMethod.status, 405);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    t.dispose();
    fs.rmSync(t.dir, { recursive: true, force: true });
  }
});

test('disposing the plugin unregisters all routes', () => {
  const t = setup();
  assert.equal(t.routes.size, 9);
  t.dispose();
  assert.equal(t.routes.size, 0);
  fs.rmSync(t.dir, { recursive: true, force: true });
});
test('subagent session routes expose only real subagent conversations without reasoning', async () => {
  const t = setup();
  try {
    const listRoute = t.routes.get('/__dsh-hive/subagents');
    assert.equal(listRoute.auth, 'required');
    assert.equal((await listRoute.resource(new Request('http://hive.test/__dsh-hive/subagents?taskId=H-122'))).status, 400);
    const listResponse = await listRoute.resource(new Request('http://hive.test/__dsh-hive/subagents?taskId=H-122&rootSessionId=main-1'));
    assert.equal(listResponse.status, 200);
    const listBody = await listResponse.json();
    assert.equal(listBody.value.available, true);
    assert.equal(listBody.value.items.length, 1);
    assert.equal(listBody.value.items[0].id, 'sub-1');
    assert.equal(listBody.value.items[0].matched, true);
    assert.equal(listBody.value.items[0].linked, false);
    assert.equal(listBody.value.items[0].title, '回归测试审查');
    assert.equal((await listRoute.resource(new Request('http://hive.test/__dsh-hive/subagents'))).status, 400);

    const sessionRoute = t.routes.get('/__dsh-hive/session');
    assert.equal(sessionRoute.auth, 'required');
    const sessionResponse = await sessionRoute.resource(new Request('http://hive.test/__dsh-hive/session?id=sub-1&rootSessionId=main-1'));
    assert.equal(sessionResponse.status, 200);
    const sessionBody = await sessionResponse.json();
    assert.ok(sessionBody.value.messages.some((message) => message.role === 'user'));
    assert.ok(sessionBody.value.messages.some((message) => message.role === 'assistant' && message.text === '正在读取测试。'));
    assert.ok(sessionBody.value.messages.some((message) => message.role === 'tool' && message.name === 'read_file'));
    assert.ok(!JSON.stringify(sessionBody).includes('隐藏推理'));
    assert.equal((await sessionRoute.resource(new Request('http://hive.test/__dsh-hive/session?id=main-1&rootSessionId=main-1'))).status, 400);
    for (const id of ['missing', 'other']) {
      assert.equal((await sessionRoute.resource(new Request(`http://hive.test/__dsh-hive/session?id=${id}&rootSessionId=main-1`))).status, 404);
    }
    assert.equal((await sessionRoute.resource(new Request('http://hive.test/__dsh-hive/session'))).status, 400);
  } finally {
    t.dispose();
    fs.rmSync(t.dir, { recursive: true, force: true });
  }
});

test('agent detail route returns expert profile, usage stats and audit events', async () => {
  const t = setup();
  try {
    const route = t.routes.get('/__dsh-hive/agent');
    assert.equal(route.auth, 'required');
    assert.equal((await route.resource(new Request('http://hive.test/__dsh-hive/agent'))).status, 400);
    const response = await route.resource(new Request('http://hive.test/__dsh-hive/agent?id=agt_atlas'));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.value.agent.id, 'agt_atlas');
    assert.equal(body.value.agent.category, '数据分析');
    assert.equal(body.value.stats.claimed, 2);
    assert.equal(body.value.stats.accepted, 1);
    assert.ok(body.value.tasks.some((task) => task.id === 'H-125'));
    assert.ok(Array.isArray(body.value.events));
    assert.equal((await route.resource(new Request('http://hive.test/__dsh-hive/agent?id=agt_missing'))).status, 404);
  } finally {
    t.dispose();
    fs.rmSync(t.dir, { recursive: true, force: true });
  }
});

test('flow actions and flow.confirm go through the HTTP action route, enabling DSH team mode', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hive-flow-routes-'));
  const store = new HiveStore({ dataDir: dir, now: () => new Date('2026-12-22T08:00:00.000Z') });
  const routes = new Map();
  const webServer = {
    register(route) {
      routes.set(route.path, route);
      return () => routes.delete(route.path);
    },
  };
  const calls = { setEnabled: 0, prompts: 0 };
  const fakeAgent = { id: 'main-1', session: { header: { id: 'main-1' } } };
  const webCtx = {
    get(name) {
      if (name === 'webServer') return webServer;
      if (name === 'agentTeams') {
        return {
          async setEnabled(agent, enabled) {
            calls.setEnabled += 1;
            assert.equal(agent, fakeAgent);
            assert.equal(enabled, true);
          },
        };
      }
      if (name === 'agents') return { get: (id) => (id === 'main-1' ? fakeAgent : undefined), list: () => [fakeAgent] };
      if (name === 'sessions') return { async flush() {} };
      if (name === 'sessionController') {
        return {
          async prompt(request, signal) {
            signal.throwIfAborted();
            assert.equal(request.requestId, 'hive-swarm-flow-route-2');
            calls.prompts += 1;
            assert.equal(request.sessionId, 'main-1');
            assert.equal(request.content[0].type, 'text');
            assert.ok(request.content[0].text.includes('任务流'));
            return { accepted: true };
          },
        };
      }
      return undefined;
    },
    logger: { warn() {} },
  };
  const dispose = registerHiveRoutes(webCtx, store);
  const actionRoute = routes.get('/__dsh-hive/action');
  const server = http.createServer((request, response) => {
    actionRoute.handler(request, response).catch((error) => {
      response.writeHead(500, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: String(error) }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/__dsh-hive/action`;
  const post = (body) =>
    fetch(base, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dsh-hive-request': '1', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify(body),
    });
  try {
    const created = await post({ type: 'flow.create', payload: { name: 'HTTP 流', color: 'sky' }, requestId: 'flow-route-1' });
    assert.equal(created.status, 200);
    const flow = (await created.json()).value.flow;
    assert.equal(flow.name, 'HTTP 流');

    const confirm = await post({
      type: 'flow.confirm',
      payload: { id: flow.id, prompt: '请用蜂群模式处理这条任务流', sessionId: 'main-1' },
      requestId: 'flow-route-2',
    });
    assert.equal(confirm.status, 200);
    const confirmed = await confirm.json();
    assert.equal(confirmed.value.flow.status, 'hive');
    assert.equal(calls.setEnabled, 1);
    assert.equal(calls.prompts, 1);

    const missingSession = await post({
      type: 'flow.confirm',
      payload: { id: flow.id, prompt: 'x', sessionId: 'nope' },
      requestId: 'flow-route-3',
    });
    assert.equal(missingSession.status, 409);
    assert.equal((await missingSession.json()).code, 'SESSION_UNAVAILABLE');

    // Even a single live agent is not a safe default.
    const noSessionId = await post({
      type: 'flow.confirm',
      payload: { id: flow.id, prompt: '请用蜂群模式处理这条任务流' },
      requestId: 'flow-route-4',
    });
    assert.equal(noSessionId.status, 400);
    const payload = { id: flow.id, prompt: '请用蜂群模式处理这条任务流', sessionId: 'main-1' };
    const dispatch = (requestId, changes) => post({ type: 'flow.confirm', requestId, payload: { ...payload, ...changes } });
    assert.deepEqual(await (await dispatch('flow-route-2')).json(), confirmed);
    assert.equal((await dispatch('flow-route-2', { prompt: 'changed' })).status, 409);
    assert.equal((await dispatch('flow-route-1')).status, 409);
    assert.equal((await dispatch('bad-flow', { id: 'missing' })).status, 400);
    assert.equal((await dispatch('empty-flow', { id: '' })).status, 400);
    assert.equal((await dispatch(undefined)).status, 400);
    fakeAgent.session.header.origin = 'subagent';
    assert.equal((await dispatch('wrong-target')).status, 409);
    assert.deepEqual(calls, { setEnabled: 1, prompts: 1 });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
