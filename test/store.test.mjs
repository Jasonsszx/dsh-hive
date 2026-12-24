import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HiveError, HiveStore } from '../lib/store.js';

function setup({ seedDemo = true, start = '2026-12-21T08:00:00.000Z' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hive-test-'));
  const clock = { now: new Date(start) };
  const store = new HiveStore({ dataDir: dir, seedDemo, now: () => new Date(clock.now) });
  return {
    dir,
    clock,
    store,
    advance(ms) {
      clock.now = new Date(clock.now.getTime() + ms);
    },
    close() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function throwsHive(fn, code) {
  assert.throws(fn, (error) => error instanceof HiveError && error.code === code);
}

test('seed snapshot matches the prototype totals', () => {
  const t = setup();
  try {
    const snap = t.store.snapshot();
    assert.equal(snap.workspace.name, '演示工作区');
    assert.equal(snap.tasks.length, 11);
    assert.equal(snap.agents.length, 5);
    assert.equal(snap.stats.total, 11);
    assert.equal(snap.stats.pending, 3);
    assert.equal(snap.stats.working, 3);
    assert.equal(snap.stats.review, 2);
    assert.equal(snap.stats.accepted, 3);
    assert.equal(snap.stats.acceptedPct, 27);
    assert.equal(snap.stats.activeAgents, 5);
    assert.equal(snap.tasks[0].id, 'H-128');
    assert.equal(snap.tasks[0].status, 'pending');
    assert.equal(snap.tasks.find((task) => task.id === 'H-125').claimedBy, 'agt_atlas');
    assert.ok(snap.tasks.some((task) => task.latestSubmission?.text.includes('800 次')));
    assert.deepEqual(snap.catalogs.skills, []);
    assert.equal(snap.catalogs.legacySkills.length, 5);
  } finally {
    t.close();
  }
});

test('empty first run reports 0% without fabricating tasks', () => {
  const t = setup({ seedDemo: false });
  try {
    const snap = t.store.snapshot();
    assert.equal(snap.stats.total, 0);
    assert.equal(snap.stats.acceptedPct, 0);
    assert.equal(snap.stats.activeAgents, 0);
    assert.equal(snap.tasks.length, 0);
  } finally {
    t.close();
  }
});

test('task.create validates, trims, increments the sequence and is idempotent', () => {
  const t = setup();
  try {
    throwsHive(
      () => t.store.applyAction('task.create', { title: '   ', category: ' ', description: '', priority: 'high' }),
      'VALIDATION',
    );
    const created = t.store.applyAction('task.create', {
      title: '  核对发布清单  ',
      category: '  发布  ',
      description: '  确认三项检查全部通过。  ',
      priority: 'high',
    }, 'create-1');
    assert.equal(created.task.id, 'H-129');
    assert.equal(created.task.title, '核对发布清单');
    assert.equal(created.task.category, '发布');
    assert.equal(created.task.status, 'pending');
    assert.equal(created.task.claimedBy, null);
    assert.equal(created.task.claimedAt, null);
    assert.equal(created.task.submittedAt, null);
    assert.equal(created.task.acceptedAt, null);
    const snap = t.store.snapshot();
    assert.equal(snap.stats.total, 12);
    assert.equal(snap.stats.pending, 4);
    const replayed = t.store.applyAction('task.create', {
      title: '不应该重放这个字段',
      category: 'x',
      description: 'x',
    }, 'create-1');
    assert.equal(replayed.task.id, 'H-129');
    assert.equal(t.store.snapshot().stats.total, 12);
    const second = t.store.applyAction('task.create', {
      title: '另一项任务',
      category: '发布',
      description: '第二项任务。',
    });
    assert.equal(second.task.id, 'H-130');
    assert.equal(second.task.priority, 'medium');
  } finally {
    t.close();
  }
});

test('claim records snapshot, heartbeat and only one caller wins', () => {
  const t = setup();
  try {
    const task = t.store.snapshot().tasks.find((item) => item.id === 'H-127');
    const version = task.version;
    const first = t.store.applyAction('task.claim', {
      id: 'H-127', agentId: 'agt_atlas', expectedVersion: version,
    }, 'claim-1');
    assert.equal(first.task.status, 'working');
    assert.equal(first.task.claimedBy, 'agt_atlas');
    assert.equal(first.task.round, 1);
    assert.equal(first.task.snapshot.name, 'Atlas');
    assert.equal(first.task.snapshot.tools[0].name, '读取文件');
    assert.equal(first.task.heartbeatAt, first.task.claimedAt);

    const latestVersion = first.task.version;
    const conflict = (() => {
      try {
        t.store.applyAction('task.claim', {
          id: 'H-127', agentId: 'agt_nova', expectedVersion: latestVersion,
        });
      } catch (error) {
        return error;
      }
      return null;
    })();
    assert.equal(conflict?.code, 'CONFLICT');
    assert.equal(t.store.snapshot().tasks.find((item) => item.id === 'H-127').claimedBy, 'agt_atlas');

    const replay = t.store.applyAction('task.claim', {
      id: 'H-127', agentId: 'agt_atlas', expectedVersion: version,
    }, 'claim-1');
    assert.equal(replay.task.claimedBy, 'agt_atlas');
    const detail = t.store.getTaskDetail('H-127');
    assert.equal(detail.events.filter((event) => event.kind === 'task.claimed').length, 1);
  } finally {
    t.close();
  }
});

test('append, submit, return, resubmit and accept keep an auditable history', () => {
  const t = setup();
  try {
    let task = t.store.snapshot().tasks.find((item) => item.id === 'H-124');
    const originalClaimedAt = task.claimedAt;
    const originalAgent = task.claimedBy;
    t.advance(60_000);
    const appended = t.store.applyAction('task.append', {
      id: task.id, agentId: originalAgent, expectedVersion: task.version, text: '  第一段执行记录  ',
    });
    assert.equal(appended.task.status, 'working');
    assert.equal(appended.task.claimedAt, originalClaimedAt);
    assert.equal(appended.task.submittedAt, null);
    assert.notEqual(appended.task.heartbeatAt, task.heartbeatAt);
    task = appended.task;

    throwsHive(
      () => t.store.applyAction('task.submit', {
        id: task.id, agentId: originalAgent, expectedVersion: task.version, text: '   ',
      }),
      'VALIDATION',
    );
    t.advance(60_000);
    const submitted = t.store.applyAction('task.submit', {
      id: task.id, agentId: originalAgent, expectedVersion: task.version, text: '  第一版成果  ',
    });
    assert.equal(submitted.task.status, 'review');
    assert.equal(submitted.task.submittedAt, t.clock.now.toISOString());
    assert.equal(submitted.task.submissionCount, 1);
    assert.equal(submitted.task.latestSubmission, undefined);
    task = submitted.task;

    throwsHive(
      () => t.store.applyAction('task.return', {
        id: task.id, expectedVersion: task.version, reason: ' ',
      }),
      'VALIDATION',
    );
    t.advance(60_000);
    const returned = t.store.applyAction('task.return', {
      id: task.id, expectedVersion: task.version, reason: '缺少样本量，请补充。',
    });
    assert.equal(returned.task.status, 'working');
    assert.equal(returned.task.claimedBy, originalAgent);
    assert.equal(returned.task.claimedAt, originalClaimedAt);
    assert.equal(returned.task.submittedAt, null);
    assert.equal(returned.task.submissionCount, 1);
    task = returned.task;

    t.advance(60_000);
    task = t.store.applyAction('task.submit', {
      id: task.id, agentId: originalAgent, expectedVersion: task.version, text: '第二版成果：样本量 n=500。',
    }).task;
    assert.equal(task.submissionCount, 2);
    t.advance(60_000);
    const accepted = t.store.applyAction('task.accept', {
      id: task.id, expectedVersion: task.version, comment: '样本量与口径已核对，通过。',
    });
    assert.equal(accepted.task.status, 'accepted');
    assert.equal(accepted.task.acceptedAt, t.clock.now.toISOString());
    assert.equal(accepted.task.acceptedBy, '管理员');
    assert.equal(accepted.task.acceptedSubmissionNo, 2);
    assert.equal(accepted.task.acceptedComment, '样本量与口径已核对，通过。');
    task = accepted.task;
    throwsHive(
      () => t.store.applyAction('task.append', {
        id: task.id, agentId: originalAgent, expectedVersion: task.version, text: '迟到的记录',
      }),
      'CONFLICT',
    );

    const detail = t.store.getTaskDetail('H-124');
    const kinds = detail.events.map((event) => event.kind);
    assert.ok(kinds.includes('task.returned'));
    assert.equal(kinds.filter((kind) => kind === 'task.submitted').length, 2);
    const submittedEvents = detail.events.filter((event) => event.kind === 'task.submitted');
    assert.equal(submittedEvents[0].text, '第一版成果');
    assert.equal(submittedEvents[1].text, '第二版成果：样本量 n=500。');
    assert.equal(detail.events.find((event) => event.kind === 'task.returned').text, '缺少样本量，请补充。');
    assert.equal(detail.task.submittedAt, submittedEvents[1].ts);
    assert.equal(t.store.snapshot().stats.accepted, 4);
  } finally {
    t.close();
  }
});

test('editing an agent versions its config without rewriting a claim snapshot', () => {
  const t = setup();
  try {
    const before = t.store.snapshot();
    const atlas = before.agents.find((agent) => agent.id === 'agt_atlas');
    const oldSnapshot = t.store.getTaskDetail('H-125').task.snapshot;
    throwsHive(
      () => t.store.applyAction('agent.update', {
        id: atlas.id,
        name: 'Nova',
        role: atlas.role,
        prompt: '新的提示词',
        skills: atlas.skills,
        tools: atlas.tools,
        mcps: atlas.mcps,
        expectedVersion: atlas.version,
      }),
      'VALIDATION',
    );
    const updated = t.store.applyAction('agent.update', {
      id: atlas.id,
      name: 'Atlas',
      role: '数据分析',
      prompt: '新的提示词：先核对口径。',
      skills: ['data-analysis'],
      tools: ['read-file'],
      mcps: [],
      expectedVersion: atlas.version,
    }).agent;
    assert.equal(updated.version, 2);
    assert.deepEqual(updated.skills, ['data-analysis']);
    assert.deepEqual(oldSnapshot, t.store.getTaskDetail('H-125').task.snapshot);

    const pending = t.store.snapshot().tasks.find((task) => task.id === 'H-128');
    const claimed = t.store.applyAction('task.claim', {
      id: pending.id, agentId: 'agt_atlas', expectedVersion: pending.version,
    }).task;
    assert.equal(claimed.snapshot.version, 2);
    assert.equal(claimed.snapshot.prompt, '新的提示词：先核对口径。');
    assert.equal(claimed.snapshot.skills.length, 1);
    assert.equal(claimed.snapshot.mcps.length, 0);

    throwsHive(
      () => t.store.applyAction('agent.create', {
        name: 'atlas', role: 'x', prompt: 'x',
      }),
      'VALIDATION',
    );
    const created = t.store.applyAction('agent.create', {
      name: 'Tester', role: '质量测试', prompt: '请测试。', skills: [], tools: [], mcps: [],
    }).agent;
    assert.equal(created.version, 1);
    assert.equal(created.skills.length, 0);
    assert.equal(t.store.snapshot().stats.activeAgents, 6);
  } finally {
    t.close();
  }
});

test('an agent with unaccepted work cannot be deleted; after acceptance it is soft deleted', () => {
  const t = setup();
  try {
    throwsHive(
      () => t.store.applyAction('agent.delete', { id: 'agt_sage' }),
      'AGENT_BUSY',
    );
    const review = t.store.snapshot().tasks.find((task) => task.id === 'H-122');
    t.store.applyAction('task.accept', {
      id: review.id, expectedVersion: review.version, comment: '通过。',
    });
    const deleted = t.store.applyAction('agent.delete', { id: 'agt_sage' }).agent;
    assert.equal(deleted.deleted, true);
    const snap = t.store.snapshot();
    assert.equal(snap.stats.activeAgents, 4);
    assert.equal(snap.agents.find((agent) => agent.id === 'agt_sage').deleted, true);
    assert.equal(t.store.getTaskDetail('H-122').task.snapshot.name, 'Sage');
    const pending = snap.tasks.find((task) => task.id === 'H-128');
    throwsHive(
      () => t.store.applyAction('task.claim', {
        id: pending.id, agentId: 'agt_sage', expectedVersion: pending.version,
      }),
      'AGENT_UNAVAILABLE',
    );
  } finally {
    t.close();
  }
});

test('releasing a lost task rejects the old agent and starts a new round on re-claim', () => {
  const t = setup();
  try {
    const task = t.store.snapshot().tasks.find((item) => item.id === 'H-125');
    throwsHive(
      () => t.store.applyAction('task.release', {
        id: task.id, expectedVersion: task.version, reason: '  ',
      }),
      'VALIDATION',
    );
    const released = t.store.applyAction('task.release', {
      id: task.id, expectedVersion: task.version, reason: '心跳超时，人工释放。',
    }).task;
    assert.equal(released.status, 'pending');
    assert.equal(released.claimedBy, null);
    assert.equal(released.claimedAt, null);
    assert.equal(released.snapshot, null);
    assert.equal(released.round, 1);
    throwsHive(
      () => t.store.applyAction('task.append', {
        id: task.id, agentId: 'agt_atlas', expectedVersion: released.version, text: '旧端迟到记录',
      }),
      'CONFLICT',
    );

    const reclaimed = t.store.applyAction('task.claim', {
      id: task.id, agentId: 'agt_nova', expectedVersion: released.version,
    }).task;
    assert.equal(reclaimed.round, 2);
    assert.equal(reclaimed.claimedBy, 'agt_nova');
    assert.equal(reclaimed.snapshot.name, 'Nova');
    throwsHive(
      () => t.store.applyAction('task.append', {
        id: task.id, agentId: 'agt_atlas', expectedVersion: reclaimed.version, text: '旧端迟到记录',
      }),
      'FORBIDDEN',
    );
    const appended = t.store.applyAction('task.append', {
      id: task.id, agentId: 'agt_nova', expectedVersion: reclaimed.version, text: '第二轮进度',
    }).task;
    assert.equal(appended.round, 2);
    const detail = t.store.getTaskDetail(task.id);
    const rounds = new Set(detail.events.map((event) => event.round));
    assert.ok(rounds.has(1));
    assert.ok(rounds.has(2));
    assert.ok(detail.events.some((event) => event.kind === 'task.released' && event.text.includes('心跳超时')));
  } finally {
    t.close();
  }
});

test('task detail pages events by sequence without gaps or duplicates', () => {
  const t = setup();
  try {
    let task = t.store.snapshot().tasks.find((item) => item.id === 'H-124');
    for (let i = 0; i < 60; i += 1) {
      t.advance(1000);
      task = t.store.applyAction('task.append', {
        id: task.id, agentId: task.claimedBy, expectedVersion: task.version, text: `记录 ${i + 1}`,
      }).task;
    }
    const first = t.store.getTaskDetail('H-124', { limit: 50 });
    assert.equal(first.totalEvents, 64);
    assert.equal(first.events.length, 50);
    assert.equal(first.hasMore, true);
    const second = t.store.getTaskDetail('H-124', { afterSeq: first.nextAfterSeq, limit: 50 });
    assert.equal(second.events.length, 14);
    assert.equal(second.hasMore, false);
    const seqs = [...first.events, ...second.events].map((event) => event.seq);
    assert.equal(new Set(seqs).size, 64);
    assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b));
    assert.equal(first.events[0].kind, 'task.created');
  } finally {
    t.close();
  }
});

test('heartbeat is recorded without changing the task version; stale actors are refused', () => {
  const t = setup();
  try {
    const task = t.store.snapshot().tasks.find((item) => item.id === 'H-124');
    t.advance(60_000);
    const beat = t.store.applyAction('task.heartbeat', {
      id: task.id, agentId: 'agt_nova', expectedVersion: task.version,
    }).task;
    assert.equal(beat.version, task.version);
    assert.equal(beat.heartbeatAt, t.clock.now.toISOString());
    throwsHive(
      () => t.store.applyAction('task.heartbeat', {
        id: task.id, agentId: 'agt_atlas', expectedVersion: task.version,
      }),
      'FORBIDDEN',
    );
  } finally {
    t.close();
  }
});

test('state persists across store instances and demo.reset restores the seed', () => {
  const t = setup();
  try {
    t.store.applyAction('task.create', { title: '持久化验证', category: '测试', description: '验证。' }, 'persist-1');
    const reopened = new HiveStore({ dataDir: t.dir, now: () => new Date(t.clock.now) });
    assert.equal(reopened.snapshot().stats.total, 12);
    assert.ok(reopened.snapshot().tasks.some((task) => task.title === '持久化验证'));
    reopened.applyAction('demo.reset', {}, 'reset-1');
    const after = reopened.snapshot();
    assert.equal(after.stats.total, 11);
    assert.equal(after.stats.accepted, 3);
    assert.equal(after.stats.acceptedPct, 27);
    assert.equal(after.agents.filter((agent) => !agent.deleted).length, 5);
    assert.ok(after.revision >= 2);
    assert.ok(fs.existsSync(path.join(t.dir, 'workspace.json')));
  } finally {
    t.close();
  }
});

test('expert catalogs, categories and demo agents expose the workbuddy-style fields', () => {
  const t = setup();
  try {
    const snap = t.store.snapshot();
    assert.ok(snap.catalogs.expertCategories.includes('数据分析'));
    assert.equal(snap.catalogs.builtinExperts.length, 6);
    const atlas = snap.agents.find((agent) => agent.id === 'agt_atlas');
    assert.equal(atlas.category, '数据分析');
    assert.deepEqual(atlas.tags, ['指标', 'SQL']);
    assert.ok(atlas.description.length > 0);
  } finally {
    t.close();
  }
});

test('agent.create accepts expert profile fields and tags and records an audit event', () => {
  const t = setup();
  try {
    const created = t.store.applyAction('agent.create', {
      name: '  代码评审官  ',
      role: ' 后端工程师 · 代码评审 ',
      category: '质量测试',
      description: '  从可维护性与安全性评审改动。 ',
      prompt: '你是代码评审官。',
      tags: '评审, 质量、 评审',
      skills: ['test-planning'],
      tools: ['read-file'],
      mcps: ['github'],
    }, 'agent-create-1');
    const agent = created.agent;
    assert.equal(agent.name, '代码评审官');
    assert.equal(agent.role, '后端工程师 · 代码评审');
    assert.equal(agent.category, '质量测试');
    assert.deepEqual(agent.tags, ['评审', '质量']);
    assert.equal(agent.source, 'custom');
    const events = t.store.getAgentDetail(agent.id).events;
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, 'agent.created');
    assert.equal(events[0].meta.agentId, agent.id);
  } finally {
    t.close();
  }
});

test('agent detail lists events, task stats and keeps audit events through edits and deletes', () => {
  const t = setup();
  try {
    const atlas = t.store.snapshot().agents.find((agent) => agent.id === 'agt_atlas');
    t.store.applyAction('agent.update', {
      id: atlas.id, expectedVersion: atlas.version,
      name: atlas.name, role: atlas.role, prompt: atlas.prompt,
      description: '更新后的介绍',
      category: atlas.category, tags: atlas.tags,
      skills: atlas.skills, tools: atlas.tools, mcps: atlas.mcps,
    }, 'update-1');
    const detail = t.store.getAgentDetail(atlas.id);
    assert.ok(detail.events.some((event) => event.kind === 'agent.updated'));
    assert.equal(detail.agent.description, '更新后的介绍');
    assert.equal(detail.agent.version, atlas.version + 1);
    assert.equal(detail.stats.claimed, 2);
    assert.equal(detail.stats.working, 1);
    assert.equal(detail.stats.accepted, 1);
    assert.ok(detail.tasks.every((task) => task.id && task.status));
    // the task detail returns the claimant agent and agent-level events
    const taskDetail = t.store.getTaskDetail('H-125');
    assert.equal(taskDetail.agent.id, 'agt_atlas');
    assert.ok(Array.isArray(taskDetail.agentEvents));
  } finally {
    t.close();
  }
});

test('legacy workspace agents are normalised on load', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-hive-legacy-'));
  try {
    const legacy = {
      schemaVersion: 1, revision: 3,
      workspace: { name: '旧工作区', timezone: 'Asia/Shanghai' },
      agents: [{
        id: 'agt_old', name: 'Old', role: '数据分析', prompt: '旧提示词',
        skills: ['data-analysis'], tools: ['read-file'], mcps: [],
        version: 2, deleted: false,
        createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
      }],
      tasks: [], events: [], nextTaskSeq: 1, nextEventSeq: 1, nextAgentSeq: 2, requests: {},
    };
    fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify(legacy), 'utf8');
    const store = new HiveStore({ dataDir: dir, now: () => new Date('2026-12-21T08:00:00.000Z') });
    const agent = store.snapshot().agents[0];
    assert.equal(agent.category, '数据分析');
    assert.equal(agent.source, 'custom');
    assert.deepEqual(agent.tags, []);
    assert.equal(agent.description, '');
    assert.equal(agent.version, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('新字段：何时唤起、可以做什么、知识库说明与条目会被校验并持久化', () => {
  const t = setup();
  try {
    const created = t.store.applyAction('agent.create', {
      name: '知识库专家',
      role: '研究',
      prompt: '你是知识库专家。',
      knowledge: '行业报告库与竞品数据库',
      knowledgeItems: ['行业报告库', '竞品数据库', ' 行业报告库 '],
    });
    const agent = created.agent;
    assert.equal(agent.knowledge, '行业报告库与竞品数据库');
    assert.deepEqual(agent.knowledgeItems, ['行业报告库', '竞品数据库']);
    const edited = t.store.applyAction('agent.update', {
      id: agent.id, expectedVersion: agent.version,
      name: agent.name, role: agent.role, prompt: agent.prompt,
      knowledge: '指标字典',
      knowledgeItems: '指标字典\n数据表结构',
    });
    assert.deepEqual(edited.agent.knowledgeItems, ['指标字典', '数据表结构']);
    const legacy = t.store.applyAction('agent.create', { name: '旧字段专家', role: '角色', prompt: '提示词' }).agent;
    assert.equal(legacy.knowledge, '');
    assert.deepEqual(legacy.knowledgeItems, []);
    const tooMany = Array.from({ length: 40 }, (_, i) => `条目${i}`).join('\n');
    const capped = t.store.applyAction('agent.create', {
      name: '条目上限专家', role: '角色', prompt: '提示词', knowledgeItems: tooMany,
    }).agent;
    assert.equal(capped.knowledgeItems.length, 30);
    throwsHive(
      () => t.store.applyAction('agent.create', {
        name: '过长条目专家', role: '角色', prompt: '提示词', knowledgeItems: ['x'.repeat(201)],
      }),
      'VALIDATION',
    );
  } finally {
    t.close();
  }
});

test('预置模板带有新字段，示例 Agent 也能通过创建获得这些字段', () => {
  const t = setup();
  try {
    const snap = t.store.snapshot();
    for (const expert of snap.catalogs.builtinExperts) {
      assert.ok(expert.description, expert.name + ' 缺少 description');
      assert.ok(expert.knowledge, expert.name + ' 缺少 knowledge');
      assert.ok(Array.isArray(expert.knowledgeItems) && expert.knowledgeItems.length > 0, expert.name + ' 缺少 knowledgeItems');
    }
    const created = t.store.applyAction('agent.create', {
      name: '模板创建者', role: '角色', prompt: '提示词',
      description: '什么时候唤起、能做什么', knowledge: '知识', knowledgeItems: ['条目一'],
    }).agent;
    assert.equal(created.description, '什么时候唤起、能做什么');
    assert.equal(created.knowledge, '知识');
    assert.deepEqual(created.knowledgeItems, ['条目一']);
  } finally {
    t.close();
  }
});;

test('template.save 保存自定义系统提示词模板并可套用', () => {
  const t = setup();
  try {
    const saved = t.store.applyAction('template.save', { name: '  我的模板  ', prompt: '  你是我的模板。  ' }, 'tpl-1');
    assert.equal(saved.name, '我的模板');
    assert.equal(saved.prompt, '你是我的模板。');
    const snap = t.store.snapshot();
    assert.equal(snap.catalogs.templates['我的模板'], '你是我的模板。');
    assert.equal(snap.catalogs.templates['数据分析'], '你是数据分析 Agent。先核对数据来源和统计口径，再计算指标。交付时列出样本量、结论与局限，缺失数据不得推测。');
    // persisted across restart
    const reopened = new HiveStore({ dataDir: t.dir, now: () => new Date(t.clock.now) });
    assert.equal(reopened.snapshot().catalogs.templates['我的模板'], '你是我的模板。');
    throwsHive(() => t.store.applyAction('template.save', { name: '  ', prompt: 'x' }), 'VALIDATION');
    throwsHive(() => t.store.applyAction('template.save', { name: 'x', prompt: '' }), 'VALIDATION');
    throwsHive(() => t.store.applyAction('template.save', { name: 'x'.repeat(41), prompt: 'x' }), 'VALIDATION');
  } finally {
    t.close();
  }
});

test('skill/mcp/knowledge 中心支持新增、编辑、删除并持久化', () => {
  const t = setup();
  try {
    const sk = t.store.applyAction('skill.create', { name: '代码审查', description: '审查代码', version: '1.1' }, 'sk-1');
    assert.equal(sk.item.name, '代码审查');
    assert.ok(sk.item.id);
    const mcp = t.store.applyAction('mcp.create', { name: 'Jira', description: '读取工单' }, 'mcp-1');
    assert.equal(mcp.item.name, 'Jira');
    const kb = t.store.applyAction('knowledge.create', { name: '产品规范', description: '规范', content: '文档内容' }, 'kb-1');
    assert.equal(kb.item.name, '产品规范');
    const snap = t.store.snapshot();
    assert.ok(snap.catalogs.skills.some((entry) => entry.id === sk.item.id));
    assert.ok(snap.catalogs.mcps.some((entry) => entry.id === mcp.item.id));
    assert.equal(snap.catalogs.knowledge.length, 1);
    // update
    t.store.applyAction('skill.update', { id: sk.item.id, name: '代码审查2', description: '新描述', version: '2.0' });
    assert.equal(t.store.snapshot().catalogs.skills.find((e) => e.id === sk.item.id).name, '代码审查2');
    t.store.applyAction('knowledge.update', { id: kb.item.id, name: '产品规范2', description: '规范2', content: '新内容' });
    assert.equal(t.store.snapshot().catalogs.knowledge[0].content, '新内容');
    // persisted across restart
    const reopened = new HiveStore({ dataDir: t.dir, now: () => new Date(t.clock.now) });
    assert.ok(reopened.snapshot().catalogs.skills.some((e) => e.name === '代码审查2'));
    assert.equal(reopened.snapshot().catalogs.knowledge.length, 1);
    // delete
    t.store.applyAction('skill.delete', { id: sk.item.id }, 'sk-d');
    t.store.applyAction('mcp.delete', { id: mcp.item.id }, 'mcp-d');
    t.store.applyAction('knowledge.delete', { id: kb.item.id }, 'kb-d');
    const after = t.store.snapshot();
    assert.ok(!after.catalogs.skills.some((e) => e.id === sk.item.id));
    assert.ok(!after.catalogs.mcps.some((e) => e.id === mcp.item.id));
    assert.equal(after.catalogs.knowledge.length, 0);
    // validation
    throwsHive(() => t.store.applyAction('skill.create', { name: '', description: '' }), 'VALIDATION');
    throwsHive(() => t.store.applyAction('knowledge.delete', { id: 'missing' }), 'NOT_FOUND');
  } finally {
    t.close();
  }
});

test('skill.import 从 SKILL.md 解析 name/when/description 与 scripts/references 结构并持久化', () => {
  const t = setup();
  try {
    const md = [
      '---',
      'name: 代码审查',
      'description: 审查代码并给出意见',
      'when: 需要代码评审时',
      '---',
      '# 代码审查',
      '使用 scripts/check.py 和 references/rubric.md 进行评审。',
    ].join('\n');
    const imported = t.store.applyAction('skill.import', { skillMd: md }, 'imp-1');
    assert.equal(imported.item.name, '代码审查');
    assert.equal(imported.item.when, '需要代码评审时');
    assert.equal(imported.item.description, '审查代码并给出意见');
    assert.deepEqual(imported.item.files, ['scripts/check.py', 'references/rubric.md']);
    assert.ok(imported.item.id);
    const snap = t.store.snapshot();
    assert.ok(snap.catalogs.skills.some((entry) => entry.id === imported.item.id && entry.when === '需要代码评审时'));
    const reopened = new HiveStore({ dataDir: t.dir, now: () => new Date(t.clock.now) });
    assert.ok(reopened.snapshot().catalogs.skills.some((entry) => entry.name === '代码审查'));
    throwsHive(() => t.store.applyAction('skill.import', { skillMd: '   ' }), 'VALIDATION');
    // skill.create 不再写 version 字段
    const created = t.store.applyAction('skill.create', { name: '手填技能', description: '描述' }).item;
    assert.equal(created.when, '');
    assert.ok(!('version' in created));
  } finally {
    t.close();
  }
});

test('mcp.register 支持标准 mcpServers JSON 注册与 HTTP/stdio 配置', () => {
  const t = setup();
  try {
    const json = JSON.stringify({
      mcpServers: {
        github: { type: 'http', url: 'https://api.github.com/mcp', headers: { Authorization: 'Bearer x' }, description: 'GitHub MCP' },
        local: { type: 'stdio', command: 'npx', args: ['-y', 'server'], env: { TOKEN: 'y' } },
      },
    });
    const result = t.store.applyAction('mcp.register', { configJson: json }, 'reg-1');
    assert.equal(result.items.length, 2);
    assert.equal(result.items[0].type, 'http');
    assert.equal(result.items[0].url, 'https://api.github.com/mcp');
    assert.equal(result.items[0].headers.Authorization, 'Bearer x');
    assert.equal(result.items[1].type, 'stdio');
    assert.deepEqual(result.items[1].args, ['-y', 'server']);
    assert.equal(result.items[1].env.TOKEN, 'y');
    assert.ok(t.store.snapshot().catalogs.mcps.some((entry) => entry.name === 'github'));
    throwsHive(() => t.store.applyAction('mcp.register', { configJson: '{bad' }), 'VALIDATION');
    throwsHive(() => t.store.applyAction('mcp.register', { configJson: '{}' }), 'VALIDATION');
  } finally {
    t.close();
  }
});

test('knowledge.import 记录文件名/类型/切块与向量并持久化', () => {
  const t = setup();
  try {
    const result = t.store.applyAction('knowledge.import', {
      fileName: '产品规范.md',
      content: '这是一份产品规范文档。'.repeat(40),
    }, 'kb-imp-1');
    const item = result.item;
    assert.equal(item.fileName, '产品规范.md');
    assert.equal(item.fileType, 'md');
    assert.ok(item.chunks.length > 0);
    assert.ok(item.name.includes('产品规范'));
    const snap = t.store.snapshot();
    assert.equal(snap.catalogs.knowledge.length, 1);
    const reopened = new HiveStore({ dataDir: t.dir, now: () => new Date(t.clock.now) });
    assert.equal(reopened.snapshot().catalogs.knowledge[0].fileName, '产品规范.md');
    throwsHive(() => t.store.applyAction('knowledge.import', { fileName: 'x.md', content: '   ' }), 'VALIDATION');
  } finally {
    t.close();
  }
});
