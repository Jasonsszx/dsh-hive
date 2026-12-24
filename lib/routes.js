import { EVENT_PAGE_SIZE, HiveError } from './store.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  listSubagentSessions,
  readSubagentTranscript,
  requireSubagentSession,
} from './session-bridge.js';
import { buildKnowledgeChunks, parseDocument } from './doc-parse.js';
import { readMonitor } from './monitor.js';
import { createSkillCatalog } from './skills.js';

export const HIVE_BASE_PATH = '/__dsh-hive';
const SNAPSHOT_PATH = `${HIVE_BASE_PATH}/snapshot`;
const TASK_PATH = `${HIVE_BASE_PATH}/task`;
const SUBAGENTS_PATH = `${HIVE_BASE_PATH}/subagents`;
const AGENT_DETAIL_PATH = `${HIVE_BASE_PATH}/agent`;
const SESSION_PATH = `${HIVE_BASE_PATH}/session`;
const ACTION_PATH = `${HIVE_BASE_PATH}/action`;
const ACTION_BODY_LIMIT = 256 * 1024;
const UPLOAD_BODY_LIMIT = 20 * 1024 * 1024;

const ERROR_STATUS = Object.freeze({
  VALIDATION: 400,
  UNKNOWN_ACTION: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CONFLICT: 409,
  AGENT_UNAVAILABLE: 409,
  AGENT_BUSY: 409,
  REQUEST_REUSED: 409,
  SESSION_UNAVAILABLE: 409,
  STORE_WRITE: 500,
  INTERNAL: 500,
});

// The board is shared. Only scoped session endpoints may expose link details,
// including for legacy events and cached action responses.
function boardProjection(key, value) {
  if (key === 'sessionIds') return undefined;
  if (value?.kind === 'task.session.linked' || value?.kind === 'task.session.unlinked') {
    return { ...value, text: '会话信息仅在对应工作区显示。', meta: {} };
  }
  return value;
}

function responseJson(status, body) {
  return new Response(JSON.stringify(body, boardProjection), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function sendJson(response, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body, boardProjection);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
    ...extraHeaders,
  });
  response.end(payload);
}

function header(request, name) {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
}

/**
 * A browser can only attach this custom header with a CORS preflight. The
 * route is same-origin and never grants CORS, so a cross-site page cannot make
 * this request even though its cookies might otherwise accompany it.
 */
function trustedWrite(request) {
  const site = header(request, 'sec-fetch-site');
  if (site !== undefined && !['same-origin', 'none'].includes(site.trim().toLowerCase())) {
    return false;
  }
  return header(request, 'x-dsh-hive-request') === '1';
}

class BodyTooLarge extends Error {}

/** Read the raw request body as binary (for multipart uploads). */
function readBodyBinary(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) tooLarge = true;
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('end', () => {
      if (tooLarge) reject(new BodyTooLarge('request body too large'));
      else resolve(Buffer.concat(chunks));
    });
    request.on('error', () => reject(new Error('request body failed')));
  });
}

function readBody(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) tooLarge = true;
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('end', () => {
      if (tooLarge) reject(new BodyTooLarge('request body too large'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', () => reject(new Error('request body failed')));
  });
}

function errorInfo(error, logger) {
  if (error instanceof HiveError) {
    const status = ERROR_STATUS[error.code] || 400;
    const body = { ok: false, code: error.code, error: error.message };
    if (error.fields) body.fields = error.fields;
    if (error.taskIds) body.taskIds = error.taskIds;
    return { status, body };
  }
  logger?.warn?.('dsh-hive: request failed: %s', error instanceof Error ? error.stack || error.message : String(error));
  return { status: 500, body: { ok: false, code: 'INTERNAL', error: '操作失败，请稍后重试。' } };
}

function clampLimit(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return EVENT_PAGE_SIZE;
  return Math.min(200, Math.max(1, parsed));
}

function parseAfterSeq(value) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

function resolvePython() {
  const candidates = [];
  if (process.env.DSH_PYTHON) candidates.push(process.env.DSH_PYTHON);
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  const runtimeRoot = path.join(home, 'dsh-runtimes', 'dsh-next-primary-runtime', 'dependencies', 'python');
  candidates.push(path.join(runtimeRoot, 'python.exe'));
  candidates.push(path.join(runtimeRoot, 'bin', 'python'));
  candidates.push(path.join(runtimeRoot, 'bin', 'python3'));
  candidates.push('python3');
  candidates.push('python');
  for (const candidate of candidates) {
    if (candidate === 'python' || candidate === 'python3') return candidate;
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function parseMultipart(raw, contentType) {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) throw new Error('缺少 multipart boundary。');
  const boundary = `--${(match[1] || match[2]).trim()}`;
  const bBuf = Buffer.from(boundary);
  const rawBuf = Buffer.from(raw, 'binary');
  let offset = 0;
  while (offset < rawBuf.length) {
    const head = rawBuf.indexOf(bBuf, offset);
    if (head < 0) break;
    const headerStart = head + bBuf.length;
    const headerEnd = rawBuf.indexOf(Buffer.from('\r\n\r\n'), headerStart);
    if (headerEnd < 0) break;
    const headerText = rawBuf.slice(headerStart, headerEnd).toString('utf8');
    const next = rawBuf.indexOf(bBuf, headerEnd + 4);
    if (next < 0) break;
    const bodyEnd = next;
    if (headerText.includes('Content-Disposition') && headerText.includes('filename=')) {
      const nameMatch = headerText.match(/filename="([^"]*)"/i) || headerText.match(/filename=([^;\r\n]+)/i);
      const fileName = nameMatch ? nameMatch[1].trim() : 'upload';
      let body = rawBuf.slice(headerEnd + 4, bodyEnd);
      if (body.length >= 2 && body[body.length - 2] === 13 && body[body.length - 1] === 10) body = body.slice(0, body.length - 2);
      return { fileName, buffer: body };
    }
    offset = next;
  }
  throw new Error('未找到上传文件字段。');
}


/**
 * Register the same-origin routes used by the Hive panel:
 *   GET  /__dsh-hive/snapshot  - task board + agent roster
 *   GET  /__dsh-hive/skills    - discovered summaries or one skill's instructions
 *   GET  /__dsh-hive/task      - one task with a page of its audit events
 *   GET  /__dsh-hive/agent     - one expert with usage stats and audit events
 *   GET  /__dsh-hive/subagents - real DSH subagent sessions for a task
 *   GET  /__dsh-hive/session   - display-only transcript of one subagent session
 *   GET  /__dsh-hive/monitor   - workspace-scoped runtime summaries only
 *   POST /__dsh-hive/action    - task/agent lifecycle mutations
 *
 * Every route requires a live DSH Peer (`auth: 'required'`); the action route
 * additionally rejects cross-site writes (see trustedWrite).
 */
export function registerHiveRoutes(webCtx, store, skillOptions) {
  const webServer = typeof webCtx.get === 'function' ? webCtx.get('webServer') : webCtx.webServer;
  if (!webServer || typeof webServer.register !== 'function') {
    webCtx.logger?.warn?.('dsh-hive: no web server is composed; the Hive panel has no data routes.');
    return () => {};
  }
  const logger = webCtx.logger;
  const disposers = [];
  const getSessionQuery = () => (typeof webCtx.get === 'function' ? webCtx.get('sessionQuery') : webCtx.sessionQuery);
  const getService = (name) => (typeof webCtx.get === 'function' ? webCtx.get(name) : webCtx[name]);
  const catalog = createSkillCatalog(getService, skillOptions);

  function skillView(sessionId) {
    if (!sessionId) return { preset: 'swarm' };
    const agent = rootAgent(sessionId);
    const presets = getService('agentPresets');
    return {
      cwd: agent.session.header.cwd,
      preset: presets?.presetForSession?.(agent.session) || agent.session.header.agentPreset,
    };
  }

  const skillsRoute = {
    kind: 'exact', path: `${HIVE_BASE_PATH}/skills`, auth: 'required',
    async resource(request) {
      if (request.method !== 'GET') return responseJson(405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: '仅支持 GET。' });
      try {
        const params = new URL(request.url).searchParams;
        const value = await catalog({ ...skillView(params.get('rootSessionId')), id: params.get('id'), refresh: params.get('refresh') === '1' });
        return responseJson(200, { ok: true, value });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  function rootAgent(id) {
    if (typeof id !== 'string' || !id.trim()) throw new HiveError('VALIDATION', '请先选择一个主会话。');
    const agent = getService('agents')?.get?.(id);
    const header = agent?.session?.header;
    if (header?.id !== id || header.origin === 'subagent' || header.origin === 'side' || header.delegationDepth > 0) {
      throw new HiveError('SESSION_UNAVAILABLE', '目标不是可用的主会话，请重新选择。');
    }
    return agent;
  }

  function workspaceOf(id) {
    const cwd = rootAgent(id).session.header.cwd;
    if (!cwd) throw new HiveError('SESSION_UNAVAILABLE', '无法确定主会话工作目录。');
    return cwd;
  }

  function prepareSwarm({ sessionId, prompt }, requestId) {
    const agent = rootAgent(sessionId);
    const agentTeams = getService('agentTeams');
    const sessions = getService('sessions');
    const controller = getService('sessionController');
    if (typeof agentTeams?.setEnabled !== 'function' || typeof controller?.prompt !== 'function') {
      throw new HiveError('SESSION_UNAVAILABLE', '当前会话不支持蜂群派发。');
    }
    return async () => {
      await agentTeams.setEnabled(agent, true);
      try {
        await sessions?.flush?.(agent.session);
      } catch {
        // Persistence is best-effort here; the mode event is already appended.
      }
      const result = await controller.prompt({
        requestId: `hive-swarm-${requestId.trim()}`,
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text: prompt }],
      }, AbortSignal.timeout(30000));
      if (result?.accepted !== true) throw new Error('Prompt not acknowledged');
    };
  }

  const snapshotRoute = {
    kind: 'exact',
    path: SNAPSHOT_PATH,
    auth: 'required',
    async resource() {
      try {
        return responseJson(200, { ok: true, value: store.snapshot() });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  const taskRoute = {
    kind: 'exact',
    path: TASK_PATH,
    auth: 'required',
    async resource(request) {
      try {
        const url = new URL(request.url);
        const id = url.searchParams.get('id') || '';
        if (!id) {
          return responseJson(400, { ok: false, code: 'VALIDATION', error: '缺少任务编号。' });
        }
        const detail = store.getTaskDetail(id, {
          limit: clampLimit(url.searchParams.get('limit')),
          afterSeq: parseAfterSeq(url.searchParams.get('afterSeq')),
        });
        return responseJson(200, { ok: true, value: detail });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  const actionRoute = {
    kind: 'exact',
    path: ACTION_PATH,
    auth: 'required',
    async handler(request, response) {
      try {
        if (request.method !== 'POST') {
          sendJson(response, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: '仅支持 POST。' }, { allow: 'POST' });
          return;
        }
        if (!trustedWrite(request)) {
          sendJson(response, 403, { ok: false, code: 'FORBIDDEN', error: '已拒绝跨站写入请求。' });
          return;
        }
        const mediaType = (header(request, 'content-type') || '').split(';')[0].trim().toLowerCase();
        if (mediaType !== 'application/json') {
          sendJson(response, 415, { ok: false, code: 'INVALID_CONTENT_TYPE', error: '请求体必须为 JSON。' });
          return;
        }
        let raw;
        try {
          raw = await readBody(request, ACTION_BODY_LIMIT);
        } catch (error) {
          if (error instanceof BodyTooLarge) {
            sendJson(response, 413, { ok: false, code: 'PAYLOAD_TOO_LARGE', error: '请求体过大。' });
          } else {
            sendJson(response, 400, { ok: false, code: 'BAD_REQUEST', error: '无法读取请求体。' });
          }
          return;
        }
        let body;
        try {
          body = JSON.parse(raw || '{}');
        } catch {
          sendJson(response, 400, { ok: false, code: 'BAD_JSON', error: '请求体不是合法的 JSON。' });
          return;
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body) || typeof body.type !== 'string') {
          sendJson(response, 400, { ok: false, code: 'VALIDATION', error: '缺少操作类型。' });
          return;
        }
        const args = body.payload !== null && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? body.payload
          : {};
        const requestId = typeof body.requestId === 'string' && body.requestId.length <= 200
          ? body.requestId
          : undefined;
        if (body.type === 'task.linkSession' || body.type === 'task.unlinkSession') {
          await requireSubagentSession(getSessionQuery(), args.sessionId, workspaceOf(args.rootSessionId));
        }
        const selected = body.type === 'task.claim' ? store.state.agents.find((a) => a.id === args.agentId)?.skills
          : ['agent.create', 'agent.update'].includes(body.type) ? args.skills : null;
        const discovered = Array.isArray(selected) && selected.some((id) => typeof id === 'string' && /^(local|dsh):/.test(id))
          ? (await catalog({ ...skillView(body.rootSessionId), refresh: true })).skills : [];
        const value = body.type === 'flow.confirm'
          ? await store.dispatchFlow(args, requestId, () => prepareSwarm(args, requestId))
          : store.applyAction(body.type, args, requestId, discovered);
        sendJson(response, 200, { ok: true, value });
      } catch (error) {
        const info = errorInfo(error, logger);
        if (!response.headersSent && !response.writableEnded) {
          sendJson(response, info.status, info.body);
        }
      }
    },
  };

  const knowledgeUploadRoute = {
    kind: 'exact',
    path: `${HIVE_BASE_PATH}/upload`,
    auth: 'required',
    async handler(request, response) {
      try {
        if (request.method !== 'POST') {
          sendJson(response, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: '仅支持 POST。' }, { allow: 'POST' });
          return;
        }
        if (!trustedWrite(request)) {
          sendJson(response, 403, { ok: false, code: 'FORBIDDEN', error: '已拒绝跨站写入请求。' });
          return;
        }
        const mediaType = (header(request, 'content-type') || '').toLowerCase();
        if (!mediaType.startsWith('multipart/form-data')) {
          sendJson(response, 415, { ok: false, code: 'INVALID_CONTENT_TYPE', error: '请求体必须为 multipart/form-data。' });
          return;
        }
        const raw = await readBodyBinary(request, UPLOAD_BODY_LIMIT);
        const { fileName, buffer } = parseMultipart(raw, mediaType);
        const text = await parseDocument({ buffer, fileName }, resolvePython);
        const chunks = buildKnowledgeChunks(text.text);
        sendJson(response, 200, {
          ok: true,
          value: {
            fileName,
            text: text.text,
            chars: text.chars,
            chunks: chunks.length,
            chunkPreview: chunks.slice(0, 3),
          },
        });
      } catch (error) {
        if (error instanceof BodyTooLarge) {
          sendJson(response, 413, { ok: false, code: 'PAYLOAD_TOO_LARGE', error: '文件过大（上限 20MB）。' });
          return;
        }
        const message = error instanceof Error ? error.message : String(error);
        const info = error instanceof HiveError ? errorInfo(error, logger) : { status: 400, body: { ok: false, code: 'VALIDATION', error: message } };
        if (!response.headersSent && !response.writableEnded) sendJson(response, info.status, info.body);
      }
    },
  };

  const agentDetailRoute = {
    kind: 'exact',
    path: AGENT_DETAIL_PATH,
    auth: 'required',
    async resource(request) {
      try {
        const url = new URL(request.url);
        const id = url.searchParams.get('id') || '';
        if (!id) {
          return responseJson(400, { ok: false, code: 'VALIDATION', error: '缺少专家 ID。' });
        }
        return responseJson(200, { ok: true, value: store.getAgentDetail(id) });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  const subagentsRoute = {
    kind: 'exact',
    path: SUBAGENTS_PATH,
    auth: 'required',
    async resource(request) {
      try {
        const url = new URL(request.url);
        const taskId = url.searchParams.get('taskId') || '';
        if (!taskId) {
          return responseJson(400, { ok: false, code: 'VALIDATION', error: '缺少任务编号。' });
        }
        const task = store.getTaskDetail(taskId, { limit: 1 }).task;
        const value = await listSubagentSessions(getSessionQuery(), task, workspaceOf(url.searchParams.get('rootSessionId')));
        return responseJson(200, { ok: true, value });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  const sessionRoute = {
    kind: 'exact',
    path: SESSION_PATH,
    auth: 'required',
    async resource(request) {
      try {
        const url = new URL(request.url);
        const id = url.searchParams.get('id') || '';
        if (!id) {
          return responseJson(400, { ok: false, code: 'VALIDATION', error: '缺少子智能体会话 ID。' });
        }
        const value = await readSubagentTranscript(getSessionQuery(), id, workspaceOf(url.searchParams.get('rootSessionId')));
        return responseJson(200, { ok: true, value });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  const monitorRoute = {
    kind: 'exact',
    path: `${HIVE_BASE_PATH}/monitor`,
    auth: 'required',
    async resource(request) {
      if (request.method !== 'GET') {
        return responseJson(405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: '仅支持 GET。' });
      }
      try {
        const cwd = workspaceOf(new URL(request.url).searchParams.get('rootSessionId'));
        const value = await readMonitor(getSessionQuery(), cwd, store.snapshot().tasks);
        return responseJson(200, { ok: true, value });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  disposers.push(webServer.register(monitorRoute));
  disposers.push(webServer.register(snapshotRoute));
  disposers.push(webServer.register(skillsRoute));
  disposers.push(webServer.register(taskRoute));
  disposers.push(webServer.register(knowledgeUploadRoute));
  disposers.push(webServer.register(agentDetailRoute));
  disposers.push(webServer.register(subagentsRoute));
  disposers.push(webServer.register(sessionRoute));
  disposers.push(webServer.register(actionRoute));

  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        // A disposed route is already gone; continue releasing the others.
      }
    }
  };
}
