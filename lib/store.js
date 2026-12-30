/**
 * Атомарное файловое хранилище состояния плагина «Память DocWiki».
 * Хранит конфигурацию, личный слой (USER.md / MEMORY.md), очередь черновиков и отчёт lint.
 */
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { defaultSecretRules, scanSecrets } from './secrets.js';

export const MAX_LAYER0_BYTES = 16 * 1024;
export const MAX_DRAFT_BYTES = 128 * 1024;

export function resolveDataDir(customDir) {
  if (typeof customDir === 'string' && customDir.trim()) return customDir.trim();
  const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh');
  return join(dshHome, 'docwiki-memory');
}

export function defaultConfig() {
  return {
    version: 1,
    revision: 0,
    mode: 'mcp-only', // 'mcp-only' | 'mcp-git-mirror'
    connection: {
      serverUrl: 'https://aicent.docwiki.ru/mcp',
      stageUrl: 'http://127.0.0.1:18991/mcp',
      activeTarget: 'production', // 'production' | 'stage' | 'custom'
      mcpServerName: 'docwiki',
      credentialKey: 'mcp-client/docwiki',
      spaceId: '',
      spaceTitle: '',
      spaceOrganizationId: '',
      scopes: ['wiki:read', 'wiki:spaces', 'wiki:drafts', 'wiki:prepare', 'wiki:publish'],
      autoPublish: true,
      blockAutoPublish: false,
      validateBeforeSend: true,
    },
    layer0: {
      routingGuidance: true,
      injectIntoPrompt: false,
      agentReadOnly: true,
      maxUserBytes: 4000,
      maxMemoryBytes: 4000,
    },
    reviewer: {
      mode: 'manual', // 'off' | 'idle' | 'manual'
      idleTimeoutSec: 30,
      provider: 'local-qwen4',
      model: 'Qwen4-35B-A3B',
      maxDraftsPerRun: 4,
      checkDuplicates: true,
    },
    mirror: {
      enabled: false,
      repoPath: '',
      branch: 'main',
      readOnly: true,
      autoPullOnSession: false,
    },
    security: {
      blockOnSecret: true,
      rules: defaultSecretRules(),
    },
    bindings: {},
  };
}

export class StoreError extends Error {
  constructor(message, code = 'INVALID_INPUT', status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function atomicWriteText(filePath, content) {
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, filePath);
}

function readJsonOrNull(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function readTextOrEmpty(filePath) {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return '';
    throw err;
  }
}

function sanitizeString(value, maxLen, fallback = '') {
  if (typeof value !== 'string') return fallback;
  return value.trim().slice(0, maxLen);
}

function sanitizeUrl(value, fallback) {
  const s = sanitizeString(value, 512, fallback);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw new StoreError('Адрес DocWiki должен начинаться с http:// или https://.');
    }
    return s.replace(/\/+$/, '');
  } catch (err) {
    if (err instanceof StoreError) throw err;
    throw new StoreError('Укажите корректный URL сервера DocWiki.');
  }
}

function sanitizeRelativeFolder(value) {
  const s = sanitizeString(value, 240, '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!s) return '';
  if (s.includes('..') || /[\x00-\x1f<>:"|?*]/.test(s)) {
    throw new StoreError('Путь раздела в DocWiki содержит недопустимые символы.');
  }
  return s;
}

function normalizeConfig(raw) {
  const base = defaultConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;

  const mode = raw.mode === 'mcp-git-mirror' ? 'mcp-git-mirror' : 'mcp-only';
  const activeTarget = ['production', 'stage', 'custom'].includes(raw.connection?.activeTarget)
    ? raw.connection.activeTarget
    : base.connection.activeTarget;

  const rawScopes = Array.isArray(raw.connection?.scopes) ? raw.connection.scopes : base.connection.scopes;
  const allowedScopes = new Set(['wiki:read', 'wiki:spaces', 'wiki:drafts', 'wiki:prepare', 'wiki:publish']);
  let scopes = [...new Set(rawScopes.filter((s) => allowedScopes.has(s)))];
  if (!scopes.includes('wiki:read')) scopes.unshift('wiki:read');
  const autoPublish = typeof raw.connection?.autoPublish === 'boolean'
    ? raw.connection.autoPublish
    : (typeof raw.connection?.blockAutoPublish === 'boolean' ? !raw.connection.blockAutoPublish : true);
  const blockAutoPublish = !autoPublish;

  const clampInt = (v, min, max, fb) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  const rawRules = raw.security?.rules && typeof raw.security.rules === 'object' ? raw.security.rules : {};
  const rules = { ...defaultSecretRules() };
  for (const key of Object.keys(rules)) {
    if (typeof rawRules[key] === 'boolean') rules[key] = rawRules[key];
  }

  const bindings = {};
  if (raw.bindings && typeof raw.bindings === 'object' && !Array.isArray(raw.bindings)) {
    for (const [wsPath, entry] of Object.entries(raw.bindings)) {
      if (typeof wsPath !== 'string' || !wsPath.trim() || !entry || typeof entry !== 'object') continue;
      const shared = Array.isArray(entry.sharedPaths)
        ? entry.sharedPaths
            .map((p) => (typeof p === 'string' ? p.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : ''))
            .filter((p) => p && !p.includes('..'))
            .slice(0, 16)
        : [];
      bindings[wsPath] = {
        memoryPath: typeof entry.memoryPath === 'string'
          ? entry.memoryPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').slice(0, 240)
          : '',
        sharedPaths: [...new Set(shared)],
        enabled: entry.enabled !== false,
        readOnlyShared: entry.readOnlyShared !== false,
        note: typeof entry.note === 'string' ? entry.note.trim().slice(0, 400) : '',
        updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date().toISOString(),
      };
    }
  }

  return {
    version: 1,
    revision: Number.isSafeInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0,
    mode,
    connection: {
      serverUrl: sanitizeUrl(raw.connection?.serverUrl ?? base.connection.serverUrl, base.connection.serverUrl),
      stageUrl: sanitizeUrl(raw.connection?.stageUrl ?? base.connection.stageUrl, base.connection.stageUrl),
      activeTarget,
      mcpServerName: sanitizeString(raw.connection?.mcpServerName, 80, base.connection.mcpServerName) || 'docwiki',
      credentialKey: sanitizeString(raw.connection?.credentialKey, 120, base.connection.credentialKey) || 'mcp-client/docwiki',
      spaceId: sanitizeString(raw.connection?.spaceId, 80, base.connection.spaceId),
      spaceTitle: sanitizeString(raw.connection?.spaceTitle, 160, base.connection.spaceTitle),
      spaceOrganizationId: sanitizeString(raw.connection?.spaceOrganizationId, 80, base.connection.spaceOrganizationId),
      scopes,
      autoPublish,
      blockAutoPublish,
      validateBeforeSend: raw.connection?.validateBeforeSend !== false,
    },
    layer0: {
      routingGuidance: raw.layer0?.routingGuidance !== false,
      injectIntoPrompt: Boolean(raw.layer0?.injectIntoPrompt),
      agentReadOnly: raw.layer0?.agentReadOnly !== false,
      maxUserBytes: clampInt(raw.layer0?.maxUserBytes, 512, MAX_LAYER0_BYTES, base.layer0.maxUserBytes),
      maxMemoryBytes: clampInt(raw.layer0?.maxMemoryBytes, 512, MAX_LAYER0_BYTES, base.layer0.maxMemoryBytes),
    },
    reviewer: {
      mode: ['off', 'idle', 'manual'].includes(raw.reviewer?.mode) ? raw.reviewer.mode : base.reviewer.mode,
      idleTimeoutSec: clampInt(raw.reviewer?.idleTimeoutSec, 15, 600, base.reviewer.idleTimeoutSec),
      provider: sanitizeString(raw.reviewer?.provider, 120, base.reviewer.provider),
      model: sanitizeString(raw.reviewer?.model, 160, base.reviewer.model),
      maxDraftsPerRun: clampInt(raw.reviewer?.maxDraftsPerRun, 1, 12, base.reviewer.maxDraftsPerRun),
      checkDuplicates: raw.reviewer?.checkDuplicates !== false,
    },
    mirror: {
      enabled: mode === 'mcp-git-mirror' || Boolean(raw.mirror?.enabled),
      repoPath: sanitizeString(raw.mirror?.repoPath, 512, ''),
      branch: sanitizeString(raw.mirror?.branch, 120, 'main') || 'main',
      readOnly: true, // На этапе 2 локальное зеркало строго read-only; запись идёт через MCP-черновики.
      autoPullOnSession: Boolean(raw.mirror?.autoPullOnSession),
    },
    security: {
      blockOnSecret: raw.security?.blockOnSecret !== false,
      rules,
    },
    bindings,
  };
}

function normalizeDraft(item, secretRules) {
  const content = typeof item.content === 'string' ? item.content : '';
  const scan = scanSecrets(content, secretRules);
  const title = sanitizeString(item.title, 180, '');
  const targetPath = sanitizeRelativeFolder(item.targetPath || '');
  const validStatus = ['review', 'validated', 'sent', 'published', 'rejected'].includes(item.status) ? item.status : 'review';
  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : randomUUID(),
    title: title || 'Без названия',
    targetPath: targetPath || 'inbox/note',
    spaceId: sanitizeString(item.spaceId, 80, ''),
    layer: ['infra', 'project', 'inbox', 'personal'].includes(item.layer) ? item.layer : 'project',
    source: ['manual', 'idle-review', 'session'].includes(item.source) ? item.source : 'manual',
    status: validStatus,
    summary: sanitizeString(item.summary, 320, ''),
    contentDir: sanitizeString(item.contentDir, 512, ''),
    content,
    createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
    updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
    revision: Number.isSafeInteger(item.revision) && item.revision >= 0 ? item.revision : 0,
    secretCheck: {
      clean: scan.clean,
      count: scan.count,
      findings: scan.findings,
    },
    validation: item.validation && typeof item.validation === 'object'
      ? {
          ok: Boolean(item.validation.ok),
          checkedAt: String(item.validation.checkedAt || ''),
          issues: Array.isArray(item.validation.issues) ? item.validation.issues.slice(0, 20) : [],
        }
      : null,
    remote: item.remote && typeof item.remote === 'object'
      ? {
          spaceId: sanitizeString(item.remote.spaceId, 80, ''),
          pageId: sanitizeString(item.remote.pageId, 120, ''),
          draftId: sanitizeString(item.remote.draftId, 120, ''),
          revision: sanitizeString(item.remote.revision, 120, ''),
          webUrl: sanitizeString(item.remote.webUrl, 512, ''),
          sentAt: typeof item.remote.sentAt === 'string' ? item.remote.sentAt : '',
          publishedAt: typeof item.remote.publishedAt === 'string' ? item.remote.publishedAt : '',
          publishedWebUrl: sanitizeString(item.remote.publishedWebUrl, 512, ''),
          validation: item.remote.validation && typeof item.remote.validation === 'object' ? item.remote.validation : null,
          validationWarning: typeof item.remote.validationWarning === 'string' ? item.remote.validationWarning : '',
        }
      : null,
  };
}

export function createStore(customDir) {
  const dataDir = resolveDataDir(customDir);
  const configFile = join(dataDir, 'config.json');
  const draftsFile = join(dataDir, 'drafts.json');
  const lintFile = join(dataDir, 'lint.json');
  const userFile = join(dataDir, 'USER.md');
  const memoryFile = join(dataDir, 'MEMORY.md');

  let configCache = null;
  let configStamp = '';
  let draftsCache = null;
  let draftsStamp = '';
  let layer0Revision = 0;

  /** Возвращает сигнатуру файла (mtimeMs + size) для автоматической инвалидации кеша при внешних правках. */
  function fileStamp(filePath) {
    try {
      const st = statSync(filePath);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return '';
    }
  }

  function loadConfig() {
    const stamp = fileStamp(configFile);
    if (configCache && stamp === configStamp) return configCache;
    const raw = readJsonOrNull(configFile);
    configCache = normalizeConfig(raw);
    configStamp = stamp;
    return configCache;
  }

  function saveConfig(patch, expectedRevision) {
    const current = loadConfig();
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      throw new StoreError(
        'Настройки изменились в другой вкладке. Обновите данные и повторите сохранение.',
        'CONFLICT',
        409,
      );
    }
    const merged = {
      ...current,
      ...patch,
      connection: { ...current.connection, ...(patch.connection || {}) },
      layer0: { ...current.layer0, ...(patch.layer0 || {}) },
      reviewer: { ...current.reviewer, ...(patch.reviewer || {}) },
      mirror: { ...current.mirror, ...(patch.mirror || {}) },
      security: {
        ...current.security,
        ...(patch.security || {}),
        rules: { ...current.security.rules, ...(patch.security?.rules || {}) },
      },
      bindings: patch.bindings !== undefined ? patch.bindings : current.bindings,
      revision: current.revision + 1,
    };
    const next = normalizeConfig(merged);
    ensureDir(dataDir);
    atomicWriteText(configFile, JSON.stringify(next, null, 2));
    configCache = next;
    configStamp = fileStamp(configFile);
    // Пересчитываем проверки секретов у черновиков при смене правил.
    if (draftsCache) {
      draftsCache = draftsCache.map((d) => normalizeDraft(d, next.security.rules));
    }
    return structuredClone(next);
  }

  function readLayer0() {
    const cfg = loadConfig();
    const userContent = readTextOrEmpty(userFile);
    const memoryContent = readTextOrEmpty(memoryFile);
    return {
      revision: layer0Revision,
      agentReadOnly: cfg.layer0.agentReadOnly,
      injectIntoPrompt: cfg.layer0.injectIntoPrompt,
      user: {
        filename: 'USER.md',
        path: userFile,
        exists: existsSync(userFile),
        content: userContent,
        bytes: Buffer.byteLength(userContent, 'utf8'),
        maxBytes: cfg.layer0.maxUserBytes,
        secretCheck: scanSecrets(userContent, cfg.security.rules),
      },
      memory: {
        filename: 'MEMORY.md',
        path: memoryFile,
        exists: existsSync(memoryFile),
        content: memoryContent,
        bytes: Buffer.byteLength(memoryContent, 'utf8'),
        maxBytes: cfg.layer0.maxMemoryBytes,
        secretCheck: scanSecrets(memoryContent, cfg.security.rules),
      },
    };
  }

  function saveLayer0({ userContent, memoryContent, expectedRevision }) {
    const cfg = loadConfig();
    if (expectedRevision !== undefined && expectedRevision !== layer0Revision) {
      throw new StoreError(
        'Файлы личного слоя изменились. Обновите страницу перед сохранением.',
        'CONFLICT',
        409,
      );
    }
    const nextUser = typeof userContent === 'string' ? userContent : readTextOrEmpty(userFile);
    const nextMemory = typeof memoryContent === 'string' ? memoryContent : readTextOrEmpty(memoryFile);
    const userBytes = Buffer.byteLength(nextUser, 'utf8');
    const memoryBytes = Buffer.byteLength(nextMemory, 'utf8');
    if (userBytes > cfg.layer0.maxUserBytes) {
      throw new StoreError(
        `USER.md превышает лимит (${userBytes}\u00A0Б из ${cfg.layer0.maxUserBytes}\u00A0Б). Сократите текст или увеличьте лимит в настройках.`,
      );
    }
    if (memoryBytes > cfg.layer0.maxMemoryBytes) {
      throw new StoreError(
        `MEMORY.md превышает лимит (${memoryBytes}\u00A0Б из ${cfg.layer0.maxMemoryBytes}\u00A0Б). Сократите текст или увеличьте лимит в настройках.`,
      );
    }
    if (cfg.security.blockOnSecret) {
      const scanU = scanSecrets(nextUser, cfg.security.rules);
      const scanM = scanSecrets(nextMemory, cfg.security.rules);
      if (!scanU.clean || !scanM.clean) {
        const where = !scanU.clean && !scanM.clean ? 'USER.md и MEMORY.md' : !scanU.clean ? 'USER.md' : 'MEMORY.md';
        throw new StoreError(
          `Сохранение заблокировано сканером секретов: найдены чувствительные данные в ${where}. Удалите ключи и пароли из текста.`,
          'SECRET_DETECTED',
          422,
        );
      }
    }
    ensureDir(dataDir);
    atomicWriteText(userFile, nextUser);
    atomicWriteText(memoryFile, nextMemory);
    layer0Revision += 1;
    return readLayer0();
  }

  function loadDrafts() {
    const cfg = loadConfig();
    const stamp = fileStamp(draftsFile);
    if (!draftsCache || stamp !== draftsStamp) {
      const raw = readJsonOrNull(draftsFile);
      const arr = Array.isArray(raw?.items) ? raw.items : [];
      draftsCache = arr.map((item) => normalizeDraft(item, cfg.security.rules));
      draftsStamp = stamp;
    }
    return draftsCache.map((item) => structuredClone(item));
  }

  function persistDrafts(items) {
    ensureDir(dataDir);
    atomicWriteText(draftsFile, JSON.stringify({ version: 1, items }, null, 2));
    draftsCache = items;
    draftsStamp = fileStamp(draftsFile);
  }

  function upsertDraft(input) {
    const cfg = loadConfig();
    const items = loadDrafts();
    const title = sanitizeString(input.title, 180, '');
    if (!title) throw new StoreError('Укажите заголовок черновика.');
    const content = typeof input.content === 'string' ? input.content : '';
    if (Buffer.byteLength(content, 'utf8') > MAX_DRAFT_BYTES) {
      throw new StoreError('Текст черновика превышает допустимый размер 128\u00A0КиБ.');
    }
    const targetPath = sanitizeRelativeFolder(input.targetPath || '');
    if (!targetPath) throw new StoreError('Укажите путь раздела в пространстве DocWiki (например, projects/sample/note).');

    const now = new Date().toISOString();
    const idx = input.id ? items.findIndex((d) => d.id === input.id) : -1;

    if (idx >= 0) {
      const existing = items[idx];
      if (input.expectedRevision !== undefined && input.expectedRevision !== existing.revision) {
        throw new StoreError('Черновик был изменён. Обновите список перед сохранением.', 'CONFLICT', 409);
      }
      const updated = normalizeDraft(
        {
          ...existing,
          title,
          targetPath,
          spaceId: sanitizeString(input.spaceId, 80, existing.spaceId) || cfg.connection.spaceId,
          layer: input.layer || existing.layer,
          summary: input.summary !== undefined ? input.summary : existing.summary,
          contentDir: input.contentDir !== undefined ? input.contentDir : (existing.contentDir || ''),
          content,
          status: input.status || (existing.status === 'published' ? 'review' : existing.status),
          updatedAt: now,
          revision: existing.revision + 1,
          validation: input.validation !== undefined ? input.validation : null,
        },
        cfg.security.rules,
      );
      items[idx] = updated;
      persistDrafts(items);
      return structuredClone(updated);
    }

    const created = normalizeDraft(
      {
        id: randomUUID(),
        title,
        targetPath,
        spaceId: sanitizeString(input.spaceId, 80, cfg.connection.spaceId) || cfg.connection.spaceId,
        layer: input.layer || 'project',
        source: input.source || 'manual',
        status: 'review',
        summary: input.summary || '',
        contentDir: input.contentDir || '',
        content,
        createdAt: now,
        updatedAt: now,
        revision: 0,
        validation: null,
      },
      cfg.security.rules,
    );
    items.unshift(created);
    persistDrafts(items);
    return structuredClone(created);
  }

  function validateDraftLocal(draftId) {
    const cfg = loadConfig();
    const items = loadDrafts();
    const idx = items.findIndex((d) => d.id === draftId);
    if (idx < 0) throw new StoreError('Черновик не найден.', 'NOT_FOUND', 404);
    const draft = items[idx];
    const issues = [];
    const scan = scanSecrets(draft.content, cfg.security.rules);
    if (!scan.clean) {
      issues.push({
        severity: 'error',
        code: 'SECRET_DETECTED',
        message: `Найдены возможные секреты (${scan.count}) — отправка в DocWiki заблокирована до очистки.`,
      });
    }
    if (!draft.title || draft.title.length < 3) {
      issues.push({ severity: 'error', code: 'SHORT_TITLE', message: 'Заголовок слишком короткий (минимум 3 символа).' });
    }
    if (!draft.content.trim() || draft.content.trim().length < 20) {
      issues.push({ severity: 'warn', code: 'SHORT_BODY', message: 'Текст черновика почти пуст — добавьте контекст или ссылки.' });
    }
    if (draft.layer === 'personal' && cfg.layer0.agentReadOnly) {
      issues.push({
        severity: 'warn',
        code: 'PERSONAL_LOCKED',
        message: 'Личный слой защищён от автозаписи — требуется явное подтверждение владельца.',
      });
    }
    const duplicate = items.find(
      (other) =>
        other.id !== draft.id &&
        (other.spaceId || cfg.connection.spaceId) === (draft.spaceId || cfg.connection.spaceId) &&
        other.title.toLowerCase() === draft.title.toLowerCase(),
    );
    if (duplicate) {
      issues.push({
        severity: 'warn',
        code: 'DUPLICATE_TITLE',
        message: `В очереди уже есть другой черновик с названием «${draft.title}».`,
      });
    }
    const ok = !issues.some((i) => i.severity === 'error');
    const updated = normalizeDraft(
      {
        ...draft,
        status: ok ? 'validated' : 'review',
        updatedAt: new Date().toISOString(),
        revision: draft.revision + 1,
        validation: {
          ok,
          checkedAt: new Date().toISOString(),
          issues,
        },
      },
      cfg.security.rules,
    );
    items[idx] = updated;
    persistDrafts(items);
    return structuredClone(updated);
  }

  function deleteDraft(draftId) {
    const items = loadDrafts();
    const next = items.filter((d) => d.id !== draftId);
    if (next.length === items.length) {
      throw new StoreError('Черновик не найден.', 'NOT_FOUND', 404);
    }
    persistDrafts(next);
    return { deletedId: draftId, remaining: next.length };
  }

  function markDraftRemote(draftId, remotePatch, nextStatus) {
    const cfg = loadConfig();
    const items = loadDrafts();
    const idx = items.findIndex((d) => d.id === draftId);
    if (idx < 0) throw new StoreError('Черновик не найден.', 'NOT_FOUND', 404);
    const draft = items[idx];
    const updated = normalizeDraft(
      {
        ...draft,
        spaceId: remotePatch.spaceId || draft.spaceId || cfg.connection.spaceId,
        status: nextStatus || draft.status,
        updatedAt: new Date().toISOString(),
        revision: draft.revision + 1,
        remote: {
          ...(draft.remote || {}),
          ...remotePatch,
        },
      },
      cfg.security.rules,
    );
    items[idx] = updated;
    persistDrafts(items);
    return structuredClone(updated);
  }

  function saveBinding(workspacePath, binding, expectedRevision) {
    const current = loadConfig();
    const cleanWs = sanitizeString(workspacePath, 512, '');
    if (!cleanWs) throw new StoreError('Не указан путь рабочей области.');
    const nextBindings = { ...current.bindings };
    if (binding === null) {
      delete nextBindings[cleanWs];
    } else {
      const memoryPath = sanitizeRelativeFolder(binding.memoryPath || '');
      const sharedPaths = Array.isArray(binding.sharedPaths)
        ? [...new Set(binding.sharedPaths.map((s) => sanitizeRelativeFolder(s)).filter(Boolean))].slice(0, 16)
        : [];
      nextBindings[cleanWs] = {
        memoryPath,
        sharedPaths,
        enabled: binding.enabled !== false,
        readOnlyShared: binding.readOnlyShared !== false,
        note: sanitizeString(binding.note, 400, ''),
        updatedAt: new Date().toISOString(),
      };
    }
    return saveConfig({ bindings: nextBindings }, expectedRevision);
  }

  function readLint() {
    return readJsonOrNull(lintFile);
  }

  function saveLint(report) {
    ensureDir(dataDir);
    atomicWriteText(lintFile, JSON.stringify(report, null, 2));
    return report;
  }

  return {
    dataDir,
    loadConfig: () => structuredClone(loadConfig()),
    saveConfig,
    readLayer0,
    saveLayer0,
    loadDrafts,
    upsertDraft,
    validateDraftLocal,
    markDraftRemote,
    deleteDraft,
    saveBinding,
    readLint,
    saveLint,
  };
}
