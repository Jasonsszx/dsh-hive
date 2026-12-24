import { HiveError } from './store.js';
import path from 'node:path';

const MAX_SESSION_ITEMS = 12;
const MAX_TRANSCRIPT_ENTRIES = 80;

function clip(value, limit) {
  const text = typeof value === 'string' ? value : '';
  return text.length > limit ? `${text.slice(0, limit)}…（已截断）` : text;
}

function textFromBlocks(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim();
}

function descriptorLabel(events) {
  const descriptor = events.find((event) => event.type === 'subagent/descriptor');
  const label = descriptor?.data?.label;
  return typeof label === 'string' ? label : '';
}

function firstUserText(events) {
  for (const event of events) {
    if (event.type !== 'user/message') continue;
    let text = textFromBlocks(event.data?.content);
    if (!text || text.trimStart().startsWith('<system-reminder>')) continue;
    text = text.replace(/^Agent lead sent a message:\s*/, '');
    if (text) return text;
  }
  return '';
}

/**
 * Turn one raw DSH Session log into a small, display-only conversation. We
 * deliberately do not include reasoning blocks or the system/developer prompt.
 * Tool calls and their result text are paired by toolCallId and clipped.
 */
export function transcriptFromSnapshot(snapshot, titleSnapshot) {
  const header = snapshot?.session || snapshot?.header || {};
  const events = [...(snapshot?.events || [])].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  const label = descriptorLabel(events);
  const title = (titleSnapshot && typeof titleSnapshot.title === 'string' && titleSnapshot.title)
    || label
    || `子智能体会话 ${String(header.id || '').slice(0, 8)}`;
  const entries = [];
  const calls = new Map();

  for (const event of events) {
    if (event.type === 'user/message') {
      let text = textFromBlocks(event.data?.content);
      if (text.trimStart().startsWith('<system-reminder>')) continue;
      text = text.replace(/^Agent lead sent a message:\s*/, '');
      if (text) {
        entries.push({
          seq: event.seq,
          time: event.time,
          role: 'user',
          text: clip(text, 6000),
        });
      }
    } else if (event.type === 'assistant/message') {
      const blocks = event.data?.message?.content || [];
      const text = blocks
        .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
        .map((block) => block.text)
        .join('\n')
        .trim();
      if (text) {
        entries.push({
          seq: event.seq,
          time: event.time,
          role: 'assistant',
          text: clip(text, 6000),
        });
      }
    } else if (event.type === 'tool/call') {
      const entry = {
        seq: event.seq,
        time: event.time,
        role: 'tool',
        name: event.data?.name || '工具',
        arguments: clip(event.data?.arguments || '', 1600),
        result: '',
        isError: false,
      };
      entries.push(entry);
      if (event.data?.callId) calls.set(event.data.callId, entry);
    } else if (event.type === 'tool/result') {
      const entry = calls.get(event.data?.message?.toolCallId);
      if (entry) {
        entry.result = clip(textFromBlocks(event.data?.message?.content), 1600);
        entry.isError = Boolean(event.data?.message?.isError || event.data?.error);
      }
    }
  }

  let shown = entries;
  if (entries.length > MAX_TRANSCRIPT_ENTRIES) {
    shown = entries.slice(-MAX_TRANSCRIPT_ENTRIES);
    const firstUser = entries.find((entry) => entry.role === 'user');
    if (firstUser && !shown.includes(firstUser)) shown = [firstUser, ...shown.slice(1)];
  }

  return {
    id: header.id,
    title,
    label,
    createdAt: header.createdAt ?? null,
    parentSession: header.parentSession || null,
    cwd: header.cwd || '',
    delegationDepth: header.delegationDepth ?? null,
    agentPreset: header.agentPreset || null,
    messages: shown,
    totalEntries: entries.length,
    shownEntries: shown.length,
    truncated: shown.length < entries.length,
  };
}

async function titleFor(sessionQuery, id) {
  if (typeof sessionQuery.readTitle !== 'function') return undefined;
  try {
    return await sessionQuery.readTitle(id);
  } catch {
    return undefined;
  }
}

// Compare whole absolute directories, never prefixes or client-provided paths.
export function workspaceKey(cwd) {
  if (typeof cwd !== 'string' || !cwd) return null;
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(cwd)) return path.win32.resolve(cwd).toLowerCase();
  return path.posix.isAbsolute(cwd) ? path.posix.resolve(cwd) : null;
}

export async function listSubagentSessions(sessionQuery, task, cwd) {
  if (!sessionQuery || typeof sessionQuery.listSessions !== 'function') {
    return {
      available: false,
      items: [],
      message: '当前 DSH profile 没有可用的会话查询服务（sessionQuery）。',
    };
  }

  const scope = workspaceKey(cwd);
  if (!scope) throw new HiveError('VALIDATION', '无法确定当前工作区。');
  let records;
  try {
    const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(10000) : undefined;
    records = await sessionQuery.listSessions(timeout);
  } catch (error) {
    return {
      available: false,
      items: [],
      message: `读取子智能体会话列表失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const linkedIds = new Set(Array.isArray(task?.sessionIds) ? task.sessionIds : []);
  const all = (Array.isArray(records) ? records : [])
    .filter((record) => record?.header?.origin === 'subagent' && workspaceKey(record.header.cwd) === scope)
    .sort((a, b) => (b.header.createdAt || 0) - (a.header.createdAt || 0));

  const picked = [];
  for (const record of all) {
    if (picked.length < MAX_SESSION_ITEMS || linkedIds.has(record.header.id)) picked.push(record);
  }

  const taskId = String(task?.id || '').toLowerCase();
  const taskTitle = String(task?.title || '').trim().toLowerCase();
  const items = [];

  for (const record of picked) {
    const id = record.header.id;
    let snapshot = null;
    try {
      snapshot = await scopedSnapshot(sessionQuery, id, cwd);
    } catch {
      continue;
    }
    const events = Array.isArray(snapshot?.events) ? snapshot.events : [];
    const label = descriptorLabel(events);
    const titleSnap = await titleFor(sessionQuery, id);
    const title = (titleSnap && typeof titleSnap.title === 'string' && titleSnap.title)
      || label
      || `子智能体会话 ${String(id).slice(0, 8)}`;
    const userText = firstUserText(events);
    const haystack = `${userText} ${title} ${label}`.toLowerCase();
    const matched = Boolean(
      snapshot
      && ((taskId && haystack.includes(taskId)) || (taskTitle && haystack.includes(taskTitle))),
    );
    items.push({
      id,
      title,
      label,
      summary: clip(userText.replace(/\s+/g, ' ').trim(), 150),
      createdAt: record.header.createdAt ?? null,
      parentSession: record.header.parentSession || null,
      cwd: record.header.cwd || '',
      delegationDepth: record.header.delegationDepth ?? null,
      live: Boolean(record.live),
      persisted: Boolean(record.persisted),
      matched,
      linked: linkedIds.has(id),
      readable: Boolean(snapshot),
    });
  }

  items.sort((a, b) => {
    if (a.linked !== b.linked) return a.linked ? -1 : 1;
    if (a.matched !== b.matched) return a.matched ? -1 : 1;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });

  return { available: true, items, totalSubagentSessions: all.length };
}

/**
 * Validate that an id names a real DSH subagent session before attaching it to
 * a Hive task. This prevents linking around the transcript access rule.
 */
async function scopedSnapshot(sessionQuery, sessionId, cwd) {
  if (!sessionQuery || typeof sessionQuery.readSession !== 'function') {
    throw new HiveError('SESSION_UNAVAILABLE', '当前 DSH profile 没有可用的会话查询服务。');
  }
  const id = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!id) {
    throw new HiveError('VALIDATION', '缺少子智能体会话 ID。', { fields: { sessionId: '缺少子智能体会话 ID。' } });
  }
  const scope = workspaceKey(cwd);
  if (!scope) throw new HiveError('VALIDATION', '无法确定当前工作区。');
  let snapshot;
  try {
    snapshot = await sessionQuery.readSession(id);
  } catch {
    throw new HiveError('NOT_FOUND', '子智能体会话不存在或无法读取。');
  }
  const header = snapshot?.session || snapshot?.header || {};
  if (header.id !== id || workspaceKey(header.cwd) !== scope) {
    throw new HiveError('NOT_FOUND', '子智能体会话不存在或无法读取。');
  }
  if (header.origin !== 'subagent') {
    throw new HiveError('VALIDATION', '只能关联子智能体会话。', { fields: { sessionId: '只能关联子智能体会话。' } });
  }
  return snapshot;
}

export async function requireSubagentSession(sessionQuery, sessionId, cwd) {
  const snapshot = await scopedSnapshot(sessionQuery, sessionId, cwd);
  return snapshot.session || snapshot.header;
}

export async function readSubagentTranscript(sessionQuery, sessionId, cwd) {
  const snapshot = await scopedSnapshot(sessionQuery, sessionId, cwd);
  const header = snapshot.session || snapshot.header;
  const titleSnap = await titleFor(sessionQuery, header.id);
  return transcriptFromSnapshot(snapshot, titleSnap);
}
