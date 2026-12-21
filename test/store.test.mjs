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
    assert.equal(snap.catalogs.skills.length, 5);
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
    assert.ok(snap.catalogs.builtinExperts.every((expert) => expert.identity && expert.methodology));
    const atlas = snap.agents.find((agent) => agent.id === 'agt_atlas');
    assert.equal(atlas.category, '数据分析');
    assert.equal(atlas.avatarEmoji, '📊');
    assert.equal(atlas.pinned, true);
    assert.deepEqual(atlas.tags, ['指标', 'SQL']);
    assert.ok(atlas.description.length > 0);
    assert.ok(atlas.identity.length > 0);
    assert.ok(atlas.methodology.length > 0);
  } finally {
    t.close();
  }
});

test('agent.create accepts expert profile fields, tags and avatar and records an audit event', () => {
  const t = setup();
  try {
    const created = t.store.applyAction('agent.create', {
      name: '  代码评审官  ',
      role: ' 后端工程师 · 代码评审 ',
      category: '质量测试',
      description: '  从可维护性与安全性评审改动。 ',
      identity: ' 有 10 年经验的后端工程师。 ',
      domain: ' 擅长代码评审；不做发布。 ',
      methodology: ' 先复述意图，再列问题清单。 ',
      prompt: '你是代码评审官。',
      tags: '评审, 质量、 评审',
      avatarEmoji: '🔍',
      avatarColor: '#3c6e9c',
      skills: ['test-planning'],
      tools: ['read-file'],
      mcps: ['github'],
    }, 'agent-create-1');
    const agent = created.agent;
    assert.equal(agent.name, '代码评审官');
    assert.equal(agent.role, '后端工程师 · 代码评审');
    assert.equal(agent.category, '质量测试');
    assert.deepEqual(agent.tags, ['评审', '质量']);
    assert.equal(agent.avatarEmoji, '🔍');
    assert.equal(agent.avatarColor, '#3c6e9c');
    assert.equal(agent.identity, '有 10 年经验的后端工程师。');
    assert.equal(agent.domain, '擅长代码评审；不做发布。');
    assert.equal(agent.methodology, '先复述意图，再列问题清单。');
    assert.equal(agent.source, 'custom');
    assert.equal(agent.usageCount, 0);
    assert.equal(agent.pinned, false);
    const events = t.store.getAgentDetail(agent.id).events;
    assert.equal(events.length, 1);
    assert.equal(events[0].kind, 'agent.created');
    assert.equal(events[0].meta.agentId, agent.id);
  } finally {
    t.close();
  }
});

test('agent.create rejects an unknown avatar emoji/colour by falling back and validates field lengths', () => {
  const t = setup();
  try {
    const created = t.store.applyAction('agent.create', {
      name: '边界专家', role: '角色', prompt: '提示词',
      avatarEmoji: 'not-an-emoji', avatarColor: '#000000',
      description: 'x'.repeat(601),
    });
    // description too long is rejected, so expect VALIDATION first
    assert.fail('should have thrown');
  } catch (error) {
    assert.equal(error.code, 'VALIDATION');
    assert.ok(error.fields.description);
  }
  try {
    const created = t.store.applyAction('agent.create', {
      name: '边界专家', role: '角色', prompt: '提示词',
      avatarEmoji: 'not-an-emoji', avatarColor: '#000000',
    });
    assert.equal(created.agent.avatarEmoji, '🦉');
    assert.equal(created.agent.avatarColor, '#2f7d62');
    assert.equal(created.agent.category, '通用');
  } finally {
    t.close();
  }
});

test('agent.pin toggles pinned without bumping the config version', () => {
  const t = setup();
  try {
    const atlas = t.store.snapshot().agents.find((agent) => agent.id === 'agt_atlas');
    const unpinned = t.store.applyAction('agent.pin', { id: atlas.id, expectedVersion: atlas.version, pinned: false }, 'pin-1').agent;
    assert.equal(unpinned.pinned, false);
    assert.equal(unpinned.version, atlas.version);
    const toggled = t.store.applyAction('agent.pin', { id: atlas.id, expectedVersion: atlas.version }, 'pin-2').agent;
    assert.equal(toggled.pinned, true);
    throwsHive(
      () => t.store.applyAction('agent.pin', { id: atlas.id, expectedVersion: atlas.version - 1, pinned: true }),
      'CONFLICT',
    );
  } finally {
    t.close();
  }
});

test('agent.summon records usage and returns task defaults; a deleted expert cannot be summoned', () => {
  const t = setup();
  try {
    const atlas = t.store.snapshot().agents.find((agent) => agent.id === 'agt_atlas');
    t.advance(60_000);
    const result = t.store.applyAction('agent.summon', { id: atlas.id }, 'summon-1');
    assert.equal(result.agent.usageCount, atlas.usageCount + 1);
    assert.equal(result.agent.lastUsedAt, t.clock.now.toISOString());
    assert.equal(result.taskDefaults.agentId, atlas.id);
    assert.equal(result.taskDefaults.category, '数据分析');
    assert.equal(result.taskDefaults.description, atlas.description);
    const events = t.store.getAgentDetail(atlas.id).events;
    assert.ok(events.some((event) => event.kind === 'agent.summoned'));
    // idempotent
    assert.deepEqual(t.store.applyAction('agent.summon', { id: atlas.id }, 'summon-1').agent.usageCount, result.agent.usageCount);
    // delete then summon: create a disposable expert first
    const temporary = t.store.applyAction('agent.create', {
      name: '临时专家', role: '临时', prompt: '临时提示词',
    }).agent;
    t.store.applyAction('agent.delete', { id: temporary.id, expectedVersion: temporary.version });
    throwsHive(() => t.store.applyAction('agent.summon', { id: temporary.id }), 'NOT_FOUND');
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
      description: '更新后的介绍', identity: atlas.identity, domain: atlas.domain, methodology: atlas.methodology,
      category: atlas.category, tags: atlas.tags, avatarEmoji: atlas.avatarEmoji, avatarColor: atlas.avatarColor,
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
    const afterSummon = t.store.applyAction('agent.summon', { id: atlas.id });
    assert.ok(afterSummon.agent);
    const taskDetail2 = t.store.getTaskDetail('H-125');
    assert.ok(taskDetail2.agentEvents.some((event) => event.kind === 'agent.summoned'));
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
    assert.equal(agent.avatarEmoji, '📊');
    assert.equal(agent.source, 'custom');
    assert.equal(agent.pinned, false);
    assert.equal(agent.usageCount, 0);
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
      whenToUse: '需要行业资料整理时',
      canDo: '收集资料、整理证据链',
      knowledge: '行业报告库与竞品数据库',
      knowledgeItems: ['行业报告库', '竞品数据库', ' 行业报告库 '],
    });
    const agent = created.agent;
    assert.equal(agent.whenToUse, '需要行业资料整理时');
    assert.equal(agent.canDo, '收集资料、整理证据链');
    assert.equal(agent.knowledge, '行业报告库与竞品数据库');
    assert.deepEqual(agent.knowledgeItems, ['行业报告库', '竞品数据库']);
    const edited = t.store.applyAction('agent.update', {
      id: agent.id, expectedVersion: agent.version,
      name: agent.name, role: agent.role, prompt: agent.prompt,
      whenToUse: '改为：需要指标分析时',
      canDo: '写查询并解读结果',
      knowledge: '指标字典',
      knowledgeItems: '指标字典\n数据表结构',
    });
    assert.equal(edited.agent.whenToUse, '改为：需要指标分析时');
    assert.equal(edited.agent.canDo, '写查询并解读结果');
    assert.deepEqual(edited.agent.knowledgeItems, ['指标字典', '数据表结构']);
    const legacy = t.store.applyAction('agent.create', { name: '旧字段专家', role: '角色', prompt: '提示词' }).agent;
    assert.equal(legacy.whenToUse, '');
    assert.equal(legacy.canDo, '');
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

test('预置专家与示例 Agent 带有新字段', () => {
  const t = setup();
  try {
    const snap = t.store.snapshot();
    for (const expert of snap.catalogs.builtinExperts) {
      assert.ok(expert.whenToUse, expert.name + ' 缺少 whenToUse');
      assert.ok(expert.canDo, expert.name + ' 缺少 canDo');
      assert.ok(expert.knowledge, expert.name + ' 缺少 knowledge');
      assert.ok(Array.isArray(expert.knowledgeItems) && expert.knowledgeItems.length > 0, expert.name + ' 缺少 knowledgeItems');
    }
    for (const agent of snap.agents) {
      assert.ok(agent.whenToUse, agent.name + ' 缺少 whenToUse');
      assert.ok(agent.canDo, agent.name + ' 缺少 canDo');
      assert.ok(agent.knowledge, agent.name + ' 缺少 knowledge');
      assert.ok(Array.isArray(agent.knowledgeItems) && agent.knowledgeItems.length > 0, agent.name + ' 缺少 knowledgeItems');
    }
  } finally {
    t.close();
  }
});
