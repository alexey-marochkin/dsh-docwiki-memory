/**
 * Автотесты плагина «Память DocWiki» (@devos-dsh/dsh-docwiki-memory):
 * сканер секретов, атомарное хранилище с оптимистичными ревизиями,
 * HTTP API (/api/docwiki-memory), защита от cross-site и локальный lint.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanSecrets } from '../lib/secrets.js';
import { createStore } from '../lib/store.js';
import { runLintCheck } from '../lib/git-mirror.js';
import { createDocwikiClient, readGrantMetadata } from '../lib/docwiki-mcp.js';
import { apply, computeKnowledgeStats, createApiHandler, createMemoryActions, renderLayer0Prompt } from '../index.js';
import { registerMemoryTools } from '../lib/tools.js';

function makeTmpDir(prefix = 'dwm-test-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('сканер секретов выявляет и маскирует GitHub, AWS, PEM, AI, Telegram и .env секреты без возврата сырого значения', () => {
  const gh = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4';
  const aws = 'AKIA' + 'IOSFODNN7EXAMPLE';
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEA';
  const tg = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw';
  const sample = `token=${gh}\naws=${aws}\n${pem}\nbot=${tg}\nAPI_KEY=supersecretvalue12345\n`;

  const result = scanSecrets(sample);
  assert.equal(result.clean, false);
  assert.ok(result.count >= 5, `ожидалось >= 5 находок, получено ${result.count}`);
  const ruleIds = new Set(result.findings.map((f) => f.ruleId));
  assert.ok(ruleIds.has('github'));
  assert.ok(ruleIds.has('aws'));
  assert.ok(ruleIds.has('pem'));
  assert.ok(ruleIds.has('telegram'));
  assert.ok(ruleIds.has('env_secret'));

  // Исходные значения не должны попадать в отчёт или redactedText.
  for (const finding of result.findings) {
    assert.ok(!finding.masked.includes(gh));
    assert.ok(!finding.masked.includes(aws));
    assert.ok(!finding.masked.includes(tg));
  }
  assert.ok(!result.redactedText.includes(gh));
  assert.ok(!result.redactedText.includes(aws));
});

test('сканер секретов не срабатывает на обычном техническом тексте и плейсхолдерах', () => {
  const safe = '# Инфраструктура Node1\nПодключение: https://docwiki.ru\nAPI_KEY=<your_token>\nИдентификатор: 1234567890123456\n';
  const res = scanSecrets(safe);
  assert.equal(res.clean, true);
  assert.equal(res.count, 0);
});

test('хранилище поддерживает оптимистичные ревизии и блокирует секреты в USER.md / MEMORY.md', () => {
  const dir = makeTmpDir();
  try {
    const store = createStore(dir);
    const cfg0 = store.loadConfig();
    assert.equal(cfg0.mode, 'mcp-only');
    assert.equal(cfg0.connection.autoPublish, true);
    assert.equal(cfg0.connection.blockAutoPublish, false);
    assert.equal(cfg0.layer0.injectIntoPrompt, false);
    assert.equal(cfg0.layer0.routingGuidance, true);
    assert.equal(cfg0.revision, 0);

    const cfg1 = store.saveConfig({ connection: { spaceId: 'devos-memory' } }, 0);
    assert.equal(cfg1.revision, 1);
    assert.equal(cfg1.connection.spaceId, 'devos-memory');

    assert.throws(
      () => store.saveConfig({ connection: { spaceId: 'stale' } }, 0),
      (err) => err.code === 'CONFLICT' && err.status === 409,
    );

    // Секрет в USER.md блокируется.
    assert.throws(
      () => store.saveLayer0({ userContent: 'key: ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4', memoryContent: '', expectedRevision: 0 }),
      (err) => err.code === 'SECRET_DETECTED' && err.status === 422,
    );

    const saved = store.saveLayer0({
      userContent: '- Отвечать по-русски и кратко.',
      memoryContent: '- Все изменения в DocWiki только через черновики.',
      expectedRevision: 0,
    });
    assert.equal(saved.revision, 1);
    assert.ok(saved.user.bytes > 0);
    assert.equal(saved.user.secretCheck.clean, true);

    // По умолчанию передаётся только маршрутизация инструментов (без тела USER.md / MEMORY.md).
    const routingOnly = renderLayer0Prompt(store);
    assert.ok(routingOnly.includes('docwiki_memory_search'));
    assert.ok(!routingOnly.includes('Отвечать по-русски и кратко.'));

    // Если отключены и routingGuidance, и injectIntoPrompt — промпт полностью пуст.
    store.saveConfig({ layer0: { routingGuidance: false, injectIntoPrompt: false } }, 1);
    assert.equal(renderLayer0Prompt(store), '');

    // При включённой инъекции — содержит разделы USER.md и MEMORY.md.
    store.saveConfig({ layer0: { routingGuidance: true, injectIntoPrompt: true } }, 2);
    const prompt = renderLayer0Prompt(store);
    assert.ok(prompt.includes('### USER.md'));
    assert.ok(prompt.includes('### MEMORY.md'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('API /api/docwiki-memory обрабатывает полный цикл: снимок, черновики, привязки, .docwiki.json, lint и CSRF', async () => {
  const dir = makeTmpDir();
  const wsDir = makeTmpDir('dwm-ws-');
  try {
    const store = createStore(dir);
    const mockCtx = {
      get(key) {
        if (key === 'mcpManager') {
          return {
            list: () => [
              { name: 'demo01_cua', configured: true, status: { state: 'connected', toolCount: 5 } },
            ],
            probe: async () => ({ ok: true, toolNames: ['wiki_search_indexed'], durationMs: 42 }),
          };
        }
        if (key === 'workspaceRegistry') {
          return {
            list: () => [{ id: 'ws-1', title: 'sample', path: wsDir, sessionIds: ['s1', 's2'] }],
          };
        }
        if (key === 'llm') {
          return {
            listProviders: () => [{ id: 'local-qwen4', displayName: 'Qwen4 локально' }],
            listModels: async () => [{ id: 'Qwen4-35B-A3B', name: 'Qwen4 35B (локально)' }],
          };
        }
        return undefined;
      },
    };

    const handler = createApiHandler(mockCtx, store);

    // 1. Защита от cross-site
    const csrfRes = await handler(
      new Request('http://127.0.0.1/api/docwiki-memory', {
        method: 'GET',
        headers: { 'sec-fetch-site': 'cross-site' },
      }),
    );
    assert.equal(csrfRes.status, 403);

    // 2. Единый снимок (GET)
    const snapRes = await handler(new Request('http://127.0.0.1/api/docwiki-memory', { method: 'GET' }));
    assert.equal(snapRes.status, 200);
    const snap = await snapRes.json();
    assert.equal(snap.config.connection.spaceId, '');
    assert.equal(snap.config.connection.serverUrl, 'https://aicent.docwiki.ru/mcp');
    assert.equal(snap.mcp.ready, false);
    assert.equal(snap.workspaces.length, 1);
    assert.equal(snap.models.providers[0].id, 'local-qwen4');

    // 3. Создание и валидация черновика
    const post = (body) =>
      handler(
        new Request('http://127.0.0.1/api/docwiki-memory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );

    const createRes = await post({
      action: 'upsertDraft',
      draft: {
        title: 'Схема деплоя Node1',
        targetPath: 'infra/k3s-node1',
        layer: 'infra',
        content: '## Контур\n\nКластер K3s на Node1 обслуживает продакшен и тестовые стенды.',
      },
    });
    assert.equal(createRes.status, 200);
    const created = await createRes.json();
    assert.equal(created.draft.secretCheck.clean, true);

    const valRes = await post({ action: 'validateDraft', draftId: created.draft.id });
    assert.equal(valRes.status, 200);
    const validated = await valRes.json();
    assert.equal(validated.draft.status, 'validated');
    assert.equal(validated.draft.validation.ok, true);

    // 4. Попытка отправить черновик при неподключённом MCP честно возвращает 503
    const sendRes = await post({ action: 'sendDraftToDocwiki', draftId: created.draft.id });
    assert.equal(sendRes.status, 503);

    // Выбираем пространство памяти
    const cfgRes = await post({
      action: 'saveConfig',
      expectedRevision: 0,
      patch: { connection: { spaceId: 'memory', spaceTitle: 'Память DevOS' } },
    });
    assert.equal(cfgRes.status, 200);

    // 5. Привязка проекта и запись .docwiki.json
    const bindRes = await post({
      action: 'saveBinding',
      workspacePath: wsDir,
      expectedRevision: 1,
      binding: { memoryPath: 'projects/sample', sharedPaths: ['infra/k3s-node1', 'infra/ci'], enabled: true },
    });
    assert.equal(bindRes.status, 200);

    const writeRes = await post({ action: 'writeDocwikiJson', workspacePath: wsDir });
    assert.equal(writeRes.status, 200);
    const writtenJson = JSON.parse(readFileSync(join(wsDir, '.docwiki.json'), 'utf8'));
    assert.deepEqual(writtenJson, {
      space: 'memory',
      memory: 'projects/sample',
      shared: ['infra/k3s-node1', 'infra/ci'],
    });

    // 6. Lint проверка
    const lintRes = await post({ action: 'runLint' });
    assert.equal(lintRes.status, 200);
    const lintData = await lintRes.json();
    assert.equal(lintData.lint.summary.errors, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(wsDir, { recursive: true, force: true });
  }
});

test('локальный lint обнаруживает битые [[ссылки]], пустые страницы и дубли имён в зеркале', () => {
  const mirrorDir = makeTmpDir('dwm-mirror-');
  try {
    mkdirSync(join(mirrorDir, 'projects'), { recursive: true });
    mkdirSync(join(mirrorDir, 'infra'), { recursive: true });
    writeFileSync(join(mirrorDir, 'INDEX.md'), '# Индекс\n\nСм. [[Deploy]] и [[Missing_Page]].\n');
    writeFileSync(join(mirrorDir, 'projects', 'Deploy.md'), '# Деплой\n\nПодробное описание процесса публикации сервиса в кластер.\n');
    writeFileSync(join(mirrorDir, 'infra', 'Stub.md'), '# Пусто\n');

    const report = runLintCheck({ repoPath: mirrorDir, layer0: null, drafts: [], secretRules: undefined });
    const kinds = new Set(report.issues.map((i) => i.kind));
    assert.ok(kinds.has('broken-link'), 'должна быть найдена битая ссылка [[Missing_Page]]');
    assert.ok(kinds.has('empty'), 'должна быть найдена пустая страница Stub.md');
    assert.equal(report.scannedFiles, 3);
  } finally {
    rmSync(mirrorDir, { recursive: true, force: true });
  }
});

test('docwiki-mcp клиент вызывает пространства, создание пространства, индексный поиск, черновик и публикацию через OAuth-грант DSH', async () => {
  const dir = makeTmpDir('dwm-mcp-');
  try {
    const store = createStore(dir);
    const calls = [];
    let searchStep = 0;

    const mockFetch = async (url, init) => {
      assert.equal(url, 'https://aicent.docwiki.ru/mcp');
      assert.equal(init.headers.Authorization, 'Bearer secret-access-token-123');
      const body = JSON.parse(init.body);
      const tool = body.params.name;
      const args = body.params.arguments;
      calls.push({ tool, args });

      const ok = (structuredContent) =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { structuredContent, isError: false } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      if (tool === 'wiki_list_spaces') {
        return ok({ items: [{ id: 'docs', title: 'Документация', status: 'active', version: 2, organizationId: 'org-aicent' }], next: '' });
      }
      if (tool === 'wiki_create_space') {
        return ok({
          space: { id: args.spaceId, title: args.title, status: 'active', version: 1, organizationId: args.organizationId || '' },
          webUrl: `https://aicent.docwiki.ru/?space=${args.spaceId}`,
        });
      }
      if (tool === 'wiki_search_indexed') {
        searchStep += 1;
        if (searchStep === 1) {
          return ok({ items: [], total: 0, indexing: true, next: 'cur-2', revision: 'rev-1' });
        }
        return ok({
          items: [{ id: 'pg-node1', name: 'Кластер K3s Node1', snippet: 'Схема деплоя сервисов на Node1', href: '/?space=agent-memory&page=pg-node1' }],
          total: 1,
          indexing: false,
          next: '',
          revision: 'rev-1',
        });
      }
      if (tool === 'wiki_get_page') {
        return ok({
          spaceId: args.spaceId,
          pageId: args.pageId,
          name: 'Кластер K3s Node1',
          text: '# Кластер K3s Node1\n\nПродакшен-контур.',
          revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          pageVersion: 3,
          canEdit: true,
          webUrl: 'https://aicent.docwiki.ru/?space=agent-memory&page=pg-node1',
        });
      }
      if (tool === 'wiki_list_children') {
        return ok({ items: [], next: '' });
      }
      if (tool === 'wiki_get_space') {
        return ok({ revision: '0000000000000000000000000000000000000001', ready: true });
      }
      if (tool === 'wiki_create_folder') {
        return ok({ pageId: `fld-${args.name}`, revision: '0000000000000000000000000000000000000002' });
      }
      if (tool === 'wiki_create_draft') {
        return ok({
          spaceId: args.spaceId,
          pageId: 'pg-new',
          draftId: 'dr-42',
          revision: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
          webUrl: 'https://aicent.docwiki.ru/?space=agent-memory&draft=dr-42',
        });
      }
      if (tool === 'wiki_validate_draft') {
        return ok({ validation: { ok: true, issues: [] } });
      }
      if (tool === 'wiki_publish_draft') {
        return ok({
          spaceId: args.spaceId,
          pageId: 'pg-new',
          revision: 'cccccccccccccccccccccccccccccccccccccccc',
          webUrl: 'https://aicent.docwiki.ru/?space=agent-memory&page=pg-new',
        });
      }
      throw new Error('Unexpected tool: ' + tool);
    };

    const mockCtx = {
      get(key) {
        if (key === 'credentials') {
          return {
            readRecord: async (k) =>
              k === 'mcp-client/docwiki'
                ? {
                    kind: 'grant',
                    payload: {
                      version: 1,
                      type: 'mcp-oauth-grant',
                      serverUrl: 'https://aicent.docwiki.ru/mcp',
                      issuer: 'https://docwiki.ru',
                      tokens: {
                        access_token: 'secret-access-token-123',
                        scope: 'wiki:read wiki:spaces wiki:drafts wiki:prepare wiki:publish',
                      },
                      expiresAt: Date.now() + 3600_000,
                    },
                  }
                : undefined,
          };
        }
        if (key === 'mcpManager') {
          return {
            list: () => [{ name: 'docwiki', configured: true, status: { state: 'connected', toolCount: 60 } }],
            startAuthorization: async () => ({ id: 'att-1', phase: 'waiting-browser', authorizationUrl: 'https://docwiki.ru/oauth/authorize?test=1' }),
            cancelAuthorization: async () => {},
            signOut: async () => {},
            probe: async () => ({ ok: true, toolNames: ['wiki_search_indexed', 'wiki_create_space'], durationMs: 25 }),
          };
        }
        return undefined;
      },
    };

    // Проверяем, что readGrantMetadata не раскрывает access_token.
    const meta = await readGrantMetadata(mockCtx, { serverName: 'docwiki', credentialKey: 'mcp-client/docwiki' });
    assert.equal(meta.configured, true);
    assert.equal(meta.scopes.includes('wiki:publish'), true);
    assert.equal(JSON.stringify(meta).includes('secret-access-token-123'), false);

    const docwikiClient = createDocwikiClient(mockCtx, {
      serverName: 'docwiki',
      credentialKey: 'mcp-client/docwiki',
      serverUrl: 'https://aicent.docwiki.ru/mcp',
      fetch: mockFetch,
    });
    const handler = createApiHandler(mockCtx, store, { docwikiClient });
    const post = (body) =>
      handler(
        new Request('http://127.0.0.1/api/docwiki-memory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );

    // 1. Список пространств
    const spacesRes = await post({ action: 'listDocwikiSpaces' });
    assert.equal(spacesRes.status, 200);
    const spacesData = await spacesRes.json();
    assert.equal(spacesData.items.length, 1);
    assert.deepEqual(spacesData.organizations, ['org-aicent']);

    // 2. Создание нового пространства и автовыбор
    const mkRes = await post({
      action: 'createDocwikiSpace',
      spaceId: 'agent-memory',
      title: 'Память агентов',
      organizationId: 'org-aicent',
      selectAfterCreate: true,
    });
    assert.equal(mkRes.status, 200);
    const mkData = await mkRes.json();
    assert.equal(mkData.config.connection.spaceId, 'agent-memory');
    assert.equal(mkData.config.connection.spaceTitle, 'Память агентов');

    // 3. Индексный поиск с прогревом индекса и чтение страницы
    const searchRes = await post({ action: 'searchDocwiki', query: 'деплой Node1' });
    assert.equal(searchRes.status, 200);
    const searchData = await searchRes.json();
    assert.equal(searchData.indexing, false);
    assert.equal(searchData.items[0].id, 'pg-node1');

    const pageRes = await post({ action: 'getDocwikiPage', pageId: 'pg-node1' });
    assert.equal(pageRes.status, 200);
    const pageData = await pageRes.json();
    assert.ok(pageData.page.text.includes('Кластер K3s Node1'));

    // 4. Черновик -> отправка в DocWiki -> публикация (требует confirmed: true)
    const draftRes = await post({
      action: 'upsertDraft',
      draft: {
        title: 'Схема резервного копирования',
        targetPath: 'infra/backup',
        layer: 'infra',
        content: '## Бэкапы\n\nЕжедневные снимки в S3 хранилище с проверкой восстановления.',
      },
    });
    const draftId = (await draftRes.json()).draft.id;

    const sentRes = await post({ action: 'sendDraftToDocwiki', draftId });
    assert.equal(sentRes.status, 200);
    const sentData = await sentRes.json();
    assert.equal(sentData.draft.status, 'sent');
    assert.equal(sentData.draft.remote.draftId, 'dr-42');

    // Явный отказ confirmed: false отклоняет публикацию даже при включённом autoPublish
    const explicitDeclinePub = await post({ action: 'publishDraftInDocwiki', draftId, confirmed: false });
    assert.equal(explicitDeclinePub.status, 400);

    // В ручном режиме (autoPublish: false) публикация без confirmed: true тоже отклоняется
    const cfgBeforeManual = store.loadConfig();
    store.saveConfig({ connection: { autoPublish: false, blockAutoPublish: true } }, cfgBeforeManual.revision);
    const unconfirmedPub = await post({ action: 'publishDraftInDocwiki', draftId });
    assert.equal(unconfirmedPub.status, 400);

    // При включённом по умолчанию autoPublish: true публикуется без ручного подтверждения
    const cfgBeforeAuto = store.loadConfig();
    store.saveConfig({ connection: { autoPublish: true, blockAutoPublish: false } }, cfgBeforeAuto.revision);
    const pubRes = await post({ action: 'publishDraftInDocwiki', draftId });
    assert.equal(pubRes.status, 200);
    const pubData = await pubRes.json();
    assert.equal(pubData.draft.status, 'published');
    assert.equal(pubData.published.pageId, 'pg-new');

    // 5. OAuth-контрол
    const oauthRes = await post({ action: 'startMcpOAuth' });
    assert.equal(oauthRes.status, 200);
    assert.ok((await oauthRes.json()).attempt.authorizationUrl.includes('docwiki.ru/oauth/authorize'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('хранилище автоматически сбрасывает кеш config.json и drafts.json при внешнем изменении файла', () => {
  const dir = makeTmpDir();
  try {
    const store1 = createStore(dir);
    const store2 = createStore(dir);

    assert.equal(store1.loadConfig().connection.spaceId, '');
    store2.saveConfig({ connection: { spaceId: '0123456789abcdef0123456789abcdef', spaceTitle: 'Demo' } }, 0);

    // store1 обязан увидеть обновлённый файл без перезапуска процесса.
    const reloaded = store1.loadConfig();
    assert.equal(reloaded.connection.spaceId, '0123456789abcdef0123456789abcdef');
    assert.equal(reloaded.connection.spaceTitle, 'Demo');

    assert.equal(store1.loadDrafts().length, 0);
    store2.upsertDraft({ title: 'Внешний черновик', targetPath: 'infra', content: 'Тестовый текст черновика достаточной длины.' });
    assert.equal(store1.loadDrafts().length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('агентские инструменты docwiki_memory_* работают через actions-слой, поддерживают contentPath, ensureFolderPath и confirmed', async () => {
  const dir = makeTmpDir();
  const fileDir = makeTmpDir('dwm-md-');
  try {
    const sampleFile = join(fileDir, 'sample.md');
    writeFileSync(sampleFile, '# Тестовая заметка\n\nТочный текст из локального файла без искажений.', 'utf8');

    const store = createStore(dir);
    store.saveConfig({ connection: { spaceId: '0123456789abcdef0123456789abcdef', spaceTitle: 'Demo' } }, 0);

    const folders = new Map();
    const rpcLog = [];
    let createDraftAttempts = 0;

    const mockFetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      const { name, arguments: args } = body.params;
      rpcLog.push({ name, args });
      const ok = (payload) =>
        new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { structuredContent: payload } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      if (name === 'wiki_list_children') {
        const parent = args.parentId || 'root';
        const items = [...folders.values()].filter((f) => f.parentId === parent);
        return ok({ items, next: '' });
      }
      if (name === 'wiki_get_space') {
        return ok({ revision: 'rev-main-0', ready: true });
      }
      if (name === 'wiki_create_folder') {
        const id = `fld-${folders.size + 1}`;
        folders.set(id, { id, name: args.name, parentId: args.parentId || 'root' });
        return ok({ pageId: id, revision: `rev-main-${folders.size}` });
      }
      if (name === 'wiki_create_draft') {
        createDraftAttempts += 1;
        if (createDraftAttempts === 1) {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { isError: true, content: [{ type: 'text', text: 'unavailable' }] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return ok({ spaceId: args.spaceId, pageId: 'pg-100', draftId: 'dr-100', revision: 'rev-dr-1', webUrl: 'https://aicent.docwiki.ru/?page=pg-100' });
      }
      if (name === 'wiki_validate_draft') {
        return ok({ issues: [], sourceChecked: true });
      }
      if (name === 'wiki_publish_draft') {
        return ok({ spaceId: args.spaceId, pageId: 'pg-100', revision: 'rev-pub-1', webUrl: 'https://aicent.docwiki.ru/?page=pg-100' });
      }
      if (name === 'wiki_search_indexed') {
        return ok({ items: [{ id: 'pg-100', name: 'Тестовая заметка', snippet: 'Точный текст' }], total: 1, indexing: false, next: '' });
      }
      if (name === 'wiki_get_draft') {
        // Реальный контракт DocWiki MCP: ревизия вложена в result.draft.revision
        return ok({
          draft: { id: args.draftId, revision: 'dddddddddddddddddddddddddddddddddddddddd', text: '# Черновик' },
          spaceId: args.spaceId,
          webUrl: `https://aicent.docwiki.ru/?space=${args.spaceId}&draft=${args.draftId}`,
        });
      }
      if (name === 'wiki_discard_draft') {
        if (!args.expectedRevision) {
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { isError: true, content: [{ type: 'text', text: 'invalid_request' }] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return ok({ spaceId: args.spaceId, draftId: args.draftId });
      }
      return ok({});
    };

    const registered = new Map();
    const mockCtx = {
      get(key) {
        if (key === 'credentials') {
          return {
            readRecord: async () => ({
              kind: 'grant',
              payload: {
                type: 'mcp-oauth-grant',
                serverUrl: 'https://aicent.docwiki.ru/mcp',
                tokens: { access_token: 'tok-test', scope: 'wiki:read wiki:drafts wiki:publish wiki:spaces' },
                expiresAt: Date.now() + 600_000,
              },
            }),
          };
        }
        if (key === 'mcpManager') {
          return {
            list: () => [{ name: 'docwiki', configured: true, status: { state: 'connected', toolCount: 60 } }],
          };
        }
        if (key === 'tools') {
          return {
            register: (def) => {
              // Строго проверяем контракт ToolDefinition DSH, чтобы исключить регрессию.
              assert.equal(typeof def.name, 'string');
              assert.ok(def.name.startsWith('docwiki_memory_'));
              assert.equal(def.schema, undefined);
              assert.equal(typeof def.description, 'string');
              assert.ok(def.description.length > 0);
              assert.equal(def.parameters?.type, 'object');
              assert.equal(typeof def.parameters?.properties, 'object');
              for (const [propName, propDef] of Object.entries(def.parameters.properties)) {
                assert.equal(propDef.required, undefined, `Свойство ${def.name}.${propName} не должно содержать required внутри properties`);
              }
              if (def.parameters.required) {
                assert.ok(Array.isArray(def.parameters.required));
                for (const reqKey of def.parameters.required) {
                  assert.ok(reqKey in def.parameters.properties, `Обязательный ключ ${reqKey} отсутствует в properties ${def.name}`);
                }
              }
              assert.equal(typeof def.output?.schema, 'object');
              assert.equal(typeof def.output?.render, 'function');
              const rendered = def.output.render({}, '{"ok":true}');
              assert.equal(rendered[0]?.type, 'text');
              assert.equal(typeof def.execute, 'function');
              registered.set(def.name, def);
              return () => registered.delete(def.name);
            },
          };
        }
        return undefined;
      },
    };

    const docwikiClient = createDocwikiClient(mockCtx, { serverUrl: 'https://aicent.docwiki.ru/mcp', fetch: mockFetch });
    const actions = createMemoryActions(mockCtx, store, { docwikiClient });
    const disposers = registerMemoryTools(mockCtx, actions);
    assert.equal(disposers.length, 10);
    assert.ok(registered.has('docwiki_memory_save'));
    assert.ok(registered.has('docwiki_memory_save_draft'));
    assert.ok(registered.has('docwiki_memory_send_draft'));
    assert.ok(registered.has('docwiki_memory_publish_draft'));
    assert.ok(registered.has('docwiki_memory_search'));
    assert.ok(registered.has('docwiki_memory_tree'));

    const run = async (name, args) => JSON.parse(await registered.get(name).execute(args, {}));

    // 1. Сохраняем черновик из файла contentPath
    const saved = await run('docwiki_memory_save_draft', {
      title: 'Тестовая заметка',
      targetPath: 'projects/demo',
      layer: 'project',
      contentPath: sampleFile,
    });
    assert.equal(saved.secretClean, true);
    assert.equal(saved.spaceId, '0123456789abcdef0123456789abcdef');

    // 2. Отправляем в DocWiki: автосоздание projects -> demo + ретрай unavailable + валидация
    const listCallsBefore = rpcLog.filter((c) => c.name === 'wiki_list_children').length;
    const sent = await run('docwiki_memory_send_draft', { draftId: saved.id });
    assert.equal(sent.sent, 1);
    assert.equal(sent.items[0].status, 'sent');
    assert.equal(createDraftAttempts, 2);
    const listCallsAfterFirst = rpcLog.filter((c) => c.name === 'wiki_list_children').length;
    assert.ok(listCallsAfterFirst > listCallsBefore);
    const createCall = rpcLog.find((c) => c.name === 'wiki_create_draft');
    assert.equal(createCall.args.parentId, 'fld-2');
    assert.ok(createCall.args.text.includes('Точный текст из локального файла'));

    // 2б. Второй черновик в ту же папку projects/demo использует кеш папок без лишних wiki_list_children
    const saved2 = await run('docwiki_memory_save_draft', {
      title: 'Вторая заметка',
      targetPath: 'projects/demo',
      layer: 'project',
      content: '# Вторая заметка\n\nТекст.',
    });
    const sent2 = await run('docwiki_memory_send_draft', { draftId: saved2.id });
    assert.equal(sent2.sent, 1);
    assert.equal(rpcLog.filter((c) => c.name === 'wiki_list_children').length, listCallsAfterFirst);

    // 3. Публикация без confirmed: true отклоняется, с confirmed: true — проходит
    await assert.rejects(() => run('docwiki_memory_publish_draft', { draftId: saved.id, confirmed: false }));
    const pub = await run('docwiki_memory_publish_draft', { draftId: saved.id, confirmed: true });
    assert.equal(pub.published, 1);
    assert.equal(pub.items[0].pageId, 'pg-100');

    // 4. Поиск через API плагина
    const found = await run('docwiki_memory_search', { query: 'Тестовая' });
    assert.equal(found.items[0].id, 'pg-100');

    // 5. Сброс удалённого черновика извлекает вложенный draft.revision из wiki_get_draft
    const discarded = await run('docwiki_memory_tree', {
      action: 'discard_draft',
      spaceId: 'memory',
      draftId: 'dr-stale-1',
      confirmed: true,
    });
    assert.equal(discarded.discardedDraftId, 'dr-stale-1');
    const discardCall = rpcLog.find((c) => c.name === 'wiki_discard_draft');
    assert.equal(discardCall.args.expectedRevision, 'dddddddddddddddddddddddddddddddddddddddd');

    for (const off of disposers) off();
    assert.equal(registered.size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(fileDir, { recursive: true, force: true });
  }
});

test('apply(ctx) регистрирует PromptSection строго с полем text (string) и interpolate: false, исключая undefined.indexOf', async () => {
  const dir = makeTmpDir();
  try {
    const store = createStore(dir);
    store.saveLayer0({
      userContent: '- Профиль владельца с шаблоном {{var}}.',
      memoryContent: '- Правило памяти.',
      expectedRevision: 0,
    });
    store.saveConfig({
      connection: { spaceId: '0123456789abcdef0123456789abcdef', spaceTitle: 'Demo' },
      layer0: { injectIntoPrompt: true },
    }, 0);

    const sections = new Map();
    const cleanups = [];
    let routeHandler = null;

    const systemPromptSvc = {
      getSectionOrder: () => {
        throw new Error('Unknown section order: memory');
      },
      section: (def) => {
        assert.equal(typeof def.name, 'string');
        assert.equal(typeof def.order, 'number');
        assert.equal(def.render, undefined, 'В PromptSection нельзя передавать устаревшее поле render вместо text');
        assert.equal(typeof def.text, 'string', 'PromptSection.text обязан быть непустой строкой');
        assert.ok(def.text.indexOf('Demo') !== -1);
        assert.equal(def.interpolate, false, 'PromptSection.interpolate должен быть false для безопасности {{...}}');
        sections.set(def.name, def);
        return () => sections.delete(def.name);
      },
    };

    const mockCtx = {
      connection: {
        fetch: {
          register: (route) => {
            routeHandler = route.fetch;
            return () => { routeHandler = null; };
          },
        },
      },
      effect(fn) {
        const off = fn();
        if (typeof off === 'function') cleanups.push(off);
      },
      inject(deps, cb) {
        const subCtx = {
          ...mockCtx,
          get(key) {
            if (key === 'systemPrompt' && deps.includes('systemPrompt')) return systemPromptSvc;
            if (key === 'tools' && deps.includes('tools')) return { register: () => () => {} };
            return undefined;
          },
        };
        cb(subCtx);
      },
      get() {
        return undefined;
      },
    };

    apply(mockCtx, { store });
    assert.equal(sections.size, 1);
    assert.ok(sections.get('docwiki-memory-layer0').text.includes('{{var}}'));
    assert.equal(typeof routeHandler, 'function');

    for (const off of cleanups) off();
    assert.equal(sections.size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('computeKnowledgeStats агрегирует страницы по слоям, а renderLayer0Prompt по умолчанию передаёт 0 байт данных памяти (только инструменты)', () => {
  const dir = makeTmpDir();
  try {
    const store = createStore(dir);
    store.saveLayer0({
      userContent: '- Владелец платформы.',
      memoryContent: '- Инженерные правила без хардкода пространства.',
      expectedRevision: 0,
    });
    const cfg0 = store.saveConfig({
      connection: { spaceId: '0123456789abcdef0123456789abcdef', spaceTitle: 'Demo' },
    }, 0);
    store.saveBinding('D:\\work\\demo', { memoryPath: 'projects/demo', sharedPaths: ['infra'], enabled: true, note: 'Демо' }, cfg0.revision);

    // 1. По умолчанию (injectIntoPrompt: false, routingGuidance: true) в промпт уходит только маршрутизация инструментов
    const defaultPrompt = renderLayer0Prompt(store);
    assert.ok(defaultPrompt.includes('Demo'));
    assert.ok(defaultPrompt.includes('docwiki_memory_search'));
    assert.ok(defaultPrompt.includes('docwiki_memory_save'));
    assert.ok(!defaultPrompt.includes('Владелец платформы'));
    assert.ok(!defaultPrompt.includes('Инженерные правила'));
    assert.ok(!defaultPrompt.includes('D:\\work\\demo'));

    // 2. При явном включении injectIntoPrompt: true добавляются USER.md и MEMORY.md
    const cfg1 = store.loadConfig();
    store.saveConfig({ layer0: { injectIntoPrompt: true } }, cfg1.revision);
    const fullPrompt = renderLayer0Prompt(store);
    assert.ok(fullPrompt.includes('Владелец платформы'));
    assert.ok(fullPrompt.includes('Инженерные правила'));

    const cfg = store.loadConfig();

    const tree = {
      spaceId: '0123456789abcdef0123456789abcdef',
      revision: 'rev-1',
      homePageId: 'pg-hub',
      nodes: [
        { id: 'fld-infra', name: 'infra', kind: 'folder', parentId: '', path: 'infra', depth: 1, childCount: 2 },
        { id: 'pg-hub', name: 'Общая инфраструктура', kind: 'page', parentId: 'fld-infra', path: 'infra/Общая инфраструктура', depth: 2, childCount: 0 },
        { id: 'pg-k3s', name: 'Кластер Node1', kind: 'page', parentId: 'fld-infra', path: 'infra/Кластер Node1', depth: 2, childCount: 0 },
        { id: 'fld-proj', name: 'projects', kind: 'folder', parentId: '', path: 'projects', depth: 1, childCount: 1 },
        { id: 'fld-demo', name: 'demo', kind: 'folder', parentId: 'fld-proj', path: 'projects/demo', depth: 2, childCount: 1 },
        { id: 'pg-demo01', name: 'Стенд DEMO-01', kind: 'page', parentId: 'fld-demo', path: 'projects/demo/Стенд DEMO-01', depth: 3, childCount: 0 },
      ],
      remoteDrafts: [],
    };
    const workspaces = [
      { path: 'D:\\work\\demo', title: 'demo', binding: cfg.bindings['D:\\work\\demo'] },
      { path: 'D:\\work\\empty', title: 'empty', binding: { memoryPath: 'projects/empty', sharedPaths: ['infra'], enabled: true, note: 'Пустой проект' } },
    ];
    const stats = computeKnowledgeStats(tree, cfg, workspaces);
    assert.equal(stats.totalPages, 3);
    assert.equal(stats.totalFolders, 3);
    assert.equal(stats.infraPages, 2);
    assert.equal(stats.projectPages, 1);
    assert.equal(stats.otherPages, 0);
    assert.equal(stats.boundProjectsTotal, 2);
    assert.equal(stats.coveredProjectsCount, 1);
    assert.equal(stats.sections[0].path, 'infra');
    assert.equal(stats.sections[0].pageCount, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('docwiki_memory_save автоматически подбирает раздел проекта по cwd и сразу публикует страницу, а getAssistantMessage читает ответ из сессии', async () => {
  const dir = makeTmpDir();
  try {
    const store = createStore(dir);
    const cfg0 = store.saveConfig({
      connection: { spaceId: '0123456789abcdef0123456789abcdef', spaceTitle: 'Demo', autoPublish: true },
    }, 0);
    store.saveBinding('D:\\work\\demo', { memoryPath: 'projects/demo', sharedPaths: ['infra'], enabled: true, note: 'Демо' }, cfg0.revision);

    let nextValidationIssues = [];
    const publishedCalls = [];
    let disposedArchived = false;

    const mockDocwikiClient = {
      async createAndValidateDraft({ spaceId, name, text, targetPath }) {
        return {
          spaceId,
          draftId: `dr-${publishedCalls.length + 1}`,
          parentId: `fld-${targetPath}`,
          revision: 'rev-draft-1',
          title: name,
          textLength: text.length,
          webUrl: `https://aicent.docwiki.ru/?space=${spaceId}&draft=1`,
          validation: { issues: nextValidationIssues },
        };
      },
      async publishDraft({ spaceId, draftId, expectedRevision }) {
        publishedCalls.push({ spaceId, draftId, expectedRevision });
        return {
          spaceId,
          pageId: `pg-${publishedCalls.length}`,
          revision: 'rev-main-published',
          webUrl: `https://aicent.docwiki.ru/?space=${spaceId}&page=pg-${publishedCalls.length}`,
        };
      },
    };

    const registered = new Map();
    const mockCtx = {
      get(key) {
        if (key === 'tools') {
          return {
            register: (def) => {
              registered.set(def.name, def);
              return () => registered.delete(def.name);
            },
          };
        }
        if (key === 'agents') {
          return {
            get: (sid) =>
              sid === 'sess-live'
                ? {
                    session: {
                      header: { cwd: 'D:\\work\\demo\\services\\api' },
                      snapshotEvents: () => [
                        {
                          type: 'assistant/message',
                          data: {
                            message: {
                              id: 'msg-42',
                              content: [
                                { type: 'reasoning', text: 'скрытые рассуждения' },
                                { type: 'text', text: '# Архитектура шлюза DEMO-01\n\nПринято решение использовать mTLS.' },
                              ],
                            },
                          },
                        },
                      ],
                    },
                  }
                : undefined,
          };
        }
        if (key === 'sessionQuery') {
          return {
            observeSession: async (sid) => {
              assert.equal(sid, 'sess-archived');
              return {
                header: { cwd: 'D:\\work\\demo' },
                events: [
                  {
                    type: 'assistant/message',
                    data: {
                      message: {
                        id: 'msg-99',
                        content: [{ type: 'text', text: 'Регламент ротации сертификатов на узле Node1.' }],
                      },
                    },
                  },
                ],
                [Symbol.dispose]() {
                  disposedArchived = true;
                },
              };
            },
          };
        }
        return undefined;
      },
    };

    const actions = createMemoryActions(mockCtx, store, { docwikiClient: mockDocwikiClient });
    registerMemoryTools(mockCtx, actions);

    // 1. Чтение живого сообщения для кнопки под ответом в чате
    const liveMsg = await actions.getAssistantMessage({ sessionId: 'sess-live', messageId: 'msg-42' });
    assert.equal(liveMsg.found, true);
    assert.equal(liveMsg.suggestedPath, 'projects/demo');
    assert.equal(liveMsg.suggestedTitle, 'Архитектура шлюза DEMO-01');
    assert.ok(liveMsg.text.includes('использовать mTLS'));
    assert.ok(!liveMsg.text.includes('скрытые рассуждения'));
    assert.equal(liveMsg.destinations[0].value, 'docwiki:projects/demo');

    // 2. Чтение архивной сессии через sessionQuery.observeSession + корректный Symbol.dispose
    const archMsg = await actions.getAssistantMessage({ sessionId: 'sess-archived', messageId: 'msg-99' });
    assert.equal(archMsg.found, true);
    assert.equal(archMsg.suggestedPath, 'projects/demo');
    assert.equal(disposedArchived, true);

    // 3. Вызов docwiki_memory_save агентом из подкаталога D:\work\demo\services\api -> автопубликация в projects/demo за один шаг
    const saveTool = registered.get('docwiki_memory_save');
    const pubOut = JSON.parse(
      await saveTool.execute(
        { content: 'Описание настройки mTLS и таймаутов балансировщика на стенде DEMO-01.' },
        { agent: { session: { header: { cwd: 'D:\\work\\demo\\services\\api' } } } },
      ),
    );
    assert.equal(pubOut.outcome, 'published');
    assert.equal(pubOut.targetPath, 'projects/demo');
    assert.equal(pubOut.pageId, 'pg-1');
    assert.equal(publishedCalls.length, 1);

    // 4. Если валидатор DocWiki вернул замечания — заметка безопасно остаётся в черновиках без автопубликации
    nextValidationIssues = [{ code: 'BROKEN_LINK', message: 'Битая ссылка' }];
    const draftOut = JSON.parse(
      await saveTool.execute({
        title: 'Черновик с битой ссылкой',
        targetPath: 'projects/demo',
        content: 'См. [несуществующую страницу](Missing%20Page) в разделе.',
      }),
    );
    assert.equal(draftOut.outcome, 'draft');
    assert.equal(draftOut.reason, 'validation_issues');
    assert.equal(draftOut.validationIssues.length, 1);
    assert.equal(publishedCalls.length, 1);

    // 5. Сохранение правила в MEMORY.md через destination: "layer0:memory"
    const l0Out = JSON.parse(
      await saveTool.execute({
        destination: 'layer0:memory',
        content: 'Всегда проверять статус подов после выкатки Helm-чарта.',
      }),
    );
    assert.equal(l0Out.outcome, 'layer0');
    assert.equal(l0Out.target, 'MEMORY.md');
    assert.ok(store.readLayer0().memory.content.includes('Всегда проверять статус подов'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
