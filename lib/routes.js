import { EVENT_PAGE_SIZE, HiveError } from './store.js';
import {
  listSubagentSessions,
  readSubagentTranscript,
  requireSubagentSession,
} from './session-bridge.js';

export const HIVE_BASE_PATH = '/__dsh-hive';
const SNAPSHOT_PATH = `${HIVE_BASE_PATH}/snapshot`;
const TASK_PATH = `${HIVE_BASE_PATH}/task`;
const SUBAGENTS_PATH = `${HIVE_BASE_PATH}/subagents`;
const AGENT_DETAIL_PATH = `${HIVE_BASE_PATH}/agent`;
const SESSION_PATH = `${HIVE_BASE_PATH}/session`;
const ACTION_PATH = `${HIVE_BASE_PATH}/action`;
const ACTION_BODY_LIMIT = 256 * 1024;

const ERROR_STATUS = Object.freeze({
  VALIDATION: 400,
  UNKNOWN_ACTION: 400,
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  CONFLICT: 409,
  AGENT_UNAVAILABLE: 409,
  AGENT_BUSY: 409,
  REQUEST_REUSED: 409,
  SESSION_UNAVAILABLE: 503,
  STORE_WRITE: 500,
  INTERNAL: 500,
});

function responseJson(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function sendJson(response, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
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

/**
 * Register the same-origin routes used by the Hive panel:
 *   GET  /__dsh-hive/snapshot  - task board + agent roster
 *   GET  /__dsh-hive/task      - one task with a page of its audit events
 *   GET  /__dsh-hive/agent     - one expert with usage stats and audit events
 *   GET  /__dsh-hive/subagents - real DSH subagent sessions for a task
 *   GET  /__dsh-hive/session   - display-only transcript of one subagent session
 *   POST /__dsh-hive/action    - task/agent lifecycle mutations
 *
 * Every route requires a live DSH Peer (`auth: 'required'`); the action route
 * additionally rejects cross-site writes (see trustedWrite).
 */
export function registerHiveRoutes(webCtx, store) {
  const webServer = typeof webCtx.get === 'function' ? webCtx.get('webServer') : webCtx.webServer;
  if (!webServer || typeof webServer.register !== 'function') {
    webCtx.logger?.warn?.('dsh-hive: no web server is composed; the Hive panel has no data routes.');
    return () => {};
  }
  const logger = webCtx.logger;
  const disposers = [];
  const getSessionQuery = () => (typeof webCtx.get === 'function' ? webCtx.get('sessionQuery') : webCtx.sessionQuery);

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
        if (body.type === 'task.linkSession') {
          await requireSubagentSession(getSessionQuery(), args.sessionId);
        }
        const value = store.applyAction(body.type, args, requestId);
        sendJson(response, 200, { ok: true, value });
      } catch (error) {
        const info = errorInfo(error, logger);
        if (!response.headersSent && !response.writableEnded) {
          sendJson(response, info.status, info.body);
        }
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
        const value = await listSubagentSessions(getSessionQuery(), task);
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
        const value = await readSubagentTranscript(getSessionQuery(), id);
        return responseJson(200, { ok: true, value });
      } catch (error) {
        const info = errorInfo(error, logger);
        return responseJson(info.status, info.body);
      }
    },
  };

  disposers.push(webServer.register(snapshotRoute));
  disposers.push(webServer.register(taskRoute));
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
