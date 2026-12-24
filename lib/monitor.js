import { workspaceKey } from './session-bridge.js';
import { HiveError } from './store.js';

const SESSION_LIMIT = 12;
const EVENT_LIMIT = 60;
const tools = new Map(Object.entries({
  read: '读取文件', write: '写入文件', edit: '编辑文件', apply_patch: '应用补丁',
  grep: '搜索内容', glob: '查找文件', pwsh: '运行命令', bash: '运行命令',
  web_search: '搜索网页', web_fetch: '读取网页', subagent: '派发子任务',
  team_task_update: '更新共享任务', send_message: '发送协作消息',
}));

function countTokens(usage) {
  const valid = (n) => Number.isSafeInteger(n) && n >= 0;
  if (valid(usage?.totalTokens)) return usage.totalTokens;
  if (valid(usage?.inputTokens) && valid(usage?.outputTokens)) return usage.inputTokens + usage.outputTokens;
  return null;
}

// No model-generated labels, titles, raw tool names, content or exception text.
function summarize(record, snapshot, tasks) {
  const { id, createdAt } = record.header;
  const events = [];
  let status = 'unknown';
  let action = '暂无执行记录';
  let updatedAt = Number.isFinite(createdAt) ? createdAt : 0;
  let tokens = null;
  let startedAt = null;
  let elapsedMs = null;
  const log = snapshot.events;
  const offset = snapshot.inheritedEventCount ?? 0;
  if (!Array.isArray(log) || !Number.isSafeInteger(offset) || offset < 0 || offset > log.length) return null;
  for (let i = offset; i < log.length; i++) {
    const event = log[i];
    if (!Number.isFinite(event?.time)) continue;
    const { type, time, data } = event;
    updatedAt = Math.max(updatedAt, time);
    let kind = 'turn';
    if (type === 'assistant/message' || type === 'assistant/attempt') {
      const count = countTokens(data?.usage);
      if (count !== null) tokens = (tokens ?? 0) + count;
      continue;
    }
    if (type === 'turn/start') {
      startedAt = time;
      elapsedMs = null;
      status = record.live ? 'running' : 'unknown';
      action = '轮次开始';
    } else if (type === 'turn/end') {
      if (startedAt !== null) elapsedMs = Math.max(0, time - startedAt);
      startedAt = null;
      switch (data?.reason?.kind) {
        case 'completed': status = 'idle'; action = '本轮已完成'; break;
        case 'error': case 'max-tokens': status = 'failed'; action = '本轮执行失败'; kind = 'error'; break;
        case 'aborted': case 'interrupted': status = 'stopped'; action = '本轮已停止'; break;
        case 'blocked': status = 'unknown'; action = '本轮受阻'; break;
        default: status = 'unknown'; action = '轮次结束';
      }
    } else if (type === 'tool/call') {
      kind = 'tool';
      action = tools.get(data?.name) ?? '调用工具';
    } else if (type === 'tool/result') {
      const failed = data?.error || data?.message?.isError;
      kind = failed ? 'error' : 'tool';
      action = failed ? '工具调用失败' : '工具调用完成';
    } else continue;
    events.push({ sessionId: id, time, kind, text: action });
  }
  if (startedAt !== null) {
    if (record.live) elapsedMs = Math.max(0, Date.now() - startedAt);
    else action = '未确认轮次结束';
  }
  const taskIds = tasks.filter((task) => Array.isArray(task.sessionIds) && task.sessionIds.includes(id)).map((task) => task.id);
  const agent = { id, name: `子智能体 · ${id.slice(-8)}`, status, action, taskIds, tokens, elapsedMs, updatedAt };
  return { agent, events: events.slice(-EVENT_LIMIT) };
}

export async function readMonitor(query, cwd, tasks) {
  const scope = workspaceKey(cwd);
  if (!scope) throw new HiveError('VALIDATION', '无法确定当前工作区。');
  let records;
  try {
    records = await query.listSessions(AbortSignal.timeout(10000));
    if (!Array.isArray(records) || typeof query.readSession !== 'function') throw new Error();
  } catch {
    throw new HiveError('SESSION_UNAVAILABLE', '暂时无法读取蜂群运行状态。');
  }
  const inScope = (header) => header?.origin === 'subagent' && workspaceKey(header.cwd) === scope;
  const candidates = records.filter((r) => inScope(r?.header) && typeof r.header.id === 'string' && r.header.id)
    .sort((a, b) => Number(!!b.live) - Number(!!a.live) || b.header.createdAt - a.header.createdAt);
  const results = await Promise.all(candidates.slice(0, SESSION_LIMIT).map(async (record) => {
    let snapshot;
    try {
      snapshot = await query.readSession(record.header.id);
    } catch {
      return null;
    }
    const header = snapshot?.session ?? snapshot?.header;
    if (!inScope(header) || header.id !== record.header.id) return null;
    return summarize(record, snapshot, tasks);
  }));
  const valid = results.filter(Boolean);
  return {
    agents: valid.map((r) => r.agent),
    events: valid.flatMap((r) => r.events).sort((a, b) => b.time - a.time).slice(0, EVENT_LIMIT),
    total: candidates.length,
  };
}
