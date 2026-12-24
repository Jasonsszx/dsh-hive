import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { HiveError, parseSkillMd } from './store.js';

const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 24);
const MAX_BYTES = 1024 * 1024;
const ignored = new Set(['.git', 'node_modules', '.venv', '__pycache__', 'dist', 'vendor']);

// Only the Host chooses roots. Never accept a directory or instruction path from HTTP.
export function skillRoots({ home = os.homedir(), env = process.env, cwd, extra = [] } = {}) {
  const roots = new Map();
  function add(label, dir, plugins = false, project = false) {
    if (dir && path.isAbsolute(dir)) roots.set(path.normalize(dir), { label, plugins, project });
  }
  const homes = {
    DSH: env.DSH_HOME || path.join(home, '.dsh'),
    Agents: env.DSH_AGENTS_HOME || path.join(home, '.agents'),
    Codex: env.CODEX_HOME || path.join(home, '.codex'),
    Claude: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    WorkBuddy: path.join(home, '.workbuddy'), CodeBuddy: path.join(home, '.codebuddy'),
    'CC Switch': path.join(home, '.cc-switch'), Cursor: path.join(home, '.cursor'),
    GitHub: path.join(home, '.github'), Copilot: path.join(home, '.copilot'),
    Gemini: path.join(home, '.gemini'), Antigravity: path.join(home, '.gemini', 'antigravity'),
    OpenClaw: path.join(home, '.openclaw'), OpenCode: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode'),
    Trae: path.join(home, '.trae'), Kiro: path.join(home, '.kiro'), Windsurf: path.join(home, '.codeium', 'windsurf'),
  };
  for (const [label, dir] of Object.entries(homes)) add(label, path.join(dir, 'skills'));
  add('OpenClaw', path.join(homes.OpenClaw, 'workspace', 'skills'));
  for (const label of ['Codex', 'Claude', 'WorkBuddy', 'CodeBuddy']) {
    add(`${label} 插件`, path.join(homes[label], 'plugins', 'cache'), true);
  }
  if (Array.isArray(extra)) for (const dir of extra) if (typeof dir === 'string') add('自定义', dir);
  if (cwd && path.isAbsolute(cwd)) {
    for (const sub of ['skills', '.dsh/skills', '.agents/skills', '.claude/skills', '.codex/skills', '.github/skills', '.cursor/skills', '.workbuddy/skills']) {
      add('工作区', path.join(cwd, sub), false, true);
    }
  }
  return [...roots].map(([dir, options]) => ({ dir, ...options }));
}

function within(root, file) {
  const rel = path.relative(root, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

async function readInstruction(file, root) {
  const real = await fs.realpath(file);
  if (!within(root, real) || path.extname(real).toLowerCase() !== '.md') throw new Error('Outside skill root');
  const info = await fs.stat(real);
  if (!info.isFile() || info.size > MAX_BYTES) throw new Error('Invalid skill file');
  return fs.readFile(real, 'utf8');
}

// Bounded, asynchronous breadth-first walk. Include nested .system and plugin bundles,
// not marketplace checkouts or arbitrary Markdown from plugin documentation.
export async function scanSkills(roots) {
  const files = [];
  const warnings = new Set();
  const queue = [];
  const warn = (label) => warnings.add(`${label}：部分目录或技能无法读取。`);
  for (const root of roots) {
    try {
      const real = await fs.realpath(root.dir);
      if (root.project && path.relative(root.dir, real)) { warn(root.label); continue; }
      queue.push({ ...root, root: real, dir: real, depth: 0 });
    } catch (error) {
      if (error.code !== 'ENOENT') warn(root.label);
    }
  }
  const seen = new Set();
  async function visit(item) {
    const { dir, root, depth, label, plugins } = item;
    try {
      const real = await fs.realpath(dir);
      if (!within(root, real)) { warn(label); return; }
      if (seen.has(real)) return;
      seen.add(real);
      const entries = await fs.readdir(real, { withFileTypes: true });
      for (const entry of entries) {
        const file = path.join(real, entry.name);
        if (entry.isDirectory() || (entry.isSymbolicLink() && !entry.name.endsWith('.md'))) {
          if (ignored.has(entry.name)) continue;
          if (depth < 24 && queue.length < 20000) queue.push({ ...item, dir: file, depth: depth + 1 });
          else warnings.add('部分目录超出扫描范围（24 层或 2 万个目录）。');
        } else if (/^SKILL\.md$/i.test(entry.name) || (!plugins && !depth && /\.md$/i.test(entry.name))) {
          files.push({ file, label, root, flat: !/^SKILL\.md$/i.test(entry.name) });
        }
      }
    } catch { warn(label); }
  }
  for (let i = 0; i < queue.length;) {
    const batch = queue.slice(i, i + 16);
    i += batch.length;
    await Promise.all(batch.map(visit));
  }
  files.sort((a, b) => a.file.localeCompare(b.file, 'en', { numeric: true }));
  const skills = [];
  async function parse({ file, root, label, flat }) {
    try {
      const raw = await readInstruction(file, root);
      const parsed = parseSkillMd(raw);
      if (!raw.trim() || (flat && !(parsed.name && parsed.description))) return;
      const name = parsed.name || path.basename(path.dirname(file));
      const description = parsed.description || parsed.body.split('\n')[0].replace(/^#+\s*/, '');
      return {
        id: `local:${digest(file)}`, name: name.slice(0, 160), description: description.slice(0, 2000),
        when: parsed.when.slice(0, 1000), source: label, path: file, modelInvocable: parsed.modelInvocable,
        root, hash: digest(`${name}\0${raw.replace(/\r\n/g, '\n')}`),
      };
    } catch { warn(label); }
  }
  for (let i = 0; i < files.length; i += 16) {
    skills.push(...(await Promise.all(files.slice(i, i + 16).map(parse))).filter(Boolean));
  }
  return { skills, warnings: [...warnings] };
}

function mergeSkills(registered, local) {
  const skills = [];
  const byPath = new Map();
  const byContent = new Map();
  const key = (file) => process.platform === 'win32' ? path.normalize(file).toLowerCase() : path.normalize(file);
  for (const item of registered) {
    const entry = {
      id: `dsh:${item.name}${item.source?.startsWith('project-') && item.path ? ':' + digest(item.path) : ''}`,
      name: item.name, description: item.description, when: item.whenToUse || '',
      source: `DSH · ${item.source || item.provider}`, path: item.path,
      modelInvocable: item.invocation?.modelInvocable !== false, registered: true,
    };
    if (entry.path) byPath.set(key(entry.path), entry);
    skills.push(entry);
  }
  // Merge byte-identical copies, but never silently substitute a different same-name skill.
  const ordered = local.slice().sort((a, b) => Number(byPath.has(key(b.path))) - Number(byPath.has(key(a.path))));
  for (const { root, hash, ...item } of ordered) {
    const existing = byPath.get(key(item.path)) || byContent.get(hash);
    if (existing) {
      existing.sources = [...new Set([...(existing.sources || [existing.source]), item.source])];
      byContent.set(hash, existing);
    } else {
      skills.push(item);
      byContent.set(hash, item);
    }
  }
  const names = new Set();
  const duplicates = new Set();
  for (const item of skills) {
    if (names.has(item.name)) duplicates.add(item.name);
    names.add(item.name);
  }
  for (const item of skills) {
    if (!duplicates.has(item.name) || !item.path) continue;
    const parts = item.path.split(/[\\/]/);
    const index = parts.lastIndexOf('cache');
    item.variant = index >= 0 ? parts.slice(index + 1, index + 4).join('/') : parts.slice(-3, -1).join('/');
  }
  return skills.sort((a, b) => Number(!!b.registered) - Number(!!a.registered) || a.name.localeCompare(b.name, 'zh'));
}

export function createSkillCatalog(getService, { extra = [], home, env } = {}) {
  // Keep at most one workspace's file summaries; never cache instruction bodies or scope leases.
  let cache;
  return async function catalog({ cwd, preset, refresh, id } = {}) {
    if (refresh || !cache || cache.cwd !== cwd || Date.now() >= cache.expires) {
      cache = { cwd, expires: Date.now() + 30000, result: scanSkills(skillRoots({ cwd, extra, home, env })) };
    }
    const local = await cache.result;
    const warnings = [...local.warnings];
    const service = getService('skills');
    let lease;
    let registered = [];
    const options = { cwd, signal: AbortSignal.timeout(5000) };
    try {
      try {
        const presets = getService('agentPresets');
        if (presets?.acquireScope) {
          lease = await presets.acquireScope(preset);
          options.scope = lease.key;
        }
        if (service?.snapshot) {
          const result = await service.snapshot(options);
          registered = result.skills;
          if (!result.complete) warnings.push('DSH 技能目录尚未完整加载，请刷新。');
        } else if (service?.list) registered = await service.list(options);
        else warnings.push('DSH 技能服务不可用，仅显示本地文件和手动导入项。');
      } catch { warnings.push('DSH 技能读取失败，请刷新重试。'); }
      const skills = mergeSkills(registered, local.skills);
      if (!id) return { skills, warnings };
      const item = skills.find((entry) => entry.id === id);
      if (!item) throw new HiveError('NOT_FOUND', '未找到此技能，请刷新目录。');
      try {
        if (item.registered) {
          const definition = await service.get(item.name, options);
          if (definition && definition.path === item.path) return { content: definition.content };
        } else {
          const file = local.skills.find((entry) => entry.id === id);
          return { content: await readInstruction(file.path, file.root) };
        }
      } catch { /* Do not expose filesystem or provider errors to the client. */ }
      throw new HiveError('NOT_FOUND', '技能已变化或无法读取，请刷新目录。');
    } finally {
      await lease?.[Symbol.asyncDispose]();
    }
  };
}
