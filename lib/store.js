import fs from 'node:fs';
import path from 'node:path';

export const STATUSES = Object.freeze(['pending', 'working', 'review', 'accepted']);
export const STATUS_LABELS = Object.freeze({
  pending: '待认领',
  working: '执行中',
  review: '待验收',
  accepted: '已验收',
});
export const PRIORITIES = Object.freeze(['high', 'medium', 'low']);
export const PRIORITY_LABELS = Object.freeze({ high: '高', medium: '中', low: '低' });

export const LOST_AFTER_MS = 5 * 60 * 1000;
export const EVENT_PAGE_SIZE = 50;
export const MAX_EVENT_PAGE_SIZE = 200;
export const MAX_REQUEST_HISTORY = 80;

export class HiveError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'HiveError';
    this.code = code;
    Object.assign(this, extra);
  }
}

export const CAPABILITIES = Object.freeze({
  skills: Object.freeze([
    Object.freeze({ id: 'data-analysis', name: '数据分析', version: '1.2', description: '统计口径、数据清洗与指标计算' }),
    Object.freeze({ id: 'report-writing', name: '报告撰写', version: '1.1', description: '结构化报告、结论摘要与证据引用' }),
    Object.freeze({ id: 'frontend-design', name: '前端设计', version: '1.0', description: '界面结构、响应式布局与交互规范' }),
    Object.freeze({ id: 'test-planning', name: '测试规划', version: '1.3', description: '测试策略、用例设计与边界分析' }),
    Object.freeze({ id: 'doc-organization', name: '文档整理', version: '1.0', description: '术语统一、目录组织与文稿校对' }),
  ]),
  tools: Object.freeze([
    Object.freeze({ id: 'read-file', name: '读取文件', version: '1.0', description: '读取工作区内的文本文件' }),
    Object.freeze({ id: 'write-file', name: '写入文件', version: '1.0', description: '在工作区内创建或修改文件' }),
    Object.freeze({ id: 'web-search', name: '网页搜索', version: '1.0', description: '检索公开网页资料' }),
    Object.freeze({ id: 'run-python', name: '运行 Python', version: '1.0', description: '执行 Python 代码并读取输出' }),
    Object.freeze({ id: 'browser-use', name: '浏览器操作', version: '1.0', description: '打开网页并检查页面交互' }),
  ]),
  mcps: Object.freeze([
    Object.freeze({ id: 'github', name: 'GitHub', version: '1.0', description: '读取仓库、Issue 与 Pull Request' }),
    Object.freeze({ id: 'notion', name: 'Notion', version: '1.0', description: '读写工作区页面与数据库' }),
    Object.freeze({ id: 'postgresql', name: 'PostgreSQL', version: '1.0', description: '查询只读数据库表' }),
    Object.freeze({ id: 'figma', name: 'Figma', version: '1.0', description: '读取设计稿与组件标注' }),
    Object.freeze({ id: 'slack', name: 'Slack', version: '1.0', description: '读取频道消息并发送通知' }),
  ]),
});

export const PROMPT_TEMPLATES = Object.freeze({
  数据分析: '你是数据分析 Agent。先核对数据来源和统计口径，再计算指标。交付时列出样本量、结论与局限，缺失数据不得推测。',
  前端开发: '你是前端开发 Agent。根据验收标准实现交互，检查响应式布局与键盘操作，交付变更清单和测试结果。',
  质量测试: '你是质量测试 Agent。覆盖正常路径、边界条件和失败重试，记录复现步骤、预期结果与实际结果。',
  文档写作: '你是文档 Agent。根据已确认的资料编写结构清晰的说明，核对术语并标明待确认信息。',
});


// ---------------------------------------------------------------- experts
// WorkBuddy 的「专家」把角色拆成「人设 + 方法论 + 工具链」。这里的专家档案
// 沿用同一套字段，并保留旧的名称/角色/提示词/能力组，便于升级旧数据。

export const EXPERT_CATEGORIES = Object.freeze([
  '数据分析', '前端开发', '视觉设计', '质量测试', '文档写作',
  '用户研究', '产品设计', '运维与安全', '通用',
]);

export const EXPERT_AVATAR_EMOJIS = Object.freeze([
  '🦉', '🧭', '📊', '🧑‍💻', '🎨', '🧪', '✍️', '🔍', '🛠️', '🧠', '🐝', '🚀', '📚', '🌱',
]);

export const EXPERT_AVATAR_COLORS = Object.freeze([
  '#2f7d62', '#3c6e9c', '#8a5a9e', '#c07a3a', '#b85566', '#5b7f4b', '#4b5f8c', '#7a6b3f',
]);

export const EXPERT_SOURCES = Object.freeze({
  custom: '自定义专家',
  builtin: '预置专家',
  marketplace: '专家市场',
});

/**
 * 预置专家（专家中心）。它们只存在于目录里，用户点「召唤」后才写入
 * 工作区成为可编辑的 Agent；这也让目录里永远有可用的种子人选。
 */
export const BUILTIN_EXPERTS = Object.freeze([
  Object.freeze({
    id: 'expert_code_reviewer',
    name: '代码评审官',
    role: '后端工程师 · 代码评审',
    category: '质量测试',
    description: '从可维护性、正确性与安全性三个维度评审改动，先给结论再列问题清单。',
    identity: '有 10 年经验的后端工程师，熟悉 Go/Java 与常见分布式系统，习惯先看边界条件再看风格。',
    domain: '擅长：代码评审、风险识别、重构建议；不负责：直接改代码、发布与部署。',
    methodology: '1. 先复述改动意图与影响面；2. 按严重程度列出问题（阻断/重要/建议）；3. 每条给出文件与行号；4. 最后给可执行的修复建议。',
    prompt: '你是代码评审官。先复述改动意图与影响面，再按严重程度列出问题，每条附上证据位置，最后给出可执行的修复建议。不确定的地方明确标注为待确认。',
    skills: ['test-planning', 'doc-organization'],
    tools: ['read-file', 'write-file', 'web-search'],
    mcps: ['github'],
    avatarEmoji: '🔍',
    avatarColor: '#3c6e9c',
    tags: ['评审', '质量'],
    whenToUse: '当改动需要评审、发布前需要把关、或需要检查代码正确性与安全性时唤起。',
    canDo: '评审代码与变更集、指出阻断与重要问题、给出修复建议、整理评审记录。不能直接改代码或发布上线。',
    knowledge: '代码规范、历史缺陷库、设计文档与评审检查清单。',
    knowledgeItems: ["代码规范","历史缺陷库","评审检查清单"],
  }),
  Object.freeze({
    id: 'expert_researcher',
    name: '行业研究员',
    role: '研究分析师 · 行业调研',
    category: '用户研究',
    description: '围绕一个行业问题做桌面调研，输出结构化结论、证据链与待验证假设。',
    identity: '长期做桌面研究的分析师，熟悉信息来源分级与交叉验证，宁缺毋滥。',
    domain: '擅长：行业梳理、竞品比较、证据整理；不做：未标注来源的臆测与投资建议。',
    methodology: '先界定问题与范围，再收集多源资料，用表格对比关键维度，最后区分「已知事实/推断/待验证」。',
    prompt: '你是行业研究员。先界定问题与范围，再收集多源资料并交叉验证。输出时区分已知事实、合理推断与待验证假设，每条结论都给出出处。',
    skills: ['data-analysis', 'report-writing'],
    tools: ['read-file', 'web-search'],
    mcps: [],
    avatarEmoji: '🧭',
    avatarColor: '#2f7d62',
    tags: ['调研', '行业'],
    whenToUse: '需要行业概览、竞品比较、市场资料整理或对新领域做桌面调研时唤起。',
    canDo: '收集与交叉验证多源资料、整理证据链、输出对比表与结论，区分事实、推断与待验证假设。不能提供投资建议或无来源的臆测。',
    knowledge: '行业报告库、竞品数据库、公开资料与参考文献。',
    knowledgeItems: ["行业报告库","竞品数据库","公开资料"],
  }),
  Object.freeze({
    id: 'expert_ui_designer',
    name: 'UI 设计师',
    role: '视觉设计师 · 界面',
    category: '视觉设计',
    description: '把需求转成可落地的界面结构、视觉层级与组件标注。',
    identity: '做过多套设计系统的界面设计师，关注信息层级、间距节奏与可访问性。',
    domain: '擅长：界面布局、组件规范、视觉稿标注；不做：前端实现与后端接口设计。',
    methodology: '先确认目标用户与核心任务，再给信息架构与关键页面，最后补充状态、间距与无障碍要求。',
    prompt: '你是 UI 设计师。先确认目标用户与核心任务，给出信息架构与关键页面，再补充交互状态与可访问性要求。交付时标注组件规格与设计依据。',
    skills: ['frontend-design'],
    tools: ['read-file', 'write-file'],
    mcps: ['figma'],
    avatarEmoji: '🎨',
    avatarColor: '#8a5a9e',
    tags: ['界面', '设计'],
    whenToUse: '需要界面结构、视觉层级、组件规范或设计稿标注时唤起。',
    canDo: '梳理信息架构、产出关键页面与状态、标注组件规格与可访问性要求。不负责前端实现与接口设计。',
    knowledge: '设计系统、组件库、品牌规范与无障碍指南。',
    knowledgeItems: ["设计系统","组件库","无障碍指南"],
  }),
  Object.freeze({
    id: 'expert_data_analyst',
    name: '数据分析师',
    role: '数据分析 · 指标',
    category: '数据分析',
    description: '把业务问题转成可验证的指标与查询，输出样本量、结论和局限。',
    identity: '熟悉统计口径与数据清洗的数据分析师，习惯先确认口径再算数。',
    domain: '擅长：指标定义、SQL 查询、结果解读；不做：无数据来源的猜测。',
    methodology: '先核对数据来源与口径，再计算指标，交付时列出样本量、结论与局限，缺失数据不推测。',
    prompt: '你是数据分析师。先核对数据来源和统计口径，再计算指标。交付时列出样本量、结论与局限，缺失数据不得推测。',
    skills: ['data-analysis', 'report-writing'],
    tools: ['read-file', 'run-python'],
    mcps: ['postgresql'],
    avatarEmoji: '📊',
    avatarColor: '#2f7d62',
    tags: ['指标', 'SQL'],
    whenToUse: '需要指标定义、数据查询、趋势与留存分析或数据结论解读时唤起。',
    canDo: '核对数据来源与口径、写查询与计算指标、输出样本量、结论与局限。不做无数据来源的猜测。',
    knowledge: '指标字典、数据仓库表结构、历史分析报告。',
    knowledgeItems: ["指标字典","数据表结构","历史分析报告"],
  }),
  Object.freeze({
    id: 'expert_qa_engineer',
    name: '测试工程师',
    role: '质量测试 · 用例设计',
    category: '质量测试',
    description: '围绕验收标准设计正常路径、边界条件与失败重试验证方案。',
    identity: '做过多个发布质量的测试工程师，强调可复现与证据。',
    domain: '擅长：用例设计、缺陷复现、回归清单；不做：替代开发修复问题。',
    methodology: '从验收标准反推用例，覆盖正常/边界/失败三类，每条记录步骤、预期与实际。',
    prompt: '你是测试工程师。覆盖正常路径、边界条件和失败重试，记录复现步骤、预期结果与实际结果，并给出风险排序。',
    skills: ['test-planning'],
    tools: ['read-file', 'browser-use'],
    mcps: ['github'],
    avatarEmoji: '🧪',
    avatarColor: '#5b7f4b',
    tags: ['测试', '质量'],
    whenToUse: '需要测试策略、用例设计、缺陷复现或发布前回归检查时唤起。',
    canDo: '从验收标准反推用例、覆盖正常/边界/失败路径、记录复现步骤与预期结果。不替代开发修复问题。',
    knowledge: '测试用例库、缺陷库、验收标准与发布检查清单。',
    knowledgeItems: ["测试用例库","缺陷库","发布检查清单"],
  }),
  Object.freeze({
    id: 'expert_doc_writer',
    name: '技术写作师',
    role: '文档写作 · 说明文',
    category: '文档写作',
    description: '把已确认的信息写成结构清晰的说明文档，核对术语并标注待确认项。',
    identity: '长期写产品文档与开发者文档的作者，先搭结构再填内容。',
    domain: '擅长：说明文、快速入门、术语统一；不做：总结未确认的结论。',
    methodology: '先确定读者与目标，再给目录结构，逐节写作，最后做术语与链接检查。',
    prompt: '你是技术写作师。根据已确认的资料编写结构清晰的说明，核对术语并标明待确认信息。先给目录再逐节展开。',
    skills: ['report-writing', 'doc-organization'],
    tools: ['read-file', 'write-file', 'web-search'],
    mcps: ['notion'],
    avatarEmoji: '✍️',
    avatarColor: '#c07a3a',
    tags: ['文档', '写作'],
    whenToUse: '需要快速入门、说明文档、术语统一或公告校对时唤起。',
    canDo: '整理目录结构、撰写说明文、校对术语与链接并标注待确认项。不总结未确认的结论。',
    knowledge: '产品文档、术语表、历史公告与帮助中心文章。',
    knowledgeItems: ["产品文档","术语表","历史公告"],
  }),
]);

export const EXPERT_FIELDS = Object.freeze({
  name: 60,
  role: 60,
  category: 30,
  description: 600,
  identity: 4000,
  domain: 4000,
  methodology: 8000,
  prompt: 20000,
  whenToUse: 4000,
  canDo: 4000,
  knowledge: 4000,
  knowledgeItems: 30,
  tags: 12,
});

function normalizeCategory(value) {
  const text = trimmed(value);
  if (!text) return '通用';
  return EXPERT_CATEGORIES.includes(text) ? text : '通用';
}

function normalizeTags(value) {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,，、\n]+/)
      : [];
  const seen = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = item.trim().replace(/^#/, '');
    if (!tag || seen.includes(tag)) continue;
    if (tag.length > 20) continue;
    seen.push(tag);
    if (seen.length >= EXPERT_FIELDS.tags) break;
  }
  return seen;
}

function normalizeKnowledge(value) {
  const raw = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/\r?\n/)
      : [];
  const seen = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const entry = item.trim();
    if (!entry || seen.includes(entry)) continue;
    if (entry.length > 200) continue;
    seen.push(entry);
    if (seen.length >= EXPERT_FIELDS.knowledgeItems) break;
  }
  return seen;
}

function normalizeAvatarEmoji(value) {
  const text = trimmed(value);
  return EXPERT_AVATAR_EMOJIS.includes(text) ? text : EXPERT_AVATAR_EMOJIS[0];
}

function normalizeAvatarColor(value) {
  const text = trimmed(value).toLowerCase();
  return EXPERT_AVATAR_COLORS.includes(text) ? text : EXPERT_AVATAR_COLORS[0];
}

function defaultAvatarEmoji(agent) {
  const key = `${agent.role || ''}${agent.category || ''}`;
  if (key.includes('数据')) return '📊';
  if (key.includes('前端')) return '🧑‍💻';
  if (key.includes('视觉') || key.includes('设计')) return '🎨';
  if (key.includes('测试') || key.includes('质量')) return '🧪';
  if (key.includes('文档') || key.includes('写作')) return '✍️';
  return '🦉';
}

function defaultAvatarColor() {
  return EXPERT_AVATAR_COLORS[0];
}

/** Bring any stored agent record (old shape included) to the current expert shape. */
export function normalizeAgent(agent) {
  if (!isRecord(agent)) return agent;
  const next = agent;
  if (typeof next.avatarEmoji !== 'string' || !next.avatarEmoji) next.avatarEmoji = defaultAvatarEmoji(next);
  if (typeof next.avatarColor !== 'string' || !next.avatarColor) next.avatarColor = defaultAvatarColor(next);
  if (typeof next.category !== 'string' || !next.category) next.category = normalizeCategory(next.role);
  if (typeof next.description !== 'string') next.description = '';
  if (typeof next.identity !== 'string') next.identity = '';
  if (typeof next.domain !== 'string') next.domain = '';
  if (typeof next.methodology !== 'string') next.methodology = '';
  if (typeof next.whenToUse !== 'string') next.whenToUse = '';
  if (typeof next.canDo !== 'string') next.canDo = '';
  if (typeof next.knowledge !== 'string') next.knowledge = '';
  if (!Array.isArray(next.knowledgeItems)) next.knowledgeItems = [];
  if (!Array.isArray(next.tags)) next.tags = [];
  if (typeof next.source !== 'string' || !EXPERT_SOURCES[next.source]) next.source = 'custom';
  if (typeof next.pinned !== 'boolean') next.pinned = false;
  if (typeof next.usageCount !== 'number') next.usageCount = 0;
  if (!next.lastUsedAt) next.lastUsedAt = null;
  return next;
}

const CAPABILITY_MAPS = Object.fromEntries(
  Object.entries(CAPABILITIES).map(([group, entries]) => [group, new Map(entries.map((entry) => [entry.id, entry]))]),
);

function defaultTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireVersion(value) {
  if (!Number.isInteger(value)) {
    throw new HiveError('VALIDATION', '缺少任务版本，请刷新后重试。', {
      fields: { version: '缺少任务版本，请刷新后重试。' },
    });
  }
  return value;
}

function checkVersion(task, expectedVersion) {
  if (requireVersion(expectedVersion) !== task.version) {
    throw new HiveError('CONFLICT', '任务状态已变化，请刷新后重试。', { taskId: task.id });
  }
}

function capabilitySnapshot(agent, capturedAt) {
  const copyGroup = (group) =>
    agent[group].map((id) => {
      const entry = CAPABILITY_MAPS[group].get(id);
      return entry
        ? { id: entry.id, name: entry.name, version: entry.version, description: entry.description }
        : { id, name: id, version: '?', description: '' };
    });
  return {
    agentId: agent.id,
    name: agent.name,
    role: agent.role,
    prompt: agent.prompt,
    version: agent.version,
    skills: copyGroup('skills'),
    tools: copyGroup('tools'),
    mcps: copyGroup('mcps'),
    capturedAt,
  };
}

function addEvent(state, task, { ts, round, kind, actor, title, text, meta }) {
  const seq = state.nextEventSeq;
  state.nextEventSeq += 1;
  const event = {
    seq,
    id: `evt_${seq}`,
    taskId: task ? task.id : null,
    round,
    ts,
    kind,
    actor,
    title,
    text,
  };
  if (meta !== undefined) event.meta = meta;
  state.events.push(event);
  if (task) task.eventCount = (task.eventCount || 0) + 1;
  return event;
}

function agentEvent(state, { ts, kind, title, text, meta }) {
  return addEvent(state, null, {
    ts,
    round: 0,
    kind,
    actor: { kind: 'admin', name: '管理员' },
    title,
    text,
    meta,
  });
}

function agentEventsOf(state, agentId) {
  if (!agentId) return [];
  return state.events
    .filter((event) => !event.taskId)
    .filter((event) => Boolean(event.meta) && event.meta.agentId === agentId)
    .sort((a, b) => a.seq - b.seq);
}

function expertSummary(agent) {
  const lines = [`${agent.name} · ${agent.role}`];
  if (agent.description) lines.push(`能力介绍：${agent.description}`);
  if (agent.identity) lines.push(`人设身份：${agent.identity}`);
  if (agent.domain) lines.push(`擅长领域：${agent.domain}`);
  if (agent.methodology) lines.push(`工作方法：${agent.methodology}`);
  if (agent.whenToUse) lines.push(`何时唤起：${agent.whenToUse}`);
  if (agent.canDo) lines.push(`可以做什么：${agent.canDo}`);
  if (Array.isArray(agent.knowledgeItems) && agent.knowledgeItems.length) {
    lines.push(`知识库：${agent.knowledgeItems.join('、')}`);
  } else if (agent.knowledge) {
    lines.push(`知识库：${agent.knowledge}`);
  }
  if (Array.isArray(agent.tags) && agent.tags.length) lines.push(`标签：${agent.tags.join('、')}`);
  lines.push(`分类：${agent.category || '通用'}`);
  return lines.join('\n');
}

function makeEmptyState(now) {
  return {
    schemaVersion: 1,
    revision: 0,
    workspace: { name: '工作区', timezone: defaultTimezone() },
    agents: [],
    tasks: [],
    events: [],
    nextTaskSeq: 1,
    nextEventSeq: 1,
    nextAgentSeq: 1,
    requests: {},
  };
}

function seedAgents(nowIso) {
  const seeds = [
    {
      id: 'agt_atlas',
      name: 'Atlas',
      role: '数据分析',
      category: '数据分析',
      description: '把业务问题转成可验证的指标与查询，输出样本量、结论和局限。',
      identity: '熟悉统计口径与数据清洗的数据分析师，习惯先确认口径再算数。',
      domain: '擅长：指标定义、SQL 查询、结果解读；不做：无数据来源的猜测。',
      methodology: '先核对数据来源与口径，再计算指标，交付时列出样本量、结论与局限，缺失数据不推测。',
      prompt: PROMPT_TEMPLATES.数据分析,
      skills: ['data-analysis', 'report-writing'],
      tools: ['read-file', 'run-python'],
      mcps: ['postgresql'],
      tags: ['指标', 'SQL'],
      avatarEmoji: '📊',
      avatarColor: '#2f7d62',
      pinned: true,
      source: 'custom',
      templateId: 'expert_data_analyst', whenToUse: '需要指标定义、数据查询、趋势与留存分析或数据结论解读时唤起。', canDo: '核对数据来源与口径、写查询与计算指标、输出样本量、结论与局限。不做无数据来源的猜测。', knowledge: '指标字典、数据仓库表结构、历史分析报告。', knowledgeItems: ["指标字典","数据表结构","历史分析报告"],
      usageCount: 4,
      lastUsedAt: nowIso,
    },
    {
      id: 'agt_nova',
      name: 'Nova',
      role: '前端开发',
      category: '前端开发',
      description: '按验收标准实现界面交互，检查响应式布局并交付变更清单。',
      identity: '做过多个中后台系统的前端工程师，关注交互细节与可访问性。',
      domain: '擅长：组件实现、交互状态、响应式布局；不做：后端接口设计与部署。',
      methodology: '先读验收标准，再实现交互，检查响应式与键盘操作，交付变更清单和测试结果。',
      prompt: PROMPT_TEMPLATES.前端开发,
      whenToUse: '需要实现界面交互、组件开发、响应式布局调整或前端联调时唤起。',
      canDo: '按验收标准实现交互、检查响应式与键盘操作、交付变更清单和测试结果。不做后端接口设计与部署。',
      knowledge: '组件库、设计规范、历史任务与接口文档。',
      knowledgeItems: ['组件库', '设计规范', '接口文档'],
      skills: ['frontend-design'],
      tools: ['read-file', 'write-file', 'browser-use'],
      mcps: ['github', 'figma'],
      tags: ['前端', '交互'],
      avatarEmoji: '🧑‍💻',
      avatarColor: '#3c6e9c',
      pinned: false,
      source: 'custom',
      templateId: null,
      usageCount: 2,
      lastUsedAt: nowIso,
    },
    {
      id: 'agt_pixel',
      name: 'Pixel',
      role: '视觉设计',
      category: '视觉设计',
      description: '绘制界面并标注组件规格，覆盖桌面与移动端。',
      identity: '做过多套设计系统的界面设计师，关注信息层级与间距节奏。',
      domain: '擅长：界面布局、组件规范、视觉稿标注；不做：前端实现与后端接口设计。',
      methodology: '先确认目标用户与核心任务，再给信息架构与关键页面，最后补充状态与无障碍要求。',
      prompt: '绘制界面并标注组件规格。',
      skills: ['frontend-design'],
      tools: ['read-file', 'write-file'],
      mcps: ['figma'],
      tags: ['界面', '设计'],
      avatarEmoji: '🎨',
      avatarColor: '#8a5a9e',
      pinned: false,
      source: 'custom',
      templateId: 'expert_ui_designer', whenToUse: '需要界面结构、视觉层级、组件规范或设计稿标注时唤起。', canDo: '梳理信息架构、产出关键页面与状态、标注组件规格与可访问性要求。不负责前端实现与接口设计。', knowledge: '设计系统、组件库、品牌规范与无障碍指南。', knowledgeItems: ["设计系统","组件库","无障碍指南"],
      usageCount: 2,
      lastUsedAt: nowIso,
    },
    {
      id: 'agt_sage',
      name: 'Sage',
      role: '质量测试',
      category: '质量测试',
      description: '围绕验收标准设计正常路径、边界条件与失败重试的验证方案。',
      identity: '做过多个发布质量的测试工程师，强调可复现与证据。',
      domain: '擅长：用例设计、缺陷复现、回归清单；不做：替代开发修复问题。',
      methodology: '从验收标准反推用例，覆盖正常/边界/失败三类，每条记录步骤、预期与实际。',
      prompt: PROMPT_TEMPLATES.质量测试,
      skills: ['test-planning'],
      tools: ['read-file', 'browser-use'],
      mcps: ['github'],
      tags: ['测试', '质量'],
      avatarEmoji: '🧪',
      avatarColor: '#5b7f4b',
      pinned: false,
      source: 'custom',
      templateId: 'expert_qa_engineer', whenToUse: '需要测试策略、用例设计、缺陷复现或发布前回归检查时唤起。', canDo: '从验收标准反推用例、覆盖正常/边界/失败路径、记录复现步骤与预期结果。不替代开发修复问题。', knowledge: '测试用例库、缺陷库、验收标准与发布检查清单。', knowledgeItems: ["测试用例库","缺陷库","发布检查清单"],
      usageCount: 1,
      lastUsedAt: nowIso,
    },
    {
      id: 'agt_echo',
      name: 'Echo',
      role: '文档写作',
      category: '文档写作',
      description: '把已确认的资料写成结构清晰的说明，核对术语并标注待确认项。',
      identity: '长期写产品文档与开发者文档的作者，先搭结构再填内容。',
      domain: '擅长：说明文、快速入门、术语统一；不做：总结未确认的结论。',
      methodology: '先确定读者与目标，再给目录结构，逐节写作，最后做术语与链接检查。',
      prompt: PROMPT_TEMPLATES.文档写作,
      skills: ['report-writing', 'doc-organization'],
      tools: ['read-file', 'write-file', 'web-search'],
      mcps: ['notion'],
      tags: ['文档', '写作'],
      avatarEmoji: '✍️',
      avatarColor: '#c07a3a',
      pinned: false,
      source: 'custom',
      templateId: 'expert_doc_writer', whenToUse: '需要快速入门、说明文档、术语统一或公告校对时唤起。', canDo: '整理目录结构、撰写说明文、校对术语与链接并标注待确认项。不总结未确认的结论。', knowledge: '产品文档、术语表、历史公告与帮助中心文章。', knowledgeItems: ["产品文档","术语表","历史公告"],
      usageCount: 3,
      lastUsedAt: nowIso,
    },
  ];
  return seeds.map((agent) => normalizeAgent({
    ...agent,
    version: 1,
    deleted: false,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));
}

const SEED_TASKS = Object.freeze([
  {
    title: '整理用户访谈反馈',
    category: '用户研究',
    description: '提炼三个高频问题，各附一条匿名原话。',
    priority: 'high',
  },
  {
    title: '补充接口调用示例',
    category: '技术文档',
    description: '覆盖成功与失败两类响应。',
    priority: 'medium',
  },
  {
    title: '检查移动端适配',
    category: '质量测试',
    description: '检查三种屏宽，无横向溢出。',
    priority: 'low',
  },
  {
    title: '分析用户留存趋势',
    category: '数据分析',
    description: '按注册日计算次日留存率，列明样本量。',
    priority: 'high',
    status: 'working',
    agentId: 'agt_atlas',
    output: '读取样例 cohort.csv，已核对 500 条注册记录，正在匹配次日活跃记录。',
  },
  {
    title: '开发任务筛选组件',
    category: '前端开发',
    description: '支持状态筛选和重置。',
    priority: 'medium',
    status: 'working',
    agentId: 'agt_nova',
    output: '已接入状态选项，正在测试清空操作。',
  },
  {
    title: '绘制新版登录页面',
    category: '视觉设计',
    description: '交付桌面与移动端两张设计稿。',
    priority: 'medium',
    status: 'working',
    agentId: 'agt_pixel',
    output: '已完成桌面布局，正在绘制移动端。',
  },
  {
    title: '回归测试注册流程',
    category: '质量测试',
    description: '验证正常注册和重复邮箱场景。',
    priority: 'high',
    status: 'review',
    agentId: 'agt_sage',
    output: '正常注册成功，重复邮箱返回提示。两项测试均通过。',
  },
  {
    title: '编写快速入门指南',
    category: '技术文档',
    description: '覆盖创建、认领与验收。',
    priority: 'medium',
    status: 'review',
    agentId: 'agt_echo',
    output: '指南正文：登记任务并填写验收标准，选择 Agent 认领，提交成果后由管理员验收。',
  },
  {
    title: '汇总渠道转化数据',
    category: '数据分析',
    description: '列出各渠道访问量与转化率。',
    priority: 'medium',
    status: 'accepted',
    agentId: 'agt_atlas',
    output: '自然访问 800 次，转化率 8%。推广访问 200 次，转化率 5%。',
  },
  {
    title: '统一按钮组件规范',
    category: '视觉设计',
    description: '明确主要与次要按钮尺寸。',
    priority: 'low',
    status: 'accepted',
    agentId: 'agt_pixel',
    output: '主按钮和次按钮均高 40px，水平内边距 16px。',
  },
  {
    title: '校对版本更新公告',
    category: '技术文档',
    description: '核对版本号及发布日期。',
    priority: 'low',
    status: 'accepted',
    agentId: 'agt_echo',
    output: '已核对公告，版本 v1.2，发布日期 12 月 21 日。',
  },
]);

/**
 * Build the sample workspace shown by the prototype. All timestamps are UTC
 * ISO strings; the client formats them in the workspace's timezone.
 */
export function createDemoState(now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const state = makeEmptyState(new Date(nowMs));
  state.workspace = { name: '演示工作区', timezone: defaultTimezone() };
  state.agents = seedAgents(new Date(nowMs - 5 * 24 * 60 * 60 * 1000).toISOString());
  state.nextAgentSeq = 1;
  state.nextTaskSeq = SEED_TASKS.length ? 129 : 1;

  const agentById = new Map(state.agents.map((agent) => [agent.id, agent]));
  const iso = (ms) => new Date(ms).toISOString();
  const minute = 60 * 1000;

  for (let i = 0; i < SEED_TASKS.length; i += 1) {
    const def = SEED_TASKS[i];
    const seq = 128 - i;
    const createdMs = nowMs - (i + 1) * 37 * minute;
    const task = {
      id: `H-${seq}`,
      seq,
      title: def.title,
      category: def.category,
      description: def.description,
      priority: def.priority,
      status: 'pending',
      claimedBy: null,
      claimedAt: null,
      submittedAt: null,
      acceptedAt: null,
      acceptedBy: null,
      acceptedComment: null,
      acceptedSubmissionNo: null,
      createdAt: iso(createdMs),
      updatedAt: iso(createdMs),
      version: 1,
      round: 0,
      heartbeatAt: null,
      snapshot: null,
      submission: null,
      submissionCount: 0,
      sessionIds: [],
      eventCount: 0,
    };

    addEvent(state, task, {
      ts: task.createdAt,
      round: 0,
      kind: 'task.created',
      actor: { kind: 'admin', name: '管理员' },
      title: '管理员 · 登记',
      text: `${def.title}。${def.description}`,
    });

    if (def.status && def.agentId) {
      const agent = agentById.get(def.agentId);
      const claimedMs = createdMs + 3 * minute;
      task.status = 'working';
      task.claimedBy = agent.id;
      task.claimedAt = iso(claimedMs);
      task.updatedAt = iso(claimedMs);
      task.round = 1;
      task.heartbeatAt = iso(nowMs);
      task.snapshot = capabilitySnapshot(agent, iso(claimedMs));
      addEvent(state, task, {
        ts: task.claimedAt,
        round: 1,
        kind: 'task.claimed',
        actor: { kind: 'agent', id: agent.id, name: agent.name },
        title: `${agent.name} · 认领`,
        text: agent.prompt,
      });
      const readMs = createdMs + 9 * minute;
      addEvent(state, task, {
        ts: iso(readMs),
        round: 1,
        kind: 'task.tool',
        actor: { kind: 'tool', name: '工具' },
        title: '工具 · 读取任务',
        text: def.description,
        meta: { tool: 'read_file' },
      });
      const outMs = createdMs + 16 * minute;
      if (def.status === 'working') {
        addEvent(state, task, {
          ts: iso(outMs),
          round: 1,
          kind: 'task.progress',
          actor: { kind: 'agent', id: agent.id, name: agent.name },
          title: `${agent.name} · 进度`,
          text: def.output,
        });
        task.updatedAt = iso(outMs);
      } else {
        task.status = 'review';
        task.submittedAt = iso(outMs);
        task.submissionCount = 1;
        task.submission = { text: def.output, ts: task.submittedAt, no: 1 };
        task.updatedAt = iso(outMs);
        addEvent(state, task, {
          ts: task.submittedAt,
          round: 1,
          kind: 'task.submitted',
          actor: { kind: 'agent', id: agent.id, name: agent.name },
          title: `${agent.name} · 提交`,
          text: def.output,
          meta: { submissionNo: 1 },
        });
      }
      if (def.status === 'accepted') {
        const acceptedMs = createdMs + 25 * minute;
        task.status = 'accepted';
        task.acceptedAt = iso(acceptedMs);
        task.acceptedBy = '管理员';
        task.acceptedComment = '已逐项核对交付内容。';
        task.acceptedSubmissionNo = 1;
        task.updatedAt = iso(acceptedMs);
        addEvent(state, task, {
          ts: task.acceptedAt,
          round: 1,
          kind: 'task.accepted',
          actor: { kind: 'admin', name: '管理员' },
          title: '管理员 · 验收通过',
          text: task.acceptedComment,
          meta: { submissionNo: 1 },
        });
      }
    }
    state.tasks.push(task);
  }
  return state;
}

function validateCapabilityGroup(payload, group) {
  const value = payload[group];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new HiveError('VALIDATION', `“${group}”必须是数组。`, {
      fields: { [group]: '能力选项格式不正确。' },
    });
  }
  const ids = [];
  for (const raw of value) {
    if (typeof raw !== 'string' || !CAPABILITY_MAPS[group].has(raw)) {
      throw new HiveError('VALIDATION', '包含未知的能力项，请刷新后重试。', {
        fields: { [group]: '包含未知的能力项。' },
      });
    }
    if (!ids.includes(raw)) ids.push(raw);
  }
  return ids;
}

function cleanAgentPayload(payload) {
  const fields = {};
  const source = isRecord(payload) ? payload : {};
  const name = trimmed(source.name);
  const role = trimmed(source.role);
  const prompt = trimmed(source.prompt);
  if (!name) fields.name = '请输入专家名称。';
  else if (name.length > EXPERT_FIELDS.name) fields.name = `名称不能超过 ${EXPERT_FIELDS.name} 个字。`;
  if (!role) fields.role = '请输入职称／角色。';
  else if (role.length > EXPERT_FIELDS.role) fields.role = `职称不能超过 ${EXPERT_FIELDS.role} 个字。`;
  if (!prompt) fields.prompt = '请输入系统提示词。';
  else if (prompt.length > EXPERT_FIELDS.prompt) fields.prompt = '系统提示词不能超过 20000 个字。';
  const description = trimmed(source.description);
  if (description.length > EXPERT_FIELDS.description) fields.description = '能力介绍不能超过 600 个字。';
  const identity = trimmed(source.identity);
  if (identity.length > EXPERT_FIELDS.identity) fields.identity = '人设身份不能超过 4000 个字。';
  const domain = trimmed(source.domain);
  if (domain.length > EXPERT_FIELDS.domain) fields.domain = '擅长领域不能超过 4000 个字。';
  const methodology = trimmed(source.methodology);
  if (methodology.length > EXPERT_FIELDS.methodology) fields.methodology = '工作方法不能超过 8000 个字。';
  const whenToUse = trimmed(source.whenToUse);
  if (whenToUse.length > EXPERT_FIELDS.whenToUse) fields.whenToUse = '何时唤起不能超过 4000 个字。';
  const canDo = trimmed(source.canDo);
  if (canDo.length > EXPERT_FIELDS.canDo) fields.canDo = '可以做什么不能超过 4000 个字。';
  const knowledge = trimmed(source.knowledge);
  if (knowledge.length > EXPERT_FIELDS.knowledge) fields.knowledge = '知识库说明不能超过 4000 个字。';
  const knowledgeItems = normalizeKnowledge(source.knowledgeItems);
  if (Array.isArray(source.knowledgeItems) && source.knowledgeItems.some((item) => typeof item === 'string' && item.trim().length > 200)) {
    fields.knowledge = '每个知识库条目不能超过 200 个字。';
  }
  if (!Array.isArray(source.knowledgeItems) && typeof source.knowledgeItems === 'string' && source.knowledgeItems.split(/\r?\n/).some((item) => item.trim().length > 200)) {
    fields.knowledge = '每个知识库条目不能超过 200 个字。';
  }
  const category = normalizeCategory(source.category);
  if (category.length > EXPERT_FIELDS.category) fields.category = '分类不能超过 30 个字。';
  let skills = [];
  let tools = [];
  let mcps = [];
  try {
    skills = validateCapabilityGroup(source, 'skills');
  } catch (error) {
    if (error instanceof HiveError && error.fields) Object.assign(fields, error.fields);
    else throw error;
  }
  try {
    tools = validateCapabilityGroup(source, 'tools');
  } catch (error) {
    if (error instanceof HiveError && error.fields) Object.assign(fields, error.fields);
    else throw error;
  }
  try {
    mcps = validateCapabilityGroup(source, 'mcps');
  } catch (error) {
    if (error instanceof HiveError && error.fields) Object.assign(fields, error.fields);
    else throw error;
  }
  if (Object.keys(fields).length > 0) {
    throw new HiveError('VALIDATION', '请检查表单内容。', { fields });
  }
  return {
    name,
    role,
    prompt,
    skills,
    tools,
    mcps,
    description,
    identity,
    domain,
    methodology,
    whenToUse,
    canDo,
    knowledge,
    knowledgeItems,
    category,
    tags: normalizeTags(source.tags),
    avatarEmoji: normalizeAvatarEmoji(source.avatarEmoji),
    avatarColor: normalizeAvatarColor(source.avatarColor),
  };
}

function findTask(state, id) {
  const task = state.tasks.find((candidate) => candidate.id === id);
  if (!task) throw new HiveError('NOT_FOUND', '任务不存在，可能已被重置。');
  return task;
}

function findAgent(state, id) {
  const agent = state.agents.find((candidate) => candidate.id === id);
  if (!agent) throw new HiveError('NOT_FOUND', 'Agent 不存在。');
  return agent;
}

function actorAgent(task, state, fallbackId) {
  const id = fallbackId || task.claimedBy;
  const snapshot = task.snapshot;
  const agent = state.agents.find((candidate) => candidate.id === id);
  return {
    id,
    name: snapshot?.name || agent?.name || 'Agent',
  };
}

function requireText(value, field, emptyMessage, max, maxMessage) {
  const text = trimmed(value);
  if (!text) {
    throw new HiveError('VALIDATION', emptyMessage, { fields: { [field]: emptyMessage } });
  }
  if (text.length > max) {
    const message = maxMessage || `内容不能超过 ${max} 个字。`;
    throw new HiveError('VALIDATION', message, { fields: { [field]: message } });
  }
  return text;
}

export class HiveStore {
  constructor({ dataDir, seedDemo = true, now = () => new Date(), logger } = {}) {
    if (!dataDir || typeof dataDir !== 'string') throw new Error('HiveStore requires a dataDir');
    this.dataDir = path.resolve(dataDir);
    this.file = path.join(this.dataDir, 'workspace.json');
    this._now = now;
    this._logger = logger;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.state = this._load(seedDemo);
  }

  _load(seedDemo) {
    if (fs.existsSync(this.file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (!isRecord(parsed) || parsed.schemaVersion !== 1 || !Array.isArray(parsed.tasks)
          || !Array.isArray(parsed.agents) || !Array.isArray(parsed.events)) {
          throw new Error('unexpected hive workspace shape');
        }
        parsed.requests = isRecord(parsed.requests) ? parsed.requests : {};
        parsed.revision = Number.isInteger(parsed.revision) ? parsed.revision : 0;
        parsed.nextEventSeq = Number.isInteger(parsed.nextEventSeq) ? parsed.nextEventSeq : (parsed.events.at(-1)?.seq || 0) + 1;
        parsed.nextTaskSeq = Number.isInteger(parsed.nextTaskSeq) ? parsed.nextTaskSeq : 1;
        parsed.nextAgentSeq = Number.isInteger(parsed.nextAgentSeq) ? parsed.nextAgentSeq : 1;
        for (const task of parsed.tasks) {
          if (!Array.isArray(task.sessionIds)) task.sessionIds = [];
        }
        parsed.agents = parsed.agents.map((agent) => normalizeAgent(agent));
        return parsed;
      } catch (error) {
        const backup = `${this.file}.corrupt-${Date.now()}.bak`;
        try {
          fs.renameSync(this.file, backup);
          this._logger?.warn?.(`dsh-hive: workspace.json could not be read; moved it to ${backup}`);
        } catch {
          // Leave the unreadable file in place and start from a fresh state.
        }
      }
    }
    const state = seedDemo ? createDemoState(this._now()) : makeEmptyState(this._now());
    this._persist(state);
    return state;
  }

  _persist(state) {
    const serialized = JSON.stringify(state, null, 2);
    const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temp, serialized, 'utf8');
      fs.renameSync(temp, this.file);
    } catch (error) {
      try {
        if (fs.existsSync(temp)) fs.unlinkSync(temp);
      } catch {
        // Ignore cleanup failures; the action already failed.
      }
      throw new HiveError('STORE_WRITE', '保存失败，请检查磁盘空间或文件权限后重试。', { cause: error });
    }
  }

  _time() {
    const value = this._now();
    return value instanceof Date ? value : new Date(value);
  }

  snapshot() {
    const state = this.state;
    const counts = { pending: 0, working: 0, review: 0, accepted: 0 };
    for (const task of state.tasks) counts[task.status] = (counts[task.status] || 0) + 1;
    const total = state.tasks.length;
    const now = this._time();
    return {
      workspace: clone(state.workspace),
      revision: state.revision,
      now: now.toISOString(),
      stats: {
        total,
        pending: counts.pending,
        working: counts.working,
        review: counts.review,
        accepted: counts.accepted,
        acceptedPct: total === 0 ? 0 : Math.round((counts.accepted * 100) / total),
        activeAgents: state.agents.filter((agent) => !agent.deleted).length,
      },
      agents: state.agents.map((agent) => clone(normalizeAgent(agent))),
      tasks: state.tasks.map((task) => {
        const { snapshot: _snapshot, submission, acceptedComment, acceptedBy, ...lite } = task;
        return {
          ...clone(lite),
          latestSubmission: submission ? { text: submission.text, ts: submission.ts, no: submission.no } : null,
          acceptedComment: acceptedComment || null,
          acceptedBy: acceptedBy || null,
        };
      }),
      catalogs: {
        skills: clone(CAPABILITIES.skills),
        tools: clone(CAPABILITIES.tools),
        mcps: clone(CAPABILITIES.mcps),
        templates: { ...PROMPT_TEMPLATES },
        expertCategories: [...EXPERT_CATEGORIES],
        avatarEmojis: [...EXPERT_AVATAR_EMOJIS],
        avatarColors: [...EXPERT_AVATAR_COLORS],
        expertSources: { ...EXPERT_SOURCES },
        builtinExperts: clone(BUILTIN_EXPERTS),
      },
      limits: {
        lostAfterMs: LOST_AFTER_MS,
        eventPageSize: EVENT_PAGE_SIZE,
        maxEventPageSize: MAX_EVENT_PAGE_SIZE,
      },
    };
  }

  getTaskDetail(id, { limit = EVENT_PAGE_SIZE, afterSeq = 0 } = {}) {
    const task = findTask(this.state, id);
    const all = this.state.events.filter((event) => event.taskId === id).sort((a, b) => a.seq - b.seq);
    const after = Number.isInteger(afterSeq) && afterSeq > 0 ? afterSeq : 0;
    const remaining = all.filter((event) => event.seq > after);
    const pageLimit = Math.min(MAX_EVENT_PAGE_SIZE, Math.max(1, Number.isInteger(limit) ? limit : EVENT_PAGE_SIZE));
    const page = remaining.slice(0, pageLimit);
    return {
      task: clone(task),
      events: clone(page),
      totalEvents: all.length,
      hasMore: remaining.length > pageLimit,
      nextAfterSeq: page.length > 0 ? page[page.length - 1].seq : after,
      agent: this.state.agents.find((agent) => agent.id === task.claimedBy) || null,
      agentEvents: clone(agentEventsOf(this.state, task.claimedBy)),
    };
  }

  getAgentDetail(id) {
    const agent = normalizeAgent(findAgent(this.state, id));
    const tasks = this.state.tasks.filter((task) => task.claimedBy === agent.id);
    const latest = [...agentEventsOf(this.state, agent.id)].reverse();
    return {
      agent: clone(agent),
      events: clone(latest.slice(0, 50)),
      totalEvents: latest.length,
      eventsHasMore: latest.length > 50,
      tasks: tasks.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        claimedAt: task.claimedAt,
        updatedAt: task.updatedAt,
      })),
      stats: {
        claimed: tasks.length,
        working: tasks.filter((task) => task.status === 'working').length,
        review: tasks.filter((task) => task.status === 'review').length,
        accepted: tasks.filter((task) => task.status === 'accepted').length,
      },
    };
  }

  _mutate(type, requestId, apply) {
    const rid = typeof requestId === 'string' && requestId.trim() ? requestId.trim() : undefined;
    if (rid) {
      const prior = this.state.requests?.[rid];
      if (prior) {
        if (prior.type !== type) {
          throw new HiveError('REQUEST_REUSED', '该请求标识已用于其他操作，请刷新后重试。');
        }
        return clone(prior.result);
      }
    }
    const draft = clone(this.state);
    const result = apply(draft);
    draft.revision = this.state.revision + 1;
    if (rid) {
      draft.requests = draft.requests || {};
      draft.requests[rid] = { type, at: this._time().toISOString(), result: clone(result) };
      const keys = Object.keys(draft.requests);
      if (keys.length > MAX_REQUEST_HISTORY) {
        for (const key of keys.slice(0, keys.length - MAX_REQUEST_HISTORY)) delete draft.requests[key];
      }
    }
    this._persist(draft);
    this.state = draft;
    return clone(result);
  }

  applyAction(type, payload = {}, requestId) {
    const args = isRecord(payload) ? payload : {};
    switch (type) {
      case 'task.create':
        return this._mutate(type, requestId, (draft) => this._createTask(draft, args));
      case 'task.claim':
        return this._mutate(type, requestId, (draft) => this._claimTask(draft, args));
      case 'task.append':
        return this._mutate(type, requestId, (draft) => this._appendRecord(draft, args));
      case 'task.submit':
        return this._mutate(type, requestId, (draft) => this._submitResult(draft, args));
      case 'task.accept':
        return this._mutate(type, requestId, (draft) => this._acceptTask(draft, args));
      case 'task.return':
        return this._mutate(type, requestId, (draft) => this._returnTask(draft, args));
      case 'task.release':
        return this._mutate(type, requestId, (draft) => this._releaseTask(draft, args));
      case 'task.heartbeat':
        return this._mutate(type, requestId, (draft) => this._heartbeat(draft, args));
      case 'task.linkSession':
        return this._mutate(type, requestId, (draft) => this._linkSession(draft, args));
      case 'task.unlinkSession':
        return this._mutate(type, requestId, (draft) => this._unlinkSession(draft, args));
      case 'agent.create':
        return this._mutate(type, requestId, (draft) => this._createAgent(draft, args));
      case 'agent.update':
        return this._mutate(type, requestId, (draft) => this._updateAgent(draft, args));
      case 'agent.pin':
        return this._mutate(type, requestId, (draft) => this._pinAgent(draft, args));
      case 'agent.summon':
        return this._mutate(type, requestId, (draft) => this._summonAgent(draft, args));
      case 'agent.delete':
        return this._mutate(type, requestId, (draft) => this._deleteAgent(draft, args));
      case 'demo.reset':
        return this._resetDemo(requestId);
      default:
        throw new HiveError('UNKNOWN_ACTION', '不支持的操作。');
    }
  }

  _createTask(draft, args) {
    const fields = {};
    const title = trimmed(args.title);
    const category = trimmed(args.category);
    const description = trimmed(args.description);
    const priority = args.priority === undefined || args.priority === null ? 'medium' : args.priority;
    if (!title) fields.title = '请输入任务名称。';
    else if (title.length > 60) fields.title = '任务名称不能超过 60 个字。';
    if (!category) fields.category = '请输入分类。';
    else if (category.length > 60) fields.category = '分类不能超过 60 个字。';
    if (!description) fields.description = '请填写任务说明与验收标准。';
    else if (description.length > 20000) fields.description = '任务说明不能超过 20000 个字。';
    if (!PRIORITIES.includes(priority)) fields.priority = '请选择有效的优先级。';
    if (Object.keys(fields).length > 0) {
      throw new HiveError('VALIDATION', '请检查表单内容。', { fields });
    }
    const seq = draft.nextTaskSeq;
    draft.nextTaskSeq += 1;
    const ts = this._time().toISOString();
    const task = {
      id: `H-${seq}`,
      seq,
      title,
      category,
      description,
      priority,
      status: 'pending',
      claimedBy: null,
      claimedAt: null,
      submittedAt: null,
      acceptedAt: null,
      acceptedBy: null,
      acceptedComment: null,
      acceptedSubmissionNo: null,
      createdAt: ts,
      updatedAt: ts,
      version: 1,
      round: 0,
      heartbeatAt: null,
      snapshot: null,
      submission: null,
      submissionCount: 0,
      sessionIds: [],
      eventCount: 0,
    };
    addEvent(draft, task, {
      ts,
      round: 0,
      kind: 'task.created',
      actor: { kind: 'admin', name: '管理员' },
      title: '管理员 · 登记',
      text: `${title}。${description}`,
    });
    draft.tasks.unshift(task);
    return { task: clone(task) };
  }

  _claimTask(draft, args) {
    const task = findTask(draft, args.id);
    const agent = findAgent(draft, args.agentId);
    checkVersion(task, args.expectedVersion);
    if (agent.deleted) {
      throw new HiveError('AGENT_UNAVAILABLE', '该 Agent 已删除，不能认领任务。');
    }
    if (task.status !== 'pending') {
      throw new HiveError('CONFLICT', `任务当前为「${STATUS_LABELS[task.status]}」，不能认领。`, { taskId: task.id });
    }
    const ts = this._time().toISOString();
    task.status = 'working';
    task.claimedBy = agent.id;
    task.claimedAt = ts;
    task.submittedAt = null;
    task.acceptedAt = null;
    task.acceptedBy = null;
    task.acceptedComment = null;
    task.acceptedSubmissionNo = null;
    task.submission = null;
    task.round = (task.round || 0) + 1;
    task.heartbeatAt = ts;
    task.snapshot = capabilitySnapshot(agent, ts);
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round: task.round,
      kind: 'task.claimed',
      actor: { kind: 'agent', id: agent.id, name: agent.name },
      title: `${agent.name} · 认领`,
      text: agent.prompt,
      meta: { agentVersion: agent.version },
    });
    return { task: clone(task), event: clone(event) };
  }

  _appendRecord(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    if (task.status !== 'working') {
      throw new HiveError('CONFLICT', `任务当前为「${STATUS_LABELS[task.status]}」，只有执行中的任务可以追加记录。`, { taskId: task.id });
    }
    if (!task.claimedBy || args.agentId !== task.claimedBy) {
      throw new HiveError('FORBIDDEN', '只有当前认领的 Agent 可以追加执行记录。', { taskId: task.id });
    }
    const text = requireText(args.text, 'text', '请填写执行记录。', 20000, '执行记录不能超过 20000 个字。');
    const ts = this._time().toISOString();
    const actor = actorAgent(task, draft);
    task.heartbeatAt = ts;
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round: task.round,
      kind: 'task.progress',
      actor: { kind: 'agent', id: actor.id, name: actor.name },
      title: `${actor.name} · 进度`,
      text,
    });
    return { task: clone(task), event: clone(event) };
  }

  _submitResult(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    if (task.status !== 'working') {
      throw new HiveError('CONFLICT', `任务当前为「${STATUS_LABELS[task.status]}」，不能重复提交。`, { taskId: task.id });
    }
    if (!task.claimedBy || args.agentId !== task.claimedBy) {
      throw new HiveError('FORBIDDEN', '只有当前认领的 Agent 可以提交成果。', { taskId: task.id });
    }
    const text = requireText(args.text, 'text', '请填写交付成果。', 20000, '交付成果不能超过 20000 个字。');
    const ts = this._time().toISOString();
    const actor = actorAgent(task, draft);
    task.submissionCount += 1;
    task.status = 'review';
    task.submittedAt = ts;
    task.submission = { text, ts, no: task.submissionCount };
    task.heartbeatAt = null;
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round: task.round,
      kind: 'task.submitted',
      actor: { kind: 'agent', id: actor.id, name: actor.name },
      title: `${actor.name} · 提交`,
      text,
      meta: { submissionNo: task.submissionCount },
    });
    return { task: clone(task), event: clone(event) };
  }

  _returnTask(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    if (task.status !== 'review') {
      throw new HiveError('CONFLICT', `任务当前为「${STATUS_LABELS[task.status]}」，只有待验收的任务可以退回。`, { taskId: task.id });
    }
    const reason = requireText(args.reason, 'reason', '请填写退回原因。', 5000, '退回原因不能超过 5000 个字。');
    const ts = this._time().toISOString();
    task.status = 'working';
    task.submittedAt = null;
    task.acceptedAt = null;
    task.submission = null;
    task.heartbeatAt = ts;
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round: task.round,
      kind: 'task.returned',
      actor: { kind: 'admin', name: '管理员' },
      title: '管理员 · 退回',
      text: reason,
    });
    return { task: clone(task), event: clone(event) };
  }

  _acceptTask(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    if (task.status !== 'review') {
      throw new HiveError('CONFLICT', `任务当前为「${STATUS_LABELS[task.status]}」，只有待验收的任务可以验收。`, { taskId: task.id });
    }
    const comment = requireText(args.comment, 'comment', '请填写验收意见。', 5000, '验收意见不能超过 5000 个字。');
    const ts = this._time().toISOString();
    task.status = 'accepted';
    task.acceptedAt = ts;
    task.acceptedBy = '管理员';
    task.acceptedComment = comment;
    task.acceptedSubmissionNo = task.submissionCount;
    task.heartbeatAt = null;
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round: task.round,
      kind: 'task.accepted',
      actor: { kind: 'admin', name: '管理员' },
      title: '管理员 · 验收通过',
      text: comment,
      meta: { submissionNo: task.submissionCount },
    });
    return { task: clone(task), event: clone(event) };
  }

  _releaseTask(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    if (task.status !== 'working') {
      throw new HiveError('CONFLICT', `任务当前为「${STATUS_LABELS[task.status]}」，只有执行中的任务可以释放。`, { taskId: task.id });
    }
    const reason = requireText(args.reason, 'reason', '请填写释放原因。', 5000, '释放原因不能超过 5000 个字。');
    const ts = this._time().toISOString();
    const previous = actorAgent(task, draft);
    const round = task.round;
    task.status = 'pending';
    task.claimedBy = null;
    task.claimedAt = null;
    task.submittedAt = null;
    task.acceptedAt = null;
    task.acceptedBy = null;
    task.acceptedComment = null;
    task.acceptedSubmissionNo = null;
    task.snapshot = null;
    task.submission = null;
    task.heartbeatAt = null;
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round,
      kind: 'task.released',
      actor: { kind: 'admin', name: '管理员' },
      title: '管理员 · 释放任务',
      text: `释放原因：${reason}`,
      meta: { releasedAgent: previous, round },
    });
    return { task: clone(task), event: clone(event) };
  }

  _heartbeat(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    if (task.status !== 'working') {
      throw new HiveError('CONFLICT', '只有执行中的任务可以刷新心跳。', { taskId: task.id });
    }
    if (!task.claimedBy || args.agentId !== task.claimedBy) {
      throw new HiveError('FORBIDDEN', '只有当前认领的 Agent 可以刷新心跳。', { taskId: task.id });
    }
    const ts = this._time().toISOString();
    task.heartbeatAt = ts;
    task.updatedAt = ts;
    return { task: clone(task) };
  }

  _linkSession(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    const sessionId = trimmed(args.sessionId);
    if (!sessionId) {
      throw new HiveError('VALIDATION', '缺少子智能体会话 ID。', {
        fields: { sessionId: '缺少子智能体会话 ID。' },
      });
    }
    if (!Array.isArray(task.sessionIds)) task.sessionIds = [];
    if (task.sessionIds.includes(sessionId)) return { task: clone(task) };
    if (task.sessionIds.length >= 8) {
      throw new HiveError('VALIDATION', '一个任务最多关联 8 个子智能体会话。');
    }
    const ts = this._time().toISOString();
    const title = trimmed(args.sessionTitle).slice(0, 200) || sessionId;
    task.sessionIds.push(sessionId);
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round: task.round,
      kind: 'task.session.linked',
      actor: { kind: 'admin', name: '管理员' },
      title: '管理员 · 关联子智能体会话',
      text: `会话：${title}\nID：${sessionId}`,
      meta: { sessionId },
    });
    return { task: clone(task), event: clone(event) };
  }

  _unlinkSession(draft, args) {
    const task = findTask(draft, args.id);
    checkVersion(task, args.expectedVersion);
    const sessionId = trimmed(args.sessionId);
    if (!sessionId) {
      throw new HiveError('VALIDATION', '缺少子智能体会话 ID。', {
        fields: { sessionId: '缺少子智能体会话 ID。' },
      });
    }
    if (!Array.isArray(task.sessionIds)) task.sessionIds = [];
    const index = task.sessionIds.indexOf(sessionId);
    if (index === -1) return { task: clone(task) };
    const ts = this._time().toISOString();
    const title = trimmed(args.sessionTitle).slice(0, 200) || sessionId;
    task.sessionIds.splice(index, 1);
    task.version += 1;
    task.updatedAt = ts;
    const event = addEvent(draft, task, {
      ts,
      round: task.round,
      kind: 'task.session.unlinked',
      actor: { kind: 'admin', name: '管理员' },
      title: '管理员 · 取消关联子智能体会话',
      text: `会话：${title}\nID：${sessionId}`,
      meta: { sessionId },
    });
    return { task: clone(task), event: clone(event) };
  }

  _createAgent(draft, args) {
    const cleaned = cleanAgentPayload(args);
    const duplicate = draft.agents.some(
      (agent) => !agent.deleted && agent.name.toLowerCase() === cleaned.name.toLowerCase(),
    );
    if (duplicate) {
      throw new HiveError('VALIDATION', '已有同名专家，请换一个名称。', {
        fields: { name: '当前有效成员中已存在该名称（忽略大小写）。' },
      });
    }
    const ts = this._time().toISOString();
    const template = typeof args.templateId === 'string' ? args.templateId : '';
    const fromTemplate = template ? BUILTIN_EXPERTS.find((expert) => expert.id === template) : null;
    const agent = normalizeAgent({
      id: `agt_${draft.nextAgentSeq}`,
      ...cleaned,
      source: args.source === 'builtin' && fromTemplate ? 'builtin' : 'custom',
      templateId: fromTemplate ? fromTemplate.id : null,
      pinned: false,
      usageCount: 0,
      lastUsedAt: null,
      version: 1,
      deleted: false,
      createdAt: ts,
      updatedAt: ts,
    });
    draft.nextAgentSeq += 1;
    draft.agents.push(agent);
    agentEvent(draft, {
      ts,
      kind: 'agent.created',
      title: `管理员 · 新增专家 ${agent.name}`,
      text: expertSummary(agent),
      meta: { agentId: agent.id, agentVersion: agent.version, source: agent.source, templateId: agent.templateId },
    });
    return { agent: clone(agent) };
  }

  _updateAgent(draft, args) {
    const agent = findAgent(draft, args.id);
    if (agent.deleted) throw new HiveError('NOT_FOUND', '专家不存在或已删除。');
    if (args.expectedVersion !== undefined && args.expectedVersion !== agent.version) {
      throw new HiveError('CONFLICT', '该专家已被修改，请刷新后重试。');
    }
    const cleaned = cleanAgentPayload(args);
    const duplicate = draft.agents.some(
      (candidate) => candidate.id !== agent.id && !candidate.deleted
        && candidate.name.toLowerCase() === cleaned.name.toLowerCase(),
    );
    if (duplicate) {
      throw new HiveError('VALIDATION', '已有同名专家，请换一个名称。', {
        fields: { name: '当前有效成员中已存在该名称（忽略大小写）。' },
      });
    }
    const ts = this._time().toISOString();
    Object.assign(agent, cleaned, {
      version: agent.version + 1,
      updatedAt: ts,
    });
    agentEvent(draft, {
      ts,
      kind: 'agent.updated',
      title: `管理员 · 更新专家 ${agent.name}`,
      text: expertSummary(agent),
      meta: { agentId: agent.id, agentVersion: agent.version },
    });
    return { agent: clone(agent) };
  }

  _pinAgent(draft, args) {
    const agent = findAgent(draft, args.id);
    if (agent.deleted) throw new HiveError('NOT_FOUND', '专家不存在或已删除。');
    if (args.expectedVersion !== undefined && args.expectedVersion !== agent.version) {
      throw new HiveError('CONFLICT', '该专家已被修改，请刷新后重试。');
    }
    agent.pinned = args.pinned === undefined ? !agent.pinned : Boolean(args.pinned);
    agent.updatedAt = this._time().toISOString();
    return { agent: clone(agent) };
  }

  /** 「召唤」一位专家：写入使用记录并返回任务登记需要的默认信息。 */
  _summonAgent(draft, args) {
    const agent = findAgent(draft, args.id);
    if (agent.deleted) throw new HiveError('NOT_FOUND', '专家不存在或已删除。');
    const ts = this._time().toISOString();
    agent.usageCount = (agent.usageCount || 0) + 1;
    agent.lastUsedAt = ts;
    agentEvent(draft, {
      ts,
      kind: 'agent.summoned',
      title: `管理员 · 召唤专家 ${agent.name}`,
      text: `${agent.name} · ${agent.role}
使用次数：${agent.usageCount}`,
      meta: { agentId: agent.id, usageCount: agent.usageCount },
    });
    return {
      agent: clone(agent),
      taskDefaults: {
        agentId: agent.id,
        category: agent.category || '通用',
        title: agent.role || agent.name,
        description: agent.description || agent.prompt,
      },
    };
  }

  _deleteAgent(draft, args) {
    const agent = findAgent(draft, args.id);
    if (agent.deleted) throw new HiveError('NOT_FOUND', 'Agent 不存在或已删除。');
    if (args.expectedVersion !== undefined && args.expectedVersion !== agent.version) {
      throw new HiveError('CONFLICT', '该 Agent 已被修改，请刷新后重试。');
    }
    const activeTasks = draft.tasks.filter(
      (task) => task.claimedBy === agent.id && (task.status === 'working' || task.status === 'review'),
    );
    if (activeTasks.length > 0) {
      throw new HiveError('AGENT_BUSY', `仍有 ${activeTasks.length} 项未验收任务，暂不能删除。`, {
        taskIds: activeTasks.map((task) => task.id),
      });
    }
    const ts = this._time().toISOString();
    agent.deleted = true;
    agent.deletedAt = ts;
    agent.updatedAt = ts;
    agent.version += 1;
    agentEvent(draft, {
      ts,
      kind: 'agent.deleted',
      title: `管理员 · 删除专家 ${agent.name}`,
      text: `${agent.name} · ${agent.role}\n历史认领记录已保留。`,
      meta: { agentId: agent.id },
    });
    return { agent: clone(agent) };
  }

  _resetDemo(requestId) {
    const rid = typeof requestId === 'string' && requestId.trim() ? requestId.trim() : undefined;
    if (rid) {
      const prior = this.state.requests?.[rid];
      if (prior) {
        if (prior.type !== 'demo.reset') {
          throw new HiveError('REQUEST_REUSED', '该请求标识已用于其他操作，请刷新后重试。');
        }
        return clone(prior.result);
      }
    }
    const next = createDemoState(this._time());
    next.revision = this.state.revision + 1;
    if (rid) next.requests[rid] = { type: 'demo.reset', at: this._time().toISOString(), result: { ok: true } };
    this._persist(next);
    this.state = next;
    return { ok: true };
  }
}
