import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSkillCatalog } from '../lib/skills.js';
import { HiveStore } from '../lib/store.js';
import { registerHiveRoutes } from '../lib/routes.js';

function setup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hive-skills-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const write = (relative, text) => {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  return { home, write, options: { home, env: {} } };
}
const md = '\uFEFF---\nname: check\ndescription: >-\n  first\n  second\nwhenToUse: review\n---\nBODY';

test('nested skills and plugin copies: merge identical files only, reload details and updates', async t => {
  const { write, options } = setup(t);
  write('.codex/skills/.system/check/SKILL.md', md);
  write('.claude/skills/check/SKILL.md', md);
  write('.workbuddy/plugins/cache/market/tool/1/skills/check/SKILL.md', md + ' other');
  write('.workbuddy/plugins/cache/README.md', md);
  const catalog = createSkillCatalog(() => undefined, options);
  const { skills, warnings } = await catalog();
  assert.equal(skills.length, 2);
  assert.ok(warnings.length);
  assert.doesNotMatch(JSON.stringify(skills), /BODY/);
  const row = skills.find(s => s.sources);
  assert.deepEqual(row.sources.sort(), ['Claude', 'Codex']);
  assert.equal(row.description, 'first second');
  assert.equal(row.when, 'review');
  assert.equal((await catalog({ id: row.id })).content, md);
  write('.agents/skills/flat.md', md.replace('check', 'new'));
  assert.equal((await catalog({ refresh: true })).skills.length, 3);
  await assert.rejects(catalog({ id: '../SKILL.md' }), { code: 'NOT_FOUND' });
});

test('auth route uses live session cwd and preset; releases scope and loads DSH body only on demand', async t => {
  const { home, write, options } = setup(t);
  const file = write('project/.dsh/skills/check/SKILL.md', md);
  const cwd = path.join(home, 'project');
  const scope = {};
  let releases = 0, loads = 0;
  const routes = new Map();
  const dispose = registerHiveRoutes({
    webServer: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } },
    agents: { get: id => id === 'root' && { session: { header: { id, cwd, agentPreset: 'main' } } } },
    agentPresets: { async acquireScope(id) { assert.equal(id, 'main'); return { key: scope, [Symbol.asyncDispose]() { releases++; } }; } },
    skills: {
      async snapshot(view) {
        assert.equal(view.cwd, cwd);
        assert.equal(view.scope, scope);
        return { skills: [{ name: 'check', source: 'project-dsh', path: file, description: 'runtime' }], complete: true };
      },
      async get(name, view) { loads++; assert.equal(view.scope, scope); return { name, path: file, content: 'instructions' }; },
    },
  }, {}, options);
  t.after(dispose);
  const route = routes.get('/__dsh-hive/skills');
  assert.equal(route.auth, 'required');
  const read = query => route.resource(new Request(`http://hive.test/skills?rootSessionId=${query}`));
  assert.equal((await read('sub')).status, 409);
  const { value } = await (await read('root&cwd=elsewhere')).json();
  assert.equal(value.skills.length, 1);
  assert.equal(value.skills[0].registered, true);
  assert.equal(loads, 0);
  assert.equal((await (await read(`root&id=${value.skills[0].id}`)).json()).value.content, 'instructions');
  assert.equal(loads, 1);
  assert.equal(releases, 2);
});

test('agent accepts real and imported skills, rejects forged or disabled IDs, snapshots metadata only', async t => {
  const { home, write, options } = setup(t);
  write('.agents/skills/check/SKILL.md', md);
  write('.codex/skills/private/SKILL.md', md.replace('name: check', 'name: private\ndisable-model-invocation: yes'));
  const { skills } = await createSkillCatalog(() => null, options)();
  const store = new HiveStore({ dataDir: home });
  const imported = store.applyAction('skill.import', { skillMd: md }).item;
  const create = id => store.applyAction('agent.create', { name: 'tester', role: 'review', prompt: 'test', skills: [id, imported.id] }, undefined, skills);
  assert.throws(() => create('local:fake'), { code: 'VALIDATION' });
  assert.throws(() => create(skills.find(s => !s.modelInvocable).id), { code: 'VALIDATION' });
  const agent = create(skills.find(s => s.modelInvocable).id).agent;
  const task = store.snapshot().tasks.find(row => row.id === 'H-128');
  const result = store.applyAction('task.claim', { id: task.id, agentId: agent.id, expectedVersion: task.version }, undefined, skills);
  assert.deepEqual(result.task.snapshot.skills.map(s => s.name), ['check', 'check']);
  assert.doesNotMatch(JSON.stringify(result.task.snapshot), /BODY|SKILL.md/);
  assert.deepEqual(new HiveStore({ dataDir: home }).snapshot().tasks.find(row => row.id === task.id).claimedSkillIds, agent.skills);
});
