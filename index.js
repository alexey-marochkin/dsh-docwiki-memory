/**
 * Серверная часть плагина «Память DocWiki» (@devos-dsh/dsh-docwiki-memory).
 * Обеспечивает авторизованный HTTP-маршрут /api/docwiki-memory, интеграцию с живыми
 * сервисами DSH (mcpManager, workspaceRegistry, llm, systemPrompt), сканер секретов
 * и безопасную проверку опционального локального Git-зеркала.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createStore, StoreError } from './lib/store.js';
import { SECRET_RULE_DEFS, scanSecrets } from './lib/secrets.js';
import { inspectMirror, pullMirrorReadOnly, runLintCheck } from './lib/git-mirror.js';
import { createDocwikiClient, readGrantMetadata } from './lib/docwiki-mcp.js';
import { registerMemoryTools } from './lib/tools.js';

export const name = 'docwiki-memory';
export const inject = ['connection'];
export const ROUTE_PATH = '/api/docwiki-memory';

const MAX_REQUEST_BYTES = 512 * 1024;
const VERSION = '0.2.1';

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

function getOptionalService(ctx, key) {
  if (!ctx) return undefined;
  try {
    if (typeof ctx.get === 'function') {
      const val = ctx.get(key);
      if (val !== undefined && val !== null) return val;
    }
  } catch {
    // Сервис может отсутствовать в минимальном профиле.
  }
  try {
    return ctx[key];
  } catch {
    return undefined;
  }
}

/** Считывает состояние подключённых MCP-серверов DSH без побочных эффектов. */
export function readMcpSnapshot(ctx, targetName) {
  const manager = getOptionalService(ctx, 'mcpManager');
  if (!manager || typeof manager.list !== 'function') {
    return {
      available: false,
      servers: [],
      selected: null,
      ready: false,
      suggestedName: null,
      canAuthorize: false,
    };
  }
  let raw = [];
  try {
    raw = manager.list() || [];
  } catch {
    raw = [];
  }

  const servers = raw.map((entry) => {
    const st = entry?.status || {};
    const auth = entry?.authorization || null;
    return {
      name: String(entry?.name || ''),
      configured: Boolean(entry?.configured),
      state: String(st.state || 'unknown'),
      toolCount: typeof st.toolCount === 'number' ? st.toolCount : null,
      connectedAt: typeof st.connectedAt === 'number' ? st.connectedAt : null,
      lastError: typeof st.lastError === 'string' ? st.lastError : (auth?.lastError || null),
      reason: typeof st.reason === 'string' ? st.reason : null,
      authPhase: auth?.phase || null,
      authAttemptId: auth?.id || null,
      authorizationUrl: auth?.authorizationUrl || null,
    };
  });

  const wanted = typeof targetName === 'string' ? targetName.trim().toLowerCase() : '';
  const selected = servers.find((s) => s.name.toLowerCase() === wanted) || null;
  const suggested =
    selected ||
    servers.find((s) => /docwiki|wiki/i.test(s.name)) ||
    null;

  return {
    available: true,
    servers,
    selected,
    ready: Boolean(selected && selected.state === 'connected'),
    suggestedName: suggested ? suggested.name : null,
    canAuthorize: typeof manager.startAuthorization === 'function',
  };
}

// Регистрируем только отсутствующее подключение из сохранённых настроек, не меняя чужие записи.
function ensureDocwikiServer(manager, connection) {
  const { mcpServerName: name, credentialKey, scopes } = connection;
  const existing = manager.list().find(row => row.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    if (existing.status?.state === 'disabled') throw new StoreError('Включите сервер в настройках MCP DSH.', 'MCP_DISABLED', 409);
    return existing.name;
  }
  if (typeof manager.register !== 'function') throw new StoreError('DSH не поддерживает создание MCP.', 'MCP_UNAVAILABLE', 503);
  const endpoint = connection.activeTarget === 'stage' ? connection.stageUrl : connection.serverUrl;
  if (!endpoint) throw new StoreError('Укажите адрес MCP вашей организации в настройках DocWiki.', 'MCP_URL_REQUIRED', 400);
  const url = new URL(endpoint);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) || url.username || url.password || url.hash || url.search) {
    throw new StoreError('Укажите HTTPS-адрес DocWiki MCP без реквизитов и параметров.', 'INVALID_MCP_URL', 400);
  }
  manager.register(name, { transport: 'streamable-http', url: url.href,
    oauth: { credentialKey, ...(scopes?.length ? { scope: scopes.join(' ') } : {}) } });
  return name;
}

/** Читает .docwiki.json из корня зарегистрированной рабочей области. */
function readWorkspaceDocwikiJson(wsPath) {
  const filePath = join(wsPath, '.docwiki.json');
  if (!existsSync(filePath)) {
    return { hasDocwikiJson: false, docwikiJson: null, docwikiJsonError: null };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { hasDocwikiJson: true, docwikiJson: null, docwikiJsonError: 'Ожидался JSON-объект.' };
    }
    return {
      hasDocwikiJson: true,
      docwikiJson: {
        space: typeof raw.space === 'string' ? raw.space : '',
        memory: typeof raw.memory === 'string' ? raw.memory : '',
        shared: Array.isArray(raw.shared) ? raw.shared.filter((s) => typeof s === 'string') : [],
      },
      docwikiJsonError: null,
    };
  } catch (err) {
    return {
      hasDocwikiJson: true,
      docwikiJson: null,
      docwikiJsonError: err?.message || 'Ошибка чтения .docwiki.json',
    };
  }
}

/** Собирает живой список рабочих областей DSH и сопоставляет их с привязками памяти. */
export function readWorkspacesSnapshot(ctx, config) {
  const registry = getOptionalService(ctx, 'workspaceRegistry');
  const bindings = config?.bindings || {};
  const list = [];

  if (registry && typeof registry.list === 'function') {
    let workspaces = [];
    try {
      workspaces = registry.list() || [];
    } catch {
      workspaces = [];
    }
    for (const ws of workspaces) {
      if (!ws?.path) continue;
      const meta = readWorkspaceDocwikiJson(ws.path);
      const saved = bindings[ws.path] || null;
      list.push({
        id: String(ws.id || ws.path),
        title: String(ws.title || ws.path),
        path: String(ws.path),
        sessionCount: Array.isArray(ws.sessionIds) ? ws.sessionIds.length : 0,
        hasDocwikiJson: meta.hasDocwikiJson,
        docwikiJson: meta.docwikiJson,
        docwikiJsonError: meta.docwikiJsonError,
        binding: saved,
      });
    }
  }

  // Добавляем привязки, путь которых сейчас не зарегистрирован в списке областей.
  const knownPaths = new Set(list.map((w) => w.path));
  for (const [wsPath, binding] of Object.entries(bindings)) {
    if (knownPaths.has(wsPath)) continue;
    list.push({
      id: wsPath,
      title: wsPath.split(/[\\/]/).filter(Boolean).pop() || wsPath,
      path: wsPath,
      sessionCount: 0,
      hasDocwikiJson: false,
      docwikiJson: null,
      docwikiJsonError: null,
      binding,
      detached: true,
    });
  }

  return list;
}

/** Читает доступные провайдеры и модели из ctx.llm для выбора модели фонового разборщика. */
export async function readModelsCatalog(ctx) {
  const llm = getOptionalService(ctx, 'llm');
  if (!llm || typeof llm.listProviders !== 'function') {
    return { available: false, providers: [] };
  }
  let providers = [];
  try {
    providers = llm.listProviders() || [];
  } catch {
    return { available: false, providers: [] };
  }

  const groups = await Promise.all(
    providers.map(async (provider) => {
      try {
        const models = typeof llm.listModels === 'function' ? await llm.listModels(provider.id) : [];
        return {
          id: String(provider.id),
          name: String(provider.displayName || provider.name || provider.id),
          isLocal: /local|ollama|lmstudio|vllm|qwen/i.test(`${provider.id} ${provider.displayName || ''}`),
          models: (models || []).map((m) => ({
            id: String(m.id),
            name: String(m.name || m.id),
          })),
        };
      } catch {
        return {
          id: String(provider.id),
          name: String(provider.displayName || provider.name || provider.id),
          isLocal: /local|ollama|lmstudio|vllm|qwen/i.test(`${provider.id} ${provider.displayName || ''}`),
          models: [],
        };
      }
    }),
  );

  return { available: true, providers: groups };
}

/**
 * Строит секцию системного промпта: по умолчанию передаёт ТОЛЬКО краткое описание инструментов
 * и возможности поиска/сохранения в памяти (0 байт содержимого памяти без запроса).
 * Полный текст USER.md / MEMORY.md добавляется только если пользователь явно включил injectIntoPrompt.
 */
export function renderLayer0Prompt(store) {
  const cfg = store.loadConfig();
  const wantRouting = cfg.layer0.routingGuidance !== false;
  const wantLayer0Body = Boolean(cfg.layer0.injectIntoPrompt);
  if (!wantRouting && !wantLayer0Body) return '';

  const spaceDesc = cfg.connection.spaceId
    ? `в пространстве DocWiki «${cfg.connection.spaceTitle || cfg.connection.spaceId}»`
    : 'в DocWiki (выберите пространство в панели «Память DocWiki»)';

  const routingBlock = [
    '## Инженерная память DocWiki',
    `Подключена долговременная память ${spaceDesc}. Записи памяти не загружаются в контекст автоматически — обращайся к ним только по необходимости:`,
    '- поиск и чтение знаний по проектам, стендам и инфраструктуре: `docwiki_memory_search`, `docwiki_memory_get_page`;',
    '- чтение личного профиля и правил владельца (`USER.md` / `MEMORY.md`) по запросу: `docwiki_memory_layer0` (`action: "read"`);',
    '- сохранение новых проверенных решений и выводов в память: `docwiki_memory_save` (проверяет секреты, валидирует разметку и сразу публикует страницу в DocWiki). Не выдумывай отсутствующие исторические факты.',
  ].join('\n');

  if (!wantLayer0Body) {
    return routingBlock;
  }

  const layer0 = store.readLayer0();
  const parts = [];
  if (layer0.user.content.trim()) {
    parts.push(`### USER.md (Профиль владельца)\n${layer0.user.content.trim()}`);
  }
  if (layer0.memory.content.trim()) {
    parts.push(`### MEMORY.md (Постоянные правила)\n${layer0.memory.content.trim()}`);
  }
  if (parts.length === 0) return routingBlock;
  const policyLine = cfg.layer0.agentReadOnly
    ? 'Личный слой защищён от автозаписи: не изменяй USER.md и MEMORY.md без прямого согласия пользователя.'
    : 'Обновления личного слоя фиксируй аккуратно и без секретов.';
  return `${routingBlock}\n\n${policyLine}\n\n${parts.join('\n\n')}`;
}

/** Формирует аккуратный заголовок заметки из первой строки или заголовка Markdown. */
export function deriveNoteTitle(text, fallback = 'Заметка из диалога') {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  for (const raw of lines) {
    const cleaned = raw
      .replace(/^#{1,6}\s+/, '')
      .replace(/^[-*>]\s+/, '')
      .replace(/[*_`~]/g, '')
      .replace(/[<>:"/\\|?*]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 4) {
      return cleaned.length > 105 ? `${cleaned.slice(0, 102).trim()}…` : cleaned;
    }
  }
  return fallback;
}

/** Сопоставляет путь рабочей области (cwd) с настроенными в плагине привязками разделов памяти. */
export function matchBindingForCwd(cfg, cwd) {
  const rawCwd = typeof cwd === 'string' ? cwd.trim() : '';
  if (!rawCwd || !cfg?.bindings) return null;
  const norm = (p) => resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  let targetNorm = '';
  try {
    targetNorm = norm(rawCwd);
  } catch {
    return null;
  }
  let best = null;
  for (const [wsPath, binding] of Object.entries(cfg.bindings)) {
    if (!binding || binding.enabled === false || !binding.memoryPath) continue;
    let wsNorm = '';
    try {
      wsNorm = norm(wsPath);
    } catch {
      continue;
    }
    if (targetNorm === wsNorm || targetNorm.startsWith(`${wsNorm}/`)) {
      if (!best || wsNorm.length > best.wsNorm.length) {
        best = { wsPath, wsNorm, memoryPath: binding.memoryPath.trim(), note: binding.note || '' };
      }
    }
  }
  return best;
}

function extractAssistantTextFromEvents(events, wantedMessageId) {
  if (!Array.isArray(events)) return null;
  const cleanWanted = typeof wantedMessageId === 'string' ? wantedMessageId.trim() : '';
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (!ev || ev.type !== 'assistant/message') continue;
    const msg = ev.data?.message || ev.data;
    if (!msg || typeof msg !== 'object') continue;
    const msgId = typeof msg.id === 'string' ? msg.id : '';
    if (cleanWanted && msgId !== cleanWanted) continue;
    const blocks = Array.isArray(msg.content) ? msg.content : [];
    const text = blocks
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n\n')
      .trim();
    if (text) return { messageId: msgId || cleanWanted, text };
  }
  return null;
}

function readLiveSessionAssistantMessage(session, wantedMessageId) {
  if (!session) return null;
  if (typeof session.snapshotEvents !== 'function') {
    return Array.isArray(session.events) ? extractAssistantTextFromEvents(session.events, wantedMessageId) : null;
  }
  let total = typeof session.seq === 'number' ? session.seq : 0;
  if (!total && typeof session.eventAt === 'function') {
    let low = 0;
    let high = 1;
    while (session.eventAt(high - 1) !== undefined) {
      low = high;
      high *= 2;
    }
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (session.eventAt(mid) === undefined) high = mid;
      else low = mid + 1;
    }
    total = low;
  }
  if (!total) {
    const all = session.snapshotEvents() || session.events || [];
    return extractAssistantTextFromEvents(all, wantedMessageId);
  }
  let step = 32;
  for (let end = total; end > 0;) {
    const start = Math.max(0, end - step);
    const chunk = session.snapshotEvents(start, end) || [];
    const found = extractAssistantTextFromEvents(chunk, wantedMessageId);
    if (found) return found;
    end = start;
    if (step < 256) step = Math.min(256, step * 4);
  }
  return null;
}

/** Агрегирует статистику накопленных знаний в выбранном пространстве DocWiki по слоям и привязанным проектам. */
export function computeKnowledgeStats(tree, cfg, workspaces = []) {
  const nodes = Array.isArray(tree?.nodes) ? tree.nodes : [];
  const folders = nodes.filter((n) => n.kind === 'folder');
  const pages = nodes.filter((n) => n.kind !== 'folder');
  const folderById = new Map(folders.map((f) => [f.id, f]));

  const sectionMap = new Map();
  const ensureSection = (secPath) => {
    const clean = String(secPath || '(root)').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || '(root)';
    if (!sectionMap.has(clean)) {
      const layer = clean === 'infra' || clean.startsWith('infra/')
        ? 'infra'
        : clean.startsWith('projects/')
          ? 'project'
          : 'root';
      sectionMap.set(clean, {
        path: clean,
        label: clean === 'infra'
          ? 'Общая инфраструктура'
          : clean === '(root)'
            ? 'Корень пространства'
            : clean.replace(/^projects\//, ''),
        note: '',
        layer,
        pageCount: 0,
        pages: [],
        workspaces: [],
      });
    }
    return sectionMap.get(clean);
  };

  let boundProjectsTotal = 0;
  for (const ws of workspaces) {
    if (!ws?.binding || ws.binding.enabled === false || !ws.binding.memoryPath) continue;
    boundProjectsTotal += 1;
    const sec = ensureSection(ws.binding.memoryPath.trim());
    sec.workspaces.push(ws.title || ws.path);
    if (sec.layer === 'project' && ws.title) {
      sec.label = ws.binding.note || ws.title;
    }
    if (ws.binding.note && !sec.note) sec.note = ws.binding.note;
  }

  let infraPages = 0;
  let projectPages = 0;
  let otherPages = 0;

  for (const pg of pages) {
    const parentFolder = pg.parentId ? folderById.get(pg.parentId) : null;
    const secPath = parentFolder ? parentFolder.path : '(root)';
    const sec = ensureSection(secPath);
    sec.pageCount += 1;
    sec.pages.push({ id: pg.id, name: pg.name, path: pg.path });
    if (sec.layer === 'infra') infraPages += 1;
    else if (sec.layer === 'project') projectPages += 1;
    else otherPages += 1;
  }

  let coveredProjectsCount = 0;
  for (const ws of workspaces) {
    if (!ws?.binding || ws.binding.enabled === false || !ws.binding.memoryPath) continue;
    const cleanPath = ws.binding.memoryPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const sec = sectionMap.get(cleanPath);
    if (sec && sec.pageCount > 0) coveredProjectsCount += 1;
  }

  const sections = [...sectionMap.values()].sort((a, b) => {
    if (b.pageCount !== a.pageCount) return b.pageCount - a.pageCount;
    return a.label.localeCompare(b.label, 'ru');
  });

  return {
    spaceId: String(tree?.spaceId || cfg?.connection?.spaceId || ''),
    spaceTitle: String(cfg?.connection?.spaceTitle || tree?.spaceId || ''),
    revision: String(tree?.revision || ''),
    homePageId: String(tree?.homePageId || ''),
    sampledAt: new Date().toISOString(),
    totalPages: pages.length,
    totalFolders: folders.length,
    openRemoteDrafts: Array.isArray(tree?.remoteDrafts) ? tree.remoteDrafts.length : 0,
    infraPages,
    projectPages,
    otherPages,
    boundProjectsTotal,
    coveredProjectsCount,
    sections,
    nodes,
    remoteDrafts: Array.isArray(tree?.remoteDrafts) ? tree.remoteDrafts : [],
  };
}

/** Создаёт единый сериализованный сервис действий плагина для HTTP API и агентских инструментов. */
export function createMemoryActions(ctx, store, hooks = {}) {
  let queue = Promise.resolve();
  let cachedClientKey = '';
  let cachedClient = null;
  let statsCache = null;
  let statsCacheSpaceId = '';
  let statsCacheAt = 0;
  let pendingStats = null;

  function invalidateStatsCache() {
    pendingStats = null;
    statsCache = null;
    statsCacheSpaceId = '';
    statsCacheAt = 0;
  }

  const serialized = (fn) => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  function getDocwikiClient(cfg) {
    if (hooks.docwikiClient) return hooks.docwikiClient;
    const serverUrl = cfg.connection.activeTarget === 'stage' ? cfg.connection.stageUrl : cfg.connection.serverUrl;
    const key = `${cfg.connection.mcpServerName}|${cfg.connection.credentialKey}|${serverUrl}`;
    if (!cachedClient || cachedClientKey !== key) {
      cachedClientKey = key;
      cachedClient = createDocwikiClient(ctx, {
        serverName: cfg.connection.mcpServerName,
        credentialKey: cfg.connection.credentialKey,
        serverUrl,
      });
    }
    return cachedClient;
  }

  async function buildMcpState(cfg, overrideName) {
    const name = overrideName || cfg.connection.mcpServerName;
    const base = readMcpSnapshot(ctx, name);
    const serverUrl = cfg.connection.activeTarget === 'stage' ? cfg.connection.stageUrl : cfg.connection.serverUrl;
    const grant = await readGrantMetadata(ctx, {
      serverName: name,
      credentialKey: cfg.connection.credentialKey,
      serverUrl,
    });
    return { ...base, grant };
  }

  async function buildSnapshot() {
    const config = store.loadConfig();
    const layer0 = store.readLayer0();
    const drafts = store.loadDrafts();
    const lint = store.readLint();
    const mcp = await buildMcpState(config);
    const workspaces = readWorkspacesSnapshot(ctx, config);
    const [models, mirror] = await Promise.all([
      readModelsCatalog(ctx),
      config.mirror.repoPath ? inspectMirror(config.mirror.repoPath) : Promise.resolve({ configured: false, available: false, isGitRepo: false }),
    ]);

    return {
      version: VERSION,
      dataDir: store.dataDir,
      config,
      layer0,
      drafts,
      lint,
      mcp,
      workspaces,
      models,
      mirror,
      knowledgeStats: statsCache && statsCacheSpaceId === config.connection.spaceId ? statsCache : null,
      secretRules: SECRET_RULE_DEFS.map(({ id, severity, labelRu, labelEn }) => ({
        id,
        severity,
        labelRu,
        labelEn,
      })),
    };
  }

  async function getStatus() {
    const cfg = store.loadConfig();
    const layer0 = store.readLayer0();
    const drafts = store.loadDrafts();
    const mcp = await buildMcpState(cfg);
    const counts = { total: drafts.length, review: 0, validated: 0, sent: 0, published: 0, rejected: 0 };
    for (const d of drafts) {
      if (counts[d.status] !== undefined) counts[d.status] += 1;
    }
    return {
      version: VERSION,
      space: {
        spaceId: cfg.connection.spaceId,
        spaceTitle: cfg.connection.spaceTitle,
        spaceOrganizationId: cfg.connection.spaceOrganizationId,
        activeTarget: cfg.connection.activeTarget,
        autoPublish: cfg.connection.autoPublish !== false,
        blockAutoPublish: cfg.connection.blockAutoPublish,
        validateBeforeSend: cfg.connection.validateBeforeSend,
      },
      mcp: {
        serverName: cfg.connection.mcpServerName,
        ready: mcp.ready,
        state: mcp.selected?.state || 'unknown',
        toolCount: mcp.selected?.toolCount ?? null,
        scopes: mcp.grant?.scopes || [],
      },
      layer0: {
        routingGuidance: cfg.layer0.routingGuidance !== false,
        injectIntoPrompt: layer0.injectIntoPrompt,
        agentReadOnly: layer0.agentReadOnly,
        userBytes: layer0.user.bytes,
        memoryBytes: layer0.memory.bytes,
      },
      drafts: counts,
      bindingsCount: Object.keys(cfg.bindings || {}).length,
      bindings: cfg.bindings || {},
    };
  }

  async function upsertDraft(draftInput) {
    return serialized(async () => {
      const draft = store.upsertDraft(draftInput || {});
      if (draftInput?.pageId && typeof draftInput.pageId === 'string' && draftInput.pageId.trim()) {
        const marked = store.markDraftRemote(draft.id, { pageId: draftInput.pageId.trim() }, draft.status);
        return { draft: marked, drafts: store.loadDrafts() };
      }
      return { draft, drafts: store.loadDrafts() };
    });
  }

  async function sendDraftToDocwiki(input, extra = {}) {
    return serialized(async () => {
      const cfg = store.loadConfig();
      const draft = store.validateDraftLocal(String(input.draftId || ''));
      if (!draft.secretCheck.clean && cfg.security.blockOnSecret) {
        throw new StoreError(
          `Отправка заблокирована: в черновике обнаружены секреты (${draft.secretCheck.count}).`,
          'SECRET_DETECTED',
          422,
        );
      }
      const mcp = await buildMcpState(cfg);
      if (!mcp.ready && !hooks.docwikiClient) {
        throw new StoreError(
          `Общий MCP-сервер «${cfg.connection.mcpServerName}» не подключён. Выполните вход через OAuth на вкладке «Подключение».`,
          'MCP_NOT_CONNECTED',
          503,
        );
      }
      const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || draft.spaceId || cfg.connection.spaceId;
      if (!spaceId) {
        throw new StoreError('Сначала выберите или создайте пространство DocWiki для памяти.', 'SPACE_REQUIRED', 400);
      }
      const client = getDocwikiClient(cfg);
      const explicitPageId = typeof input.pageId === 'string' ? input.pageId.trim() : '';
      const canReuseRemoteDraft =
        draft.status !== 'published' &&
        draft.remote?.spaceId === spaceId &&
        (!explicitPageId || !draft.remote?.pageId || draft.remote.pageId === explicitPageId) &&
        typeof draft.remote?.draftId === 'string' &&
        Boolean(draft.remote.draftId.trim());
      const remote = await client.createAndValidateDraft(
        {
          spaceId,
          name: draft.title,
          parentId: typeof input.parentId === 'string' ? input.parentId.trim() : '',
          targetPath: draft.targetPath || '',
          pageId: explicitPageId || draft.remote?.pageId || '',
          existingDraftId: canReuseRemoteDraft ? draft.remote.draftId.trim() : '',
          existingRevision: canReuseRemoteDraft ? String(draft.remote.revision || '').trim() : '',
          text: draft.content,
          contentDir: draft.contentDir || '',
          attachments: Array.isArray(input.attachments) ? input.attachments : [],
          validate: cfg.connection.validateBeforeSend,
        },
        extra,
      );
      const updated = store.markDraftRemote(
        draft.id,
        {
          spaceId: remote.spaceId,
          pageId: remote.pageId,
          draftId: remote.draftId,
          revision: remote.revision,
          webUrl: remote.webUrl,
          sentAt: new Date().toISOString(),
          validation: remote.validation || null,
          validationWarning: remote.validationWarning || '',
        },
        'sent',
      );
      return { draft: updated, remote, drafts: store.loadDrafts() };
    });
  }

  async function publishDraftInDocwiki(input, extra = {}) {
    return serialized(async () => {
      const cfg = store.loadConfig();
      const allowedByPolicy = cfg.connection.autoPublish !== false && input.confirmed !== false;
      if (!input.confirmed && !allowedByPolicy) {
        throw new StoreError('Публикация страницы в DocWiki требует явного подтверждения пользователя.', 'CONFIRMATION_REQUIRED', 400);
      }
      const drafts = store.loadDrafts();
      const draft = drafts.find((d) => d.id === String(input.draftId || ''));
      if (!draft) throw new StoreError('Черновик не найден.', 'NOT_FOUND', 404);
      if (!draft.secretCheck.clean && cfg.security.blockOnSecret) {
        throw new StoreError('Публикация заблокирована: в черновике обнаружены секреты.', 'SECRET_DETECTED', 422);
      }
      if (!draft.remote?.draftId || !draft.remote?.revision) {
        throw new StoreError('Сначала отправьте черновик в DocWiki, чтобы получить его ревизию для публикации.', 'DRAFT_NOT_SENT', 409);
      }
      const spaceId = draft.remote.spaceId || draft.spaceId || cfg.connection.spaceId;
      const client = getDocwikiClient(cfg);
      const published = await client.publishDraft(
        {
          spaceId,
          draftId: draft.remote.draftId,
          expectedRevision: draft.remote.revision,
          pageId: draft.remote.pageId || '',
        },
        extra,
      );
      const updated = store.markDraftRemote(
        draft.id,
        {
          spaceId: published.spaceId || spaceId,
          pageId: published.pageId || draft.remote.pageId,
          revision: published.revision || draft.remote.revision,
          publishedAt: new Date().toISOString(),
          publishedWebUrl: published.webUrl || draft.remote.webUrl,
        },
        'published',
      );
      invalidateStatsCache();
      return { draft: updated, published, drafts: store.loadDrafts() };
    });
  }

  /** Читает текст сообщения ассистента и контекст рабочей области сессии (для кнопки сохранения под сообщением в чате). */
  async function getAssistantMessage(input = {}, extra = {}) {
    const cfg = store.loadConfig();
    const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
    const messageId = typeof input.messageId === 'string' ? input.messageId.trim() : '';
    let found = null;
    let cwd = typeof input.workspacePath === 'string' ? input.workspacePath.trim() : '';

    if (sessionId) {
      const agentsSvc = getOptionalService(ctx, 'agents');
      const liveAgent = typeof agentsSvc?.get === 'function' ? agentsSvc.get(sessionId) : undefined;
      if (liveAgent?.session) {
        if (!cwd && typeof liveAgent.session.header?.cwd === 'string') {
          cwd = liveAgent.session.header.cwd.trim();
        }
        found = readLiveSessionAssistantMessage(liveAgent.session, messageId);
      }
      if (!found) {
        const sessionQuery = getOptionalService(ctx, 'sessionQuery');
        if (sessionQuery && typeof sessionQuery.observeSession === 'function') {
          let obs = null;
          try {
            obs = await sessionQuery.observeSession(
              sessionId,
              extra?.signal ? { signal: extra.signal, projectionMode: 'none' } : { projectionMode: 'none' },
            );
            if (!cwd && typeof obs?.header?.cwd === 'string') cwd = obs.header.cwd.trim();
            found = extractAssistantTextFromEvents(obs?.events || [], messageId);
          } catch {
            // Сессия ещё не сброшена на диск или недоступна.
          } finally {
            try { obs?.[Symbol.dispose]?.(); } catch { /* noop */ }
          }
        } else if (sessionQuery && typeof sessionQuery.readSession === 'function') {
          try {
            const log = await sessionQuery.readSession(sessionId);
            if (!cwd && typeof log?.session?.cwd === 'string') cwd = log.session.cwd.trim();
            found = extractAssistantTextFromEvents(log?.events || [], messageId);
          } catch {
            // Игнорируем ошибку чтения архива.
          }
        }
      }
    }

    const matched = matchBindingForCwd(cfg, cwd);
    const workspaces = readWorkspacesSnapshot(ctx, cfg);
    const boundSections = [];
    const seenPaths = new Set();
    if (matched?.memoryPath) {
      seenPaths.add(matched.memoryPath);
      boundSections.push({
        value: `docwiki:${matched.memoryPath}`,
        targetPath: matched.memoryPath,
        label: `${matched.memoryPath} (текущий проект)`,
      });
    }
    for (const ws of workspaces) {
      const mp = ws.binding?.enabled !== false ? (ws.binding?.memoryPath || '').trim() : '';
      if (mp && !seenPaths.has(mp)) {
        seenPaths.add(mp);
        boundSections.push({
          value: `docwiki:${mp}`,
          targetPath: mp,
          label: `${mp} (${ws.binding?.note || ws.title})`,
        });
      }
    }
    for (const stdPath of ['infra', 'inbox']) {
      if (!seenPaths.has(stdPath)) {
        seenPaths.add(stdPath);
        boundSections.push({
          value: `docwiki:${stdPath}`,
          targetPath: stdPath,
          label: stdPath === 'infra' ? 'infra (общая инфраструктура)' : 'inbox (входящие заметки)',
        });
      }
    }

    const text = found?.text || '';
    const suggestedPath = matched?.memoryPath || 'inbox';
    return {
      found: Boolean(found && text),
      sessionId,
      messageId: found?.messageId || messageId,
      text,
      cwd,
      suggestedTitle: text ? deriveNoteTitle(text) : '',
      suggestedPath,
      autoPublish: cfg.connection.autoPublish !== false,
      spaceId: cfg.connection.spaceId,
      spaceTitle: cfg.connection.spaceTitle,
      mcpReady: (await buildMcpState(cfg)).ready || Boolean(hooks.docwikiClient),
      destinations: [
        ...boundSections,
        { value: 'layer0:memory', targetPath: 'MEMORY.md', label: 'MEMORY.md (постоянные рабочие правила)' },
        { value: 'layer0:user', targetPath: 'USER.md', label: 'USER.md (личный профиль владельца)' },
      ],
    };
  }

  /**
   * Единое сохранение знания в память: проверяет секреты, подбирает раздел проекта,
   * валидирует в DocWiki и при отсутствии ошибок сразу публикует страницу без ручной очереди.
   */
  async function saveMemory(input = {}, extra = {}) {
    const destination = typeof input.destination === 'string' ? input.destination.trim() : 'docwiki';
    let content = typeof input.content === 'string' ? input.content : '';
    let contentDir = typeof input.contentDir === 'string' ? input.contentDir : '';
    if (typeof input.contentPath === 'string' && input.contentPath.trim()) {
      const abs = resolve(input.contentPath.trim());
      content = readFileSync(abs, 'utf8');
      contentDir = dirname(abs);
    }
    if (!content.trim()) {
      throw new StoreError('Текст заметки для сохранения в память не может быть пустым.', 'INVALID_INPUT', 400);
    }

    // Запись в локальный личный слой (MEMORY.md / USER.md)
    if (destination === 'layer0:memory' || destination === 'layer0:user') {
      return serialized(async () => {
        const current = store.readLayer0();
        const entry = content.trim();
        const isUser = destination === 'layer0:user';
        const prevText = (isUser ? current.user.content : current.memory.content).trim();
        const bullet = entry.startsWith('-') || entry.startsWith('#') ? entry : `- ${entry}`;
        const nextText = prevText ? `${prevText}\n${bullet}\n` : `${bullet}\n`;
        const saved = store.saveLayer0(
          isUser
            ? { userContent: nextText, expectedRevision: current.revision }
            : { memoryContent: nextText, expectedRevision: current.revision },
        );
        hooks.onConfigChanged?.(store.loadConfig());
        return {
          outcome: 'layer0',
          target: isUser ? 'USER.md' : 'MEMORY.md',
          bytes: isUser ? saved.user.bytes : saved.memory.bytes,
          layer0: saved,
        };
      });
    }

    // Запись в базу знаний DocWiki
    const cfg = store.loadConfig();
    let targetPath = typeof input.targetPath === 'string' ? input.targetPath.trim() : '';
    if (!targetPath && destination.startsWith('docwiki:')) {
      targetPath = destination.slice('docwiki:'.length).trim();
    }
    if (!targetPath) {
      const agentCwd = extra?.agent?.session?.header?.cwd || input.workspacePath || '';
      const matched = matchBindingForCwd(cfg, agentCwd);
      targetPath = matched?.memoryPath || 'inbox';
    }
    const cleanTitle = (typeof input.title === 'string' && input.title.trim()) || deriveNoteTitle(content);
    const inferredLayer = input.layer || (targetPath === 'infra' || targetPath.startsWith('infra/')
      ? 'infra'
      : targetPath.startsWith('projects/')
        ? 'project'
        : 'inbox');
    const bodyWithHeading = /^\s*#\s+/.test(content) ? content : `# ${cleanTitle}\n\n${content.trim()}\n`;

    const upserted = await upsertDraft({
      id: input.id,
      title: cleanTitle,
      targetPath,
      layer: inferredLayer,
      summary: input.summary || '',
      source: input.source || 'session',
      spaceId: input.spaceId || cfg.connection.spaceId,
      contentDir,
      content: bodyWithHeading,
      pageId: input.pageId || '',
    });

    const sent = await sendDraftToDocwiki(
      {
        draftId: upserted.draft.id,
        spaceId: input.spaceId || cfg.connection.spaceId,
        parentId: input.parentId || '',
        pageId: input.pageId || '',
        attachments: Array.isArray(input.attachments) ? input.attachments : [],
      },
      extra,
    );

    const remoteIssues = Array.isArray(sent.remote?.validation?.issues) ? sent.remote.validation.issues : [];
    const wantAutoPublish = typeof input.autoPublish === 'boolean'
      ? input.autoPublish
      : cfg.connection.autoPublish !== false;

    if (wantAutoPublish && remoteIssues.length === 0) {
      const pub = await publishDraftInDocwiki(
        { draftId: sent.draft.id, confirmed: true },
        extra,
      );
      return {
        outcome: 'published',
        draft: pub.draft,
        published: pub.published,
        remote: sent.remote,
        validationIssues: [],
        drafts: pub.drafts,
      };
    }

    return {
      outcome: 'draft',
      reason: remoteIssues.length > 0 ? 'validation_issues' : 'manual_publish_mode',
      draft: sent.draft,
      remote: sent.remote,
      validationIssues: remoteIssues,
      drafts: sent.drafts,
    };
  }

  async function searchDocwiki(input, extra = {}) {
    const cfg = store.loadConfig();
    const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || cfg.connection.spaceId;
    const client = getDocwikiClient(cfg);
    return client.searchMemory(
      {
        spaceId,
        query: input.query,
        cursor: typeof input.cursor === 'string' ? input.cursor : '',
        mode: input.mode === 'scan' ? 'scan' : 'indexed',
      },
      extra,
    );
  }

  async function getDocwikiPage(input, extra = {}) {
    const cfg = store.loadConfig();
    const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || cfg.connection.spaceId;
    const client = getDocwikiClient(cfg);
    const page = await client.getPage({ spaceId, pageId: input.pageId }, extra);
    return { page };
  }

  async function inspectSpaceTree(input = {}, extra = {}) {
    const cfg = store.loadConfig();
    const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || cfg.connection.spaceId;
    const client = getDocwikiClient(cfg);
    return client.inspectSpaceTree({ spaceId, maxDepth: input.maxDepth || 4 }, extra);
  }

  async function getKnowledgeStats(input = {}, extra = {}) {
    const cfg = store.loadConfig();
    const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || cfg.connection.spaceId;
    if (!spaceId) return { knowledgeStats: null };
    const ttlMs = 90_000;
    if (!input.refresh && statsCache && statsCacheSpaceId === spaceId && Date.now() - statsCacheAt < ttlMs) {
      return { knowledgeStats: statsCache };
    }
    const client = getDocwikiClient(cfg);
    // Даже принудительное обновление присоединяется к уже начатому обходу того же пространства.
    if (pendingStats?.client === client && pendingStats.spaceId === spaceId && !pendingStats.signal?.aborted) {
      return pendingStats.promise;
    }
    const request = { spaceId, client, signal: extra.signal };
    pendingStats = request;
    request.promise = client.inspectSpaceTree({ spaceId, maxDepth: 4 }, extra).then((tree) => {
      const computed = computeKnowledgeStats(tree, cfg, readWorkspacesSnapshot(ctx, cfg));
      if (pendingStats === request && spaceId === cfg.connection.spaceId && !extra.signal?.aborted) {
        statsCache = computed;
        statsCacheSpaceId = spaceId;
        statsCacheAt = Date.now();
      }
      return { knowledgeStats: computed };
    });
    try {
      return await request.promise;
    } finally {
      if (pendingStats === request) pendingStats = null;
    }
  }

  async function deleteEmptyNode(input = {}, extra = {}) {
    return serialized(async () => {
      const cfg = store.loadConfig();
      const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || cfg.connection.spaceId;
      const client = getDocwikiClient(cfg);
      const res = await client.deleteEmptyNode(
        {
          spaceId,
          pageId: input.pageId,
          confirmName: input.confirmName,
          confirmed: Boolean(input.confirmed),
        },
        extra,
      );
      invalidateStatsCache();
      return res;
    });
  }

  async function discardRemoteDraft(input = {}, extra = {}) {
    return serialized(async () => {
      const cfg = store.loadConfig();
      const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || cfg.connection.spaceId;
      const client = getDocwikiClient(cfg);
      const res = await client.discardRemoteDraft(
        {
          spaceId,
          draftId: input.draftId,
          expectedRevision: input.expectedRevision || '',
          confirmed: Boolean(input.confirmed),
        },
        extra,
      );
      invalidateStatsCache();
      return res;
    });
  }

  async function setSpaceHomepage(input = {}, extra = {}) {
    return serialized(async () => {
      const cfg = store.loadConfig();
      const spaceId = (typeof input.spaceId === 'string' && input.spaceId.trim()) || cfg.connection.spaceId;
      const client = getDocwikiClient(cfg);
      return client.setHomepage(
        {
          spaceId,
          pageId: input.pageId || '',
          confirmed: Boolean(input.confirmed),
        },
        extra,
      );
    });
  }

  async function saveLayer0(input) {
    return serialized(async () => {
      const saved = store.saveLayer0(input);
      hooks.onConfigChanged?.(store.loadConfig());
      return saved;
    });
  }

  async function saveBinding({ workspacePath, binding, expectedRevision, writeDocwikiJson = false }) {
    return serialized(async () => {
      const config = store.saveBinding(workspacePath, binding, expectedRevision);
      invalidateStatsCache();
      hooks.onConfigChanged?.(config);
      let writtenPath = '';
      if (writeDocwikiJson && binding !== null) {
        const workspaces = readWorkspacesSnapshot(ctx, config);
        const targetWs = workspaces.find((w) => !w.detached && resolve(w.path) === resolve(workspacePath));
        if (targetWs && config.bindings[targetWs.path]?.memoryPath) {
          const b = config.bindings[targetWs.path];
          const payload = { space: config.connection.spaceId, memory: b.memoryPath, shared: b.sharedPaths };
          const targetFile = join(targetWs.path, '.docwiki.json');
          const tmp = `${targetFile}.${randomUUID()}.tmp`;
          writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8' });
          renameSync(tmp, targetFile);
          writtenPath = targetFile;
        }
      }
      return { config, writtenPath, workspaces: readWorkspacesSnapshot(ctx, config) };
    });
  }

  return {
    serialized,
    getDocwikiClient,
    buildMcpState,
    buildSnapshot,
    getStatus,
    loadConfig: () => store.loadConfig(),
    readLayer0: () => store.readLayer0(),
    saveLayer0,
    upsertDraft,
    sendDraftToDocwiki,
    publishDraftInDocwiki,
    getAssistantMessage,
    saveMemory,
    searchDocwiki,
    getDocwikiPage,
    inspectSpaceTree,
    getKnowledgeStats,
    invalidateStatsCache,
    deleteEmptyNode,
    discardRemoteDraft,
    setSpaceHomepage,
    saveBinding,
  };
}

/** Создаёт HTTP-обработчик /api/docwiki-memory (экспортирован для юнит-тестов). */
export function createApiHandler(ctx, store, hooks = {}, sharedActions = null) {
  const actions = sharedActions || createMemoryActions(ctx, store, hooks);
  const { serialized, getDocwikiClient, buildMcpState, buildSnapshot } = actions;

  return async function handleRequest(request) {
    try {
      if (request.headers.get('sec-fetch-site') === 'cross-site') {
        throw new StoreError('Запрос из стороннего источника отклонён.', 'FORBIDDEN', 403);
      }
      if (request.method === 'GET') {
        return jsonResponse(await buildSnapshot());
      }
      if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) {
        throw new StoreError('Требуется заголовок Content-Type: application/json.', 'UNSUPPORTED_MEDIA', 415);
      }
      const rawText = await request.text();
      if (rawText.length > MAX_REQUEST_BYTES) {
        throw new StoreError('Размер запроса превышает допустимый предел 512\u00A0КиБ.', 'PAYLOAD_TOO_LARGE', 413);
      }
      let input;
      try {
        input = JSON.parse(rawText);
      } catch {
        throw new StoreError('Некорректный JSON в теле запроса.', 'INVALID_INPUT', 400);
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new StoreError('Ожидался JSON-объект запроса.', 'INVALID_INPUT', 400);
      }

      const action = typeof input.action === 'string' ? input.action : '';

      switch (action) {
        case 'snapshot':
          return jsonResponse(await buildSnapshot());

        case 'saveConfig':
          return jsonResponse(
            await serialized(async () => {
              const config = store.saveConfig(input.patch || {}, input.expectedRevision);
              if (typeof hooks.onConfigChanged === 'function') hooks.onConfigChanged(config);
              const mcp = await buildMcpState(config);
              const mirror = config.mirror.repoPath
                ? await inspectMirror(config.mirror.repoPath)
                : { configured: false, available: false, isGitRepo: false };
              const drafts = store.loadDrafts();
              const layer0 = store.readLayer0();
              return { config, mcp, mirror, drafts, layer0 };
            }),
          );

        case 'saveLayer0':
          return jsonResponse(
            await serialized(async () => {
              const layer0 = store.saveLayer0({
                userContent: input.userContent,
                memoryContent: input.memoryContent,
                expectedRevision: input.expectedRevision,
              });
              return { layer0 };
            }),
          );

        case 'upsertDraft':
          return jsonResponse(await actions.upsertDraft(input.draft || {}));

        case 'validateDraft':
          return jsonResponse(
            await serialized(async () => {
              const draft = store.validateDraftLocal(String(input.draftId || ''));
              return { draft, drafts: store.loadDrafts() };
            }),
          );

        case 'deleteDraft':
          return jsonResponse(
            await serialized(async () => {
              const result = store.deleteDraft(String(input.draftId || ''));
              return { ...result, drafts: store.loadDrafts() };
            }),
          );

        case 'sendDraftToDocwiki':
          return jsonResponse(await actions.sendDraftToDocwiki(input, { signal: request.signal }));

        case 'publishDraftInDocwiki':
          return jsonResponse(await actions.publishDraftInDocwiki(input, { signal: request.signal }));

        case 'startMcpOAuth': {
          const cfg = store.loadConfig();
          const manager = getOptionalService(ctx, 'mcpManager');
          const target = typeof input.serverName === 'string' && input.serverName.trim()
            ? input.serverName.trim()
            : cfg.connection.mcpServerName;
          if (!manager || typeof manager.startAuthorization !== 'function') {
            throw new StoreError('Служба OAuth в mcpManager недоступна в текущем профиле DSH.', 'MCP_UNAVAILABLE', 503);
          }
          if (target !== cfg.connection.mcpServerName) throw new StoreError('Обновите настройки подключения.', 'CONFLICT', 409);
          const name = ensureDocwikiServer(manager, cfg.connection);
          const attempt = await manager.startAuthorization(name);
          return jsonResponse({ ok: true, attempt, mcp: await buildMcpState(cfg, name) });
        }

        case 'cancelMcpOAuth': {
          const cfg = store.loadConfig();
          const manager = getOptionalService(ctx, 'mcpManager');
          const target = typeof input.serverName === 'string' && input.serverName.trim()
            ? input.serverName.trim()
            : cfg.connection.mcpServerName;
          if (!manager || typeof manager.cancelAuthorization !== 'function') {
            throw new StoreError('Служба mcpManager недоступна.', 'MCP_UNAVAILABLE', 503);
          }
          const snap = readMcpSnapshot(ctx, target);
          const attemptId = typeof input.attemptId === 'string' && input.attemptId ? input.attemptId : snap.selected?.authAttemptId;
          if (attemptId) {
            await manager.cancelAuthorization(target, attemptId);
          }
          return jsonResponse({ ok: true, mcp: await buildMcpState(cfg, target) });
        }

        case 'signOutMcpOAuth': {
          const cfg = store.loadConfig();
          const manager = getOptionalService(ctx, 'mcpManager');
          const target = typeof input.serverName === 'string' && input.serverName.trim()
            ? input.serverName.trim()
            : cfg.connection.mcpServerName;
          if (!manager || typeof manager.signOut !== 'function') {
            throw new StoreError('Служба mcpManager недоступна.', 'MCP_UNAVAILABLE', 503);
          }
          await manager.signOut(target);
          return jsonResponse({ ok: true, mcp: await buildMcpState(cfg, target) });
        }

        case 'listDocwikiSpaces': {
          const cfg = store.loadConfig();
          const client = getDocwikiClient(cfg);
          const result = await client.listSpaces({ signal: request.signal });
          return jsonResponse({ ...result, selectedSpaceId: cfg.connection.spaceId });
        }

        case 'createDocwikiSpace':
          return jsonResponse(
            await serialized(async () => {
              const cfg = store.loadConfig();
              const client = getDocwikiClient(cfg);
              const created = await client.createSpace(
                {
                  spaceId: input.spaceId,
                  title: input.title,
                  organizationId: input.organizationId || '',
                },
                { signal: request.signal },
              );
              let config = cfg;
              if (input.selectAfterCreate !== false) {
                config = store.saveConfig(
                  {
                    connection: {
                      spaceId: created.space.id,
                      spaceTitle: created.space.title,
                      spaceOrganizationId: created.space.organizationId || '',
                    },
                  },
                  cfg.revision,
                );
                if (typeof hooks.onConfigChanged === 'function') hooks.onConfigChanged(config);
              }
              return { ...created, config };
            }),
          );

        case 'searchDocwiki': {
          return jsonResponse(await actions.searchDocwiki(input, { signal: request.signal, deferRetry: true }));
        }

        case 'getDocwikiPage': {
          return jsonResponse(await actions.getDocwikiPage(input, { signal: request.signal, deferRetry: true }));
        }

        case 'getAssistantMessage': {
          return jsonResponse(await actions.getAssistantMessage(input, { signal: request.signal }));
        }

        case 'saveMemory': {
          return jsonResponse(await actions.saveMemory(input, { signal: request.signal }));
        }

        case 'inspectSpaceTree': {
          return jsonResponse(await actions.inspectSpaceTree(input, { signal: request.signal }));
        }

        case 'getKnowledgeStats': {
          return jsonResponse(await actions.getKnowledgeStats(input, { signal: request.signal }));
        }

        case 'deleteEmptyNode': {
          return jsonResponse(await actions.deleteEmptyNode(input, { signal: request.signal }));
        }

        case 'discardRemoteDraft': {
          return jsonResponse(await actions.discardRemoteDraft(input, { signal: request.signal }));
        }

        case 'setSpaceHomepage': {
          return jsonResponse(await actions.setSpaceHomepage(input, { signal: request.signal }));
        }

        case 'saveBinding':
          return jsonResponse(
            await serialized(async () => {
              const config = store.saveBinding(
                input.workspacePath,
                input.binding === null ? null : input.binding || {},
                input.expectedRevision,
              );
              actions.invalidateStatsCache();
              if (typeof hooks.onConfigChanged === 'function') hooks.onConfigChanged(config);
              const workspaces = readWorkspacesSnapshot(ctx, config);
              return { config, workspaces };
            }),
          );

        case 'writeDocwikiJson':
          return jsonResponse(
            await serialized(async () => {
              const cfg = store.loadConfig();
              const wsPath = typeof input.workspacePath === 'string' ? input.workspacePath.trim() : '';
              const workspaces = readWorkspacesSnapshot(ctx, cfg);
              const targetWs = workspaces.find((w) => !w.detached && resolve(w.path) === resolve(wsPath));
              if (!targetWs) {
                throw new StoreError('Запись .docwiki.json разрешена только в зарегистрированную рабочую область DSH.', 'FORBIDDEN', 403);
              }
              const binding = cfg.bindings[targetWs.path];
              if (!binding || !binding.memoryPath) {
                throw new StoreError('Сначала сохраните путь раздела памяти для этой рабочей области.', 'INVALID_INPUT', 400);
              }
              const payload = {
                space: cfg.connection.spaceId,
                memory: binding.memoryPath,
                shared: binding.sharedPaths,
              };
              const targetFile = join(targetWs.path, '.docwiki.json');
              const tmp = `${targetFile}.${randomUUID()}.tmp`;
              writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', { encoding: 'utf8' });
              renameSync(tmp, targetFile);
              return {
                writtenPath: targetFile,
                payload,
                workspaces: readWorkspacesSnapshot(ctx, cfg),
              };
            }),
          );

        case 'probeMcp': {
          const cfg = store.loadConfig();
          const manager = getOptionalService(ctx, 'mcpManager');
          const target = typeof input.serverName === 'string' && input.serverName.trim()
            ? input.serverName.trim()
            : cfg.connection.mcpServerName;
          if (!manager || typeof manager.probe !== 'function') {
            throw new StoreError('Служба mcpManager недоступна в текущем профиле DSH.', 'MCP_UNAVAILABLE', 503);
          }
          const exists = readMcpSnapshot(ctx, target).selected;
          if (!exists) {
            return jsonResponse({
              ok: false,
              stage: 'lookup',
              message: `MCP-сервер «${target}» не найден среди подключённых серверов DSH.`,
              mcp: readMcpSnapshot(ctx, target),
            });
          }
          const result = await manager.probe(target, { timeoutMs: 12000, signal: request.signal });
          return jsonResponse({
            ...result,
            mcp: await buildMcpState(cfg, target),
          });
        }

        case 'restartMcp': {
          const cfg = store.loadConfig();
          const manager = getOptionalService(ctx, 'mcpManager');
          const target = typeof input.serverName === 'string' && input.serverName.trim()
            ? input.serverName.trim()
            : cfg.connection.mcpServerName;
          if (!manager || typeof manager.restart !== 'function') {
            throw new StoreError('Служба mcpManager недоступна.', 'MCP_UNAVAILABLE', 503);
          }
          await manager.restart(target);
          return jsonResponse({ ok: true, mcp: await buildMcpState(cfg, target) });
        }

        case 'scanText': {
          const cfg = store.loadConfig();
          const text = typeof input.text === 'string' ? input.text.slice(0, 64 * 1024) : '';
          const rules = input.rules && typeof input.rules === 'object' ? input.rules : cfg.security.rules;
          return jsonResponse(scanSecrets(text, rules));
        }

        case 'runLint':
          return jsonResponse(
            await serialized(async () => {
              const cfg = store.loadConfig();
              const report = runLintCheck({
                repoPath: cfg.mirror.repoPath,
                layer0: store.readLayer0(),
                drafts: store.loadDrafts(),
                secretRules: cfg.security.rules,
              });
              store.saveLint(report);
              return { lint: report };
            }),
          );

        case 'inspectMirror': {
          const cfg = store.loadConfig();
          const repoPath = typeof input.repoPath === 'string' ? input.repoPath : cfg.mirror.repoPath;
          return jsonResponse({ mirror: await inspectMirror(repoPath) });
        }

        case 'pullMirror':
          return jsonResponse(
            await serialized(async () => {
              const cfg = store.loadConfig();
              if (!cfg.mirror.repoPath) {
                throw new StoreError('Сначала укажите путь к локальному Git-зеркалу в настройках.', 'INVALID_INPUT', 400);
              }
              const result = await pullMirrorReadOnly(cfg.mirror.repoPath);
              return result;
            }),
          );

        default:
          throw new StoreError(`Неизвестное действие API: «${action}».`, 'INVALID_ACTION', 400);
      }
    } catch (err) {
      if (err instanceof StoreError) {
        const response = jsonResponse({ error: err.message, code: err.code, retryAfterSeconds: err.retryAfterSeconds, resumeCursor: err.resumeCursor }, err.status);
        if (err.retryAfterSeconds != null) response.headers.set('Retry-After', String(err.retryAfterSeconds));
        return response;
      }
      return jsonResponse(
        { error: err?.message || 'Внутренняя ошибка сервиса «Память DocWiki».', code: 'INTERNAL_ERROR' },
        500,
      );
    }
  };
}

// Публикует отчёт доступности реальных Host API-ручек плагина памяти в общий реестр процесса.
function reportDocwikiMemoryApiHealth(ctx) {
  const handles = [
    { id: 'connection.fetch.register', kind: 'critical', ok: typeof ctx?.connection?.fetch?.register === 'function' },
    { id: 'tools.register', kind: 'optional', ok: typeof getOptionalService(ctx, 'tools')?.register === 'function' },
    { id: 'mcpManager.list', kind: 'optional', ok: typeof getOptionalService(ctx, 'mcpManager')?.list === 'function' },
  ];
  const missing = handles.filter((h) => !h.ok && h.kind === 'critical').map((h) => h.id);
  const degraded = handles.filter((h) => !h.ok && h.kind !== 'critical').map((h) => h.id);
  const store = globalThis.__DEVOS_API_HEALTH__ || (globalThis.__DEVOS_API_HEALTH__ = Object.create(null));
  store['@devos-dsh/dsh-docwiki-memory'] = {
    ...(store['@devos-dsh/dsh-docwiki-memory'] || {}),
    host: { version: VERSION, ok: missing.length === 0, handles, missing, degraded, checkedAt: Date.now() },
  };
}

/** Точка входа хост-плагина DSH. */
export function apply(ctx, options = {}) {
  reportDocwikiMemoryApiHealth(ctx);
  const store = options.store || createStore(options.dataDir);
  let promptDisposer = null;
  let promptServiceCtx = null;

  function syncSystemPrompt(config) {
    if (promptDisposer) {
      try {
        promptDisposer();
      } catch {
        // Игнорируем ошибку при снятии регистрации.
      }
      promptDisposer = null;
    }
    const promptSvc = getOptionalService(promptServiceCtx || ctx, 'systemPrompt');
    const shouldRegisterPrompt = Boolean(config?.layer0?.routingGuidance !== false || config?.layer0?.injectIntoPrompt);
    if (!shouldRegisterPrompt || !promptSvc || typeof promptSvc.section !== 'function') {
      return;
    }
    const text = renderLayer0Prompt(store);
    if (typeof text !== 'string' || !text.trim()) {
      return;
    }
    try {
      let order = 450;
      if (typeof promptSvc.getSectionOrder === 'function') {
        try {
          const resolved = promptSvc.getSectionOrder('memory');
          if (Number.isFinite(resolved)) order = resolved;
        } catch {
          order = 450;
        }
      }
      promptDisposer = promptSvc.section({
        name: 'docwiki-memory-layer0',
        order,
        text,
        interpolate: false,
      });
    } catch {
      promptDisposer = null;
    }
  }

  const actions = createMemoryActions(ctx, store, {
    onConfigChanged: syncSystemPrompt,
  });
  const handler = createApiHandler(ctx, store, {
    onConfigChanged: syncSystemPrompt,
  }, actions);

  const attachPrompt = (targetCtx) => {
    targetCtx.effect(() => {
      promptServiceCtx = targetCtx;
      syncSystemPrompt(store.loadConfig());
      return () => {
        if (promptServiceCtx === targetCtx) promptServiceCtx = null;
        if (promptDisposer) {
          try {
            promptDisposer();
          } catch {
            // Игнорируем ошибку выгрузки.
          }
          promptDisposer = null;
        }
      };
    }, 'docwiki-memory: system prompt');
  };

  if (typeof ctx.inject === 'function') {
    // После перезапуска восстанавливаем только сервер с уже выданным грантом на тот же URL.
    ctx.inject(['mcpManager', 'credentials'], (scope) => {
      const connection = store.loadConfig().connection;
      const url = connection.activeTarget === 'stage' ? connection.stageUrl : connection.serverUrl;
      let disposed = false;
      scope.effect(() => {
        readGrantMetadata(scope, { serverName: connection.mcpServerName, credentialKey: connection.credentialKey, serverUrl: url })
          .then(grant => {
            if (!disposed && grant.configured && grant.serverUrl === url && grant.credentialKey === connection.credentialKey) {
              ensureDocwikiServer(scope.mcpManager, connection);
            }
          }).catch(() => { /* При ручном подключении покажем причину ошибки. */ });
        return () => { disposed = true; };
      }, 'docwiki-memory: restore MCP');
    });
    ctx.inject(['systemPrompt'], (sctx) => attachPrompt(sctx));
  } else if (getOptionalService(ctx, 'systemPrompt')) {
    attachPrompt(ctx);
  }

  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: ROUTE_PATH,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        fetch: handler,
      }),
    'docwiki-memory: api route',
  );

  // Регистрируем агентские инструменты docwiki_memory_* поверх единого actions-слоя плагина.
  const attachTools = (targetCtx) => {
    targetCtx.effect(() => {
      const disposers = registerMemoryTools(targetCtx, actions);
      return () => {
        for (const off of disposers) {
          try { off(); } catch {}
        }
      };
    }, 'docwiki-memory: agent tools');
  };

  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (tctx) => attachTools(tctx));
  } else if (getOptionalService(ctx, 'tools')) {
    attachTools(ctx);
  }
}
