window.__ModuleLoader__.load({
  id: '@local/dsh-hive',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useRef, useMemo, useCallback } = React;
    const Fragment = React.Fragment;

    const STATUSES = ['pending', 'working', 'review', 'accepted'];
    const STATUS_LABEL = { pending: '待认领', working: '执行中', review: '待验收', accepted: '已验收' };
    const STATUS_COLOR = ['#8a9591', '#5476c8', '#c28c35', '#238763'];
    const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' };
    const PRIORITY_COLOR = { high: '#d0664f', medium: '#b59453', low: '#81938b' };
    const PAGE_TITLES = ['共享任务板', 'Agent 中心', '认领清单'];
    const SNAPSHOT_URL = '/__dsh-hive/snapshot';
    const TASK_URL = '/__dsh-hive/task';
    const AGENT_URL = '/__dsh-hive/agent';
    const SUBAGENTS_URL = '/__dsh-hive/subagents';
    const SESSION_URL = '/__dsh-hive/session';
    const ACTION_URL = '/__dsh-hive/action';

    function uid() {
      try {
        if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
          return globalThis.crypto.randomUUID();
        }
      } catch {
        // Fall through to a simple local identifier.
      }
      return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }

    const dateFormats = new Map();
    function dateFormatFor(timeZone) {
      const key = timeZone || '';
      if (!dateFormats.has(key)) {
        try {
          dateFormats.set(
            key,
            new Intl.DateTimeFormat('sv-SE', {
              timeZone: timeZone || undefined,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            }),
          );
        } catch {
          dateFormats.set(key, null);
        }
      }
      return dateFormats.get(key);
    }

    function formatFull(iso, timeZone) {
      if (!iso) return '—';
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return '—';
      const formatter = dateFormatFor(timeZone);
      try {
        if (formatter) return formatter.format(date);
        return date.toLocaleString('sv-SE', { hour12: false });
      } catch {
        return date.toLocaleString('sv-SE', { hour12: false });
      }
    }

    function formatClock(iso, timeZone) {
      const full = formatFull(iso, timeZone);
      const match = full.match(/\d{2}:\d{2}/);
      return match ? match[0] : '—';
    }

    function nowClock(dateValue) {
      try {
        return new Date(dateValue).toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });
      } catch {
        return '';
      }
    }

    function isLost(task, snapshot) {
      if (!task || task.status !== 'working' || !task.heartbeatAt) return false;
      const heartbeat = Date.parse(task.heartbeatAt);
      const current = Date.parse(snapshot.now);
      if (!Number.isFinite(heartbeat) || !Number.isFinite(current)) return false;
      return current - heartbeat > (snapshot.limits?.lostAfterMs || 300000);
    }

    function snapshotText(snapshot) {
      if (!snapshot) return '';
      const join = (items) => (items && items.length ? items.map((item) => item.name).join('、') : '无');
      return [
        `${snapshot.name} · ${snapshot.role} · v${snapshot.version}`,
        `系统提示词：${snapshot.prompt || ''}`,
        `可用 Skills：${join(snapshot.skills)}`,
        `可用 Tools：${join(snapshot.tools)}`,
        `可用 MCPs：${join(snapshot.mcps)}`,
      ].join('\n');
    }

    function capabilitySummary(agent, group, catalogs) {
      const catalog = catalogs?.[group] || [];
      const chosen = (agent?.[group] || []).map((id) => catalog.find((entry) => entry.id === id)).filter(Boolean);
      if (chosen.length === 0) return '无';
      return chosen.map((entry) => `${entry.name} v${entry.version}：${entry.description}`).join('\n');
    }

    // ---------------------------------------------------------------- icons

    function HiveMark({ size = 28 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 36 36', 'aria-hidden': 'true', focusable: 'false', className: 'hive-mark' },
        h('path', {
          d: 'M18 3.7 30.1 10.7v14L18 31.7 5.9 24.7v-14z',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: '2.1',
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M18 10.6 24.2 14.2v7.2L18 25l-6.2-3.6v-7.2z',
          fill: 'currentColor',
          opacity: '0.92',
        }),
        h('circle', { cx: '18', cy: '17.5', r: '2.7', fill: 'var(--dsw-alias-bg-base, #ffffff)' }),
        h('circle', { cx: '29.4', cy: '8.2', r: '2.2', fill: 'var(--hive-amber, #e3a24d)' }),
      );
    }

    function HivePanelIcon({ size = 20 }) {
      return h(HiveMark, { size });
    }

    function PlusIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'M8 2.5v11M2.5 8h11', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round' }),
      );
    }

    function SearchIcon({ size = 15 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 18 18', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { cx: '7.7', cy: '7.7', r: '5.2', fill: 'none', stroke: 'currentColor', strokeWidth: '1.6' }),
        h('path', { d: 'm11.7 11.7 4 4', stroke: 'currentColor', strokeWidth: '1.6', strokeLinecap: 'round' }),
      );
    }

    function CloseIcon() {
      return h(
        'svg',
        { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('path', { d: 'm3.2 3.2 9.6 9.6M12.8 3.2 3.2 12.8', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round' }),
      );
    }

    function BoardIcon() {
      return h(
        'svg',
        { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('rect', { x: 1.3, y: 2.2, width: 3.4, height: 11.6, rx: 0.9, fill: 'currentColor' }),
        h('rect', { x: 6.3, y: 2.2, width: 3.4, height: 7.8, rx: 0.9, fill: 'currentColor' }),
        h('rect', { x: 11.3, y: 2.2, width: 3.4, height: 9.8, rx: 0.9, fill: 'currentColor' }),
      );
    }

    function ListIcon() {
      return h(
        'svg',
        { width: 15, height: 15, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
        h('path', {
          d: 'M1.5 3.2h13M1.5 8h13M1.5 12.8h13',
          stroke: 'currentColor',
          strokeWidth: '1.6',
          strokeLinecap: 'round',
        }),
      );
    }

    function StatusIcon({ index }) {
      const color = STATUS_COLOR[index];
      const common = {
        fill: 'none',
        stroke: color,
        strokeWidth: '1.9',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      };
      if (index === 3) {
        return h(
          'svg',
          { width: 17, height: 17, viewBox: '0 0 20 20', 'aria-hidden': 'true', focusable: 'false' },
          h('circle', { cx: 10, cy: 10, r: 7.8, ...common }),
          h('path', { d: 'm5.9 10.4 2.8 2.8 5.3-6', ...common }),
        );
      }
      if (index === 2) {
        return h(
          'svg',
          { width: 17, height: 17, viewBox: '0 0 20 20', 'aria-hidden': 'true', focusable: 'false' },
          h('circle', { cx: 10, cy: 10, r: 7.8, ...common }),
          h('path', { d: 'M10 5v5.2l3.1 1.9', ...common }),
        );
      }
      if (index === 1) {
        return h(
          'svg',
          { width: 17, height: 17, viewBox: '0 0 20 20', 'aria-hidden': 'true', focusable: 'false' },
          h('circle', { cx: 10, cy: 10, r: 7.8, ...common }),
          h('path', { d: 'M10 4.8a5.2 5.2 0 0 1 0 10.4Z', fill: color, stroke: 'none' }),
        );
      }
      return h(
        'svg',
        { width: 17, height: 17, viewBox: '0 0 20 20', 'aria-hidden': 'true', focusable: 'false' },
        h('circle', { cx: 10, cy: 10, r: 7.8, ...common, strokeDasharray: '3 2' }),
      );
    }

    function PriorityBadge({ priority }) {
      const rank = priority === 'high' ? 3 : priority === 'medium' ? 2 : 1;
      return h(
        'span',
        { className: 'hive-priority', title: `优先级：${PRIORITY_LABEL[priority] || priority}` },
        h(
          'svg',
          { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': 'true', focusable: 'false' },
          [0, 1, 2].map((bar) =>
            h('rect', {
              key: bar,
              x: bar * 4.5,
              y: 9 - 3 * bar,
              width: 3,
              height: 4 + 3 * bar,
              rx: 0.7,
              fill: bar < rank ? PRIORITY_COLOR[priority] : 'var(--hive-track, #dce2df)',
            }),
          ),
        ),
        h('span', null, PRIORITY_LABEL[priority] || priority),
      );
    }

    function Wave() {
      const paths = Array.from({ length: 26 }, (_, index) => {
        const d = `M0 ${121 + index * 2.1} C140 ${146 - index * 3.4}, 185 ${-80 + index * 5.6}, 310 ${68 + index * 2.4} S460 ${192 - index * 5.2}, 590 ${-18 + index * 2.8}`;
        return h('path', { key: index, d, stroke: 'url(#hiveMintWave)', strokeWidth: 0.9, fill: 'none' });
      });
      return h(
        'svg',
        {
          className: 'hive-wave',
          viewBox: '0 0 560 160',
          preserveAspectRatio: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h(
          'defs',
          null,
          h(
            'linearGradient',
            { id: 'hiveMintWave', x1: '0', y1: '0', x2: '1', y2: '0' },
            h('stop', { offset: '0', stopColor: '#b8f5bd', stopOpacity: '0' }),
            h('stop', { offset: '.49', stopColor: '#b8f5bd', stopOpacity: '.66' }),
            h('stop', { offset: '1', stopColor: '#72d6b5', stopOpacity: '.18' }),
          ),
        ),
        paths,
      );
    }

    // --------------------------------------------------------------- dialog

    function Dialog({ title, subtitle, onClose, children, footer, wide, bodyId }) {
      const ref = useRef(null);
      useEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        if (typeof el.showModal === 'function') {
          if (!el.open) el.showModal();
        } else if (!el.hasAttribute('open')) {
          el.setAttribute('open', '');
        }
        return () => {
          try {
            if (el.open) el.close();
          } catch {
            // The element may already be disconnected.
          }
        };
      }, []);

      return h(
        'dialog',
        {
          ref,
          className: `hive-dialog${wide ? ' hive-dialog--wide' : ''}`,
          'aria-labelledby': 'hive-dialog-title',
          onCancel: (event) => {
            event.preventDefault();
            onClose();
          },
          onClick: (event) => {
            if (event.target === ref.current) onClose();
          },
        },
        h(
          'header',
          { className: 'hive-dialogHead' },
          h(
            'div',
            { className: 'hive-dialogHeading' },
            h('h2', { id: 'hive-dialog-title', className: 'hive-dialogTitle' }, title),
            subtitle ? h('p', { className: 'hive-dialogSub' }, subtitle) : null,
          ),
          h(
            'button',
            { type: 'button', className: 'hive-btn hive-btn--ghost hive-btn--sm', onClick: onClose, 'aria-label': '关闭' },
            h(CloseIcon),
          ),
        ),
        h('div', { className: 'hive-dialogBody', id: bodyId || undefined }, children),
        footer ? h('footer', { className: 'hive-dialogFoot' }, footer) : null,
      );
    }

    function FieldLabel({ htmlFor, children, optional }) {
      return h(
        'label',
        { className: 'hive-fieldLabel', htmlFor },
        h('span', null, children),
        optional ? h('span', { className: 'hive-fieldOptional' }, '可选') : null,
      );
    }

    function FieldError({ id, message }) {
      if (!message) return null;
      return h('div', { className: 'hive-fieldError', id, role: 'alert' }, message);
    }

    const TASK_FIELD_IDS = {
      title: 'hive-task-title',
      category: 'hive-task-category',
      description: 'hive-task-description',
      priority: 'hive-task-priority',
    };
    function focusFieldForError(fields, map) {
      const key = map && Object.keys(fields || {}).find((name) => map[name]);
      if (!key) return;
      setTimeout(() => {
        const element = document.getElementById(map[key]);
        if (element && typeof element.focus === 'function') element.focus();
      }, 0);
    }

    function FormError({ message, children }) {
      if (!message) return null;
      return h('div', { className: 'hive-formError', role: 'alert' }, h('span', null, message), children || null);
    }

    function ActionError({ message }) {
      if (!message) return null;
      return h('div', { className: 'hive-actionError', role: 'alert' }, message);
    }

    // ----------------------------------------------------------- create task

    function TaskCreateDialog({ snapshot, call, onClose, onCreated, notify, defaults, forAgent }) {
      const [form, setForm] = useState(() => ({
        title: (defaults && defaults.title) || '',
        category: (defaults && defaults.category) || '',
        description: (defaults && defaults.description) || '',
        priority: 'medium',
      }));
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [fieldErrors, setFieldErrors] = useState({});
      const requestId = useRef(null);

      const update = (key, value) => {
        setForm((previous) => ({ ...previous, [key]: value }));
        setFieldErrors((previous) => {
          if (!previous[key]) return previous;
          const next = { ...previous };
          delete next[key];
          return next;
        });
      };

      async function submit(event) {
        event.preventDefault();
        if (busy) return;
        const fields = {};
        const title = form.title.trim();
        const category = form.category.trim();
        const description = form.description.trim();
        if (!title) fields.title = '请输入任务名称。';
        else if (title.length > 60) fields.title = '任务名称不能超过 60 个字。';
        if (!category) fields.category = '请输入分类。';
        else if (category.length > 60) fields.category = '分类不能超过 60 个字。';
        if (!description) fields.description = '请填写任务说明与验收标准。';
        if (Object.keys(fields).length > 0) {
          setFieldErrors(fields);
          setError('请检查标出的字段后再保存。');
          focusFieldForError(fields, TASK_FIELD_IDS);
          return;
        }
        if (!requestId.current) requestId.current = uid();
        setBusy(true);
        setError('');
        const result = await call(
          'task.create',
          { title, category, description, priority: form.priority },
          requestId.current,
        );
        setBusy(false);
        if (!result.ok) {
          setError(result.error || '保存失败，请重试。');
          if (result.fields) {
            setFieldErrors(result.fields);
            focusFieldForError(result.fields, TASK_FIELD_IDS);
          }
          return;
        }
        const task = result.value.task;
        if (forAgent && defaults && defaults.agentId) {
          const claimed = await call('task.claim', {
            id: task.id,
            agentId: defaults.agentId,
            expectedVersion: task.version,
          });
          if (!claimed.ok) {
            notify(`已登记 ${task.id}「${task.title}」，但认领失败：${claimed.error || '请稍后在任务详情中重试。'}`);
          } else {
            notify(`${forAgent} 已认领 ${task.id}「${task.title}」`);
          }
        } else {
          notify(`已登记 ${task.id}「${task.title}」`);
        }
        onCreated(task);
      }

      const footer = h(
        Fragment,
        null,
        h('span', { className: 'hive-footHint' }, '保存后进入「待认领」列。'),
        h('span', { className: 'hive-spacer' }),
        h('button', { type: 'button', className: 'hive-btn', onClick: onClose, disabled: busy }, '取消'),
        h(
          'button',
          { type: 'submit', form: 'hive-task-form', className: 'hive-btn hive-btn--primary', disabled: busy },
          busy ? '保存中…' : '保存',
        ),
      );

      return h(
        Dialog,
        { title: forAgent ? `登记任务 · ${forAgent}` : '登记任务', subtitle: forAgent ? '填写任务后由该 Agent 认领执行' : undefined, onClose, footer },
        h(
          'form',
          { id: 'hive-task-form', className: 'hive-form', onSubmit: submit, noValidate: true },
          h(FormError, { message: error }),
          h(
            'div',
            { className: 'hive-formGrid' },
            h(
              'div',
              { className: 'hive-field' },
              h(FieldLabel, { htmlFor: 'hive-task-title' }, '任务名称'),
              h('input', {
                id: 'hive-task-title',
                className: 'hive-input',
                value: form.title,
                maxLength: 60,
                autoFocus: true,
                placeholder: '例如：分析本周留存变化',
                'aria-invalid': fieldErrors.title ? 'true' : undefined,
                'aria-describedby': fieldErrors.title ? 'hive-task-title-error' : undefined,
                onChange: (event) => update('title', event.target.value),
              }),
              h(FieldError, { id: 'hive-task-title-error', message: fieldErrors.title }),
            ),
            h(
              'div',
              { className: 'hive-field' },
              h(FieldLabel, { htmlFor: 'hive-task-category' }, '分类'),
              h('input', {
                id: 'hive-task-category',
                className: 'hive-input',
                value: form.category,
                maxLength: 60,
                placeholder: '例如：数据分析',
                'aria-invalid': fieldErrors.category ? 'true' : undefined,
                'aria-describedby': fieldErrors.category ? 'hive-task-category-error' : undefined,
                onChange: (event) => update('category', event.target.value),
              }),
              h(FieldError, { id: 'hive-task-category-error', message: fieldErrors.category }),
            ),
          ),
          h(
            'div',
            { className: 'hive-field' },
            h(FieldLabel, { htmlFor: 'hive-task-description' }, '任务说明与验收标准'),
            h('textarea', {
              id: 'hive-task-description',
              className: 'hive-textarea',
              rows: 4,
              value: form.description,
              placeholder: '说明要交付什么，以及如何判定完成。',
              'aria-invalid': fieldErrors.description ? 'true' : undefined,
              'aria-describedby': fieldErrors.description ? 'hive-task-description-error' : undefined,
              onChange: (event) => update('description', event.target.value),
            }),
            h(FieldError, { id: 'hive-task-description-error', message: fieldErrors.description }),
          ),
          h(
            'div',
            { className: 'hive-field hive-field--narrow' },
            h(FieldLabel, { htmlFor: 'hive-task-priority' }, '优先级'),
            h(
              'select',
              {
                id: 'hive-task-priority',
                className: 'hive-select',
                value: form.priority,
                'aria-invalid': fieldErrors.priority ? 'true' : undefined,
                'aria-describedby': fieldErrors.priority ? 'hive-task-priority-error' : undefined,
                onChange: (event) => update('priority', event.target.value),
              },
              h('option', { value: 'high' }, '高'),
              h('option', { value: 'medium' }, '中'),
              h('option', { value: 'low' }, '低'),
            ),
            h(FieldError, { id: 'hive-task-priority-error', message: fieldErrors.priority }),
          ),
        ),
      );
    }

﻿    // ------------------------------------------------------------ expert editor

    function initialsOf(name) {
      const text = String(name || '').trim();
      if (!text) return 'A';
      return text.slice(0, 2).toUpperCase();
    }

    /** 统一头像：有 emoji 显示 emoji，否则显示名称首字母。 */
    function Avatar({ emoji, color = '#1b614b', size = 46, small = false, name = '' }) {
      const glyph = emoji && String(emoji).trim() ? String(emoji).trim() : initialsOf(name);
      return h(
        'span',
        {
          className: small ? 'hive-avatar hive-avatar--sm' : 'hive-avatar',
          style: {
            width: `${size}px`,
            height: `${size}px`,
            borderRadius: `${Math.round(size * 0.3)}px`,
            background: `color-mix(in srgb, ${color} 16%, var(--hive-surface))`,
            borderColor: `color-mix(in srgb, ${color} 34%, var(--hive-line))`,
            fontSize: `${Math.round(size * (glyph.length > 1 ? 0.34 : 0.5))}px`,
            lineHeight: `${size}px`,
            color,
          },
          'aria-hidden': 'true',
        },
        glyph,
      );
    }

    const EXPERT_FORM_EMPTY = {
      name: '',
      role: '',
      category: '通用',
      description: '',
      identity: '',
      domain: '',
      methodology: '',
      whenToUse: '',
      canDo: '',
      knowledge: '',
      knowledgeItems: '',
      prompt: '',
      tags: '',
      emoji: '📊',
      color: '#1b614b',
      skills: [],
      tools: [],
      mcps: [],
    };

    const EXPERT_FIELD_IDS = {
      name: 'hive-agent-name',
      role: 'hive-agent-role',
      description: 'hive-agent-description',
      identity: 'hive-agent-identity',
      domain: 'hive-agent-domain',
      methodology: 'hive-agent-methodology',
      whenToUse: 'hive-agent-when',
      canDo: 'hive-agent-cando',
      knowledge: 'hive-agent-knowledge',
      prompt: 'hive-agent-prompt',
      tags: 'hive-agent-tags',
    };

    function splitTags(text) {
      return String(text || '')
        .split(/[,，、\s]+/)
        .map((t) => t.trim().replace(/^#/, ''))
        .filter(Boolean);
    }

    function splitKnowledge(text) {
      return String(text || '')
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter(Boolean);
    }

    function ExpertEditDialog({ snapshot, agentId, initial, call, onClose, notify, openClaims }) {
      const storedRef = useRef(null);
      if (storedRef.current === null && agentId) {
        storedRef.current = snapshot.agents.find((agent) => agent.id === agentId) || undefined;
      }
      const stored = storedRef.current;
      const seed = stored || initial || null;
      const catalogs = snapshot.catalogs || {};
      const templates = catalogs.templates || {};

      const [form, setForm] = useState(() => {
        if (!seed) return { ...EXPERT_FORM_EMPTY };
        return {
          name: seed.name || '',
          role: seed.role || '',
          category: seed.category || '通用',
          description: seed.description || '',
          identity: seed.identity || '',
          domain: seed.domain || '',
          methodology: seed.methodology || '',
          whenToUse: seed.whenToUse || '',
          canDo: seed.canDo || '',
          knowledge: seed.knowledge || '',
          knowledgeItems: Array.isArray(seed.knowledgeItems) ? seed.knowledgeItems.join('\n') : '',
          prompt: seed.prompt || '',
          tags: Array.isArray(seed.tags) ? seed.tags.join('、') : '',
          emoji: seed.avatarEmoji || '📊',
          color: seed.avatarColor || '#1b614b',
          skills: [...(seed.skills || [])],
          tools: [...(seed.tools || [])],
          mcps: [...(seed.mcps || [])],
        };
      });
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [fieldErrors, setFieldErrors] = useState({});
      const [errorTaskIds, setErrorTaskIds] = useState(null);
      const [confirmDelete, setConfirmDelete] = useState(false);
      const [section, setSection] = useState('basic');
      const versionRef = useRef(stored ? stored.version : null);
      const requestIdRef = useRef(null);
      const deleteRequestIdRef = useRef(null);
      const preset = Object.keys(templates).find((key) => templates[key] === form.prompt) || '';
      const active = Boolean(stored && !stored.deleted);

      function clearField(name) {
        setFieldErrors((previous) => {
          if (!previous[name]) return previous;
          const next = { ...previous };
          delete next[name];
          return next;
        });
      }

      function update(key, value) {
        setForm((previous) => ({ ...previous, [key]: value }));
        clearField(key);
      }

      function toggleCapability(group, id) {
        setForm((previous) => {
          const current = previous[group];
          const next = current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
          return { ...previous, [group]: next };
        });
        clearField(group);
      }

      async function submit(event) {
        event.preventDefault();
        if (busy) return;
        const fields = {};
        const name = form.name.trim();
        const role = form.role.trim();
        const prompt = form.prompt.trim();
        if (!name) fields.name = '请输入 Agent 名称。';
        else if (name.length > 60) fields.name = '名称不能超过 60 个字。';
        if (!role) fields.role = '请输入职称／角色。';
        else if (role.length > 60) fields.role = '职称不能超过 60 个字。';
        if (!prompt) fields.prompt = '请输入系统提示词。';
        if (form.description.trim().length > 600) fields.description = '能力介绍不能超过 600 个字。';
        if (form.identity.trim().length > 4000) fields.identity = '人设身份不能超过 4000 个字。';
        if (form.domain.trim().length > 4000) fields.domain = '擅长领域不能超过 4000 个字。';
        if (form.methodology.trim().length > 8000) fields.methodology = '工作方法不能超过 8000 个字。';
        if (form.whenToUse.trim().length > 4000) fields.whenToUse = '何时唤起不能超过 4000 个字。';
        if (form.canDo.trim().length > 4000) fields.canDo = '可以做什么不能超过 4000 个字。';
        if (form.knowledge.trim().length > 4000) fields.knowledge = '知识库说明不能超过 4000 个字。';
        if (splitKnowledge(form.knowledgeItems).some((t) => t.length > 200)) fields.knowledge = '每个知识库条目不能超过 200 个字。';
        if (Object.keys(fields).length > 0) {
          setFieldErrors(fields);
          setError('请检查标出的字段后再保存。');
          if (fields.prompt) setSection('prompt');
          else if (fields.knowledge || fields.canDo || fields.whenToUse) setSection('abilities');
          else if (fields.methodology) setSection('profile');
          else setSection('basic');
          focusFieldForError(fields, EXPERT_FIELD_IDS);
          return;
        }
        if (!requestIdRef.current) requestIdRef.current = uid();
        setBusy(true);
        setError('');
        setErrorTaskIds(null);
        const type = stored ? 'agent.update' : 'agent.create';
        const payload = {
          name,
          role,
          category: form.category,
          description: form.description.trim(),
          identity: form.identity.trim(),
          domain: form.domain.trim(),
          methodology: form.methodology.trim(),
          whenToUse: form.whenToUse.trim(),
          canDo: form.canDo.trim(),
          knowledge: form.knowledge.trim(),
          knowledgeItems: splitKnowledge(form.knowledgeItems),
          prompt,
          tags: splitTags(form.tags),
          avatarEmoji: form.emoji,
          avatarColor: form.color,
          skills: form.skills,
          tools: form.tools,
          mcps: form.mcps,
        };
        if (stored) {
          payload.id = stored.id;
          payload.expectedVersion = versionRef.current;
        } else if (seed && seed.id) {
          payload.templateId = seed.id;
          payload.source = 'builtin';
        }
        const result = await call(type, payload, requestIdRef.current);
        setBusy(false);
        if (!result.ok) {
          setError(result.error || '保存失败，请重试。');
          if (result.fields) {
            setFieldErrors(result.fields);
            focusFieldForError(result.fields, EXPERT_FIELD_IDS);
          }
          if (result.taskIds) setErrorTaskIds(result.taskIds);
          return;
        }
        versionRef.current = result.value.agent.version;
        notify(stored ? '已保存 Agent 配置，新版本对新认领生效。' : '已新增 Agent。');
        onClose();
      }

      async function remove() {
        if (busy || !stored) return;
        if (!deleteRequestIdRef.current) deleteRequestIdRef.current = uid();
        setBusy(true);
        setError('');
        setErrorTaskIds(null);
        const result = await call(
          'agent.delete',
          { id: stored.id, expectedVersion: versionRef.current },
          deleteRequestIdRef.current,
        );
        setBusy(false);
        if (!result.ok) {
          setConfirmDelete(false);
          setError(result.error || '删除失败，请重试。');
          if (result.taskIds) setErrorTaskIds(result.taskIds);
          return;
        }
        notify('已删除 Agent，历史认领记录已保留。');
        onClose();
      }

      const capabilityGroups = [
        { key: 'skills', title: 'Skills', hint: '专业技能' },
        { key: 'mcps', title: 'MCPs', hint: '外部服务' },
      ];

      const tabs = [
        { key: 'basic', label: '基本信息' },
        { key: 'profile', label: '人设与方法' },
        { key: 'abilities', label: '能力与知识库' },
        { key: 'prompt', label: '系统提示词' },
      ];

      const footer = confirmDelete
        ? h(
            Fragment,
            null,
            h('span', { className: 'hive-confirmText' }, `删除 Agent ${stored.name}？历史认领记录将保留。`),
            h('span', { className: 'hive-spacer' }),
            h('button', { type: 'button', className: 'hive-btn', onClick: () => setConfirmDelete(false), disabled: busy }, '取消'),
            h('button', { type: 'button', className: 'hive-btn hive-btn--danger', onClick: remove, disabled: busy }, busy ? '删除中…' : '确认删除'),
          )
        : h(
            Fragment,
            null,
            active
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'hive-btn hive-btn--dangerText hive-btn--sm',
                    onClick: () => setConfirmDelete(true),
                    disabled: busy,
                  },
                  '删除 Agent',
                )
              : null,
            h('span', { className: 'hive-spacer' }),
            h('button', { type: 'button', className: 'hive-btn', onClick: onClose, disabled: busy }, '取消'),
            h(
              'button',
              { type: 'submit', form: 'hive-agent-form', className: 'hive-btn hive-btn--primary', disabled: busy },
              busy ? '保存中…' : stored ? '保存配置' : '创建 Agent',
            ),
          );

      const basicSection = h(
        Fragment,
        null,
        h(
          'div',
          { className: 'hive-formGrid' },
          h(
            'div',
            { className: 'hive-field' },
            h(FieldLabel, { htmlFor: 'hive-agent-name' }, 'Agent 名称'),
            h('input', {
              id: 'hive-agent-name',
              className: 'hive-input',
              value: form.name,
              maxLength: 60,
              autoFocus: true,
              placeholder: '短角色名，例如：文档评审官',
              'aria-invalid': fieldErrors.name ? 'true' : undefined,
              'aria-describedby': fieldErrors.name ? 'hive-agent-name-error' : undefined,
              onChange: (event) => update('name', event.target.value),
            }),
            h(FieldError, { id: 'hive-agent-name-error', message: fieldErrors.name }),
          ),
          h(
            'div',
            { className: 'hive-field' },
            h(FieldLabel, { htmlFor: 'hive-agent-role' }, '职称／角色'),
            h('input', {
              id: 'hive-agent-role',
              className: 'hive-input',
              value: form.role,
              maxLength: 60,
              placeholder: '例如：数据分析 · 指标',
              'aria-invalid': fieldErrors.role ? 'true' : undefined,
              'aria-describedby': fieldErrors.role ? 'hive-agent-role-error' : undefined,
              onChange: (event) => update('role', event.target.value),
            }),
            h(FieldError, { id: 'hive-agent-role-error', message: fieldErrors.role }),
          ),
        ),
        h(
          'div',
          { className: 'hive-avatarRow' },
          h(Avatar, { emoji: form.emoji, color: form.color, size: 52, name: form.name }),
          h(
            'div',
            { className: 'hive-avatarPicks' },
            h(
              'div',
              { className: 'hive-emojiRow', role: 'group', 'aria-label': '选择头像图标' },
              ['', ...(catalogs.avatarEmojis || ['📊'])].map((emoji) =>
                h(
                  'button',
                  {
                    key: emoji || 'none',
                    type: 'button',
                    title: emoji ? '使用图标' : '不设图标，显示名称首字母',
                    className: (form.emoji || '') === emoji ? 'hive-emoji is-on' : 'hive-emoji',
                    'aria-pressed': String((form.emoji || '') === emoji),
                    onClick: () => update('emoji', emoji),
                  },
                  emoji || 'A',
                ),
              ),
            ),
            h(
              'div',
              { className: 'hive-colorRow', role: 'group', 'aria-label': '选择头像底色' },
              (catalogs.avatarColors || ['#1b614b']).map((color) =>
                h('button', {
                  key: color,
                  type: 'button',
                  className: form.color === color ? 'hive-color is-on' : 'hive-color',
                  style: { background: color },
                  'aria-label': `头像底色 ${color}`,
                  'aria-pressed': String(form.color === color),
                  onClick: () => update('color', color),
                }),
              ),
            ),
          ),
        ),
        h(
          'div',
          { className: 'hive-formGrid' },
          h(
            'div',
            { className: 'hive-field' },
            h(FieldLabel, { htmlFor: 'hive-agent-category' }, '分类'),
            h(
              'select',
              {
                id: 'hive-agent-category',
                className: 'hive-select hive-selectBlock',
                value: form.category,
                onChange: (event) => update('category', event.target.value),
              },
              (catalogs.expertCategories || ['通用']).map((category) =>
                h('option', { key: category, value: category }, category),
              ),
            ),
          ),
          h(
            'div',
            { className: 'hive-field' },
            h(FieldLabel, { htmlFor: 'hive-agent-tags' }, '标签'),
            h('input', {
              id: 'hive-agent-tags',
              className: 'hive-input',
              value: form.tags,
              placeholder: '用逗号分隔，例如：评审、质量',
              onChange: (event) => update('tags', event.target.value),
            }),
          ),
        ),
        h(
          'div',
          { className: 'hive-field' },
          h(FieldLabel, { htmlFor: 'hive-agent-when' }, '什么时候唤起这个 Agent？'),
          h('textarea', {
            id: 'hive-agent-when',
            className: 'hive-textarea',
            rows: 2,
            value: form.whenToUse,
            placeholder: '描述适合交给它的任务场景，例如：需要代码评审或发布前把关时',
            onChange: (event) => update('whenToUse', event.target.value),
          }),
          h(FieldError, { id: 'hive-agent-when-error', message: fieldErrors.whenToUse }),
        ),
        h(
          'div',
          { className: 'hive-field' },
          h(FieldLabel, { htmlFor: 'hive-agent-cando' }, '这个 Agent 可以做什么？'),
          h('textarea', {
            id: 'hive-agent-cando',
            className: 'hive-textarea',
            rows: 2,
            value: form.canDo,
            placeholder: '写清能做的事、边界与不能做的事',
            onChange: (event) => update('canDo', event.target.value),
          }),
          h(FieldError, { id: 'hive-agent-cando-error', message: fieldErrors.canDo }),
        ),
      );

      const profileSection = h(
        Fragment,
        null,
        h(
          'div',
          { className: 'hive-field' },
          h(FieldLabel, { htmlFor: 'hive-agent-description' }, '能力介绍'),
          h('textarea', {
            id: 'hive-agent-description',
            className: 'hive-textarea',
            rows: 2,
            value: form.description,
            placeholder: '一句话概括这位 Agent 擅长什么（卡片上显示）',
            onChange: (event) => update('description', event.target.value),
          }),
          h(FieldError, { id: 'hive-agent-description-error', message: fieldErrors.description }),
        ),
        h(
          'div',
          { className: 'hive-field' },
          h(FieldLabel, { htmlFor: 'hive-agent-identity' }, '人设身份'),
          h('textarea', {
            id: 'hive-agent-identity',
            className: 'hive-textarea',
            rows: 2,
            value: form.identity,
            placeholder: '写“是谁 + 有什么背景”，例如：有 10 年经验的后端工程师，熟悉 Go 与 Java',
            onChange: (event) => update('identity', event.target.value),
          }),
          h(FieldError, { id: 'hive-agent-identity-error', message: fieldErrors.identity }),
        ),
        h(
          'div',
          { className: 'hive-field' },
          h(FieldLabel, { htmlFor: 'hive-agent-domain' }, '擅长领域'),
          h('textarea', {
            id: 'hive-agent-domain',
            className: 'hive-textarea',
            rows: 2,
            value: form.domain,
            placeholder: '写清边界：做什么、不做什么',
            onChange: (event) => update('domain', event.target.value),
          }),
          h(FieldError, { id: 'hive-agent-domain-error', message: fieldErrors.domain }),
        ),
        h(
          'div',
          { className: 'hive-field' },
          h(FieldLabel, { htmlFor: 'hive-agent-methodology' }, '工作方法'),
          h('textarea', {
            id: 'hive-agent-methodology',
            className: 'hive-textarea',
            rows: 4,
            value: form.methodology,
            placeholder: '这位 Agent 拿到任务后的固定步骤、输出格式与约束',
            onChange: (event) => update('methodology', event.target.value),
          }),
          h(FieldError, { id: 'hive-agent-methodology-error', message: fieldErrors.methodology }),
        ),
      );

      const abilitiesSection = h(
        Fragment,
        null,
        capabilityGroups.map((group) =>
          h(
            'section',
            { className: 'hive-capGroup', key: group.key },
            h(
              'div',
              { className: 'hive-capHead' },
              h('b', null, group.title),
              h('small', null, group.hint),
              h('small', { className: 'hive-capCount' }, `已选 ${form[group.key].length} / ${(catalogs[group.key] || []).length}`),
            ),
            h(
              'div',
              { className: 'hive-picks' },
              (catalogs[group.key] || []).map((entry) =>
                h(
                  'label',
                  {
                    key: entry.id,
                    className: 'hive-pick',
                    title: `${entry.description} · v${entry.version}`,
                  },
                  h('input', {
                    type: 'checkbox',
                    checked: form[group.key].includes(entry.id),
                    onChange: () => toggleCapability(group.key, entry.id),
                  }),
                  h('span', null, entry.name),
                ),
              ),
            ),
            h(FieldError, { message: fieldErrors[group.key] }),
          ),
        ),
        h(
          'section',
          { className: 'hive-capGroup' },
          h(
            'div',
            { className: 'hive-capHead' },
            h('b', null, '知识库'),
            h('small', null, '这位 Agent 可参考的资料'),
          ),
          h(
            'div',
            { className: 'hive-field' },
            h(FieldLabel, { htmlFor: 'hive-agent-knowledge' }, '知识库说明'),
            h('textarea', {
              id: 'hive-agent-knowledge',
              className: 'hive-textarea',
              rows: 2,
              value: form.knowledge,
              placeholder: '例如：指标字典、数据表结构、历史分析报告',
              onChange: (event) => update('knowledge', event.target.value),
            }),
            h(FieldError, { id: 'hive-agent-knowledge-error', message: fieldErrors.knowledge }),
          ),
          h(
            'div',
            { className: 'hive-field' },
            h(FieldLabel, { htmlFor: 'hive-agent-knowledge-items' }, '知识库条目'),
            h('textarea', {
              id: 'hive-agent-knowledge-items',
              className: 'hive-textarea',
              rows: 3,
              value: form.knowledgeItems,
              placeholder: '每行一个条目，例如：\n指标字典\n数据表结构\n历史分析报告',
              onChange: (event) => update('knowledgeItems', event.target.value),
            }),
          ),
          h('p', { className: 'hive-formNote' }, '知识库条目会显示在 Agent 详情里，作为它可用的参考资料清单。'),
        ),
      );

      const promptSection = h(
        Fragment,
        null,
        h(
          'div',
          { className: 'hive-presetRow' },
          h('span', { className: 'hive-fieldLabel' }, '预设系统提示词'),
          h(
            'select',
            {
              className: 'hive-select hive-presetSelect',
              'aria-label': '套用提示词模板',
              value: preset,
              onChange: (event) => {
                if (event.target.value) update('prompt', templates[event.target.value]);
              },
            },
            h('option', { value: '' }, '自定义提示词'),
            Object.keys(templates).map((key) => h('option', { key, value: key }, key)),
          ),
        ),
        h(
          'div',
          { className: 'hive-field' },
          h(FieldLabel, { htmlFor: 'hive-agent-prompt' }, '系统提示词'),
          h('textarea', {
            id: 'hive-agent-prompt',
            className: 'hive-textarea hive-promptBox',
            rows: 8,
            value: form.prompt,
            placeholder: '选择模板或直接填写角色、任务边界和输出要求',
            'aria-invalid': fieldErrors.prompt ? 'true' : undefined,
            'aria-describedby': fieldErrors.prompt ? 'hive-agent-prompt-error' : undefined,
            onChange: (event) => update('prompt', event.target.value),
          }),
          h(FieldError, { id: 'hive-agent-prompt-error', message: fieldErrors.prompt }),
        ),
        h('p', { className: 'hive-formNote' }, '仅勾选的能力可用。保存后生成新版本，对新认领的任务生效；执行中的任务沿用原快照。'),
      );

      return h(
        Dialog,
        {
          title: stored ? '编辑 Agent' : '创建 Agent',
          subtitle: stored
            ? `配置版本 v${stored.version} · 修改后对新认领生效`
            : seed
              ? `基于预置模板「${seed.name}」创建，可继续调整`
              : '用人设 + 方法论 + 工具链描述一位成员',
          onClose,
          footer,
          wide: true,
        },
        h(
          'form',
          { id: 'hive-agent-form', className: 'hive-form', onSubmit: submit, noValidate: true },
          h(
            FormError,
            { message: error },
            errorTaskIds && errorTaskIds.length > 0 && active
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'hive-btn hive-btn--sm hive-errorAction',
                    onClick: () => {
                      onClose();
                      openClaims(stored.id);
                    },
                  },
                  '查看认领清单',
                )
              : null,
          ),
          h(
            'div',
            { className: 'hive-tabs', role: 'tablist', 'aria-label': 'Agent 配置分区' },
            tabs.map((tab) =>
              h(
                'button',
                {
                  key: tab.key,
                  type: 'button',
                  role: 'tab',
                  'aria-selected': String(section === tab.key),
                  className: section === tab.key ? 'hive-tab is-on' : 'hive-tab',
                  onClick: () => setSection(tab.key),
                },
                tab.label,
              ),
            ),
          ),
          section === 'basic' ? basicSection : null,
          section === 'profile' ? profileSection : null,
          section === 'abilities' ? abilitiesSection : null,
          section === 'prompt' ? promptSection : null,
        ),
      );
    }

    function ExpertCard({ agent, tasks, snapshot, onEdit, onView, onClaims, onPin }) {
      const catalogs = snapshot.catalogs || {};
      const owned = tasks.filter((task) => task.claimedBy === agent.id);
      const unaccepted = owned.filter((task) => task.status === 'working' || task.status === 'review').length;
      const chips = [];
      if (agent.description) chips.push(agent.description);
      return h(
        'article',
        {
          className: agent.pinned ? 'hive-agent hive-agentCard is-pinned' : 'hive-agent hive-agentCard',
          onClick: () => onView(agent.id),
          role: 'button',
          tabIndex: 0,
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onView(agent.id);
            }
          },
        },
        h(
          'div',
          { className: 'hive-agentTop' },
          h(
            'div',
            { className: 'hive-agentHead' },
            h(Avatar, { emoji: agent.avatarEmoji, color: agent.avatarColor, size: 42, name: agent.name }),
            h(
              'div',
              { className: 'hive-agentHeadText' },
              h('h2', { className: 'hive-agentName' }, agent.name),
              h('h3', { className: 'hive-agentRole' }, agent.role),
            ),
          ),
          h(
            'div',
            { className: 'hive-agentTopRight', onClick: (event) => event.stopPropagation() },
            agent.pinned
              ? h('span', { className: 'hive-pin', title: '已置顶' }, '置顶')
              : null,
            h(
              'button',
              {
                type: 'button',
                className: 'hive-iconbtn',
                title: agent.pinned ? '取消置顶' : '置顶',
                'aria-label': agent.pinned ? '取消置顶' : '置顶',
                'aria-pressed': String(Boolean(agent.pinned)),
                onClick: (event) => {
                  event.stopPropagation();
                  onPin(agent);
                },
              },
              '★',
            ),
            h('small', { className: 'hive-ver', title: `配置版本 v${agent.version}` }, `v${agent.version}`),
          ),
        ),
        h(
          'div',
          { className: 'hive-agentBadges' },
          h('span', { className: 'hive-catBadge' }, agent.category || '通用'),
          (agent.tags || []).map((tag) => h('span', { key: tag, className: 'hive-tag' }, `#${tag}`)),
          agent.source === 'builtin' ? h('span', { className: 'hive-srcBadge' }, '预置') : null,
        ),
        agent.description
          ? h('p', { className: 'hive-agentPrompt' }, agent.description)
          : h('p', { className: 'hive-agentPrompt hive-agentPrompt--empty' }, '尚未填写能力介绍'),
        (agent.whenToUse || agent.canDo)
          ? h(
              'div',
              { className: 'hive-agentFacts' },
              agent.whenToUse
                ? h(
                    'span',
                    { className: 'hive-fact', title: agent.whenToUse },
                    h('b', null, '唤起'),
                    agent.whenToUse,
                  )
                : null,
              agent.canDo
                ? h(
                    'span',
                    { className: 'hive-fact', title: agent.canDo },
                    h('b', null, '能做'),
                    agent.canDo,
                  )
                : null,
            )
          : null,
        h(
          'div',
          { className: 'hive-caps' },
          h('span', { title: 'Skills 数量' }, `Skills ${(agent.skills || []).length}`),
          h('span', { title: 'MCPs 数量' }, `MCPs ${(agent.mcps || []).length}`),
          h(
            'span',
            { title: '知识库条目' },
            (agent.knowledgeItems || []).length ? `知识库 ${(agent.knowledgeItems || []).length}` : (agent.knowledge ? '知识库' : '知识库 0'),
          ),
        ),
        h(
          'div',
          { className: 'hive-agentFoot' },
          h(
            'button',
            {
              type: 'button',
              className: 'hive-linkbtn',
              onClick: (event) => {
                event.stopPropagation();
                onClaims(agent.id);
              },
              'aria-label': `查看 ${agent.name} 的认领清单：已认领 ${owned.length} 项，未验收 ${unaccepted} 项`,
            },
            `已认领 ${owned.length} · 未验收 ${unaccepted} →`,
          ),
          h(
            'div',
            { className: 'hive-agentActions', onClick: (event) => event.stopPropagation() },
            h(
              'button',
              { type: 'button', className: 'hive-btn hive-btn--ghost hive-btn--sm', onClick: () => onEdit(agent.id) },
              '编辑',
            ),
          ),
        ),
      );
    }

    function ExpertDetailDialog({ agentId, snapshot, call, onClose, onEdit, openClaims }) {
      const agent = (snapshot.agents || []).find((candidate) => candidate.id === agentId);
      const [detail, setDetail] = useState(null);
      const [error, setError] = useState('');
      const [loading, setLoading] = useState(true);

      const load = useCallback(async () => {
        setLoading(true);
        try {
          const response = await fetch(`${AGENT_URL}?id=${encodeURIComponent(agentId)}`, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { accept: 'application/json' },
          });
          const body = await response.json().catch(() => null);
          if (!response.ok || !body || body.ok !== true) {
            throw new Error(body?.error || `加载失败（HTTP ${response.status}）。`);
          }
          setDetail(body.value);
          setError('');
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : '加载失败。');
        } finally {
          setLoading(false);
        }
      }, [agentId]);

      useEffect(() => {
        load();
      }, [load]);

      if (!agent) {
        return h(Dialog, { title: 'Agent 不存在', onClose }, h('p', { className: 'hive-resetText' }, '该 Agent 可能已被删除。'));
      }

      const catalogs = snapshot.catalogs || {};
      const fieldBlock = (label, value) =>
        value
          ? h(
              'div',
              { className: 'hive-readField' },
              h('span', { className: 'hive-readLabel' }, label),
              h('p', { className: 'hive-readValue' }, value),
            )
          : null;
      const capabilityChips = (group) =>
        (agent[group] || [])
          .map((id) => (catalogs[group] || []).find((entry) => entry.id === id))
          .filter(Boolean)
          .map((entry) =>
            h('span', { key: entry.id, title: entry.description }, `${entry.name} v${entry.version}`),
          );
      const knowledgeItems = Array.isArray(agent.knowledgeItems) ? agent.knowledgeItems : [];

      return h(
        Dialog,
        {
          title: agent.name,
          subtitle: `${agent.role} · ${agent.category || '通用'} · v${agent.version}${agent.pinned ? ' · 已置顶' : ''}`,
          onClose,
          wide: true,
          footer: h(
            Fragment,
            null,
            h('button', { type: 'button', className: 'hive-btn hive-btn--primary', onClick: () => onEdit(agent.id) }, '编辑配置'),
            h(
              'button',
              { type: 'button', className: 'hive-btn', onClick: () => { onClose(); openClaims(agent.id); } },
              '查看认领清单',
            ),
            h('span', { className: 'hive-spacer' }),
            h('button', { type: 'button', className: 'hive-btn', onClick: onClose }, '关闭'),
          ),
        },
        h(
          'div',
          { className: 'hive-expertDetail' },
          h(
            'div',
            { className: 'hive-expertHead' },
            h(Avatar, { emoji: agent.avatarEmoji, color: agent.avatarColor, size: 54, name: agent.name }),
            h(
              'div',
              { className: 'hive-expertHeadText' },
              h(
                'div',
                { className: 'hive-agentBadges' },
                h('span', { className: 'hive-catBadge' }, agent.category || '通用'),
                (agent.tags || []).map((tag) => h('span', { key: tag, className: 'hive-tag' }, `#${tag}`)),
                agent.source === 'builtin' ? h('span', { className: 'hive-srcBadge' }, '预置模板') : null,
              ),
              h('p', { className: 'hive-expertDesc' }, agent.description || '（未填写能力介绍）'),
            ),
          ),
          h(
            'div',
            { className: 'hive-truthGrid' },
            fieldBlock('什么情况下唤起', agent.whenToUse),
            fieldBlock('可以做什么', agent.canDo),
          ),
          h(
            'div',
            { className: 'hive-truthGrid' },
            fieldBlock('人设身份', agent.identity),
            fieldBlock('擅长领域', agent.domain),
          ),
          fieldBlock('工作方法', agent.methodology),
          h(
            'div',
            { className: 'hive-truthGrid' },
            h(
              'div',
              { className: 'hive-readField' },
              h('span', { className: 'hive-readLabel' }, `Skills（${(agent.skills || []).length}）`),
              capabilityChips('skills').length
                ? h('div', { className: 'hive-caps' }, capabilityChips('skills'))
                : h('p', { className: 'hive-readValue' }, '无'),
            ),
            h(
              'div',
              { className: 'hive-readField' },
              h('span', { className: 'hive-readLabel' }, `MCPs（${(agent.mcps || []).length}）`),
              capabilityChips('mcps').length
                ? h('div', { className: 'hive-caps' }, capabilityChips('mcps'))
                : h('p', { className: 'hive-readValue' }, '无'),
            ),
          ),
          h(
            'div',
            { className: 'hive-readField' },
            h('span', { className: 'hive-readLabel' }, '知识库'),
            agent.knowledge ? h('p', { className: 'hive-readValue' }, agent.knowledge) : null,
            knowledgeItems.length
              ? h(
                  'div',
                  { className: 'hive-knowledgeList' },
                  knowledgeItems.map((item) =>
                    h('span', { key: item, className: 'hive-knowledgeItem' }, item),
                  ),
                )
              : (agent.knowledge ? null : h('p', { className: 'hive-readValue' }, '无')),
          ),
          fieldBlock('系统提示词', agent.prompt),
          h(
            'div',
            { className: 'hive-expertStats' },
            h('span', null, `已认领 ${detail ? detail.stats.claimed : '—'}`),
            detail ? h('span', null, `未验收 ${detail.stats.working + detail.stats.review}`) : null,
            detail ? h('span', null, `已验收 ${detail.stats.accepted}`) : null,
          ),
          h(
            'section',
            { className: 'hive-readSection' },
            h('h4', { className: 'hive-readTitle' }, '变更记录'),
            loading
              ? h('p', { className: 'hive-readValue' }, '加载中…')
              : error
                ? h(ActionError, { message: `无法加载变更记录：${error}` })
                : detail && detail.events.length > 0
                  ? h(
                      'ul',
                      { className: 'hive-expertEvents' },
                      detail.events.map((event) =>
                        h(
                          'li',
                          { key: event.id },
                          h('span', { className: 'hive-expertEventTime' }, formatFull(event.ts, snapshot.workspace.timezone)),
                          h('b', null, event.title),
                          h('p', null, event.text),
                        ),
                      ),
                    )
                  : h('p', { className: 'hive-readValue' }, '暂无变更记录。'),
          ),
        ),
      );
    }

    function ExpertCenter({ snapshot, tasks, query = '', onCreate, onBrowseBuiltin, onEdit, onView, onPin, onClaims, filter, onFilter, picker }) {
      const catalogs = snapshot.catalogs || {};
      const allAgents = (snapshot.agents || []).filter((agent) => !agent.deleted);
      const needle = query.trim().toLowerCase();
      const matches = (agent) => {
        if (!needle) return true;
        return [agent.name, agent.role, agent.category, agent.description, agent.prompt, agent.whenToUse, agent.canDo, ...(agent.tags || [])]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(needle);
      };
      const agents = allAgents.filter(matches);
      const categories = catalogs.expertCategories || [];
      const counts = new Map();
      for (const agent of allAgents) {
        const key = agent.category || '通用';
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      const pinnedCount = allAgents.filter((agent) => agent.pinned).length;
      const categoryTabs = ['全部', ...categories.filter((category) => counts.has(category) || category === '通用')];

      if (picker === 'center') {
        return h(
          Fragment,
          null,
          h(
            'div',
            { className: 'hive-subTabs', role: 'tablist', 'aria-label': 'Agent 视图' },
            h(
              'button',
              { type: 'button', role: 'tab', 'aria-selected': 'false', className: 'hive-subTab', onClick: () => onBrowseBuiltin('mine') },
              '我的 Agent',
              h('span', { className: 'hive-count' }, allAgents.length),
            ),
            h(
              'button',
              { type: 'button', role: 'tab', 'aria-selected': 'true', className: 'hive-subTab is-on', onClick: () => onBrowseBuiltin('center') },
              '预置模板',
              h('span', { className: 'hive-count' }, (catalogs.builtinExperts || []).length),
            ),
          ),
          h(
            'div',
            { className: 'hive-expertIntro' },
            h('p', null, '预置模板是 WorkBuddy 风格的 Agent 档案样本，点击「用此模板创建」会把它的字段复制成你的 Agent，之后可继续修改。'),
          ),
          h(
            'div',
            { className: 'hive-builtinGrid' },
            (catalogs.builtinExperts || []).map((expert) =>
              h(
                'article',
                { className: 'hive-builtin', key: expert.id },
                h(
                  'div',
                  { className: 'hive-builtinTop' },
                  h(Avatar, { emoji: expert.avatarEmoji, color: expert.avatarColor, size: 44, name: expert.name }),
                  h(
                    'div',
                    { className: 'hive-agentHeadText' },
                    h('h2', { className: 'hive-agentName' }, expert.name),
                    h('h3', { className: 'hive-agentRole' }, expert.role),
                  ),
                ),
                h(
                  'div',
                  { className: 'hive-agentBadges' },
                  h('span', { className: 'hive-catBadge' }, expert.category),
                  (expert.tags || []).map((tag) => h('span', { key: tag, className: 'hive-tag' }, `#${tag}`)),
                ),
                h('p', { className: 'hive-builtinDesc' }, expert.description),
                h(
                  'div',
                  { className: 'hive-builtinFields' },
                  h('span', null, h('b', null, '唤起 '), expert.whenToUse || '—'),
                  h('span', null, h('b', null, '能做 '), expert.canDo || '—'),
                ),
                h(
                  'div',
                  { className: 'hive-builtinFoot' },
                  h(
                    'div',
                    { className: 'hive-caps' },
                    h('span', null, `Skills ${(expert.skills || []).length}`),
                    h('span', null, `MCPs ${(expert.mcps || []).length}`),
                    h('span', null, `知识库 ${(expert.knowledgeItems || []).length}`),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'hive-btn hive-btn--primary hive-btn--sm',
                      onClick: () => onCreate({ initial: expert }),
                    },
                    '用此模板创建',
                  ),
                ),
              ),
            ),
          ),
        );
      }

      return h(
        Fragment,
        null,
        h(
          'div',
          { className: 'hive-subTabs', role: 'tablist', 'aria-label': 'Agent 视图' },
          h(
            'button',
            { type: 'button', role: 'tab', 'aria-selected': 'true', className: 'hive-subTab is-on', onClick: () => onBrowseBuiltin('mine') },
            '我的 Agent',
            h('span', { className: 'hive-count' }, allAgents.length),
          ),
          h(
            'button',
            { type: 'button', role: 'tab', 'aria-selected': 'false', className: 'hive-subTab', onClick: () => onBrowseBuiltin('center') },
            '预置模板',
            h('span', { className: 'hive-count' }, (catalogs.builtinExperts || []).length),
          ),
        ),
        allAgents.length === 0
          ? h(
              EmptyState,
              {
                icon: h(HiveMark, { size: 34 }),
                title: '还没有 Agent',
                description: '创建第一个 Agent，配置名称、什么时候唤起、可以做什么、Skills 与 MCPs、知识库和系统提示词。',
              },
              h(
                'button',
                { type: 'button', className: 'hive-btn hive-btn--primary', onClick: () => onCreate({}) },
                '创建 Agent',
              ),
              h(
                'button',
                { type: 'button', className: 'hive-btn', onClick: () => onBrowseBuiltin('center') },
                '浏览预置模板',
              ),
            )
          : h(
              Fragment,
              null,
              h(
                'div',
                { className: 'hive-expertStats' },
                h('span', null, `共 ${allAgents.length} 个 Agent${needle ? `，匹配 ${agents.length}` : ''}`),
                h('span', null, `置顶 ${pinnedCount}`),
                h('span', null, `分类 ${categories.filter((category) => counts.has(category)).length} 个`),
              ),
              h(
                'div',
                { className: 'hive-catTabs', role: 'tablist', 'aria-label': '按分类筛选 Agent' },
                categoryTabs.map((category) =>
                  h(
                    'button',
                    {
                      key: category,
                      type: 'button',
                      role: 'tab',
                      'aria-selected': String(filter === category),
                      className: filter === category ? 'hive-catTab is-on' : 'hive-catTab',
                      onClick: () => onFilter(category),
                    },
                    category,
                    category !== '全部' ? h('span', { className: 'hive-count' }, counts.get(category) || 0) : null,
                  ),
                ),
              ),
              needle && agents.length === 0
                ? h(
                    EmptyState,
                    { title: '没有匹配的 Agent', description: `搜索「${query.trim()}」没有找到符合条件的 Agent，换个关键词试试。` },
                  )
                : filter !== '全部' && !agents.some((agent) => (agent.category || '通用') === filter)
                ? h(
                    EmptyState,
                    { title: '该分类下还没有 Agent', description: '换个分类，或创建一个属于这个分类的 Agent。' },
                    h('button', { type: 'button', className: 'hive-btn', onClick: () => onFilter('全部') }, '查看全部'),
                  )
                : h(
                    'div',
                    { className: 'hive-agents' },
                    agents
                      .filter((agent) => filter === '全部' || (agent.category || '通用') === filter)
                      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || String(a.name).localeCompare(String(b.name), 'zh'))
                      .map((agent) =>
                        h(ExpertCard, {
                          key: agent.id,
                          agent,
                          tasks,
                          snapshot,
                          onEdit,
                          onView,
                          onClaims,
                          onPin,
                        }),
                      ),
                  ),
            ),
      );
    }

    function EmptyState({ icon, title, description, children }) {
      return h(
        'div',
        { className: 'hive-emptyState' },
        icon ? h('div', { className: 'hive-emptyIcon', 'aria-hidden': 'true' }, icon) : null,
        h('h2', { className: 'hive-emptyTitle' }, title),
        description ? h('p', { className: 'hive-emptyDesc' }, description) : null,
        children ? h('div', { className: 'hive-emptyActions' }, children) : null,
      );
    }

    // --------------------------------------------------------------- Hive panel

    function HivePanel(props) {
      const openSession = props && typeof props.openSession === 'function' ? props.openSession : null;
      const [data, setData] = useState(null);
      const [loadError, setLoadError] = useState('');
      const [syncError, setSyncError] = useState('');
      const [lastSync, setLastSync] = useState(0);
      const [page, setPage] = useState(0);
      const [query, setQuery] = useState('');
      const [agentFilter, setAgentFilter] = useState('');
      const [statusFilter, setStatusFilter] = useState('');
      const [listView, setListView] = useState(false);
      const [expertFilter, setExpertFilter] = useState('全部');
      const [expertPicker, setExpertPicker] = useState('mine');
      const [dialog, setDialog] = useState(null);
      const [toast, setToast] = useState(null);
      const toastTimer = useRef(null);
      const dataRef = useRef(null);

      useEffect(() => {
        dataRef.current = data;
      }, [data]);

      const refresh = useCallback(async (options = {}) => {
        try {
          const response = await fetch(SNAPSHOT_URL, {
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { accept: 'application/json' },
          });
          let body = null;
          try {
            body = await response.json();
          } catch {
            body = null;
          }
          if (!response.ok || !body || body.ok !== true) {
            const unauthorized = response.status === 401 || response.status === 403 || response.status === 503;
            throw new Error(
              body?.error || (unauthorized ? '会话未授权，请刷新页面或重新登录后重试。' : `同步失败（HTTP ${response.status}）。`),
            );
          }
          setData((previous) => {
            if (previous && body.value.revision < previous.revision) return previous;
            return body.value;
          });
          setLastSync(Date.now());
          setSyncError('');
          setLoadError('');
          return body.value;
        } catch (error) {
          const message = error instanceof Error ? error.message : '无法连接蜂群工作区。';
          if (dataRef.current) setSyncError(message);
          else if (!options.silent) setLoadError(message);
          return null;
        }
      }, []);

      const call = useCallback(
        async (type, payload, requestId) => {
          let response;
          let body = null;
          try {
            response = await fetch(ACTION_URL, {
              method: 'POST',
              credentials: 'same-origin',
              cache: 'no-store',
              headers: {
                accept: 'application/json',
                'content-type': 'application/json',
                'x-dsh-hive-request': '1',
              },
              body: JSON.stringify({ type, payload, requestId: requestId || uid() }),
            });
            try {
              body = await response.json();
            } catch {
              body = null;
            }
          } catch {
            return { ok: false, code: 'NETWORK', error: '无法连接蜂群工作区，请检查 DSH 是否仍在运行。' };
          }
          if (response.ok && body && body.ok === true) {
            await refresh({ silent: true });
            return { ok: true, value: body.value };
          }
          const unauthorized = response.status === 401 || response.status === 403 || response.status === 503;
          const failure = {
            ok: false,
            code: body?.code || 'HTTP',
            error: body?.error || (unauthorized ? '会话未授权，请刷新页面后重试。' : `操作失败（HTTP ${response.status}）。`),
            fields: body?.fields,
            taskIds: body?.taskIds,
          };
          if (failure.code === 'CONFLICT' || failure.code === 'AGENT_BUSY') {
            await refresh({ silent: true });
          }
          return failure;
        },
        [refresh],
      );

      const notify = useCallback((message) => {
        setToast(message);
        if (toastTimer.current) clearTimeout(toastTimer.current);
        toastTimer.current = setTimeout(() => setToast(null), 3600);
      }, []);

      useEffect(() => () => {
        if (toastTimer.current) clearTimeout(toastTimer.current);
      }, []);

      useEffect(() => {
        let stopped = false;
        let timer = null;
        async function poll(first) {
          if (stopped) return;
          await refresh({ silent: !first });
          if (stopped) return;
          timer = setTimeout(() => poll(false), 3000);
        }
        poll(true);
        const onVisible = () => {
          if (document.visibilityState === 'visible') refresh({ silent: true });
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
          stopped = true;
          if (timer) clearTimeout(timer);
          document.removeEventListener('visibilitychange', onVisible);
        };
      }, [refresh]);

      const tasks = data?.tasks || [];
      const agents = data?.agents || [];
      const activeAgents = agents.filter((agent) => !agent.deleted);
      const agentMap = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
      const catalogs = data?.catalogs;

      const filtered = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return tasks.filter((task) => {
          if (page === 2 && task.status === 'pending') return false;
          if (agentFilter && task.claimedBy !== agentFilter) return false;
          if (statusFilter !== '' && task.status !== STATUSES[Number(statusFilter)]) return false;
          if (needle && !`${task.title} ${task.id}`.toLowerCase().includes(needle)) return false;
          return true;
        });
      }, [tasks, page, query, agentFilter, statusFilter]);

      const pinAgent = useCallback(
        async (agent) => {
          const result = await call('agent.pin', {
            id: agent.id,
            expectedVersion: agent.version,
            pinned: !agent.pinned,
          });
          if (!result.ok) {
            notify(result.error || '置顶失败，请重试。');
            return;
          }
          notify(result.value.agent.pinned ? `已置顶「${agent.name}」` : `已取消置顶「${agent.name}」`);
        },
        [call, notify],
      );

      const goPage = useCallback((next, agentId = '') => {
        setPage(next);
        setAgentFilter(agentId ? String(agentId) : '');
        setStatusFilter('');
        setQuery('');
      }, []);

      const clearFilters = () => {
        setQuery('');
        setAgentFilter('');
        setStatusFilter('');
      };

      if (!data) {
        return h(
          'div',
          { className: 'hive-root' },
          h(
            'div',
            { className: 'hive-boot' },
            h(HiveMark, { size: 46 }),
            h('h1', { className: 'hive-bootTitle' }, 'Hive 蜂群协作台'),
            loadError
              ? h(
                  Fragment,
                  null,
                  h('p', { className: 'hive-bootError', role: 'alert' }, `无法加载蜂群工作区：${loadError}`),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'hive-btn hive-btn--primary',
                      onClick: () => {
                        setLoadError('');
                        refresh({ silent: false });
                      },
                    },
                    '重试',
                  ),
                )
              : h('p', { className: 'hive-bootText' }, h('span', { className: 'hive-spinner', 'aria-hidden': 'true' }), '正在加载蜂群工作区…'),
          ),
        );
      }

      const stats = data.stats;
      const lastSyncText = lastSync ? nowClock(lastSync) : '—';
      const timeZone = data.workspace.timezone;

      const openTask = (id) => setDialog({ kind: 'task-detail', taskId: id });

      const toolsRow = page === 1
        ? h(
            'div',
            { className: 'hive-tools' },
            h(
              'span',
              { className: 'hive-searchWrap' },
              h(SearchIcon),
              h('input', {
                type: 'search',
                className: 'hive-input hive-search',
                placeholder: '搜索 Agent 名称、职称、标签或简介',
                'aria-label': '搜索 Agent 名称、职称、标签或简介',
                value: query,
                onChange: (event) => setQuery(event.target.value),
              }),
            ),
          )
        : h(
        'div',
        { className: 'hive-tools' },
        page === 0
          ? h(
              'div',
              { className: 'hive-viewToggle', role: 'group', 'aria-label': '切换视图' },
              h(
                'button',
                {
                  type: 'button',
                  className: listView ? 'hive-btn hive-btn--sm' : 'hive-btn hive-btn--sm is-on',
                  'aria-pressed': String(!listView),
                  onClick: () => setListView(false),
                },
                h(BoardIcon),
                '看板',
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: listView ? 'hive-btn hive-btn--sm is-on' : 'hive-btn hive-btn--sm',
                  'aria-pressed': String(listView),
                  onClick: () => setListView(true),
                },
                h(ListIcon),
                '列表',
              ),
            )
          : null,
        h(
          'span',
          { className: 'hive-searchWrap' },
          h(SearchIcon),
          h('input', {
            type: 'search',
            className: 'hive-input hive-search',
            placeholder: '搜索任务名称或编号',
            'aria-label': '搜索任务名称或编号',
            value: query,
            onChange: (event) => setQuery(event.target.value),
          }),
        ),
        h(
          'select',
          {
            className: 'hive-select',
            'aria-label': '按认领 Agent 筛选',
            value: agentFilter,
            onChange: (event) => setAgentFilter(event.target.value),
          },
          h('option', { value: '' }, '全部 Agent'),
          agents.map((agent) =>
            h('option', { key: agent.id, value: agent.id }, `${agent.name}${agent.deleted ? '（已删除）' : ''}`),
          ),
        ),
        h(
          'select',
          {
            className: 'hive-select',
            'aria-label': '按状态筛选',
            value: statusFilter,
            onChange: (event) => setStatusFilter(event.target.value),
          },
          h('option', { value: '' }, '全部状态'),
          STATUSES.map((status, index) =>
            page === 2 && index === 0 ? null : h('option', { key: status, value: String(index) }, STATUS_LABEL[status]),
          ),
        ),
      );

      let boardArea = null;
      if (page === 0) {
        if (stats.total === 0) {
          boardArea = h(
            EmptyState,
            {
              icon: h(HiveMark, { size: 34 }),
              title: '还没有任务',
              description: '登记第一项任务，让它进入共享池等待 Agent 认领。',
            },
            h(
              'button',
              { type: 'button', className: 'hive-btn hive-btn--primary', onClick: () => setDialog({ kind: 'task-create' }) },
              '登记第一项任务',
            ),
          );
        } else if (filtered.length === 0) {
          boardArea = h(
            EmptyState,
            { title: '暂无匹配任务', description: '没有找到符合当前搜索或筛选条件的任务。' },
            h('button', { type: 'button', className: 'hive-btn', onClick: clearFilters }, '清除筛选'),
          );
        } else if (listView) {
          boardArea = h(ListTable, { tasks: filtered, snapshot: data, agentMap, onOpen: openTask });
        } else {
          boardArea = h(BoardView, { tasks: filtered, snapshot: data, agentMap, onOpen: openTask });
        }
      } else if (page === 1) {
        boardArea = h(ExpertCenter, {
          snapshot: data,
          tasks,
          query,
          onCreate: (options) => setDialog({ kind: 'agent-edit', ...options }),
          onBrowseBuiltin: (next) => {
            setExpertPicker(next);
            setExpertFilter('全部');
          },
          onEdit: (agentId) => setDialog({ kind: 'agent-edit', agentId }),
          onView: (agentId) => setDialog({ kind: 'agent-view', agentId }),
          onPin: pinAgent,
          onClaims: (agentId) => goPage(2, agentId),
          filter: expertFilter,
          onFilter: (value) => setExpertFilter(value),
          picker: expertPicker,
        });
      } else if (filtered.length === 0) {
        const hasAnyClaims = tasks.some((task) => task.status !== 'pending');
        boardArea = h(
          EmptyState,
          {
            title: hasAnyClaims ? '暂无匹配任务' : '还没有认领记录',
            description: hasAnyClaims ? '没有找到符合当前搜索或筛选条件的任务。' : 'Agent 认领任务后，会出现在这里。',
          },
          hasAnyClaims ? h('button', { type: 'button', className: 'hive-btn', onClick: clearFilters }, '清除筛选') : null,
        );
      } else {
        boardArea = h(ListTable, { tasks: filtered, snapshot: data, agentMap, onOpen: openTask });
      }

      let pageHeading = PAGE_TITLES[page];
      if (page === 2 && agentFilter) {
        const filteredAgent = agents.find((agent) => agent.id === agentFilter);
        if (filteredAgent) pageHeading = `${filteredAgent.name} 的认领清单`;
      }
      let pageAction = null;
      if (page === 0) {
        pageAction = h(
          'button',
          { type: 'button', className: 'hive-btn hive-btn--primary hive-pageAction', onClick: () => setDialog({ kind: 'task-create' }) },
          h(PlusIcon),
          '登记任务',
        );
      } else if (page === 1) {
        pageAction = h(
          'button',
          { type: 'button', className: 'hive-btn hive-btn--primary hive-page-action', onClick: () => setDialog({ kind: 'agent-edit' }) },
          h(PlusIcon),
          '创建 Agent',
        );
      }

      let dialogNode = null;
      if (dialog?.kind === 'task-create') {
        dialogNode = h(TaskCreateDialog, {
          snapshot: data,
          call,
          notify,
          defaults: dialog.defaults,
          forAgent: dialog.forAgent,
          onClose: () => setDialog(null),
          onCreated: () => {
            if (!forAgent) {
              clearFilters();
              setDialog(null);
              return;
            }
            // Keep the expert page in view; the new task is already claimed by the summoned expert.
            setDialog(null);
          },
        });
      } else if (dialog?.kind === 'agent-edit') {
        dialogNode = h(ExpertEditDialog, {
          snapshot: data,
          agentId: dialog.agentId,
          initial: dialog.initial,
          call,
          notify,
          onClose: () => setDialog(null),
          openClaims: (agentId) => goPage(2, agentId),
        });
      } else if (dialog?.kind === 'agent-view') {
        dialogNode = h(ExpertDetailDialog, {
          agentId: dialog.agentId,
          snapshot: data,
          call,
          onClose: () => setDialog(null),
          onEdit: (agentId) => setDialog({ kind: 'agent-edit', agentId }),
          openClaims: (agentId) => goPage(2, agentId),
        });
      } else if (dialog?.kind === 'task-detail') {
        dialogNode = h(TaskDetailDialog, {
          taskId: dialog.taskId,
          snapshot: data,
          call,
          notify,
          openSession,
          onClose: () => setDialog(null),
        });
      } else if (dialog?.kind === 'reset') {
        dialogNode = h(ResetDialog, { call, notify, onClose: () => setDialog(null) });
      }

      const syncBanner = syncError
        ? h(
            'div',
            { className: 'hive-syncWarn', role: 'status' },
            h('span', null, `同步中断 · 当前显示 ${lastSync ? `${lastSyncText} 的` : '上次'}数据（${syncError}）`),
            h('button', { type: 'button', className: 'hive-btn hive-btn--sm', onClick: () => refresh({ silent: true }) }, '重试'),
          )
        : null;

      return h(
        'div',
        { className: 'hive-root' },
        h(
          'div',
          { className: 'hive-shell' },
          h(
            'header',
            { className: 'hive-topbar' },
            h(
              'div',
              { className: 'hive-brand' },
              h(HiveMark, { size: 26 }),
              h('span', { className: 'hive-brandName' }, 'Hive'),
              h('span', { className: 'hive-brandSub' }, '蜂群协作台'),
            ),
            h(
              'nav',
              { className: 'hive-nav', 'aria-label': '蜂群协作台导航' },
              PAGE_TITLES.map((label, index) =>
                h(
                  'button',
                  {
                    key: label,
                    type: 'button',
                    'aria-current': page === index ? 'page' : undefined,
                    className: page === index ? 'is-on' : '',
                    onClick: () => goPage(index),
                  },
                  label,
                ),
              ),
            ),
            h(
              'div',
              { className: 'hive-navRight' },
              h('span', { className: 'hive-chip', title: `工作区时区：${timeZone}` }, h('span', { className: 'hive-chipDot', 'aria-hidden': 'true' }), data.workspace.name),
              h(
                'span',
                {
                  className: `hive-sync${syncError ? ' is-error' : ''}`,
                  role: 'status',
                  title: syncError || `上次同步：${lastSyncText}`,
                },
                h('span', { className: 'hive-syncDot', 'aria-hidden': 'true' }),
                h('span', { className: 'hive-syncLabel' }, syncError ? '同步中断' : '已同步'),
                h('span', { className: 'hive-syncTime' }, lastSyncText),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'hive-btn hive-btn--ghost hive-btn--sm',
                  onClick: () => setDialog({ kind: 'reset' }),
                },
                '重置演示',
              ),
            ),
          ),
          syncBanner,
          h(
            'main',
            { className: 'hive-content' },
            h('div', { className: 'hive-pageHead' }, h('h1', null, pageHeading), pageAction),
            page === 1
              ? h(
                  'p',
                  { className: 'hive-sub' },
                  `共 ${activeAgents.length} 个 Agent`,
                  h('span', { className: 'hive-subSep' }, '/'),
                  '名称、何时唤起、可以做什么、Skills 与 MCPs、知识库和系统提示词',
                )
              : null,
            page === 0
              ? h(Overview, {
                  snapshot: data,
                  statusFilter,
                  onStatus: (value) => setStatusFilter((current) => (current === value ? '' : value)),
                  onAgents: () => goPage(1),
                })
              : null,
            toolsRow,
            boardArea,
          ),
        ),
        dialogNode,
        toast ? h('div', { className: 'hive-toast', role: 'status', 'aria-live': 'polite' }, toast) : null,
      );
    }

    // ------------------------------------------------------------------ styles

    const CSS = `
    .hive-root {
      --hive-bg: var(--dsw-alias-bg-base, #ffffff);
      --hive-surface: var(--dsw-alias-bg-layer-1, #ffffff);
      --hive-surface-2: var(--dsw-alias-bg-layer-2, #f4f6f4);
      --hive-line: var(--dsw-alias-border-l1, #dfe5e1);
      --hive-line-strong: var(--dsw-alias-border-l2, #cbd7d0);
      --hive-text: var(--dsw-alias-label-primary, #192b27);
      --hive-muted: var(--dsw-alias-label-secondary, #63736d);
      --hive-danger: var(--dsw-alias-state-error-primary, #b84d42);
      --hive-success: var(--dsw-alias-state-success-primary, #238763);
      --hive-warn: var(--dsw-alias-state-warn-primary, #9a6725);
      --hive-ink: #1b614b;
      --hive-ink-strong: #114a3a;
      --hive-ink-lit: #1b614b;
      --hive-ink-soft: #eaf3ee;
      --hive-amber: #e3a24d;
      --hive-track: #dce2df;
      --hive-focus: var(--dsw-alias-label-primary, #192b27);
      height: 100%;
      min-height: 0;
      overflow: auto;
      background: var(--hive-bg);
      color: var(--hive-text);
      font-family: var(--dsw-font-family, "Segoe UI", "Microsoft YaHei", sans-serif);
      font-size: 14px;
      line-height: 1.5;
      text-align: left;
      -webkit-font-smoothing: antialiased;
    }
    @media (prefers-color-scheme: dark) {
      .hive-root { --hive-ink-lit: #7dcfb0; --hive-ink-soft: #173a31; --hive-track: #3a4844; }
    }
    .hive-root *, .hive-root *::before, .hive-root *::after { box-sizing: border-box; }
    .hive-root h1, .hive-root h2, .hive-root h3, .hive-root p { margin: 0; }
    .hive-root button { font: inherit; color: inherit; }
    .hive-root button:disabled { cursor: not-allowed; opacity: .55; }
    .hive-root :where(button, input, select, textarea, summary, [tabindex]):focus-visible {
      outline: 2px solid var(--hive-focus);
      outline-offset: 2px;
    }
    .hive-shell { min-height: 100%; display: flex; flex-direction: column; }
    .hive-spacer { flex: 1 1 auto; min-width: 4px; }
    .hive-muted { color: var(--hive-muted); }
    .hive-mono { font-family: Consolas, "SFMono-Regular", monospace; font-size: 12px; letter-spacing: -.1px; }

    /* top bar */
    .hive-topbar {
      position: sticky; top: 0; z-index: 20; flex: none;
      display: flex; align-items: center; gap: 26px;
      min-height: 62px; padding: 0 32px;
      background: var(--hive-bg); border-bottom: 1px solid var(--hive-line);
    }
    .hive-brand { display: flex; align-items: center; gap: 8px; flex: none; color: var(--hive-text); }
    .hive-brand .hive-mark { color: var(--hive-ink-lit); }
    .hive-brandName { font-size: 24px; font-weight: 700; letter-spacing: -1.1px; line-height: 1; }
    .hive-brandSub { margin-left: 4px; font-size: 12px; color: var(--hive-muted); white-space: nowrap; }
    .hive-nav { display: flex; align-self: stretch; align-items: stretch; gap: 24px; min-width: 0; }
    .hive-nav button {
      border: 0; border-bottom: 2px solid transparent; border-radius: 0; background: transparent;
      padding: 0 2px; color: var(--hive-muted); font-size: 14px; cursor: pointer; white-space: nowrap;
    }
    .hive-nav button:hover { color: var(--hive-text); }
    .hive-nav button.is-on { color: var(--hive-ink-lit); border-bottom-color: var(--hive-ink); font-weight: 650; }
    .hive-navRight { margin-left: auto; display: flex; align-items: center; gap: 10px; min-width: 0; }
    .hive-chip {
      display: inline-flex; align-items: center; gap: 7px; height: 28px; padding: 0 10px;
      border: 1px solid var(--hive-line); border-radius: 999px; background: var(--hive-surface);
      color: var(--hive-muted); font-size: 12px; white-space: nowrap;
    }
    .hive-chipDot { width: 6px; height: 6px; border-radius: 50%; background: var(--hive-ink-lit); flex: none; }
    .hive-sync { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--hive-muted); white-space: nowrap; }
    .hive-syncDot { width: 6px; height: 6px; border-radius: 50%; background: var(--hive-success); flex: none; }
    .hive-sync.is-error .hive-syncDot { background: var(--hive-danger); }
    .hive-sync.is-error { color: var(--hive-danger); }
    .hive-syncTime { font-variant-numeric: tabular-nums; opacity: .82; }
    .hive-syncWarn {
      flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 8px 32px; border-bottom: 1px solid var(--hive-line);
      background: color-mix(in srgb, var(--hive-warn) 10%, var(--hive-bg));
      font-size: 12px; color: var(--hive-text);
    }

    /* shared controls */
    .hive-btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      height: 36px; padding: 0 14px; border: 1px solid var(--hive-line-strong);
      border-radius: 8px; background: var(--hive-surface); color: var(--hive-text);
      font-size: 13px; line-height: 1; white-space: nowrap; cursor: pointer;
      transition: background .12s ease, border-color .12s ease, color .12s ease;
    }
    .hive-btn:hover:not(:disabled) { border-color: var(--hive-ink); color: var(--hive-ink-lit); background: color-mix(in srgb, var(--hive-ink) 6%, var(--hive-surface)); }
    .hive-btn--primary { background: var(--hive-ink); border-color: var(--hive-ink); color: #fff; font-weight: 600; padding: 0 17px; }
    .hive-btn--primary:hover:not(:disabled) { background: var(--hive-ink-strong); border-color: var(--hive-ink-strong); color: #fff; }
    .hive-btn--ghost { border-color: transparent; background: transparent; color: var(--hive-muted); }
    .hive-btn--ghost:hover:not(:disabled) { background: color-mix(in srgb, var(--hive-text) 6%, transparent); border-color: transparent; color: var(--hive-text); }
    .hive-btn--sm { height: 30px; padding: 0 11px; border-radius: 6px; font-size: 12px; }
    .hive-btn--danger { background: var(--hive-danger); border-color: var(--hive-danger); color: #fff; font-weight: 600; }
    .hive-btn--danger:hover:not(:disabled) { background: color-mix(in srgb, var(--hive-danger) 84%, #000); border-color: transparent; color: #fff; }
    .hive-btn--dangerText { border-color: transparent; color: var(--hive-danger); background: transparent; }
    .hive-btn--dangerText:hover:not(:disabled) { background: color-mix(in srgb, var(--hive-danger) 9%, transparent); border-color: transparent; color: var(--hive-danger); }
    .hive-linkbtn { border: 0; background: transparent; padding: 3px 0; color: var(--hive-ink-lit); font-size: 12px; font-weight: 600; cursor: pointer; text-align: left; text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--hive-ink-lit) 45%, transparent); text-underline-offset: 3px; }
    .hive-linkbtn:hover { color: var(--hive-ink-strong); text-decoration-color: currentColor; }
    .hive-input, .hive-select, .hive-textarea {
      font: inherit; font-size: 13px; color: var(--hive-text); background: var(--hive-surface);
      border: 1px solid var(--hive-line-strong); border-radius: 8px; padding: 7px 11px;
      min-height: 36px; transition: border-color .12s ease;
    }
    .hive-input::placeholder, .hive-textarea::placeholder { color: color-mix(in srgb, var(--hive-muted) 82%, transparent); }
    .hive-input:hover, .hive-select:hover, .hive-textarea:hover { border-color: color-mix(in srgb, var(--hive-ink) 45%, var(--hive-line-strong)); }
    .hive-input:focus, .hive-select:focus, .hive-textarea:focus { border-color: var(--hive-focus); box-shadow: 0 0 0 2px color-mix(in srgb, var(--hive-focus) 20%, transparent); }
    .hive-input[aria-invalid="true"], .hive-textarea[aria-invalid="true"] { border-color: var(--hive-danger); }
    .hive-select { min-width: 112px; height: 36px; padding: 0 8px 0 10px; }
    .hive-selectBlock { width: 100%; }
    .hive-textarea { display: block; width: 100%; resize: vertical; line-height: 1.65; min-height: 86px; }
    .hive-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .hive-field--narrow { max-width: 220px; }
    .hive-fieldLabel { display: flex; align-items: center; gap: 7px; font-size: 12.5px; font-weight: 650; color: var(--hive-text); }
    .hive-fieldOptional { font-size: 11px; font-weight: 400; color: var(--hive-muted); }
    .hive-fieldError { font-size: 12px; line-height: 1.45; color: var(--hive-danger); }
    .hive-formError, .hive-actionError {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      padding: 9px 12px; margin-bottom: 12px; border-radius: 8px; font-size: 12.5px; line-height: 1.5;
      color: var(--hive-danger); background: color-mix(in srgb, var(--hive-danger) 8%, var(--hive-surface));
      border: 1px solid color-mix(in srgb, var(--hive-danger) 28%, var(--hive-line));
    }
    .hive-actionError { margin: 10px 0 0; }
    .hive-successNote {
      position: sticky; top: 0; z-index: 4; margin-bottom: 12px; padding: 9px 12px;
      border: 1px solid color-mix(in srgb, var(--hive-success) 34%, var(--hive-line));
      border-radius: 8px; background: color-mix(in srgb, var(--hive-success) 13%, var(--hive-surface));
      color: var(--hive-success); font-size: 12.5px; line-height: 1.5;
    }
    .hive-errorAction { flex: none; }
    .hive-form { display: flex; flex-direction: column; gap: 15px; }
    .hive-formGrid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .hive-formNote { font-size: 12px; line-height: 1.6; color: var(--hive-muted); }
    .hive-footHint { font-size: 12px; color: var(--hive-muted); }
    .hive-spinner { display: inline-block; width: 16px; height: 16px; border: 2px solid var(--hive-line-strong); border-top-color: var(--hive-ink); border-radius: 50%; animation: hiveSpin .8s linear infinite; vertical-align: -3px; margin-right: 8px; }
    @keyframes hiveSpin { to { transform: rotate(360deg); } }

    /* page layout */
    .hive-content { flex: 1; width: 100%; max-width: 1640px; margin: 0 auto; padding: 25px 34px 56px; }
    .hive-pageHead { display: flex; align-items: center; gap: 14px; margin-bottom: 18px; }
    .hive-pageHead h1 { font-size: 26px; font-weight: 650; letter-spacing: -.55px; line-height: 1.25; }
    .hive-pageAction { margin-left: auto; }
    .hive-sub { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: -4px 0 22px !important; color: var(--hive-muted); font-size: 13px; }
    .hive-subSep { color: var(--hive-line-strong); }

    /* overview */
    .hive-overview {
      position: relative; isolation: isolate; overflow: hidden; display: flex; align-items: center; gap: 4%;
      min-height: 150px; padding: 23px 32px; margin-bottom: 22px; border-radius: 15px;
      background: linear-gradient(112deg, #102d28, #153f36 64%, #1b5444); color: #fff;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.06);
    }
    .hive-wave { position: absolute; right: 0; top: 0; z-index: -1; height: 100%; width: 39%; pointer-events: none; opacity: .9; }
    .hive-progressBox { flex: none; width: 23%; min-width: 200px; }
    .hive-eyeline { font-size: 13px; letter-spacing: .45px; color: #d5e3dc; }
    .hive-number { display: flex; align-items: baseline; flex-wrap: wrap; font-size: 42px; font-weight: 500; line-height: 1.35; letter-spacing: -1.4px; font-variant-numeric: tabular-nums; }
    .hive-number span { margin-left: 3px; font-size: 24px; }
    .hive-number small { margin-left: 15px; font-size: 12px; font-weight: 400; letter-spacing: .1px; color: #b8cec6; }
    .hive-meter { height: 5px; margin-top: 8px; border-radius: 8px; overflow: hidden; background: rgba(255,255,255,.16); }
    .hive-meter i { display: block; height: 100%; border-radius: inherit; background: #b7e9a1; transition: width .25s ease; }
    .hive-metrics { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; gap: clamp(18px, 4vw, 72px); padding-left: 4%; border-left: 1px solid rgba(255,255,255,.16); }
    .hive-metric { display: block; flex: none; padding: 4px 2px; border: 0; border-radius: 6px; background: transparent; color: #fff; text-align: left; cursor: pointer; }
    .hive-metric:hover, .hive-metric:hover b { color: #dcefd0; }
    .hive-metric[aria-pressed="true"] .hive-metricLabel { color: #d2f3b8; }
    .hive-metricLabel { display: block; font-size: 13px; letter-spacing: .2px; color: #d5e3dc; white-space: nowrap; }
    .hive-metricLabel em { margin-left: 2px; font-size: 12px; font-style: normal; opacity: .85; }
    .hive-metric b { display: block; margin-top: 4px; font-size: 32px; font-weight: 500; color: #fff; font-variant-numeric: tabular-nums; line-height: 1.15; }

    /* toolbar */
    .hive-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 16px; }
    .hive-viewToggle { display: inline-flex; align-items: center; gap: 3px; }
    .hive-viewToggle .hive-btn { height: 32px; border-color: transparent; background: transparent; color: var(--hive-muted); font-size: 12.5px; }
    .hive-viewToggle .hive-btn.is-on { background: var(--hive-surface); color: var(--hive-ink-lit); border-color: var(--hive-line); font-weight: 650; box-shadow: 0 1px 3px rgba(28, 54, 44, .07); }
    .hive-searchWrap { position: relative; display: inline-flex; align-items: center; min-width: 0; margin-left: auto; }
    .hive-searchWrap > svg { position: absolute; left: 11px; z-index: 1; color: var(--hive-muted); pointer-events: none; }
    .hive-searchWrap .hive-search { width: 232px; height: 36px; padding: 0 11px 0 32px; }
    .hive-tools .hive-select { min-width: 112px; }

    /* board */
    .hive-board { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 17px; align-items: start; }
    .hive-col { min-width: 0; }
    .hive-colHead { display: flex; align-items: center; gap: 8px; padding: 8px 2px 12px; border-bottom: 1px solid var(--hive-line); font-size: 14px; font-weight: 650; }
    .hive-count { margin-left: 1px; padding: 0 7px; border-radius: 6px; background: color-mix(in srgb, var(--hive-text) 8%, transparent); color: var(--hive-muted); font-size: 12px; font-weight: 600; line-height: 1.65; }
    .hive-stack { display: flex; flex-direction: column; gap: 12px; padding-top: 12px; }
    .hive-colEmpty { margin-top: 12px; padding: 20px 12px; border: 1px dashed var(--hive-line); border-radius: 10px; color: var(--hive-muted); font-size: 12.5px; text-align: center; }
    .hive-card {
      display: block; padding: 14px 16px 13px; border: 1px solid var(--hive-line); border-radius: 11px;
      background: var(--hive-surface); cursor: pointer; position: relative;
      transition: transform .14s ease, border-color .14s ease, box-shadow .14s ease;
    }
    .hive-card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--hive-ink) 35%, var(--hive-line)); box-shadow: 0 5px 14px rgba(25, 55, 43, .08); }
    .hive-cardTop { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .hive-id { font-family: Consolas, "SFMono-Regular", monospace; font-size: 12px; color: var(--hive-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .hive-id span { margin-left: 7px; padding-left: 8px; border-left: 1px solid var(--hive-line); font-family: var(--dsw-font-family, "Segoe UI", "Microsoft YaHei", sans-serif); font-size: 11.5px; }
    .hive-priority { display: inline-flex; align-items: center; gap: 4px; flex: none; color: var(--hive-muted); font-size: 11.5px; white-space: nowrap; }
    .hive-card h3 { margin: 9px 0 15px; font-size: 15px; line-height: 1.5; font-weight: 600; overflow-wrap: anywhere; }
    .hive-cardFoot { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-height: 28px; padding-top: 10px; border-top: 1px solid var(--hive-line); font-size: 12px; }
    .hive-who { font-weight: 650; color: var(--hive-text); font-size: 12.5px; }
    .hive-claimHint { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 6px; background: color-mix(in srgb, var(--hive-ink) 9%, transparent); color: var(--hive-ink-lit); font-size: 11.5px; font-weight: 600; }
    .hive-lostPill { display: inline-flex; padding: 1px 6px; border-radius: 5px; background: color-mix(in srgb, var(--hive-warn) 15%, transparent); color: var(--hive-warn); font-weight: 600; font-size: 11px; }
    .hive-cardTime { margin-left: auto; color: var(--hive-muted); font-size: 11.5px; font-variant-numeric: tabular-nums; white-space: nowrap; }

    /* table */
    .hive-tableWrap { overflow: auto; border: 1px solid var(--hive-line); border-radius: 12px; background: var(--hive-surface); }
    .hive-table { width: 100%; min-width: 940px; border-collapse: collapse; font-size: 12.5px; }
    .hive-table th { padding: 11px 14px; background: color-mix(in srgb, var(--hive-text) 5%, var(--hive-surface)); color: var(--hive-muted); font-size: 12px; font-weight: 600; text-align: left; white-space: nowrap; }
    .hive-table td { padding: 13px 14px; border-top: 1px solid var(--hive-line); vertical-align: middle; }
    .hive-table tbody tr { cursor: pointer; }
    .hive-table tbody tr:hover { background: color-mix(in srgb, var(--hive-ink) 5%, var(--hive-surface)); }
    .hive-taskCell { min-width: 250px; }
    .hive-taskCell .hive-mono { color: var(--hive-muted); margin-right: 9px; white-space: nowrap; }
    .hive-taskLink { display: inline-flex; flex-wrap: wrap; align-items: baseline; gap: 0 9px; max-width: 100%; padding: 0; border: 0; border-radius: 4px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .hive-taskLink:hover .hive-taskTitle { text-decoration: underline; text-underline-offset: 3px; }
    .hive-taskLink .hive-taskTitle { text-decoration: none; }
    .hive-taskTitle { font-weight: 600; overflow-wrap: anywhere; }
    .hive-statusText { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
    .hive-sdot { width: 8px; height: 8px; border-radius: 50%; flex: none; display: inline-block; }
    .hive-timeCell { white-space: nowrap; color: var(--hive-muted); font-variant-numeric: tabular-nums; font-size: 12px; }
    .hive-timeEmpty { opacity: .6; }


    /* agent cards */
    .hive-agents { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
    .hive-agent { display: flex; flex-direction: column; min-width: 0; padding: 20px 22px 16px; border: 1px solid var(--hive-line); border-radius: 14px; background: var(--hive-surface); }
    .hive-agentName { font-size: 19px; font-weight: 650; letter-spacing: -.3px; line-height: 1.3; overflow-wrap: anywhere; }
    .hive-ver { color: var(--hive-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
    .hive-agentRole { margin: 3px 0 0 !important; font-size: 12.5px; font-weight: 500; color: var(--hive-muted); }
    .hive-agentPrompt { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin: 12px 0 0 !important; color: var(--hive-muted); font-size: 12.5px; line-height: 1.65; overflow-wrap: anywhere; }
    .hive-caps { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 14px; }
    .hive-caps span { padding: 3px 9px; border-radius: 7px; background: color-mix(in srgb, var(--hive-ink) 9%, transparent); color: var(--hive-ink-lit); font-size: 11.5px; font-weight: 600; }
    .hive-agentFoot { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--hive-line); }

    /* -------- agent center -------- */
    .hive-subTabs { display: flex; align-items: center; gap: 4px; margin: 0 0 18px; padding: 4px; width: fit-content; border: 1px solid var(--hive-line); border-radius: 12px; background: var(--hive-surface-2); }
    .hive-subTab {
      display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 14px; border: 0;
      border-radius: 9px; background: transparent; color: var(--hive-muted); font-size: 13px; cursor: pointer;
      transition: background .14s ease, color .14s ease, box-shadow .14s ease;
    }
    .hive-subTab:hover { color: var(--hive-text); }
    .hive-subTab.is-on { background: var(--hive-surface); color: var(--hive-ink-lit); font-weight: 650; box-shadow: 0 1px 3px rgba(20, 40, 35, .10), 0 0 0 1px var(--hive-line); }
    .hive-subTab .hive-count { background: color-mix(in srgb, var(--hive-text) 8%, transparent); }
    .hive-subTab.is-on .hive-count { background: color-mix(in srgb, var(--hive-ink) 12%, transparent); color: var(--hive-ink-lit); }
    .hive-expertIntro { margin-bottom: 16px; padding: 12px 15px; border: 1px solid var(--hive-line); border-radius: 12px; background: color-mix(in srgb, var(--hive-ink) 4%, var(--hive-surface)); color: var(--hive-muted); font-size: 12.5px; line-height: 1.7; }
    .hive-expertStats { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 0 0 14px; color: var(--hive-muted); font-size: 12px; }
    .hive-expertStats span { display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border: 1px solid var(--hive-line); border-radius: 999px; background: var(--hive-surface); white-space: nowrap; }
    .hive-catTabs { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 18px; }
    .hive-catTab {
      display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border: 1px solid var(--hive-line);
      border-radius: 999px; background: var(--hive-surface); color: var(--hive-muted); font-size: 12px; cursor: pointer;
      transition: border-color .14s ease, color .14s ease, background .14s ease;
    }
    .hive-catTab:hover { border-color: color-mix(in srgb, var(--hive-ink) 40%, var(--hive-line)); color: var(--hive-text); background: color-mix(in srgb, var(--hive-ink) 4%, var(--hive-surface)); }
    .hive-catTab.is-on { background: var(--hive-ink); border-color: var(--hive-ink); color: #fff; font-weight: 650; box-shadow: 0 2px 8px color-mix(in srgb, var(--hive-ink) 30%, transparent); }
    .hive-catTab.is-on .hive-count { background: rgba(255,255,255,.22); color: #fff; }
    .hive-avatar { display: inline-flex; align-items: center; justify-content: center; flex: none; text-align: center; border: 1px solid var(--hive-line); user-select: none; overflow: hidden; }
    .hive-avatar--sm { border-radius: 9px !important; }
    .hive-agentHead { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .hive-agentHeadText { min-width: 0; }
    .hive-agentTopRight { display: flex; align-items: center; gap: 7px; flex: none; }
    .hive-iconbtn {
      display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0;
      border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--hive-muted);
      font-size: 13px; line-height: 1; cursor: pointer;
    }
    .hive-iconbtn:hover { color: var(--hive-warn); background: color-mix(in srgb, var(--hive-warn) 10%, transparent); }
    .hive-iconbtn[aria-pressed="true"] { color: var(--hive-warn); background: color-mix(in srgb, var(--hive-warn) 12%, transparent); }
    .hive-agentCard { cursor: pointer; transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease; }
    .hive-agentCard:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--hive-ink) 36%, var(--hive-line)); box-shadow: 0 10px 26px -14px rgba(16, 46, 34, .32); }
    .hive-agentCard:focus-visible { outline: 2px solid var(--hive-focus); outline-offset: 2px; }
    .hive-agentBadges { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 11px; }
    .hive-catBadge { padding: 2px 9px; border-radius: 999px; background: color-mix(in srgb, var(--hive-ink) 11%, transparent); color: var(--hive-ink-lit); font-size: 11.5px; font-weight: 650; }
    .hive-tag { padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--hive-text) 6%, transparent); color: var(--hive-muted); font-size: 11.5px; }
    .hive-srcBadge { padding: 2px 8px; border: 1px solid var(--hive-line); border-radius: 999px; color: var(--hive-muted); font-size: 11.5px; }
    .hive-pin { padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--hive-warn) 16%, transparent); color: var(--hive-warn); font-size: 11.5px; font-weight: 650; }
    .hive-agent.is-pinned { border-color: color-mix(in srgb, var(--hive-ink) 42%, var(--hive-line)); box-shadow: inset 3px 0 0 var(--hive-ink); }
    .hive-agentActions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; justify-content: flex-end; }
    .hive-agentFoot { flex-wrap: wrap; }
    .hive-builtinGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
    .hive-builtin { display: flex; flex-direction: column; min-width: 0; padding: 20px 22px 16px; border: 1px solid var(--hive-line); border-radius: 14px; background: var(--hive-surface); transition: border-color .16s ease, box-shadow .16s ease; }
    .hive-builtin:hover { border-color: color-mix(in srgb, var(--hive-ink) 30%, var(--hive-line)); box-shadow: 0 10px 26px -16px rgba(16, 46, 34, .3); }
    .hive-builtinTop { display: flex; align-items: center; gap: 11px; min-width: 0; }
    .hive-builtinDesc { margin: 11px 0 10px !important; color: var(--hive-text); font-size: 13px; line-height: 1.65; }
    .hive-builtinFields { display: flex; flex-direction: column; gap: 7px; color: var(--hive-muted); font-size: 12px; line-height: 1.6; }
    .hive-builtinFields b { color: var(--hive-ink-lit); font-weight: 650; }
    .hive-builtinFoot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-top: 16px; padding-top: 13px; border-top: 1px solid var(--hive-line); }
    .hive-builtinFoot .hive-caps { margin-top: 0; }
    .hive-tabs { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--hive-line); padding-bottom: 2px; }
    .hive-tab { height: 36px; padding: 0 14px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--hive-muted); font-size: 13px; cursor: pointer; }
    .hive-tab:hover { color: var(--hive-text); }
    .hive-tab.is-on { color: var(--hive-ink-lit); border-bottom-color: var(--hive-ink); font-weight: 650; }
    .hive-avatarRow { display: flex; align-items: center; gap: 16px; padding: 12px 14px; border: 1px solid var(--hive-line); border-radius: 12px; background: color-mix(in srgb, var(--hive-text) 2%, var(--hive-surface)); }
    .hive-avatarPicks { display: flex; flex-direction: column; gap: 9px; min-width: 0; }
    .hive-emojiRow, .hive-colorRow { display: flex; flex-wrap: wrap; gap: 5px; }
    .hive-emoji { width: 32px; height: 32px; padding: 0; border: 1px solid transparent; border-radius: 9px; background: transparent; font-size: 17px; line-height: 1; cursor: pointer; }
    .hive-emoji:hover { background: color-mix(in srgb, var(--hive-text) 6%, transparent); }
    .hive-emoji.is-on { border-color: var(--hive-ink); background: color-mix(in srgb, var(--hive-ink) 12%, transparent); }
    .hive-color { width: 20px; height: 20px; padding: 0; border: 2px solid transparent; border-radius: 50%; cursor: pointer; }
    .hive-color.is-on { border-color: var(--hive-text); box-shadow: 0 0 0 2px var(--hive-surface) inset; }
    .hive-expertDetail { display: flex; flex-direction: column; gap: 16px; }
    .hive-expertHead { display: flex; align-items: center; gap: 13px; }
    .hive-expertHeadText { min-width: 0; }
    .hive-expertDesc { margin: 8px 0 0 !important; color: var(--hive-text); font-size: 13.5px; line-height: 1.7; }
    .hive-truthGrid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
    .hive-readField { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .hive-readLabel { color: var(--hive-muted); font-size: 12px; font-weight: 650; letter-spacing: .2px; }
    .hive-readValue { margin: 0 !important; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 13px; line-height: 1.7; color: var(--hive-text); }
    .hive-knowledgeList { display: flex; flex-wrap: wrap; gap: 6px; }
    .hive-knowledgeItem { padding: 3px 9px; border: 1px solid var(--hive-line); border-radius: 8px; background: var(--hive-surface-2); color: var(--hive-text); font-size: 12px; }
    .hive-readSection { padding-top: 12px; border-top: 1px solid var(--hive-line); }
    .hive-readTitle { margin: 0 0 8px; font-size: 13px; font-weight: 650; }
    .hive-expertEvents { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
    .hive-expertEvents li { display: flex; flex-direction: column; gap: 2px; padding-left: 12px; border-left: 2px solid var(--hive-line); }
    .hive-expertEventTime { color: var(--hive-muted); font-size: 11.5px; font-variant-numeric: tabular-nums; }
    .hive-expertEvents b { font-size: 12.5px; font-weight: 650; }
    .hive-expertEvents p { margin: 0 !important; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--hive-muted); font-size: 12px; line-height: 1.6; }
    .hive-note { margin-top: 10px; color: var(--hive-muted); font-size: 12px; }
    .hive-agentFacts { display: flex; flex-direction: column; gap: 6px; margin-top: 12px; }
    .hive-fact { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 7px 10px; border: 1px solid var(--hive-line); border-radius: 9px; background: var(--hive-surface-2); color: var(--hive-muted); font-size: 12px; }
    .hive-fact b { margin-right: 6px; color: var(--hive-ink-lit); font-weight: 650; }
    .hive-agentPrompt--empty { color: var(--hive-muted); font-style: italic; }
    @media (max-width: 1100px) {
      .hive-builtinGrid { grid-template-columns: 1fr; }
      .hive-truthGrid { grid-template-columns: 1fr; }
    }

    /* empty state */
    .hive-emptyState { display: flex; flex-direction: column; align-items: center; justify-content: center; min-height: 260px; padding: 34px 22px; border: 1px dashed var(--hive-line-strong); border-radius: 12px; background: color-mix(in srgb, var(--hive-text) 2%, transparent); text-align: center; }
    .hive-emptyIcon { color: var(--hive-ink-lit); margin-bottom: 8px; }
    .hive-emptyTitle { font-size: 17px; font-weight: 650; }
    .hive-emptyDesc { margin-top: 6px !important; max-width: 420px; color: var(--hive-muted); font-size: 13px; line-height: 1.65; }
    .hive-emptyActions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 16px; }

    /* dialogs */
    .hive-dialog {
      width: min(640px, calc(100vw - 28px)); max-height: min(86vh, 900px);
      margin: auto; padding: 0; overflow: hidden;
      border: 1px solid var(--hive-line-strong); border-radius: 16px;
      background: var(--hive-surface); color: var(--hive-text);
      font-family: var(--dsw-font-family, "Segoe UI", "Microsoft YaHei", sans-serif); font-size: 14px; line-height: 1.5;
      box-shadow: 0 24px 70px rgba(4, 25, 18, .3);
    }
    .hive-dialog--wide { width: min(740px, calc(100vw - 28px)); }
    .hive-dialog[open] { display: flex; flex-direction: column; }
    .hive-dialog::backdrop { background: rgba(9, 27, 22, .46); backdrop-filter: blur(2px); }
    .hive-dialogHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex: none; padding: 17px 20px 13px 24px; border-bottom: 1px solid var(--hive-line); }
    .hive-dialogHeading { min-width: 0; }
    .hive-dialogTitle { font-size: 18px; font-weight: 650; line-height: 1.4; letter-spacing: -.2px; overflow-wrap: anywhere; }
    .hive-dialogSub { margin-top: 4px !important; color: var(--hive-muted); font-size: 12.5px; }
    .hive-dialogBody { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 18px 24px 22px; }
    .hive-dialogFoot { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 9px; padding: 13px 24px; border-top: 1px solid var(--hive-line); background: var(--hive-surface); }
    .hive-confirmText { font-size: 12.5px; color: var(--hive-text); max-width: 360px; }
    .hive-loadingBody { display: flex; align-items: center; justify-content: center; min-height: 190px; color: var(--hive-muted); font-size: 13px; }
    .hive-resetText { color: var(--hive-text); font-size: 13.5px; line-height: 1.8; }

    /* agent form */
    .hive-presetRow { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 2px; }
    .hive-presetSelect { max-width: 230px; font-size: 12.5px; min-height: 32px; height: 32px; }
    .hive-promptBox { min-height: 128px; }
    .hive-capGroup { padding-top: 2px; }
    .hive-capHead { display: flex; align-items: baseline; gap: 8px; margin-bottom: 4px; }
    .hive-capHead b { font-size: 12.5px; font-weight: 650; }
    .hive-capHead small { font-size: 11.5px; color: var(--hive-muted); }
    .hive-capCount { margin-left: auto; white-space: nowrap; }
    .hive-picks { display: flex; flex-wrap: wrap; gap: 8px; }
    .hive-pick { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border: 1px solid var(--hive-line); border-radius: 8px; background: var(--hive-surface); color: var(--hive-text); font-size: 12.5px; cursor: pointer; user-select: none; }
    .hive-pick:hover { border-color: color-mix(in srgb, var(--hive-ink) 42%, var(--hive-line)); }
    .hive-pick:has(input:checked) { border-color: color-mix(in srgb, var(--hive-ink) 52%, var(--hive-line)); background: color-mix(in srgb, var(--hive-ink) 9%, var(--hive-surface)); color: var(--hive-ink-lit); font-weight: 600; }
    .hive-pick input { width: 14px; height: 14px; margin: 0; accent-color: var(--hive-ink); }

    /* task detail */
    .hive-detailTop { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px; }
    .hive-detailTitle { font-size: 20px; font-weight: 650; line-height: 1.45; letter-spacing: -.25px; overflow-wrap: anywhere; }
    .hive-detailBadges { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; flex: none; }
    .hive-statusPill { display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px 3px 6px; border: 1px solid var(--hive-line); border-radius: 999px; background: var(--hive-surface); font-size: 12px; font-weight: 600; white-space: nowrap; }
    .hive-detailDesc { margin: 10px 0 15px !important; font-size: 13px; line-height: 1.75; }
    .hive-metaGrid { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 24px; padding: 12px 14px; border: 1px solid var(--hive-line); border-radius: 10px; background: color-mix(in srgb, var(--hive-text) 2%, var(--hive-surface)); }
    .hive-metaRow { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; min-width: 0; padding: 4px 0; font-size: 12.5px; }
    .hive-metaLabel { flex: none; color: var(--hive-muted); }
    .hive-metaRow > span:last-child, .hive-timeValue { text-align: right; overflow-wrap: anywhere; }
    .hive-timeValue { font-variant-numeric: tabular-nums; font-size: 12px; }
    .hive-timeEmpty { opacity: .7; }
    .hive-lostNote { display: flex; gap: 8px; align-items: baseline; margin-top: 10px; padding: 9px 12px; border: 1px solid color-mix(in srgb, var(--hive-warn) 32%, var(--hive-line)); border-radius: 8px; background: color-mix(in srgb, var(--hive-warn) 9%, var(--hive-surface)); color: var(--hive-text); font-size: 12.5px; line-height: 1.6; }
    .hive-lostNote strong { color: var(--hive-warn); flex: none; }
    .hive-inlineWarn { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; padding: 8px 11px; border: 1px solid color-mix(in srgb, var(--hive-warn) 32%, var(--hive-line)); border-radius: 8px; background: color-mix(in srgb, var(--hive-warn) 8%, var(--hive-surface)); font-size: 12.5px; }
    .hive-subagentSection { margin-top: 15px; padding: 14px; border: 1px solid var(--hive-line); border-radius: 10px; background: color-mix(in srgb, var(--hive-ink) 3%, var(--hive-surface)); }
    .hive-subagentHead { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .hive-subagentTitle { margin: 0 !important; font-size: 14px; font-weight: 650; }
    .hive-subagentHeadRight { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .hive-subagentHint { font-size: 11.5px; color: var(--hive-muted); }
    .hive-subagentLoading { display: flex; align-items: center; min-height: 52px; padding: 8px 0 0; color: var(--hive-muted); font-size: 12.5px; }
    .hive-subagentNote { margin: 9px 0 0 !important; padding: 8px 10px; border-radius: 7px; background: color-mix(in srgb, var(--hive-warn) 9%, transparent); color: var(--hive-muted); font-size: 12px; line-height: 1.6; }
    .hive-emptyMini { margin-top: 10px; padding: 14px 12px; border: 1px dashed var(--hive-line-strong); border-radius: 8px; color: var(--hive-muted); font-size: 12.5px; line-height: 1.65; text-align: center; }
    .hive-sessionList { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
    .hive-sessionItem { padding: 10px 11px; border: 1px solid var(--hive-line); border-radius: 9px; background: var(--hive-surface); }
    .hive-sessionItem.is-active { border-color: color-mix(in srgb, var(--hive-ink) 46%, var(--hive-line)); box-shadow: 0 0 0 2px color-mix(in srgb, var(--hive-ink) 10%, transparent); }
    .hive-sessionTitleRow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .hive-sessionGlyph { color: var(--hive-ink-lit); font-size: 12px; }
    .hive-sessionName { font-size: 13px; font-weight: 650; overflow-wrap: anywhere; }
    .hive-badge { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 5px; font-size: 10.5px; font-weight: 600; white-space: nowrap; color: var(--hive-muted); background: color-mix(in srgb, var(--hive-text) 7%, transparent); }
    .hive-badge--linked { background: color-mix(in srgb, var(--hive-success) 16%, transparent); color: var(--hive-success); }
    .hive-badge--matched { background: color-mix(in srgb, var(--hive-ink) 12%, transparent); color: var(--hive-ink-lit); }
    .hive-sessionMeta { margin-top: 4px; color: var(--hive-muted); font-size: 11.5px; line-height: 1.55; overflow-wrap: anywhere; }
    .hive-sessionSummary { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin-top: 4px !important; color: var(--hive-muted); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
    .hive-sessionActions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .hive-sessionActions .hive-btn { height: 28px; padding: 0 9px; font-size: 11.5px; }
    .hive-transcript { margin-top: 12px; border: 1px solid var(--hive-line); border-radius: 10px; background: var(--hive-surface); overflow: hidden; }
    .hive-transcriptHead { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 10px 12px; border-bottom: 1px solid var(--hive-line); background: color-mix(in srgb, var(--hive-text) 3%, var(--hive-surface)); }
    .hive-transcriptHeading { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .hive-transcriptHeading strong { font-size: 12.5px; font-weight: 650; overflow-wrap: anywhere; }
    .hive-transcriptMeta { color: var(--hive-muted); font-size: 11px; }
    .hive-transcriptActions { display: flex; flex-wrap: wrap; gap: 6px; }
    .hive-sessionMsgs { list-style: none; margin: 0; padding: 10px 12px; max-height: 330px; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
    .hive-smsg { margin: 0; padding: 8px 10px; border: 1px solid var(--hive-line); border-radius: 8px; font-size: 12.5px; line-height: 1.65; }
    .hive-smsg--user { border-color: color-mix(in srgb, var(--hive-ink) 22%, var(--hive-line)); background: color-mix(in srgb, var(--hive-ink) 7%, var(--hive-surface)); }
    .hive-smsg--tool { padding: 0; border: 0; background: transparent; }
    .hive-smsgHead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; margin-bottom: 3px; }
    .hive-smsgRole { color: var(--hive-muted); font-size: 11px; font-weight: 650; }
    .hive-smsgHead time, .hive-toolCall summary time { color: var(--hive-muted); font-size: 10.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .hive-smsgText { margin: 0 !important; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; }
    .hive-toolCall { border: 1px solid var(--hive-line); border-radius: 7px; background: color-mix(in srgb, var(--hive-text) 2%, transparent); }
    .hive-toolCall summary { display: flex; align-items: center; gap: 6px; padding: 6px 9px; cursor: pointer; font-size: 11.5px; }
    .hive-toolCall summary time { margin-left: auto; }
    .hive-toolTag { display: inline-flex; padding: 1px 5px; border-radius: 4px; color: var(--hive-muted); background: color-mix(in srgb, var(--hive-text) 7%, transparent); font-size: 10.5px; font-weight: 600; flex: none; }
    .hive-toolTag.is-error { color: var(--hive-danger); background: color-mix(in srgb, var(--hive-danger) 10%, transparent); }
    .hive-toolName { font-weight: 600; font-size: 11.5px; overflow-wrap: anywhere; }
    .hive-toolBlock { padding: 6px 9px 8px; border-top: 1px solid var(--hive-line); }
    .hive-toolLabel { display: block; margin-bottom: 4px; color: var(--hive-muted); font-size: 10.5px; font-weight: 650; }
    .hive-toolPre { max-height: 180px; overflow: auto; font-family: Consolas, "SFMono-Regular", monospace !important; font-size: 11px !important; line-height: 1.55 !important; }
    .hive-transcriptFoot { padding: 8px 12px; border-top: 1px solid var(--hive-line); color: var(--hive-muted); font-size: 11px; }
    .hive-submission { margin-top: 13px; padding: 12px 14px; border: 1px solid var(--hive-line); border-radius: 10px; background: var(--hive-surface); }
    .hive-submissionHead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; font-size: 12.5px; }
    .hive-submissionHead time { color: var(--hive-muted); font-size: 11.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .hive-submission p { margin-top: 7px !important; }
    .hive-actionBox { margin-top: 15px; padding: 14px; border: 1px solid var(--hive-line); border-radius: 10px; background: color-mix(in srgb, var(--hive-text) 2%, var(--hive-surface)); }
    .hive-actionSection + .hive-actionSection { margin-top: 13px; padding-top: 13px; border-top: 1px dashed var(--hive-line-strong); }
    .hive-actionSection .hive-actionHint { margin: 3px 0 7px !important; }
    .hive-actionRow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
    .hive-actionHint { font-size: 11.5px; color: var(--hive-muted); line-height: 1.5; }
    .hive-releaseBox { margin-top: 12px; padding-top: 12px; border-top: 1px dashed var(--hive-line-strong); }
    .hive-readonly { margin-top: 13px !important; padding: 9px 12px; border-radius: 8px; background: color-mix(in srgb, var(--hive-success) 9%, var(--hive-surface)); color: var(--hive-success); font-size: 12.5px; }
    .hive-details { margin-top: 14px; padding: 11px 14px; border-radius: 8px; background: color-mix(in srgb, var(--hive-text) 3%, var(--hive-surface)); border: 1px solid var(--hive-line); }
    .hive-details summary { font-size: 12.5px; font-weight: 650; cursor: pointer; }
    .hive-pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; font-family: inherit; font-size: 12.5px; line-height: 1.7; }
    .hive-snapshotPre { margin-top: 8px !important; }
    .hive-sectionTitle { margin: 20px 0 9px !important; font-size: 14px; font-weight: 650; }
    .hive-timeline { display: flex; flex-direction: column; gap: 9px; }
    .hive-roundLabel { display: flex; align-items: center; gap: 9px; margin-top: 4px; color: var(--hive-muted); font-size: 11.5px; font-weight: 650; letter-spacing: .2px; }
    .hive-roundLabel::after { content: ""; flex: 1; height: 1px; background: var(--hive-line); }
    .hive-event { padding: 10px 13px 11px; border: 1px solid var(--hive-line); border-left: 3px solid color-mix(in srgb, var(--hive-ink) 55%, var(--hive-line)); border-radius: 8px; background: var(--hive-surface); }
    .hive-eventHead { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
    .hive-eventHead b { font-size: 12.5px; font-weight: 650; }
    .hive-eventHead time { flex: none; color: var(--hive-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
    .hive-event p { margin-top: 4px !important; }
    .hive-moreRow { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 12px; color: var(--hive-muted); font-size: 12px; }
    .hive-toast {
      position: fixed; right: 24px; bottom: 24px; z-index: 50; max-width: min(420px, calc(100vw - 32px));
      padding: 10px 14px; border: 1px solid var(--hive-line-strong); border-radius: 10px;
      background: var(--dsw-alias-bg-overlay, var(--hive-surface)); color: var(--hive-text);
      box-shadow: 0 12px 34px rgba(0, 0, 0, .2); font-size: 13px; line-height: 1.55;
    }

    /* boot / error */
    .hive-boot { min-height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 32px; text-align: center; color: var(--hive-text); }
    .hive-boot .hive-mark { color: var(--hive-ink-lit); margin-bottom: 4px; }
    .hive-bootTitle { font-size: 22px; font-weight: 650; letter-spacing: -.3px; }
    .hive-bootText { color: var(--hive-muted); font-size: 13px; }
    .hive-bootError { max-width: 520px; color: var(--hive-danger); font-size: 13px; line-height: 1.7; }

    @media (max-width: 1180px) {
      .hive-agents { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .hive-overview { gap: 3%; }
      .hive-progressBox { width: 30%; }
      .hive-metrics { gap: 3vw; padding-left: 3%; }
    }
    @media (max-width: 1060px) {
      .hive-topbar { flex-wrap: wrap; min-height: 0; padding: 10px 22px; gap: 8px 16px; }
      .hive-nav { order: 3; flex: 0 0 100%; height: 34px; gap: 22px; }
      .hive-content { padding: 22px 22px 44px; }
      .hive-board { grid-template-columns: repeat(4, minmax(232px, 1fr)); overflow-x: auto; padding-bottom: 8px; }
    }
    @media (max-width: 820px) {
      .hive-brandSub { display: none; }
      .hive-syncLabel { display: none; }
      .hive-overview { display: block; padding: 22px 24px; }
      .hive-progressBox { width: 100%; }
      .hive-metrics { margin-top: 14px; padding: 15px 0 0; border-left: 0; border-top: 1px solid rgba(255,255,255,.16); justify-content: space-between; gap: 10px 16px; }
      .hive-wave { width: 68%; opacity: .45; }
      .hive-metaGrid { grid-template-columns: 1fr; }
      .hive-searchWrap { flex: 1 1 100%; order: 3; margin-left: 0; }
      .hive-searchWrap .hive-search { width: 100%; }
      .hive-tools .hive-select { flex: 1 1 140px; }
      .hive-detailTop { display: block; }
      .hive-detailBadges { justify-content: flex-start; margin-top: 8px; }
    }
    @media (max-width: 640px) {
      .hive-content { padding: 18px 14px 40px; }
      .hive-topbar { padding: 9px 14px; }
      .hive-navRight { gap: 6px; }
      .hive-chip { display: none; }
      .hive-pageHead h1 { font-size: 22px; }
      .hive-pageAction { padding: 0 12px; }
      .hive-agents { grid-template-columns: 1fr; }
      .hive-formGrid { grid-template-columns: 1fr; }
      .hive-dialogHead { padding: 14px 14px 11px 18px; }
      .hive-dialogBody { padding: 15px 18px 18px; }
      .hive-dialogFoot { padding: 11px 18px; }
      .hive-marker { display: none; }
      .hive-metrics { flex-wrap: wrap; }
      .hive-metric b { font-size: 25px; }
      .hive-number { font-size: 36px; }
      .hive-number small { flex-basis: 100%; margin-left: 0; }
      .hive-formError, .hive-actionError { font-size: 12px; }
      .hive-eventHead { display: block; }
      .hive-eventHead time { display: block; margin-top: 2px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .hive-root * { transition: none !important; animation: none !important; }
      .hive-spinner { animation-duration: 2s; }
    }
    `;

    function apply(ctx) {
      ctx.effect(() => {
        const style = document.createElement('style');
        style.dataset.dshHive = 'styles';
        style.textContent = CSS;
        document.head.appendChild(style);
        return () => style.remove();
      }, 'dsh-hive: styles');

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: 'hive',
        order: 40,
        label: '蜂群协作台',
      }, HivePanelIcon));

      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: 'hive',
        inject: () => ({
          openSession: (sessionId) => {
            const workspace = typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : ctx.uiWorkspace;
            if (workspace && typeof workspace.openSession === 'function') {
              workspace.openSession(sessionId);
            }
          },
        }),
      }, HivePanel));
    }

    return { inject: ['slots'], apply };
  },
});
