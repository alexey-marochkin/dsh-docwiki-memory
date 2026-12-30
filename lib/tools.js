/**
 * Агентские инструменты плагина «Память DocWiki» (@devos-dsh/dsh-docwiki-memory).
 * Предоставляют агентам DSH единый контролируемый API поверх хранилища плагина,
 * сканера секретов, сериализации записей и выбранного пространства DocWiki.
 *
 * Регистрация выполняется синхронно по прямому контракту ToolDefinition DSH
 * (без внешней зависимости от @deepseek-ai/dsh-tools), что гарантирует
 * стабильную работу для симлинкованных и установленных плагинов.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { StoreError } from './store.js';

/** Строит валидную JSON Schema для объекта параметров инструмента DSH. */
function objectSchema(properties = {}, required = []) {
  const schema = {
    type: 'object',
    additionalProperties: false,
    properties,
  };
  if (Array.isArray(required) && required.length > 0) {
    schema.required = required;
  }
  return schema;
}

/** Собирает определение инструмента строго по контракту ToolDefinition из ctx.tools. */
function buildToolDef({ name, description, parameters, timeoutMs = 60_000, execute }) {
  return {
    name,
    description,
    parameters,
    host: 'independent',
    timeoutMs,
    output: {
      schema: { type: 'string' },
      render: (_, value) => [
        { type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) },
      ],
    },
    execute,
  };
}

/**
 * Синхронно регистрирует набор агентских инструментов docwiki_memory_* в ctx.tools.
 * При любой ошибке регистрации откатывает уже зарегистрированные инструменты.
 * Возвращает массив функций-диспозеров для снятия регистрации при выгрузке плагина.
 */
export function registerMemoryTools(ctx, actions) {
  const toolsSvc = ctx?.tools ?? (typeof ctx?.get === 'function' ? ctx.get('tools') : undefined);
  if (!toolsSvc || typeof toolsSvc.register !== 'function') {
    return [];
  }

  const disposers = [];

  const add = (name, description, parameters, fn, { timeoutMs = 60_000 } = {}) => {
    const def = buildToolDef({
      name,
      description,
      parameters,
      timeoutMs,
      execute: async (args, runCtx) => {
        try {
          const data = await fn(args || {}, runCtx || {});
          return JSON.stringify(data, null, 2);
        } catch (err) {
          const msg = err instanceof StoreError
            ? `[${err.code}] ${err.message}`
            : (err?.message || 'Ошибка инструмента «Память DocWiki».');
          throw new Error(msg);
        }
      },
    });
    const dispose = toolsSvc.register(def);
    if (typeof dispose === 'function') disposers.push(dispose);
  };

  try {
    add(
      'docwiki_memory_status',
      'Показать состояние плагина «Память DocWiki»: выбранное пространство памяти, подключение MCP, размеры личного слоя (USER.md/MEMORY.md), счётчики очереди черновиков и привязки проектов.',
      objectSchema({}),
      async () => actions.getStatus(),
    );

    add(
      'docwiki_memory_save',
      'Сохранить важное знание, архитектурное решение или вывод в долговременную память DocWiki за один шаг. Автоматически проверяет текст на секреты, определяет раздел текущего проекта, создаёт папки, валидирует разметку в DocWiki и сразу публикует страницу в основную ветку (в черновиках задерживаются только заметки с ошибками валидации).',
      objectSchema(
        {
          title: { type: 'string', description: 'Заголовок страницы в DocWiki (<= 180 байт UTF-8, без <>:"/\\|?*); если не указан — выводится автоматически из первой строки.' },
          content: { type: 'string', description: 'Текст заметки в формате Markdown (если не указан contentPath).' },
          contentPath: { type: 'string', description: 'Абсолютный путь к локальному UTF-8 Markdown-файлу.' },
          targetPath: { type: 'string', description: 'Раздел в пространстве памяти (например, "projects/demo" или "infra"); если не указан — определяется автоматически по рабочей области чата.' },
          destination: { type: 'string', description: 'Назначение: "docwiki" (по умолчанию), "layer0:memory" (добавить правило в MEMORY.md) или "layer0:user" (добавить факт в USER.md).' },
          summary: { type: 'string', description: 'Краткое резюме заметки.' },
          pageId: { type: 'string', description: 'Опциональный pageId существующей страницы для её обновления.' },
          spaceId: { type: 'string', description: 'Опциональный ID пространства; по умолчанию берётся из настроек плагина.' },
          autoPublish: { type: 'boolean', description: 'По умолчанию true (следует настройке плагина): сразу опубликовать при чистой валидации. Передайте false только если нужно оставить черновик без публикации.' },
        },
      ),
      async (args, runCtx) => {
        const res = await actions.saveMemory(
          {
            destination: args.destination,
            title: args.title,
            content: args.content,
            contentPath: args.contentPath,
            targetPath: args.targetPath,
            summary: args.summary,
            pageId: args.pageId,
            spaceId: args.spaceId,
            autoPublish: args.autoPublish,
            workspacePath: runCtx?.agent?.session?.header?.cwd || '',
            source: 'session',
          },
          { signal: runCtx?.signal, agent: runCtx?.agent },
        );
        if (res.outcome === 'layer0') {
          return {
            outcome: 'layer0',
            target: res.target,
            bytes: res.bytes,
          };
        }
        return {
          outcome: res.outcome,
          reason: res.reason,
          id: res.draft?.id || '',
          title: res.draft?.title || args.title || '',
          targetPath: res.draft?.targetPath || '',
          spaceId: res.published?.spaceId || res.remote?.spaceId || '',
          pageId: res.published?.pageId || res.remote?.pageId || '',
          revision: res.published?.revision || res.remote?.revision || '',
          webUrl: res.published?.webUrl || res.remote?.webUrl || '',
          validationIssues: res.validationIssues || [],
        };
      },
      { timeoutMs: 600_000 },
    );

    add(
      'docwiki_memory_search',
      'Искать опубликованные знания в пространстве памяти, выбранном в плагине «Память DocWiki». По умолчанию использует быстрый индексный поиск (indexed) с автодокруткой индексации.',
      objectSchema(
        {
          query: { type: 'string', description: 'Поисковый запрос (1–8 слов).' },
          spaceId: { type: 'string', description: 'Опциональный ID пространства; по умолчанию берётся выбранное в настройках плагина.' },
          mode: { type: 'string', enum: ['indexed', 'scan'], description: 'Режим поиска: "indexed" (по умолчанию) или "scan".' },
          cursor: { type: 'string', description: 'Курсор пагинации next из предыдущего ответа.' },
        },
        ['query'],
      ),
      async (args, { signal }) =>
        actions.searchDocwiki(
          {
            query: args.query,
            spaceId: args.spaceId,
            mode: args.mode === 'scan' ? 'scan' : 'indexed',
            cursor: args.cursor || '',
          },
          { signal },
        ),
      { timeoutMs: 180_000 },
    );

    add(
      'docwiki_memory_get_page',
      'Прочитать опубликованную страницу памяти по её pageId через плагин «Память DocWiki».',
      objectSchema(
        {
          pageId: { type: 'string', description: 'ID страницы из результата docwiki_memory_search.' },
          spaceId: { type: 'string', description: 'Опциональный ID пространства; по умолчанию берётся из настроек плагина.' },
        },
        ['pageId'],
      ),
      async (args, { signal }) =>
        actions.getDocwikiPage({ pageId: args.pageId, spaceId: args.spaceId }, { signal }),
      { timeoutMs: 180_000 },
    );

    add(
      'docwiki_memory_save_draft',
      'Сохранить или обновить черновик заметки в локальной очереди плагина «Память DocWiki» (с проверкой секретов). Можно передать текст в content ИЛИ путь к UTF-8 файлу в contentPath для точной передачи без искажений. Не отправляет и не публикует в DocWiki.',
      objectSchema(
        {
          title: { type: 'string', description: 'Заголовок страницы в DocWiki (<= 180 байт UTF-8, без <>:"/\\|?*).' },
          targetPath: { type: 'string', description: 'Путь структурной папки в пространстве (например, "infra" или "projects/demo").' },
          layer: { type: 'string', enum: ['infra', 'project', 'inbox', 'personal'], description: 'Слой памяти: "infra", "project", "inbox" или "personal".' },
          summary: { type: 'string', description: 'Краткое описание содержимого заметки.' },
          content: { type: 'string', description: 'Полный текст Markdown (если не указан contentPath).' },
          contentPath: { type: 'string', description: 'Абсолютный путь к локальному UTF-8 Markdown-файлу для точной загрузки без перепечатки.' },
          id: { type: 'string', description: 'ID существующего локального черновика для обновления.' },
          spaceId: { type: 'string', description: 'Опциональный ID пространства; по умолчанию берётся из настроек плагина.' },
          pageId: { type: 'string', description: 'Опциональный pageId существующей опубликованной страницы DocWiki для редактирования через черновик.' },
        },
        ['title', 'targetPath'],
      ),
      async (args) => {
        let content = typeof args.content === 'string' ? args.content : '';
        let contentDir = '';
        if (typeof args.contentPath === 'string' && args.contentPath.trim()) {
          const abs = resolve(args.contentPath.trim());
          content = readFileSync(abs, 'utf8');
          contentDir = dirname(abs);
        }
        const res = await actions.upsertDraft({
          id: args.id,
          title: args.title,
          targetPath: args.targetPath,
          layer: args.layer || 'project',
          summary: args.summary || '',
          source: 'session',
          spaceId: args.spaceId || '',
          contentDir,
          content,
          pageId: args.pageId || '',
        });
        return {
          id: res.draft.id,
          title: res.draft.title,
          targetPath: res.draft.targetPath,
          spaceId: res.draft.spaceId,
          status: res.draft.status,
          bytes: Buffer.byteLength(res.draft.content, 'utf8'),
          secretClean: res.draft.secretCheck.clean,
          secretCount: res.draft.secretCheck.count,
        };
      },
    );

    add(
      'docwiki_memory_send_draft',
      'Отправить один черновик (draftId) или список черновиков (draftIds) из очереди плагина в DocWiki: автоматически создаёт недостающие структурные папки по targetPath, последовательно отправляет черновик и валидирует его через wiki_validate_draft. Не публикует.',
      objectSchema({
        draftId: { type: 'string', description: 'ID одного локального черновика из очереди плагина.' },
        draftIds: { type: 'array', items: { type: 'string' }, description: 'Список ID локальных черновиков для последовательной отправки.' },
        spaceId: { type: 'string', description: 'Опциональный ID пространства; по умолчанию берётся из черновика или настроек плагина.' },
        parentId: { type: 'string', description: 'Опциональный явный parentId папки в DocWiki (если не указан — вычисляется/создаётся по targetPath).' },
        pageId: { type: 'string', description: 'Опциональный pageId существующей страницы для правки.' },
        attachments: {
          type: 'array',
          description: 'Опциональный список локальных файлов вложений (скриншоты PNG/JPEG/WebP, схемы, PDF) для загрузки в .attachments черновика.',
          items: objectSchema(
            {
              path: { type: 'string', description: 'Абсолютный путь к локальному файлу.' },
              name: { type: 'string', description: 'Имя файла во вложениях (.attachments/<name>); по умолчанию имя файла с диска.' },
            },
            ['path'],
          ),
        },
      }),
      async (args, { signal }) => {
        const ids = Array.isArray(args.draftIds) && args.draftIds.length > 0
          ? args.draftIds.map((x) => String(x || '').trim()).filter(Boolean)
          : (args.draftId ? [String(args.draftId).trim()] : []);
        if (ids.length === 0) {
          throw new StoreError('Укажите draftId или непустой массив draftIds.', 'INVALID_INPUT', 400);
        }
        const results = [];
        for (const id of ids) {
          if (signal?.aborted) {
            throw new StoreError('Отправка черновиков прервана по таймауту или сигналу отмены.', 'ABORTED', 499);
          }
          const res = await actions.sendDraftToDocwiki(
            {
              draftId: id,
              spaceId: args.spaceId,
              parentId: args.parentId,
              pageId: args.pageId,
              attachments: Array.isArray(args.attachments) ? args.attachments : [],
            },
            { signal },
          );
          results.push({
            localDraftId: res.draft.id,
            title: res.draft.title,
            targetPath: res.draft.targetPath,
            spaceId: res.remote.spaceId,
            remoteDraftId: res.remote.draftId,
            remoteRevision: res.remote.revision,
            uploadedAttachments: res.remote.uploadedAttachments || [],
            validation: res.remote.validation || null,
            validationWarning: res.remote.validationWarning || '',
            status: res.draft.status,
          });
        }
        return { sent: results.length, items: results };
      },
      { timeoutMs: 600_000 },
    );

    add(
      'docwiki_memory_publish_draft',
      'Опубликовать один или несколько уже отправленных черновиков плагина в DocWiki.',
      objectSchema(
        {
          draftId: { type: 'string', description: 'ID одного локального черновика в статусе sent.' },
          draftIds: { type: 'array', items: { type: 'string' }, description: 'Список ID локальных черновиков в статусе sent для последовательной публикации.' },
          confirmed: { type: 'boolean', description: 'Подтверждение публикации (обязательно только если в настройках плагина выключена автопубликация).' },
        },
      ),
      async (args, { signal }) => {
        const ids = Array.isArray(args.draftIds) && args.draftIds.length > 0
          ? args.draftIds.map((x) => String(x || '').trim()).filter(Boolean)
          : (args.draftId ? [String(args.draftId).trim()] : []);
        if (ids.length === 0) {
          throw new StoreError('Укажите draftId или непустой массив draftIds.', 'INVALID_INPUT', 400);
        }
        const results = [];
        for (const id of ids) {
          if (signal?.aborted) {
            throw new StoreError('Публикация черновиков прервана по таймауту или сигналу отмены.', 'ABORTED', 499);
          }
          const res = await actions.publishDraftInDocwiki(
            { draftId: id, confirmed: args.confirmed },
            { signal },
          );
          results.push({
            localDraftId: res.draft.id,
            title: res.draft.title,
            spaceId: res.published.spaceId,
            pageId: res.published.pageId,
            revision: res.published.revision,
            webUrl: res.published.webUrl,
            status: res.draft.status,
          });
        }
        return { published: results.length, items: results };
      },
      { timeoutMs: 600_000 },
    );

    add(
      'docwiki_memory_layer0',
      'Прочитать (action="read") или обновить (action="write") личный слой памяти (USER.md и MEMORY.md) через плагин с проверкой лимитов байт и сканером секретов.',
      objectSchema(
        {
          action: { type: 'string', enum: ['read', 'write'], description: '"read" или "write".' },
          userContent: { type: 'string', description: 'Новое содержимое USER.md (для action="write").' },
          memoryContent: { type: 'string', description: 'Новое содержимое MEMORY.md (для action="write").' },
          confirmed: { type: 'boolean', description: 'Явное подтверждение владельца при включённой защите agentReadOnly.' },
        },
        ['action'],
      ),
      async (args) => {
        if (args.action === 'read') {
          const l0 = actions.readLayer0();
          return {
            agentReadOnly: l0.agentReadOnly,
            injectIntoPrompt: l0.injectIntoPrompt,
            user: { bytes: l0.user.bytes, maxBytes: l0.user.maxBytes, content: l0.user.content },
            memory: { bytes: l0.memory.bytes, maxBytes: l0.memory.maxBytes, content: l0.memory.content },
          };
        }
        if (args.action === 'write') {
          const cfg = actions.loadConfig();
          if (cfg.layer0.agentReadOnly && !args.confirmed) {
            throw new StoreError(
              'Личный слой защищён (agentReadOnly=true). Для записи требуется явное подтверждение пользователя (confirmed: true).',
              'CONFIRMATION_REQUIRED',
              403,
            );
          }
          const saved = await actions.saveLayer0({
            userContent: args.userContent,
            memoryContent: args.memoryContent,
          });
          return {
            userBytes: saved.user.bytes,
            memoryBytes: saved.memory.bytes,
            userClean: saved.user.secretCheck.clean,
            memoryClean: saved.memory.secretCheck.clean,
          };
        }
        throw new StoreError('Параметр action должен быть "read" или "write".', 'INVALID_INPUT', 400);
      },
    );

    add(
      'docwiki_memory_bind_project',
      'Сохранить привязку рабочей области DSH к разделу памяти в настройках плагина (и опционально записать .docwiki.json в корень проекта).',
      objectSchema(
        {
          workspacePath: { type: 'string', description: 'Абсолютный путь рабочей области DSH.' },
          memoryPath: { type: 'string', description: 'Путь раздела памяти проекта (например, "projects/demo").' },
          sharedPaths: { type: 'array', items: { type: 'string' }, description: 'Список общих разделов (например, ["infra"]).' },
          note: { type: 'string', description: 'Короткое примечание о проекте.' },
          writeDocwikiJson: { type: 'boolean', description: 'Если true — также записать .docwiki.json в корень зарегистрированной рабочей области.' },
        },
        ['workspacePath', 'memoryPath'],
      ),
      async (args) =>
        actions.saveBinding({
          workspacePath: args.workspacePath,
          binding: {
            memoryPath: args.memoryPath,
            sharedPaths: Array.isArray(args.sharedPaths) ? args.sharedPaths : [],
            enabled: true,
            readOnlyShared: true,
            note: args.note || '',
          },
          writeDocwikiJson: Boolean(args.writeDocwikiJson),
        }),
    );

    add(
      'docwiki_memory_tree',
      'Просмотреть структуру разделов и открытых черновиков пространства DocWiki (action="inspect") либо по явному подтверждению пользователя (confirmed: true) удалить пустую структурную папку/страницу без потомков (action="delete_empty"), отменить черновик (action="discard_draft") или назначить стартовую страницу (action="set_homepage").',
      objectSchema(
        {
          action: {
            type: 'string',
            enum: ['inspect', 'delete_empty', 'discard_draft', 'set_homepage'],
            description: 'Операция над деревом пространства.',
          },
          spaceId: { type: 'string', description: 'ID пространства DocWiki; по умолчанию выбранное в плагине.' },
          pageId: { type: 'string', description: 'ID узла (для delete_empty или set_homepage).' },
          confirmName: { type: 'string', description: 'Точное имя удаляемой пустой папки/страницы (для delete_empty).' },
          draftId: { type: 'string', description: 'ID удалённого черновика (для discard_draft).' },
          expectedRevision: { type: 'string', description: 'Опциональная ревизия черновика из inspect.remoteDrafts (для быстрого discard_draft).' },
          confirmed: { type: 'boolean', description: 'Обязательное подтверждение владельца (true) для изменяющих операций.' },
        },
        ['action'],
      ),
      async (args, { signal }) => {
        if (args.action === 'inspect') {
          return actions.inspectSpaceTree({ spaceId: args.spaceId }, { signal });
        }
        if (args.action === 'delete_empty') {
          return actions.deleteEmptyNode(
            {
              spaceId: args.spaceId,
              pageId: args.pageId,
              confirmName: args.confirmName,
              confirmed: Boolean(args.confirmed),
            },
            { signal },
          );
        }
        if (args.action === 'discard_draft') {
          return actions.discardRemoteDraft(
            {
              spaceId: args.spaceId,
              draftId: args.draftId,
              expectedRevision: args.expectedRevision || '',
              confirmed: Boolean(args.confirmed),
            },
            { signal },
          );
        }
        if (args.action === 'set_homepage') {
          return actions.setSpaceHomepage(
            {
              spaceId: args.spaceId,
              pageId: args.pageId || '',
              confirmed: Boolean(args.confirmed),
            },
            { signal },
          );
        }
        throw new StoreError('Неизвестное действие docwiki_memory_tree.', 'INVALID_INPUT', 400);
      },
      { timeoutMs: 180_000 },
    );
  } catch (err) {
    for (const off of disposers) {
      try {
        off();
      } catch {
        // Откат частичной регистрации не должен маскировать исходную ошибку.
      }
    }
    throw err;
  }

  return disposers;
}
