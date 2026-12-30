/**
 * Клиент для вызова инструментов общего MCP-сервера DocWiki в DSH.
 * Использует OAuth-грант из ctx.credentials (управляемый mcpManager) и stateless
 * Streamable HTTP JSON-RPC эндпоинт DocWiki (/mcp), не раскрывая токены в UI.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { StoreError } from './store.js';

const MCP_PROTOCOL_VERSION = '2025-11-25';
const DEFAULT_TIMEOUT_MS = 150_000;
const QUOTA_WINDOW_SECONDS = 60;

function getOptionalService(ctx, key) {
  if (!ctx) return undefined;
  try {
    if (typeof ctx.get === 'function') {
      const val = ctx.get(key);
      if (val !== undefined && val !== null) return val;
    }
  } catch {
    // Сервис может отсутствовать в минимальном окружении.
  }
  try {
    return ctx[key];
  } catch {
    return undefined;
  }
}

function normalizeUrl(url) {
  if (typeof url !== 'string') return '';
  return url.trim().replace(/\/+$/, '');
}

function splitScopes(value) {
  if (typeof value !== 'string') return [];
  return [...new Set(value.trim().split(/\s+/).filter(Boolean))];
}

/** Находит OAuth-грант общего MCP-сервера DocWiki в хранилище учётных данных DSH. */
export async function findOAuthGrant(ctx, { serverName = 'docwiki', credentialKey = 'mcp-client/docwiki', serverUrl = '' } = {}) {
  const credentials = getOptionalService(ctx, 'credentials');
  if (!credentials || typeof credentials.readRecord !== 'function') {
    return null;
  }

  const candidateKeys = [...new Set([
    typeof credentialKey === 'string' && credentialKey.trim() ? credentialKey.trim() : '',
    serverName ? `mcp-client/${serverName}` : '',
  ].filter(Boolean))];

  for (const key of candidateKeys) {
    try {
      const rec = await credentials.readRecord(key);
      if (rec && rec.kind === 'grant' && rec.payload && rec.payload.type === 'mcp-oauth-grant') {
        return { key, grant: rec.payload };
      }
    } catch {
      // Переходим к следующему кандидату.
    }
  }

  // Запасной поиск по всем записям mcp-client/* (например, если ключ назван иначе).
  if (typeof credentials.listRecords === 'function') {
    try {
      const targetUrl = normalizeUrl(serverUrl);
      const entries = await credentials.listRecords();
      for (const entry of entries || []) {
        const key = String(entry?.key || '');
        if (!key.startsWith('mcp-client/') || candidateKeys.includes(key)) continue;
        const rec = await credentials.readRecord(key).catch(() => null);
        const payload = rec?.kind === 'grant' ? rec.payload : null;
        if (!payload || payload.type !== 'mcp-oauth-grant') continue;
        if (targetUrl && normalizeUrl(payload.serverUrl) === targetUrl) {
          return { key, grant: payload };
        }
      }
    } catch {
      // Игнорируем ошибку перечисления.
    }
  }

  return null;
}

/** Возвращает безопасные метаданные OAuth-гранта без access_token / refresh_token. */
export async function readGrantMetadata(ctx, opts = {}) {
  const found = await findOAuthGrant(ctx, opts);
  if (!found) {
    return {
      configured: false,
      credentialKey: opts.credentialKey || `mcp-client/${opts.serverName || 'docwiki'}`,
      serverUrl: null,
      issuer: null,
      expiresAt: null,
      scopes: [],
    };
  }
  const { key, grant } = found;
  const scopes = splitScopes(grant.tokens?.scope || grant.configuredScope || '');
  return {
    configured: Boolean(grant.tokens?.access_token),
    credentialKey: key,
    serverUrl: grant.serverUrl || null,
    issuer: grant.issuer || null,
    expiresAt: typeof grant.expiresAt === 'number' ? grant.expiresAt : null,
    scopes,
  };
}

function parseMcpRpcBody(contentType, rawText) {
  if (/text\/event-stream/i.test(contentType)) {
    const lines = rawText.split(/\r?\n/);
    let lastPayload = null;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const chunk = line.slice(5).trim();
      if (!chunk || chunk === '[DONE]') continue;
      try {
        const parsed = JSON.parse(chunk);
        if (parsed && (parsed.result !== undefined || parsed.error !== undefined)) {
          lastPayload = parsed;
        }
      } catch {
        // Пропускаем служебные события потока.
      }
    }
    if (lastPayload) return lastPayload;
    throw new StoreError('Не удалось разобрать поток SSE от сервера DocWiki MCP.', 'MCP_BAD_RESPONSE', 502);
  }
  try {
    return JSON.parse(rawText);
  } catch {
    const snippet = String(rawText || '').trim().slice(0, 120).replace(/\s+/g, ' ');
    throw new StoreError(
      `Сервер DocWiki MCP вернул некорректный JSON (${contentType || 'без content-type'}${snippet ? `: ${snippet}` : ', пустое тело'}).`,
      'MCP_BAD_RESPONSE',
      502,
    );
  }
}

// Retry-After задаётся в секундах или датой HTTP. Без подсказки ждём полное окно DocWiki.
function rateLimitError(header = '') {
  const raw = header.trim();
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Math.ceil((Date.parse(raw) - Date.now()) / 1000);
  const wait = Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= Number.MAX_SAFE_INTEGER / 1000 ? seconds : QUOTA_WINDOW_SECONDS;
  const err = new StoreError(`DocWiki ограничил частоту запросов (429). Повторите через ${wait} с.`, 'RATE_LIMITED', 429);
  err.retryAfterSeconds = wait;
  return err;
}

function mapDocwikiToolError(codeText, toolName) {
  const text = String(codeText || '').trim();
  const lower = text.toLowerCase();
  if (lower.startsWith('unauthenticated')) {
    return new StoreError('Сессия OAuth в DocWiki недействительна. Выполните вход повторно.', 'MCP_AUTH_REQUIRED', 401);
  }
  if (lower.startsWith('forbidden')) {
    return new StoreError(
      `Недостаточно прав для вызова ${toolName}. Проверьте выданные права OAuth (wiki:read, wiki:spaces, wiki:drafts, wiki:prepare, wiki:publish) и права в пространстве DocWiki.`,
      'MCP_FORBIDDEN',
      403,
    );
  }
  if (lower.startsWith('not_found')) {
    return new StoreError(`Объект не найден в DocWiki (${toolName}).`, 'NOT_FOUND', 404);
  }
  if (lower.startsWith('conflict') || lower.startsWith('merge_conflict')) {
    return new StoreError(`Конфликт версий в DocWiki: ${text}`, 'CONFLICT', 409);
  }
  if (lower.startsWith('rate_limited')) {
    return rateLimitError();
  }
  if (lower.startsWith('repository_setup')) {
    return new StoreError('Репозиторий пространства в DocWiki ещё не настроен — проверьте настройки пространства в веб-интерфейсе.', 'SPACE_NOT_READY', 409);
  }
  if (lower.startsWith('invalid_request')) {
    return new StoreError(`Некорректные параметры запроса к DocWiki (${toolName}): ${text}`, 'INVALID_INPUT', 400);
  }
  if (lower.startsWith('license_read_only')) {
    return new StoreError('Лицензия DocWiki находится в режиме «только чтение».', 'READ_ONLY', 403);
  }
  return new StoreError(`Ошибка DocWiki MCP (${toolName}): ${text || 'неизвестная ошибка'}.`, 'MCP_TOOL_ERROR', 502);
}

/** Прерываемая задержка для ретраев при временной недоступности прямого Git в DocWiki. */
function waitMs(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new Error('Aborted'));
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Выполняет вызов одного инструмента DocWiki MCP через общий OAuth-грант DSH. */
export async function callDocwikiTool(
  ctx,
  opts,
  toolName,
  args = {},
  { signal, retryOnAuth = true, maxTransientRetries = 2 } = {},
) {
  const serverName = opts.serverName || 'docwiki';
  const fetchImpl = typeof opts.fetch === 'function' ? opts.fetch : globalThis.fetch;

  let found = await findOAuthGrant(ctx, opts);
  const manager = getOptionalService(ctx, 'mcpManager');

  // probe открывает соединение и перечитывает список инструментов. Не запускаем его на каждом
  // шаге обхода, пока токен действителен. Для досрочного отзыва остаётся обработка 401.
  if (
    found?.grant?.expiresAt &&
    found.grant.expiresAt <= Date.now() &&
    retryOnAuth &&
    manager &&
    typeof manager.probe === 'function'
  ) {
    try {
      await manager.probe(serverName, { timeoutMs: 12_000, signal });
      found = (await findOAuthGrant(ctx, opts)) || found;
    } catch {
      // Попробуем выполнить запрос с текущим токеном.
    }
  }

  const accessToken = found?.grant?.tokens?.access_token;
  if (!accessToken) {
    throw new StoreError(
      'Доступ к DocWiki не авторизован. Нажмите «Войти в DocWiki (OAuth)» на вкладке «Подключение».',
      'MCP_AUTH_REQUIRED',
      401,
    );
  }

  const endpointUrl = normalizeUrl(found?.grant?.serverUrl || opts.serverUrl);
  if (!endpointUrl) {
    throw new StoreError('Не задан URL эндпоинта DocWiki MCP.', 'INVALID_INPUT', 400);
  }

  const reqSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(DEFAULT_TIMEOUT_MS)])
    : AbortSignal.timeout(DEFAULT_TIMEOUT_MS);

  let response;
  try {
    response = await fetchImpl(endpointUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': MCP_PROTOCOL_VERSION,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: randomUUID(),
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: args || {},
        },
      }),
      signal: reqSignal,
    });
  } catch (err) {
    if (maxTransientRetries > 0 && !signal?.aborted) {
      await waitMs(1_500, signal);
      return callDocwikiTool(ctx, opts, toolName, args, {
        signal,
        retryOnAuth,
        maxTransientRetries: maxTransientRetries - 1,
      });
    }
    throw new StoreError(
      `Не удалось связаться с DocWiki MCP (${endpointUrl}): ${err?.message || 'сетевая ошибка'}.`,
      'MCP_NETWORK_ERROR',
      502,
    );
  }

  if (response.status === 401) {
    if (retryOnAuth && manager && typeof manager.probe === 'function') {
      try {
        await manager.probe(serverName, { timeoutMs: 12_000, signal });
      } catch {
        // Игнорируем ошибку probe, повторная попытка вернёт честный 401.
      }
      return callDocwikiTool(ctx, opts, toolName, args, { signal, retryOnAuth: false });
    }
    throw new StoreError(
      'Токен доступа DocWiki истёк или отклонён сервером. Выполните повторный вход через OAuth.',
      'MCP_AUTH_REQUIRED',
      401,
    );
  }

  if (response.status === 429) {
    await response.body?.cancel();
    throw rateLimitError(response.headers.get('retry-after') || '');
  }

  const rawText = await response.text();
  if (!response.ok) {
    if (maxTransientRetries > 0 && [502, 503, 504].includes(response.status)) {
      await waitMs(1_800, signal);
      return callDocwikiTool(ctx, opts, toolName, args, {
        signal,
        retryOnAuth,
        maxTransientRetries: maxTransientRetries - 1,
      });
    }
    throw new StoreError(
      `DocWiki MCP ответил HTTP ${response.status}: ${rawText.slice(0, 200) || response.statusText}.`,
      'MCP_HTTP_ERROR',
      response.status >= 400 && response.status < 600 ? response.status : 502,
    );
  }

  let rpc;
  try {
    rpc = parseMcpRpcBody(response.headers.get('content-type') || '', rawText);
  } catch (parseErr) {
    if (maxTransientRetries > 0 && !signal?.aborted) {
      await waitMs(1_800, signal);
      return callDocwikiTool(ctx, opts, toolName, args, {
        signal,
        retryOnAuth,
        maxTransientRetries: maxTransientRetries - 1,
      });
    }
    throw parseErr;
  }
  if (rpc.error) {
    throw new StoreError(
      `Ошибка протокола MCP (${toolName}): ${rpc.error.message || rpc.error.code}.`,
      'MCP_RPC_ERROR',
      502,
    );
  }

  const result = rpc.result || {};
  const textBlocks = Array.isArray(result.content)
    ? result.content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text)
    : [];

  if (result.isError) {
    const errText = textBlocks.join('\n') || 'error';
    const lowerErr = errText.trim().toLowerCase();
    // Сервер DocWiki MCP может вернуть истечение OAuth-токена как JSON-RPC isError ("unauthenticated") с HTTP 200.
    if (
      retryOnAuth &&
      (lowerErr.startsWith('unauthenticated') || lowerErr.startsWith('unauthorized')) &&
      manager &&
      typeof manager.probe === 'function'
    ) {
      try {
        await manager.probe(serverName, { timeoutMs: 12_000, signal });
      } catch {
        // Повторный вызов вернёт честную ошибку авторизации, если refresh не удался.
      }
      return callDocwikiTool(ctx, opts, toolName, args, {
        signal,
        retryOnAuth: false,
        maxTransientRetries,
      });
    }
    // Квоту обрабатываем отдельно: короткие повторы не восстанавливают её.
    if (
      maxTransientRetries > 0 &&
      (lowerErr === 'unavailable' || lowerErr.startsWith('unavailable:'))
    ) {
      await waitMs(1_800, signal);
      return callDocwikiTool(ctx, opts, toolName, args, {
        signal,
        retryOnAuth,
        maxTransientRetries: maxTransientRetries - 1,
      });
    }
    throw mapDocwikiToolError(errText, toolName);
  }

  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const combined = textBlocks.join('\n').trim();
  if (!combined) return {};
  try {
    return JSON.parse(combined);
  } catch {
    return { text: combined };
  }
}

function collectDraftAttachmentFiles(text = '', contentDir = '', explicitAttachments = []) {
  const byName = new Map();

  if (Array.isArray(explicitAttachments)) {
    for (const item of explicitAttachments) {
      const rawPath = typeof item === 'string' ? item : item?.path;
      if (typeof rawPath !== 'string' || !rawPath.trim()) continue;
      const absPath = resolve(rawPath.trim());
      if (!existsSync(absPath)) {
        throw new StoreError(`Файл вложения не найден: ${absPath}`, 'INVALID_INPUT', 400);
      }
      const name = (typeof item === 'object' && typeof item?.name === 'string' && item.name.trim())
        ? item.name.trim()
        : basename(absPath);
      byName.set(name, { name, path: absPath });
    }
  }

  if (typeof contentDir === 'string' && contentDir.trim() && typeof text === 'string' && text.includes('.attachments/')) {
    const baseDir = resolve(contentDir.trim());
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let inFence = false;
    const re = /\(\.attachments\/([^)\s"=]+)(?:\s+=[^)]*)?\)/g;
    for (const line of lines) {
      if (/^\s*(`{3,}|~{3,})/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(line)) !== null) {
        let decodedName = m[1];
        try {
          decodedName = decodeURIComponent(m[1]);
        } catch {
          // Оставляем исходное имя, если строка не была URL-encoded.
        }
        decodedName = basename(decodedName);
        if (!decodedName || byName.has(decodedName)) continue;
        const cand1 = join(baseDir, '.attachments', decodedName);
        const cand2 = join(baseDir, decodedName);
        if (existsSync(cand1)) byName.set(decodedName, { name: decodedName, path: cand1 });
        else if (existsSync(cand2)) byName.set(decodedName, { name: decodedName, path: cand2 });
      }
    }
  }

  return [...byName.values()];
}

/** Создаёт фасад для операций с пространствами, поиском, черновиками и публикацией в DocWiki. */
export function createDocwikiClient(ctx, opts = {}) {
  let blockedUntil = 0;
  // У поиска, предпросмотра и фоновых операций одна квота. В период ожидания не обращаемся к MCP.
  const call = async (toolName, args, extra) => {
    extra?.signal?.throwIfAborted();
    const remaining = blockedUntil - Date.now();
    if (remaining > 0) throw rateLimitError(String(Math.ceil(remaining / 1000)));
    try {
      return await callDocwikiTool(ctx, opts, toolName, args, extra);
    } catch (err) {
      if (err.code === 'RATE_LIMITED') {
        blockedUntil = Math.max(blockedUntil, Date.now() + err.retryAfterSeconds * 1000);
      }
      throw err;
    }
  };
  const folderCache = new Map();

  // Для агента повторяем ровно одно чтение. Панель сама покажет ожидание и позволит отменить его.
  const readWithRetry = async (toolName, args, extra) => {
    try {
      return await call(toolName, args, extra);
    } catch (err) {
      if (err.code !== 'RATE_LIMITED') throw err;
      err.resumeCursor = args.cursor || '';
      if (extra?.deferRetry || err.retryAfterSeconds > QUOTA_WINDOW_SECONDS) throw err;
      await waitMs(err.retryAfterSeconds * 1000, extra?.signal);
      return call(toolName, args, extra);
    }
  };

  return {
    async listSpaces(extra) {
      const all = [];
      let cursor = '';
      for (let page = 0; page < 20; page++) {
        const res = await call('wiki_list_spaces', cursor ? { cursor } : {}, extra);
        const batch = Array.isArray(res.items) ? res.items : [];
        for (const sp of batch) {
          all.push({
            id: String(sp.id || ''),
            title: String(sp.title || sp.id || ''),
            status: String(sp.status || 'active'),
            version: typeof sp.version === 'number' ? sp.version : 0,
            organizationId: typeof sp.organizationId === 'string' ? sp.organizationId : '',
            unused: Boolean(sp.unused),
          });
        }
        cursor = typeof res.next === 'string' ? res.next : '';
        if (!cursor) break;
      }
      const orgIds = [...new Set(all.map((s) => s.organizationId).filter(Boolean))];
      return { items: all, organizations: orgIds };
    },

    async createSpace({ spaceId, title, organizationId = '' }, extra) {
      const cleanId = String(spaceId || '').trim();
      const cleanTitle = String(title || '').trim();
      if (!cleanId || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}$/.test(cleanId)) {
        throw new StoreError(
          'Идентификатор пространства должен содержать 2–63 латинских символа, цифры, «-» или «_».',
          'INVALID_INPUT',
          400,
        );
      }
      if (!cleanTitle || cleanTitle.length < 2) {
        throw new StoreError('Укажите название нового пространства (минимум 2 символа).', 'INVALID_INPUT', 400);
      }
      const payload = { spaceId: cleanId, title: cleanTitle };
      if (typeof organizationId === 'string' && organizationId.trim()) {
        payload.organizationId = organizationId.trim();
      }
      const res = await call('wiki_create_space', payload, extra);
      const sp = res.space || { id: cleanId, title: cleanTitle, organizationId: payload.organizationId || '' };
      return {
        space: {
          id: String(sp.id || cleanId),
          title: String(sp.title || cleanTitle),
          status: String(sp.status || 'active'),
          version: typeof sp.version === 'number' ? sp.version : 1,
          organizationId: typeof sp.organizationId === 'string' ? sp.organizationId : (payload.organizationId || ''),
        },
        webUrl: typeof res.webUrl === 'string' ? res.webUrl : '',
      };
    },

    async searchMemory({ spaceId, query, cursor = '', mode = 'indexed' }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const cleanQuery = String(query || '').trim();
      if (!cleanSpace) {
        throw new StoreError('Сначала выберите пространство DocWiki для памяти.', 'SPACE_REQUIRED', 400);
      }
      if (!cleanQuery) {
        throw new StoreError('Введите поисковый запрос.', 'INVALID_INPUT', 400);
      }

      if (mode === 'scan') {
        const args = { spaceId: cleanSpace, query: cleanQuery };
        if (cursor) args.cursor = cursor;
        const res = await readWithRetry('wiki_search_pages', args, extra);
        const items = (Array.isArray(res.items) ? res.items : []).map((it) => ({
          id: String(it.pageId || it.id || ''),
          name: String(it.name || ''),
          snippet: '',
          href: '',
        }));
        return {
          mode: 'scan',
          spaceId: cleanSpace,
          query: cleanQuery,
          items,
          total: items.length,
          indexing: false,
          next: typeof res.next === 'string' ? res.next : '',
          revision: typeof res.revision === 'string' ? res.revision : '',
        };
      }

      // Индексный поиск с русской/английской морфологией: дочитываем фазу прогрева индекса (до 10 шагов).
      let cur = cursor || '';
      let last = null;
      for (let step = 0; step < 10; step++) {
        const args = { spaceId: cleanSpace, query: cleanQuery };
        if (cur) args.cursor = cur;
        last = await readWithRetry('wiki_search_indexed', args, extra);
        if (!last.indexing || !last.next) break;
        cur = String(last.next);
      }
      const items = (Array.isArray(last?.items) ? last.items : []).map((it) => ({
        id: String(it.id || it.pageId || ''),
        name: String(it.name || ''),
        snippet: String(it.snippet || ''),
        href: String(it.href || ''),
      }));
      return {
        mode: 'indexed',
        spaceId: cleanSpace,
        query: cleanQuery,
        items,
        total: typeof last?.total === 'number' ? last.total : items.length,
        indexing: Boolean(last?.indexing),
        next: typeof last?.next === 'string' ? last.next : '',
        revision: typeof last?.revision === 'string' ? last.revision : '',
      };
    },

    async getPage({ spaceId, pageId }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const cleanPage = String(pageId || '').trim();
      if (!cleanSpace || !cleanPage) {
        throw new StoreError('Укажите spaceId и pageId страницы.', 'INVALID_INPUT', 400);
      }
      const res = await readWithRetry('wiki_get_page', { spaceId: cleanSpace, pageId: cleanPage }, extra);
      return {
        spaceId: String(res.spaceId || cleanSpace),
        pageId: String(res.pageId || cleanPage),
        name: String(res.name || ''),
        text: String(res.text || ''),
        revision: String(res.revision || ''),
        pageVersion: typeof res.pageVersion === 'number' ? res.pageVersion : 0,
        canEdit: Boolean(res.canEdit),
        webUrl: String(res.webUrl || ''),
      };
    },

    /** Находит или последовательно создаёт цепочку структурных папок (например, projects/demo) и возвращает ID конечной папки. */
    async ensureFolderPath({ spaceId, folderPath, bypassCache = false }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const segments = String(folderPath || '')
        .replace(/\\/g, '/')
        .split('/')
        .map((s) => s.trim())
        .filter((s) => s && s !== '.' && s !== '..');
      if (!cleanSpace || segments.length === 0) return { folderId: '', created: [] };

      const fullKey = `${cleanSpace}::${segments.join('/').toLowerCase()}`;
      if (!bypassCache && folderCache.has(fullKey)) {
        return { folderId: folderCache.get(fullKey), created: [] };
      }

      const listAllChildren = async (parentId) => {
        const items = [];
        let cursor = '';
        for (let page = 0; page < 20; page++) {
          const payload = { spaceId: cleanSpace };
          if (parentId) payload.parentId = parentId;
          if (cursor) payload.cursor = cursor;
          const res = await call('wiki_list_children', payload, extra);
          const batch = Array.isArray(res.items) ? res.items : [];
          items.push(...batch);
          cursor = typeof res.next === 'string' ? res.next : '';
          if (!cursor) break;
        }
        return items;
      };

      let parentId = '';
      let mainRevision = '';
      let accPath = '';
      const created = [];

      for (const seg of segments) {
        accPath = accPath ? `${accPath}/${seg.toLowerCase()}` : seg.toLowerCase();
        const segKey = `${cleanSpace}::${accPath}`;
        if (!bypassCache && folderCache.has(segKey)) {
          parentId = folderCache.get(segKey);
          continue;
        }
        const children = await listAllChildren(parentId);
        const existing = children.find(
          (ch) => String(ch.name || '').trim().toLowerCase() === seg.toLowerCase(),
        );
        if (existing) {
          parentId = String(existing.id || existing.pageId || '');
          if (parentId) folderCache.set(segKey, parentId);
          continue;
        }
        if (!mainRevision) {
          const sp = await call('wiki_get_space', { spaceId: cleanSpace }, extra);
          mainRevision = String(sp.revision || '');
        }
        const createArgs = { spaceId: cleanSpace, name: seg, expectedRevision: mainRevision };
        if (parentId) createArgs.parentId = parentId;
        const createdFolder = await call('wiki_create_folder', createArgs, extra);
        parentId = String(createdFolder.pageId || createdFolder.id || createdFolder.folderId || '');
        mainRevision = String(createdFolder.revision || mainRevision);
        if (parentId) folderCache.set(segKey, parentId);
        created.push({ name: seg, id: parentId });
      }

      return { folderId: parentId, created };
    },

    /** Загружает или обновляет файлы вложений в открытом черновике DocWiki (до 25 файлов за вызов). */
    async uploadDraftAttachments({ spaceId, draftId, expectedRevision, files = [] }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const cleanDraft = String(draftId || '').trim();
      let currentRev = String(expectedRevision || '').trim();
      if (!cleanSpace || !cleanDraft || !currentRev || !Array.isArray(files) || files.length === 0) {
        return { revision: currentRev, items: [] };
      }

      let existingByName = new Map();
      try {
        const listed = await call('wiki_list_attachments', { spaceId: cleanSpace, draftId: cleanDraft }, extra);
        for (const att of Array.isArray(listed.items) ? listed.items : []) {
          const attName = String(att?.name || '').trim();
          const attId = String(att?.id || att?.attachmentId || '').trim();
          const attSha = String(att?.sha256 || '').trim().toLowerCase();
          if (attName && attId) existingByName.set(attName, { id: attId, sha256: attSha });
        }
      } catch {
        existingByName = new Map();
      }

      const items = [];
      const pending = [];
      for (const f of files.slice(0, 25)) {
        const bytes = readFileSync(f.path);
        const sha256 = createHash('sha256').update(bytes).digest('hex').toLowerCase();
        const existing = existingByName.get(f.name);
        if (existing && existing.sha256 && existing.sha256 === sha256) {
          items.push({ name: f.name, status: 'unchanged', error: '' });
          continue;
        }
        const uploadId = `upl_${createHash('sha256').update(f.name).update(sha256).digest('hex').slice(0, 24)}`;
        const entry = {
          uploadId,
          dataBase64: bytes.toString('base64'),
          sha256,
        };
        if (existing?.id) entry.replaceAttachmentId = existing.id;
        else entry.name = f.name;
        pending.push({ fileName: f.name, entry });
      }

      // Отправляем вложения по 1 файлу с идемпотентным uploadId, чтобы на прямых GitHub-репозиториях
      // один HTTP-вызов гарантированно укладывался в тайм-аут прокси (~10–18 с) и пересинхронизировал ревизию при обрыве.
      const CHUNK_SIZE = 1;
      for (let offset = 0; offset < pending.length; offset += CHUNK_SIZE) {
        const chunk = pending.slice(offset, offset + CHUNK_SIZE);
        let upRes;
        try {
          upRes = await call(
            'wiki_upload_attachments',
            {
              drafts: [
                {
                  spaceId: cleanSpace,
                  draftId: cleanDraft,
                  expectedRevision: currentRev,
                  files: chunk.map((c) => c.entry),
                },
              ],
            },
            extra,
          );
        } catch (upErr) {
          // При обрыве прокси проверяем, успел ли сервер записать коммит вложения, и обновляем expectedRevision.
          if (!['MCP_BAD_RESPONSE', 'MCP_NETWORK_ERROR', 'MCP_HTTP_ERROR', 'CONFLICT'].includes(upErr?.code)) {
            throw upErr;
          }
          const refreshedDraft = await call('wiki_get_draft', { spaceId: cleanSpace, draftId: cleanDraft }, extra);
          currentRev = String(refreshedDraft?.draft?.revision || refreshedDraft?.revision || currentRev);
          const refreshedAtts = await call('wiki_list_attachments', { spaceId: cleanSpace, draftId: cleanDraft }, extra);
          const target = chunk[0];
          const alreadySaved = (Array.isArray(refreshedAtts?.items) ? refreshedAtts.items : []).find(
            (a) => String(a?.name || '') === target.fileName && String(a?.sha256 || '').toLowerCase() === target.entry.sha256,
          );
          if (alreadySaved) {
            items.push({ name: target.fileName, status: 'uploaded', error: '' });
            continue;
          }
          upRes = await call(
            'wiki_upload_attachments',
            {
              drafts: [
                {
                  spaceId: cleanSpace,
                  draftId: cleanDraft,
                  expectedRevision: currentRev,
                  files: chunk.map((c) => c.entry),
                },
              ],
            },
            extra,
          );
        }
        const group = Array.isArray(upRes?.drafts) ? upRes.drafts[0] : null;
        if (group?.currentRevision) currentRev = String(group.currentRevision);
        else if (group?.revision) currentRev = String(group.revision);
        const chunkItems = (Array.isArray(group?.items) ? group.items : []).map((it, idx) => ({
          name: chunk[idx]?.fileName || '',
          status: String(it.status || ''),
          error: it.error ? String(it.error) : '',
        }));
        items.push(...chunkItems);
        const failed = chunkItems.find((it) => it.status !== 'uploaded');
        if (failed) {
          throw new StoreError(
            `Не удалось загрузить вложение «${failed.name}»: ${failed.error || failed.status}.`,
            'ATTACHMENT_UPLOAD_FAILED',
            502,
          );
        }
      }

      return { revision: currentRev, items };
    },

    async createAndValidateDraft(
      {
        spaceId,
        name,
        parentId = '',
        targetPath = '',
        pageId = '',
        existingDraftId = '',
        existingRevision = '',
        text = '',
        contentDir = '',
        attachments = [],
        validate = true,
      },
      extra,
    ) {
      const cleanSpace = String(spaceId || '').trim();
      if (!cleanSpace) {
        throw new StoreError('Сначала выберите пространство DocWiki для отправки черновика.', 'SPACE_REQUIRED', 400);
      }
      let resolvedParentId = String(parentId || '').trim();
      if (!pageId && !existingDraftId && !resolvedParentId && typeof targetPath === 'string' && targetPath.trim()) {
        try {
          const ensured = await this.ensureFolderPath({ spaceId: cleanSpace, folderPath: targetPath }, extra);
          resolvedParentId = ensured.folderId;
        } catch (err) {
          // Если у токена нет права wiki:publish для создания папок, отправляем черновик в корень без срыва.
          if (err?.code !== 'FORBIDDEN') throw err;
        }
      }

      let draftRes;
      if (pageId) {
        let opened = null;
        let currentText = null;
        let candidateDraftId = String(existingDraftId || '').trim();
        if (!candidateDraftId) {
          try {
            const listed = await call('wiki_list_drafts', { spaceId: cleanSpace }, extra);
            const match = (Array.isArray(listed?.items) ? listed.items : []).find(
              (d) => String(d?.pageId || '') === String(pageId),
            );
            if (match) candidateDraftId = String(match.id || match.draftId || '').trim();
          } catch {
            // Если список черновиков недоступен — откроем через wiki_create_draft ниже.
          }
        }
        if (candidateDraftId) {
          try {
            const got = await call('wiki_get_draft', { spaceId: cleanSpace, draftId: candidateDraftId }, extra);
            const dr = got?.draft || got;
            if (dr && (dr.id || dr.draftId) && dr.revision) {
              opened = {
                spaceId: got?.spaceId || cleanSpace,
                pageId: dr.pageId || pageId,
                draftId: dr.id || dr.draftId || candidateDraftId,
                revision: dr.revision,
                webUrl: got?.webUrl || '',
              };
              if (typeof dr.text === 'string') currentText = dr.text;
            }
          } catch (err) {
            if (err?.code !== 'NOT_FOUND') throw err;
          }
        }
        if (!opened) {
          opened = await call('wiki_create_draft', { spaceId: cleanSpace, pageId }, extra);
        }
        if (currentText !== null && currentText === text) {
          draftRes = opened;
        } else {
          draftRes = await call(
            'wiki_update_draft',
            {
              spaceId: cleanSpace,
              draftId: opened.draftId,
              expectedRevision: opened.revision,
              text,
            },
            extra,
          );
        }
        // Если черновик только что переоткрыт с новым draftId — сверяем текст через wiki_get_draft на случай идемпотентного повтора
        if (!draftRes?.draftId && opened?.draftId) {
          draftRes = {
            spaceId: cleanSpace,
            pageId,
            draftId: opened.draftId,
            revision: draftRes?.revision || opened.revision,
            webUrl: draftRes?.webUrl || opened.webUrl || '',
          };
        }
      } else if (existingDraftId) {
        try {
          let rev = String(existingRevision || '').trim();
          if (!rev) {
            const current = await call('wiki_get_draft', { spaceId: cleanSpace, draftId: existingDraftId }, extra);
            rev = String(current?.draft?.revision || current?.revision || '');
          }
          draftRes = await call(
            'wiki_update_draft',
            {
              spaceId: cleanSpace,
              draftId: existingDraftId,
              expectedRevision: rev,
              text,
            },
            extra,
          );
        } catch (err) {
          if (err?.code !== 'NOT_FOUND' && err?.code !== 'CONFLICT') throw err;
          if (err?.code === 'CONFLICT') {
            const current = await call('wiki_get_draft', { spaceId: cleanSpace, draftId: existingDraftId }, extra);
            draftRes = await call(
              'wiki_update_draft',
              {
                spaceId: cleanSpace,
                draftId: existingDraftId,
                expectedRevision: String(current?.draft?.revision || current?.revision || ''),
                text,
              },
              extra,
            );
          } else {
            if (!resolvedParentId && typeof targetPath === 'string' && targetPath.trim()) {
              const ensured = await this.ensureFolderPath({ spaceId: cleanSpace, folderPath: targetPath }, extra);
              resolvedParentId = ensured.folderId;
            }
            const args = { spaceId: cleanSpace, name: String(name || '').trim() || 'Заметка памяти', text };
            if (resolvedParentId) args.parentId = resolvedParentId;
            draftRes = await call('wiki_create_draft', args, extra);
          }
        }
      } else {
        const args = { spaceId: cleanSpace, name: String(name || '').trim() || 'Заметка памяти', text };
        if (resolvedParentId) args.parentId = resolvedParentId;
        try {
          draftRes = await call('wiki_create_draft', args, extra);
        } catch (err) {
          if (err?.code === 'NOT_FOUND' && resolvedParentId && typeof targetPath === 'string' && targetPath.trim()) {
            folderCache.clear();
            const ensured = await this.ensureFolderPath({ spaceId: cleanSpace, folderPath: targetPath, bypassCache: true }, extra);
            args.parentId = ensured.folderId;
            draftRes = await call('wiki_create_draft', args, extra);
          } else {
            throw err;
          }
        }
      }

      let remoteValidation = null;
      let validationWarning = null;
      let uploadedAttachments = [];
      const attachmentFiles = collectDraftAttachmentFiles(text, contentDir, attachments);
      if (attachmentFiles.length > 0 && draftRes?.draftId && draftRes?.revision) {
        const up = await this.uploadDraftAttachments(
          {
            spaceId: cleanSpace,
            draftId: draftRes.draftId,
            expectedRevision: draftRes.revision,
            files: attachmentFiles,
          },
          extra,
        );
        draftRes.revision = up.revision || draftRes.revision;
        uploadedAttachments = up.items;
      }

      if (validate && draftRes?.draftId && draftRes?.revision) {
        try {
          const valRes = await call(
            'wiki_validate_draft',
            {
              spaceId: cleanSpace,
              draftId: draftRes.draftId,
              expectedRevision: draftRes.revision,
            },
            extra,
          );
          remoteValidation = valRes.validation || valRes;
        } catch (err) {
          if (extra?.signal?.aborted) throw err;
          validationWarning = err?.message || 'Удалённая валидация пропущена.';
        }
      }

      return {
        spaceId: String(draftRes.spaceId || cleanSpace),
        pageId: String(draftRes.pageId || ''),
        draftId: String(draftRes.draftId || ''),
        revision: String(draftRes.revision || ''),
        webUrl: String(draftRes.webUrl || ''),
        uploadedAttachments,
        validation: remoteValidation,
        validationWarning,
      };
    },

    async publishDraft({ spaceId, draftId, expectedRevision, pageId = '' }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const cleanDraft = String(draftId || '').trim();
      const cleanRev = String(expectedRevision || '').trim();
      const cleanPage = String(pageId || '').trim();
      if (!cleanSpace || !cleanDraft || !cleanRev) {
        throw new StoreError('Для публикации нужны spaceId, draftId и актуальная ревизия черновика.', 'INVALID_INPUT', 400);
      }
      try {
        const res = await call(
          'wiki_publish_draft',
          { spaceId: cleanSpace, draftId: cleanDraft, expectedRevision: cleanRev },
          extra,
        );
        return {
          spaceId: String(res.spaceId || cleanSpace),
          pageId: String(res.pageId || cleanPage),
          revision: String(res.revision || ''),
          webUrl: String(res.webUrl || ''),
        };
      } catch (err) {
        // При прямом GitHub-репозитории reverse-proxy может оборвать долгий HTTP-ответ (MCP_BAD_RESPONSE / 502 / 504),
        // либо повторный запрос видит уже закрытый черновик (NOT_FOUND), хотя страница слита в main — сверяем по pageId.
        const recoverable =
          err?.code === 'NOT_FOUND' ||
          err?.code === 'MCP_BAD_RESPONSE' ||
          err?.code === 'MCP_NETWORK_ERROR' ||
          (err?.code === 'MCP_HTTP_ERROR' && err?.status >= 500);
        if (recoverable && cleanPage && !extra?.signal?.aborted) {
          const attempts = err?.code === 'NOT_FOUND' ? 1 : 4;
          for (let attempt = 0; attempt < attempts; attempt++) {
            if (attempt > 0) await waitMs(3_000, extra?.signal);
            try {
              const page = await this.getPage({ spaceId: cleanSpace, pageId: cleanPage }, extra);
              if (page?.pageId) {
                return {
                  spaceId: page.spaceId || cleanSpace,
                  pageId: page.pageId,
                  revision: page.revision || '',
                  webUrl: page.webUrl || '',
                };
              }
            } catch {
              // Страница ещё сливается в main или не опубликована — продолжаем опрос.
            }
          }
        }
        throw err;
      }
    },

    /** Последовательная публикация списка черновиков через wiki_publish_draft (не требует отдельного scope wiki:publish-batch). */
    async publishDraftsSequential({ spaceId, items }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      if (!cleanSpace || !Array.isArray(items) || items.length === 0) {
        throw new StoreError('Укажите spaceId и непустой список черновиков для публикации.', 'INVALID_INPUT', 400);
      }
      const results = [];
      for (const it of items) {
        const published = await this.publishDraft(
          { spaceId: cleanSpace, draftId: it.draftId, expectedRevision: it.expectedRevision },
          extra,
        );
        results.push({ ...published, localDraftId: it.localDraftId || '', draftId: it.draftId });
      }
      return { spaceId: cleanSpace, results };
    },

    /** Обходит дерево разделов/страниц (до 4 уровней) и список открытых черновиков пространства. */
    async inspectSpaceTree({ spaceId, maxDepth = 4 }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      if (!cleanSpace) {
        throw new StoreError('Укажите spaceId пространства DocWiki.', 'SPACE_REQUIRED', 400);
      }
      const spaceInfo = await call('wiki_get_space', { spaceId: cleanSpace }, extra);
      const listChildren = async (parentId) => {
        const all = [];
        let cursor = '';
        for (let page = 0; page < 20; page++) {
          const payload = { spaceId: cleanSpace };
          if (parentId) payload.parentId = parentId;
          if (cursor) payload.cursor = cursor;
          const res = await call('wiki_list_children', payload, extra);
          all.push(...(Array.isArray(res.items) ? res.items : []));
          cursor = typeof res.next === 'string' ? res.next : '';
          if (!cursor) break;
        }
        return all;
      };

      const nodes = [];
      const walk = async (parentId, prefix, depth) => {
        if (depth > maxDepth) return 0;
        const children = await listChildren(parentId);
        for (const ch of children) {
          const id = String(ch.pageId || ch.id || '');
          const name = String(ch.name || '');
          const kind = String(ch.kind || 'page');
          const nodePath = prefix ? `${prefix}/${name}` : name;
          const entry = { id, name, kind, parentId: parentId || '', path: nodePath, depth, childCount: ch.childCount ?? 0 };
          nodes.push(entry);
          // Страницы тоже могут иметь детей. На старых серверах без счётчика обход остаётся полным.
          if (id && depth < maxDepth && ch.childCount !== 0) {
            entry.childCount = await walk(id, nodePath, depth + 1);
          }
        }
        return children.length;
      };
      await walk('', '', 1);

      const remoteDrafts = [];
      try {
        let cursor = '';
        for (let page = 0; page < 10; page++) {
          const payload = { spaceId: cleanSpace };
          if (cursor) payload.cursor = cursor;
          const dRes = await call('wiki_list_drafts', payload, extra);
          for (const d of Array.isArray(dRes.items) ? dRes.items : []) {
            remoteDrafts.push({
              draftId: String(d.id || d.draftId || ''),
              pageId: String(d.pageId || ''),
              parentId: String(d.parentId || ''),
              name: String(d.name || ''),
              revision: String(d.revision || ''),
            });
          }
          cursor = typeof dRes.next === 'string' ? dRes.next : '';
          if (!cursor) break;
        }
      } catch (err) {
        // Если у токена нет wiki:drafts — возвращаем дерево без черновиков.
        if (err?.code !== 'MCP_FORBIDDEN') throw err;
      }

      return {
        spaceId: cleanSpace,
        ready: Boolean(spaceInfo.ready),
        revision: String(spaceInfo.revision || ''),
        homePageId: String(spaceInfo.homePageId || ''),
        canCreate: Boolean(spaceInfo.canCreate),
        canManage: Boolean(spaceInfo.canManage),
        nodes,
        remoteDrafts,
      };
    },

    /** Удаляет только пустой узел (структурную папку или страницу без потомков) по явному подтверждению владельца. */
    async deleteEmptyNode({ spaceId, pageId, confirmName, confirmed }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const cleanId = String(pageId || '').trim();
      const cleanName = String(confirmName || '').trim();
      if (!confirmed) {
        throw new StoreError('Удаление узла в DocWiki требует явного подтверждения пользователя (confirmed: true).', 'CONFIRMATION_REQUIRED', 400);
      }
      if (!cleanSpace || !cleanId || !cleanName) {
        throw new StoreError('Укажите spaceId, pageId и точное имя узла confirmName.', 'INVALID_INPUT', 400);
      }
      const children = await call('wiki_list_children', { spaceId: cleanSpace, parentId: cleanId }, extra);
      const count = Array.isArray(children.items) ? children.items.length : 0;
      if (count > 0) {
        throw new StoreError(`Узел «${cleanName}» содержит дочерние элементы (${count}) — сначала очистите или перенесите их.`, 'NOT_EMPTY', 409);
      }
      const spaceInfo = await call('wiki_get_space', { spaceId: cleanSpace }, extra);
      const res = await call(
        'wiki_delete_page',
        {
          spaceId: cleanSpace,
          pageId: cleanId,
          confirmName: cleanName,
          deleteMode: 'only',
          expectedRevision: String(spaceInfo.revision || ''),
        },
        extra,
      );
      folderCache.clear();
      return {
        spaceId: cleanSpace,
        deletedPageId: cleanId,
        confirmName: cleanName,
        revision: String(res.revision || ''),
      };
    },

    /** Отменяет удалённый приватный черновик в DocWiki по явному подтверждению владельца. */
    async discardRemoteDraft({ spaceId, draftId, expectedRevision = '', confirmed }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const cleanDraft = String(draftId || '').trim();
      if (!confirmed) {
        throw new StoreError('Отмена черновика в DocWiki требует явного подтверждения пользователя (confirmed: true).', 'CONFIRMATION_REQUIRED', 400);
      }
      if (!cleanSpace || !cleanDraft) {
        throw new StoreError('Укажите spaceId и draftId черновика.', 'INVALID_INPUT', 400);
      }
      let rev = String(expectedRevision || '').trim();
      if (!rev) {
        const current = await call('wiki_get_draft', { spaceId: cleanSpace, draftId: cleanDraft }, extra);
        rev = String(current?.draft?.revision || current?.revision || '').trim();
      }
      try {
        await call(
          'wiki_discard_draft',
          {
            spaceId: cleanSpace,
            draftId: cleanDraft,
            expectedRevision: rev,
          },
          extra,
        );
      } catch (err) {
        if (err?.code === 'CONFLICT') {
          const fresh = await call('wiki_get_draft', { spaceId: cleanSpace, draftId: cleanDraft }, extra);
          const freshRev = String(fresh?.draft?.revision || fresh?.revision || '').trim();
          await call(
            'wiki_discard_draft',
            {
              spaceId: cleanSpace,
              draftId: cleanDraft,
              expectedRevision: freshRev,
            },
            extra,
          );
        } else if (err?.code !== 'NOT_FOUND') {
          throw err;
        }
      }
      return { spaceId: cleanSpace, discardedDraftId: cleanDraft };
    },

    /** Назначает стартовую страницу пространства DocWiki по явному подтверждению владельца. */
    async setHomepage({ spaceId, pageId = '', confirmed }, extra) {
      const cleanSpace = String(spaceId || '').trim();
      const cleanPage = String(pageId || '').trim();
      if (!confirmed) {
        throw new StoreError('Изменение стартовой страницы требует явного подтверждения пользователя (confirmed: true).', 'CONFIRMATION_REQUIRED', 400);
      }
      if (!cleanSpace) {
        throw new StoreError('Укажите spaceId пространства.', 'SPACE_REQUIRED', 400);
      }
      const spaceInfo = await call('wiki_get_space', { spaceId: cleanSpace }, extra);
      const payload = { spaceId: cleanSpace, expectedRevision: String(spaceInfo.revision || '') };
      if (cleanPage) payload.pageId = cleanPage;
      const res = await call('wiki_set_homepage', payload, extra);
      return { spaceId: cleanSpace, homePageId: cleanPage, revision: String(res.revision || '') };
    },
  };
}
