import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { apply } from '../index.js';

function fakeCtx() {
  const listeners = new Map();
  const services = new Map();
  const ctx = {
    logger: { warn() {}, error() {} },
    on(name, listener) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(listener);
      return () => {
        const list = listeners.get(name) || [];
        const index = list.indexOf(listener);
        if (index >= 0) list.splice(index, 1);
      };
    },
    effect(fn) {
      fn();
    },
    inject(names, callback) {
      const found = names.every((name) => services.has(name));
      if (found) callback(ctx);
    },
    get(name) {
      return services.get(name);
    },
    emit(name, payload) {
      for (const listener of listeners.get(name) || []) listener(payload);
    },
    services,
  };
  // Cordis contexts expose services as properties (e.g. ctx.agentPresets).
  for (const name of ['agentPresets', 'agentTeams']) {
    Object.defineProperty(ctx, name, { get: () => services.get(name) });
  }
  return ctx;
}

test('apply enables Agent Teams when a session starts with the swarm preset', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hive-index-'));
  try {
    const ctx = fakeCtx();
    const enabled = [];
    ctx.services.set('agentPresets', {
      presetForSession: (session) => (session?.header?.agentPreset === 'swarm' ? 'swarm' : 'standard'),
    });
    ctx.services.set('agentTeams', {
      async setEnabled(agent, value) {
        enabled.push({ agent, value });
      },
    });
    const previous = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    try {
      apply(ctx, { seedDemo: false });
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = previous;
    }

    const swarmAgent = { session: { header: { agentPreset: 'swarm', origin: 'session' } } };
    const standardAgent = { session: { header: { agentPreset: 'standard', origin: 'session' } } };
    const subagent = { session: { header: { agentPreset: 'swarm', origin: 'subagent' } } };
    ctx.emit('agent/created', { agent: swarmAgent, source: 'startup' });
    ctx.emit('agent/created', { agent: standardAgent, source: 'startup' });
    ctx.emit('agent/created', { agent: subagent, source: 'startup' });
    ctx.emit('agent/created', { agent: { session: { header: { agentPreset: 'swarm' } } }, source: 'resume' });
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(enabled.length, 1);
    assert.equal(enabled[0].agent, swarmAgent);
    assert.equal(enabled[0].value, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
