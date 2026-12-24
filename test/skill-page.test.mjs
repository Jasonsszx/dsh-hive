import assert from 'node:assert/strict';
import test from 'node:test';

// Obtain the client's pure helpers through its module entry; no page rendering.
let api;
globalThis.window = { __ModuleLoader__: { load(module) { api = module.factory(() => ({})).__test; } } };
try {
  await import('../client.js');
} finally {
  delete globalThis.window;
}

const defaults = { needle: '', source: '', category: '全部', page: 1, size: 12 };
const catalog = Array.from({ length: 293 }, (_, id) => ({ id, name: `stock-analysis-${id}` }));

test('skill pagination covers each result once and clamps after removal', () => {
  for (const size of [12, 24, 48]) {
    const last = api.skillPage(catalog, { ...defaults, size, page: 999 });
    assert.equal(last.current, Math.ceil(293 / size));
    const all = Array.from({ length: last.pages }, (_, i) => api.skillPage(catalog, { ...defaults, page: i + 1, size }).items).flat();
    assert.deepEqual(all, catalog);
  }
  const empty = api.skillPage([], { ...defaults, page: 3 });
  assert.equal(empty.current, 1);
  assert.deepEqual(empty.items, []);
});

test('category counts respect keyword and merged sources, not the active page or category', () => {
  const skills = [
    { name: 'china-stock-analysis', sources: ['Claude', 'Codex'], description: '生成分析报告' },
    { name: 'demo', source: 'Codex', description: '生成电子表格' },
    { name: 'imagegen', source: 'Claude', description: '生成图片' },
    { name: 'unknown', source: 'Codex' },
  ];
  const view = api.skillPage(skills, { ...defaults, source: 'Codex', needle: '生成', category: '金融投研' });
  assert.equal(view.counts.get('全部'), 2);
  assert.equal(view.counts.get('办公文档'), 1);
  assert.deepEqual(view.items, [skills[0]]);
  assert.equal(api.skillCategory(skills[3]), '其他');
  assert.deepEqual(api.skillPage(skills, { ...defaults, needle: '设计影音' }).items, [skills[2]]);
});
