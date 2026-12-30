/* ============================================================================
 * Память DocWiki (@devos-dsh/dsh-docwiki-memory) · Клиентский интерфейс DSH
 *
 * Архитектура UI:
 * - Использует исключительно токены темы хоста DSH (--dsw-alias-*) + color-mix.
 * - Матрица 5 состояний (loading / empty / filled / error / read-only) на всех видах.
 * - Защита несохранённого черновика (dirty state) и подтверждение опасных действий.
 * - Двуязычная локализация (RU / EN) с Intl.PluralRules и русской микротипографикой.
 * - Слоты DSH: sidebar.panellist, main, plugins.bundle.config, settings.section,
 *   conversation.chat.assistant-actions (кнопка сохранения сообщения под ответом в чате).
 * ============================================================================ */
window.__ModuleLoader__.load({
  id: '@devos-dsh/dsh-docwiki-memory',
  factory(require) {
    const React = require('react');
    const {
      createElement: h,
      useState,
      useEffect,
      useCallback,
      useMemo,
      useRef,
      useDeferredValue,
    } = React;

    const BUNDLE_ID = '@devos-dsh/dsh-docwiki-memory';
    const PANEL_ID = 'docwiki-memory';
    const NS = 'devos.docwiki-memory';
    const API_PATH = 'api/docwiki-memory';
    const TABS = ['overview', 'search', 'drafts', 'personal', 'projects', 'settings'];

    /* ---------------- Словари RU / EN ---------------- */
    const STRINGS = {
      brand: ['Память DocWiki', 'DocWiki Memory'],
      eyebrow: ['Developer OS · Инженерная память', 'Developer OS · Engineering Memory'],
      subtitle: [
        'Инженерная память поверх MCP DocWiki: поиск по запросу, автопубликация проверенных знаний, сохранение ответов из чата и фильтр секретов.',
        'Engineering memory over DocWiki MCP: on-demand search, auto-publication of validated notes, chat message capture, and secret guard.',
      ],
      modeMcp: ['Только MCP', 'MCP only'],
      modeMirror: ['MCP + зеркало (чтение)', 'MCP + read-only mirror'],
      refresh: ['Обновить', 'Refresh'],
      refreshing: ['Обновляем…', 'Refreshing…'],
      checkConnection: ['Проверить связь', 'Test connection'],
      checkingConnection: ['Проверяем…', 'Checking…'],
      openPanel: ['Открыть «Память DocWiki»', 'Open DocWiki Memory'],
      pluginSummary: [
        'Инженерная память поверх DocWiki: автопубликация проверенных заметок, 0 байт лишнего контекста в промпте, сохранение сообщений из чата и фильтр секретов.',
        'DocWiki-backed engineering memory: auto-publication of validated notes, zero unprompted prompt bloat, chat message save action, and secret guard.',
      ],
      tabOverview: ['Обзор', 'Overview'],
      tabSearch: ['Поиск', 'Search'],
      tabDrafts: ['Черновики и журнал', 'Drafts & log'],
      tabPersonal: ['Личный слой', 'Personal layer'],
      tabProjects: ['Проекты', 'Projects'],
      tabSettings: ['Подключение и гигиена', 'Connection & hygiene'],
      navTabsLabel: ['Разделы памяти DocWiki', 'DocWiki Memory sections'],

      // OAuth и общее MCP-подключение
      mcpSharedTitle: ['Общее MCP-подключение DocWiki', 'Shared DocWiki MCP connection'],
      mcpSharedHint: [
        'При первом входе плагин создаст подключение для всех чатов этого профиля DSH. Доступ подтверждается в DocWiki.',
        'First sign-in creates a connection shared by all chats in this DSH profile. Approve access in DocWiki.',
      ],
      oauthLogin: ['Войти в DocWiki', 'Sign in to DocWiki'],
      oauthCreate: ['Подключить DocWiki', 'Connect DocWiki'],
      oauthRemote: ['После входа DocWiki вернёт вас на локальный адрес сервера DSH. С телефона вход не завершится. Откройте DSH через локальный SSH-туннель на компьютере.', 'DocWiki redirects to the DSH server’s loopback address. Sign-in cannot finish on this phone. Open DSH over a local SSH tunnel on your computer.'],
      oauthManual: ['Если вкладка не открылась, нажмите «Открыть страницу входа DocWiki».', 'If the tab did not open, select “Open DocWiki sign-in page”.'],
      oauthStarting: ['Запускаем OAuth…', 'Starting OAuth…'],
      oauthCancel: ['Отменить вход', 'Cancel sign-in'],
      oauthSignOut: ['Выйти из DocWiki', 'Sign out'],
      oauthOpenBrowser: ['Открыть страницу входа DocWiki', 'Open DocWiki sign-in page'],
      oauthWaitingHint: [
        'Подтвердите доступ в открывшейся вкладке браузера — статус обновится автоматически.',
        'Approve access in the opened browser tab — connection status updates automatically.',
      ],
      oauthScopesLabel: ['Выданные права OAuth', 'Granted OAuth scopes'],
      oauthStartedNotice: ['Запрошен вход в DocWiki.', 'DocWiki sign-in requested.'],
      oauthSignedOutNotice: ['Доступ к DocWiki отозван.', 'Signed out of DocWiki.'],
      mcpRestartBtn: ['Перезапустить MCP', 'Restart MCP'],

      // Выбор / создание пространства памяти
      spaceCardTitle: ['Пространство для памяти', 'Memory space'],
      spaceCardHint: [
        'Выберите существующее пространство DocWiki или создайте новое специально под память агентов.',
        'Select an existing DocWiki space or create a new one dedicated to agent memory.',
      ],
      spaceUnselected: ['Не выбрано', 'Not selected'],
      spaceRefreshBtn: ['Обновить список', 'Refresh spaces'],
      spaceLoading: ['Загружаем пространства DocWiki…', 'Loading DocWiki spaces…'],
      spaceExistingLabel: ['Пространство DocWiki', 'DocWiki space'],
      spacePickPlaceholder: ['— Выберите пространство —', '— Select a space —'],
      spaceCreateOption: ['+ Создать новое пространство…', '+ Create a new space…'],
      spaceApplyBtn: ['Использовать пространство', 'Use this space'],
      spaceCreateTitleLabel: ['Название нового пространства', 'New space title'],
      spaceCreateIdLabel: ['Идентификатор (spaceId)', 'Space ID (slug)'],
      spaceCreateOrgLabel: ['Организация', 'Organization'],
      spaceCreateOrgNone: ['Автономное пространство (без организации)', 'Standalone space (no organization)'],
      spaceCreateBtn: ['Создать и выбрать', 'Create & select'],
      spaceCreating: ['Создаём пространство…', 'Creating space…'],
      spaceCreatedNotice: ['Пространство создано и выбрано для памяти.', 'Space created and selected for memory.'],
      spaceSelectedNotice: ['Пространство памяти сохранено.', 'Memory space saved.'],
      spaceNeedMcpHint: [
        'Сначала подключите общий MCP-сервер «docwiki» через OAuth, чтобы загрузить список пространств.',
        'Sign in to the shared “docwiki” MCP server via OAuth first to load available spaces.',
      ],

      // Поиск по памяти
      searchTitle: ['Поиск по памяти DocWiki', 'Search DocWiki memory'],
      searchPlaceholder: ['Введите 1–8 слов (например: деплой K3s Node1)…', 'Enter 1–8 words (e.g. K3s Node1 deploy)…'],
      searchBtn: ['Найти', 'Search'],
      searchingBtn: ['Ищем…', 'Searching…'],
      searchRetry: ['DocWiki временно ограничил запросы. Повторим автоматически.', 'DocWiki temporarily limited requests. We’ll retry automatically.'],
      searchCancel: ['Отменить ожидание', 'Cancel retry'],
      searchModeIndexed: ['Индексный (RU/EN)', 'Indexed (RU/EN)'],
      searchModeScan: ['Полный скан', 'Full scan'],
      searchIndexingNote: [
        'Индекс пространства достраивается по частям — нажмите «Продолжить», чтобы завершить поиск.',
        'Space search index is still building — click “Continue” to finish indexing.',
      ],
      searchContinueBtn: ['Продолжить индексацию', 'Continue indexing'],
      searchMoreBtn: ['Загрузить ещё', 'Load more'],
      searchEmptyTitle: ['Введите запрос для поиска по памяти', 'Enter a query to search memory'],
      searchEmptyHint: [
        'Поиск использует лексический индекс DocWiki с русской и английской морфологией, ранжированием и сниппетами.',
        'Uses DocWiki lexical search with Russian/English normalization, ranking, and snippets.',
      ],
      searchNoMatches: ['Ничего не найдено в выбранном пространстве.', 'No matching pages found in the selected space.'],
      searchOpenInDocwiki: ['Открыть в DocWiki', 'Open in DocWiki'],
      searchEditAsDraft: ['Править через черновик', 'Edit via draft'],
      searchLoadingPage: ['Загружаем страницу…', 'Loading page…'],
      searchSelectHitHint: ['Выберите страницу из списка слева для просмотра Markdown.', 'Select a result on the left to inspect its Markdown.'],

      // Публикация и удалённый черновик
      draftStatusPublished: ['Опубликовано', 'Published'],
      publishToDocwiki: ['Опубликовать в DocWiki', 'Publish to DocWiki'],
      publishing: ['Публикуем…', 'Publishing…'],
      publishDialogTitle: ['Опубликовать страницу в DocWiki?', 'Publish page to DocWiki?'],
      publishDialogConfirm: ['Опубликовать', 'Publish'],
      draftSentNotice: ['Черновик создан в DocWiki.', 'Draft created in DocWiki.'],
      draftPublishedNotice: ['Страница опубликована в DocWiki.', 'Page published in DocWiki.'],
      draftNeedSpaceHint: [
        'Выберите или создайте пространство памяти (на вкладке «Обзор» или «Подключение»), прежде чем отправлять черновик.',
        'Select or create a memory space (in Overview or Connection) before sending a draft.',
      ],
      remoteDraftReady: ['Черновик в DocWiki', 'DocWiki draft'],
      remotePublishedReady: ['Опубликовано в DocWiki', 'Published in DocWiki'],
      openInDocwiki: ['Открыть в DocWiki', 'Open in DocWiki'],

      // KPI-лента
      kpiConnection: ['Подключение DocWiki', 'DocWiki connection'],
      kpiDrafts: ['Незавершённые черновики', 'Pending drafts'],
      kpiProjects: ['Привязка проектов', 'Project bindings'],
      kpiHygiene: ['Защита и гигиена', 'Security & lint'],
      mcpConnected: ['Подключён', 'Connected'],
      mcpDisconnected: ['Не подключён', 'Not connected'],
      mcpWaitingAuth: ['Ожидает OAuth', 'Awaiting OAuth'],
      mcpConnecting: ['Подключается…', 'Connecting…'],
      mcpError: ['Ошибка MCP', 'MCP error'],
      mcpUnavailable: ['Менеджер MCP недоступен', 'MCP manager unavailable'],
      spaceLabel: ['Пространство', 'Space'],
      noDraftsShort: ['Автопубликация', 'Auto-publish'],
      lintNotRun: ['Lint не запускался', 'Lint not run yet'],
      lintClean: ['Замечаний нет', 'No issues'],

      // Состояния загрузки и ошибок
      loadingState: ['Загружаем состояние памяти DocWiki…', 'Loading DocWiki Memory state…'],
      loadErrorTitle: ['Не удалось загрузить состояние плагина', 'Failed to load plugin state'],
      retry: ['Повторить', 'Retry'],
      conflictTitle: ['Данные были изменены', 'Data changed concurrently'],
      reloadLatest: ['Загрузить актуальную версию', 'Reload latest'],
      savedNotice: ['Изменения сохранены.', 'Changes saved.'],
      unsavedChanges: ['Есть несохранённые изменения', 'Unsaved changes'],

      // Обзор
      layersTitle: ['Архитектура памяти (4 слоя)', 'Memory architecture (4 layers)'],
      layersHint: [
        'Факт живёт в одном месте. В контекст чата передаются только инструменты (0 Б данных без запроса), а проверенные заметки сразу публикуются в DocWiki.',
        'Each fact lives in one place. Only tool routing enters chat context (0 B unprompted data); validated notes auto-publish directly to DocWiki.',
      ],
      layer0Title: ['Слой 0 · Личный профиль и правила', 'Layer 0 · Personal profile & rules'],
      layer0Desc: [
        'Локальные файлы USER.md и MEMORY.md. Читаются по запросу через инструмент (не раздувают промпт) и защищены от тихой перезаписи.',
        'Local USER.md and MEMORY.md files. Read on demand via tool (zero prompt bloat) and protected from silent overwrites.',
      ],
      layer1Title: ['Слой 1 · Общая инфраструктура (infra/)', 'Layer 1 · Shared infrastructure (infra/)'],
      layer1Desc: [
        'Общие контуры (K3s, CI/CD, домены, стандарты). Проекты ссылаются на них по ID без дублирования.',
        'Shared infra (K3s, CI/CD, domains, standards). Projects reference pages by ID without duplicating.',
      ],
      layer2Title: ['Слой 2 · Проекты (projects/<проект>)', 'Layer 2 · Projects (projects/<project>)'],
      layer2Desc: [
        'Привязка рабочих областей DSH к разделам пространства memory и файлам .docwiki.json.',
        'Mapping of DSH workspaces to memory space folders and .docwiki.json files.',
      ],
      layer3Title: ['Слой 3 · Автопубликация и черновики', 'Layer 3 · Auto-publish & drafts'],
      layer3Desc: [
        'Заметки сканируются на секреты, валидируются в DocWiki и сразу публикуются. В черновиках остаются только ручные наброски или заметки с ошибками.',
        'Notes pass secret scan and DocWiki validation and auto-publish immediately. Only manual WIP or flagged items stay in drafts.',
      ],
      editBtn: ['Открыть', 'Open'],
      readinessTitle: ['Готовность контура', 'Readiness checklist'],
      readyDone: ['Готово', 'Ready'],
      readyWait: ['Ожидает', 'Pending'],
      readyOptional: ['Опционально', 'Optional'],
      policyTitle: ['Политика безопасности', 'Safety policy'],
      quickActionsTitle: ['Быстрые действия', 'Quick actions'],
      newDraft: ['Создать черновик', 'New draft'],
      runLint: ['Запустить lint-проверку', 'Run lint check'],
      runningLint: ['Проверяем…', 'Running lint…'],
      openSandbox: ['Проверить текст на секреты', 'Test secret scanner'],
      openSettings: ['Настроить подключение', 'Configure connection'],
      autoPublishBlocked: ['Режим ручной публикации черновиков', 'Manual draft publication mode'],
      autoPublishAllowed: ['Автопубликация проверенных знаний включена', 'Auto-publish of validated notes enabled'],
      agentReadOnlyOn: ['Личный слой защищён от автозаписи агентом', 'Layer 0 protected from silent agent writes'],
      agentReadOnlyOff: ['Агентам разрешена запись в личный слой', 'Agents allowed to edit Layer 0'],
      secretGuardOn: ['Сканер секретов блокирует утечки', 'Secret scanner blocks leaks'],
      secretGuardOff: ['Сканер секретов работает в режиме предупреждения', 'Secret scanner in warn-only mode'],
      promptInjectOn: ['Полный текст USER.md / MEMORY.md подмешивается в промпт', 'Full USER.md / MEMORY.md injected into prompt'],
      promptInjectOff: ['В промпте 0 Б данных · только маршрутизация инструментов', '0 B memory data in prompt · tool routing only'],

      // Черновики
      draftsSearchPlaceholder: ['Поиск по заголовку, пути или тексту…', 'Search title, path, or body…'],
      filterAll: ['Все', 'All'],
      filterDraftsOnly: ['Черновики', 'Drafts'],
      filterJournal: ['Журнал публикаций', 'Published log'],
      filterReview: ['На проверке', 'In review'],
      filterValidated: ['Проверены', 'Validated'],
      filterSecrets: ['С секретами', 'With secrets'],
      resetFilters: ['Сбросить фильтры', 'Reset filters'],
      draftsEmptyTitle: ['Незавершённых черновиков нет', 'No pending drafts'],
      draftsEmptyHint: [
        'Все сохранённые знания прошли проверку секретов и валидацию и автоматически опубликованы в DocWiki. Здесь появляются только ручные наброски или заметки с замечаниями валидатора.',
        'All saved knowledge passed secret scan and validation and was auto-published to DocWiki. Only manual work-in-progress or notes with validator remarks stay here.',
      ],
      journalEmptyTitle: ['Журнал публикаций пока пуст', 'Publication log is empty'],
      journalEmptyHint: [
        'Сохраните сообщение из чата кнопкой под ответом ассистента или вызовите docwiki_memory_save — опубликованные страницы появятся здесь.',
        'Save an assistant reply from chat or call docwiki_memory_save — published pages will appear here.',
      ],
      openJournalBtn: ['Открыть журнал публикаций', 'Open publication log'],
      saveAndPublishBtn: ['Сохранить и опубликовать', 'Save & publish'],
      saveAsDraftBtn: ['Сохранить черновиком', 'Save as draft'],
      editPublishedViaDraftBtn: ['Изменить страницу через черновик', 'Edit page via new draft'],
      removeJournalEntryBtn: ['Убрать запись из журнала', 'Remove from local log'],
      removeJournalDialogTitle: ['Убрать запись из локального журнала?', 'Remove entry from local log?'],
      removeJournalDialogBody: [
        'Опубликованная страница в самом DocWiki останется нетронутой — удалится только локальная запись в журнале плагина.',
        'The published page in DocWiki itself remains untouched — only this local plugin log entry will be removed.',
      ],
      draftsFilteredEmptyTitle: ['По текущему фильтру ничего не найдено', 'No drafts match this filter'],
      draftsFilteredEmptyHint: ['Измените поисковый запрос или сбросьте фильтры.', 'Adjust your search query or clear filters.'],
      draftTitleLabel: ['Заголовок страницы', 'Page title'],
      draftPathLabel: ['Путь в пространстве DocWiki', 'Target path in DocWiki space'],
      draftLayerLabel: ['Слой памяти', 'Memory layer'],
      draftSummaryLabel: ['Краткое резюме (для оглавления и журнала)', 'Short summary (for index & log)'],
      draftContentLabel: ['Содержимое Markdown', 'Markdown content'],
      saveDraft: ['Сохранить черновик', 'Save draft'],
      saving: ['Сохраняем…', 'Saving…'],
      validateDraft: ['Проверить валидатором', 'Run validation'],
      validating: ['Проверяем…', 'Validating…'],
      sendToDocwiki: ['Отправить в DocWiki', 'Send to DocWiki'],
      sending: ['Отправляем…', 'Sending…'],
      deleteDraft: ['Удалить черновик', 'Delete draft'],
      draftMcpLockedHint: [
        'Отправка в DocWiki станет доступна после подключения MCP-сервера во вкладке «Подключение и гигиена».',
        'Sending to DocWiki unlocks once the MCP server is connected in Connection & hygiene.',
      ],
      draftSecretBlockedHint: [
        'Отправка заблокирована: уберите найденные секреты из текста черновика.',
        'Upload blocked: remove detected secrets from draft content.',
      ],
      secretsFoundTitle: ['Обнаружены возможные секреты', 'Potential secrets detected'],
      secretsClean: ['Секреты не найдены', 'No secrets found'],
      validationOk: ['Локальная валидация пройдена', 'Local validation passed'],
      validationFail: ['Найдены замечания валидации', 'Validation issues found'],
      draftStatusReview: ['На проверке', 'In review'],
      draftStatusValidated: ['Проверен', 'Validated'],
      draftStatusSent: ['Отправлен', 'Sent'],
      draftStatusRejected: ['Отклонён', 'Rejected'],
      layerProject: ['Проект', 'Project'],
      layerInfra: ['Инфраструктура', 'Infrastructure'],
      layerInbox: ['Входящие', 'Inbox'],
      layerPersonal: ['Личный', 'Personal'],
      sourceManual: ['Ручной', 'Manual'],
      sourceIdle: ['Фоновый разбор', 'Idle review'],
      sourceSession: ['Из сессии', 'Session'],

      // Личный слой
      personalIntro: [
        'Короткий постоянный контекст: хранится локально в ~/.dsh/docwiki-memory/ и не требует сетевых вызовов. Держите файлы компактными — это экономит токены на каждом ходе.',
        'Compact standing context stored locally in ~/.dsh/docwiki-memory/ with zero network latency. Keep both files concise to save prompt tokens.',
      ],
      userMdDesc: [
        'Кто вы, предпочтения общения, железо, среды разработки и постоянный контекст.',
        'Profile, communication preferences, hardware, dev environment, and standing context.',
      ],
      memoryMdDesc: [
        'Постоянные рабочие правила, ограничения и ссылки на ключевые страницы DocWiki.',
        'Standing engineering rules, guardrails, and pointers to key DocWiki pages.',
      ],
      userMdPlaceholder: [
        'Например:\n- Общайся кратко и на русском.\n- Рабочий сервер: K3s на Node1, локальная модель Qwen4-35B-A3B на порту 8080.',
        'Example:\n- Prefer concise technical answers.\n- Local model: Qwen4-35B-A3B on port 8080.',
      ],
      memoryMdPlaceholder: [
        'Например:\n- Все проектные знания публикуются в DocWiki только через черновики.\n- Секреты и токены никогда не сохраняются в заметках.',
        'Example:\n- Publish project knowledge to DocWiki as drafts only.\n- Never store secrets or tokens in notes.',
      ],
      saveLayer0: ['Сохранить личный слой', 'Save personal layer'],
      discardChanges: ['Отменить правки', 'Discard changes'],
      budgetExceeded: ['Превышен лимит размера файла', 'File byte budget exceeded'],

      // Проекты
      projectsIntro: [
        'Каждая рабочая область DSH сопоставляется со своим разделом в пространстве memory и списком общих разделов инфраструктуры.',
        'Map each DSH workspace to its project folder inside the memory space and any shared infrastructure paths.',
      ],
      projectsSearchPlaceholder: ['Фильтр по названию или пути рабочей области…', 'Filter by workspace title or path…'],
      projectsEmptyTitle: ['Рабочие области DSH не найдены', 'No DSH workspaces found'],
      projectsEmptyHint: [
        'Добавьте рабочий каталог проекта в боковой панели DSH — он автоматически появится здесь для привязки к памяти.',
        'Add a project directory in the DSH sidebar and it will appear here for memory binding.',
      ],
      boundBadge: ['Привязан', 'Bound'],
      unboundBadge: ['Не привязан', 'Unbound'],
      hasConfigFile: ['.docwiki.json в корне', '.docwiki.json present'],
      noConfigFile: ['Нет .docwiki.json', 'No .docwiki.json'],
      configureBinding: ['Настроить', 'Configure'],
      bindingFormTitle: ['Настройка привязки проекта', 'Workspace memory binding'],
      bindingEnabled: ['Включить память DocWiki для этой рабочей области', 'Enable DocWiki memory for this workspace'],
      bindingMemoryPath: ['Раздел проекта в пространстве memory', 'Project folder inside memory space'],
      bindingSharedPaths: ['Общие разделы инфраструктуры (через запятую)', 'Shared infrastructure folders (comma-separated)'],
      bindingReadOnlyShared: ['Общие разделы доступны агенту только на чтение', 'Shared folders are read-only for agents'],
      bindingNote: ['Примечание о контексте проекта', 'Project context note'],
      saveBinding: ['Сохранить привязку', 'Save binding'],
      writeDocwikiJson: ['Записать .docwiki.json в проект', 'Write .docwiki.json to repo'],
      removeBinding: ['Снять привязку', 'Remove binding'],
      previewDocwikiJson: ['Предпросмотр .docwiki.json', 'Preview .docwiki.json'],
      suggestPath: ['Подставить по папке', 'Suggest from folder'],

      // Настройки и гигиена
      modeSectionTitle: ['Режим работы и подключение DocWiki', 'Operating mode & DocWiki connection'],
      modeMcpDesc: [
        'Рекомендуется для старта: запись через MCP-черновики, серверный поиск и валидация без локальных клонов и конфликтов Git.',
        'Recommended to start: write via MCP drafts, server search & validation with zero local clone conflicts.',
      ],
      modeMirrorDesc: [
        'Этап 2: чтение, быстрый локальный lint и будущий индекс из локального клона (строго read-only), а запись остаётся через MCP.',
        'Stage 2: fast local lint & future search over a read-only Git clone while all writes stay on MCP drafts.',
      ],
      targetPresetLabel: ['Целевой стенд DocWiki', 'DocWiki target instance'],
      targetProd: ['Основной сервер', 'Primary server'],
      enterEndpoint: ['Укажите MCP-адрес вашей организации, сохраните настройки и нажмите «Подключить DocWiki».', 'Enter your organization’s MCP URL, save settings, then select “Connect DocWiki”.'],
      targetStage: ['Local Stage (127.0.0.1:18991)', 'Local Stage (127.0.0.1:18991)'],
      targetCustom: ['Свой адрес', 'Custom URL'],
      serverUrlLabel: ['URL сервера DocWiki', 'DocWiki server URL'],
      mcpNameLabel: ['Имя MCP-сервера в DSH', 'MCP server name in DSH'],
      spaceIdLabel: ['Идентификатор пространства памяти', 'Memory space ID'],
      detectedMcpLabel: ['Обнаруженные MCP-серверы в DSH:', 'Detected MCP servers in DSH:'],
      noMcpDetected: ['В профиле пока нет подключённых MCP-серверов DocWiki.', 'No DocWiki MCP servers configured in profile yet.'],
      autoPublishLabel: [
        'Автоматически публиковать заметки в DocWiki сразу после успешной проверки секретов и валидации (рекомендуется)',
        'Auto-publish notes to DocWiki immediately after secret check and validation pass (recommended)',
      ],
      routingGuidanceLabel: [
        'Передавать в системный промпт только краткое описание инструментов памяти (0 байт данных без запроса)',
        'Pass only compact memory tool routing to system prompt (0 bytes of memory data unprompted)',
      ],
      validateBeforeSendLabel: ['Требовать проверку валидатором перед отправкой черновика', 'Require validation before uploading drafts'],

      mirrorSectionTitle: ['Локальное Git-зеркало (только чтение)', 'Local Git mirror (read-only)'],
      mirrorRepoPathLabel: ['Путь к локальному клону пространства memory', 'Path to local clone of memory space'],
      mirrorBranchLabel: ['Ветка зеркала', 'Mirror branch'],
      mirrorAutoPullLabel: ['Автоматически обновлять зеркало (pull --ff-only) при открытии сессии', 'Auto-update mirror (pull --ff-only) on session start'],
      mirrorInspectBtn: ['Проверить клон', 'Inspect clone'],
      mirrorPullBtn: ['Обновить зеркало (pull --ff-only)', 'Pull mirror (ff-only)'],
      mirrorStage1Hint: [
        'В режиме «Только MCP» локальный клон не требуется. Вы можете включить этап 2 выше в любой момент, если понадобится офлайн-чтение или локальный индекс.',
        'No local clone is required in MCP-only mode. Switch to Stage 2 above anytime for offline reads or local indexing.',
      ],

      reviewerSectionTitle: ['Фоновый разборщик и политика слоя 0', 'Background reviewer & Layer 0 policy'],
      reviewerModeLabel: ['Режим разбора сессий', 'Session review mode'],
      reviewerOff: ['Выключен', 'Disabled'],
      reviewerManual: ['Только вручную', 'Manual only'],
      reviewerIdle: ['Авто при простое сессии (idleReview)', 'Auto on session idle (idleReview)'],
      idleTimeoutLabel: ['Пауза простоя, с', 'Idle delay, s'],
      maxDraftsLabel: ['Макс. черновиков за прогон', 'Max drafts per run'],
      providerLabel: ['Провайдер модели', 'Model provider'],
      modelLabel: ['Модель разборщика', 'Reviewer model'],
      localModelBadge: ['Локально', 'Local'],
      checkDuplicatesLabel: ['Обязательно искать похожие страницы перед созданием черновика', 'Always check duplicates before creating drafts'],
      agentReadOnlyLabel: ['Личный слой только для чтения агентами (менять только с подтверждения)', 'Layer 0 read-only for agents (require explicit approval)'],
      maxUserBytesLabel: ['Бюджет USER.md, байт', 'USER.md budget, bytes'],
      maxMemoryBytesLabel: ['Бюджет MEMORY.md, байт', 'MEMORY.md budget, bytes'],

      securitySectionTitle: ['Сканер секретов и гигиена (lint)', 'Secret scanner & hygiene (lint)'],
      blockOnSecretLabel: ['Блокировать сохранение и отправку при обнаружении секретов', 'Block saving and uploading when secrets are detected'],
      sandboxTitle: ['Интерактивная проверка текста на секреты', 'Interactive secret scanner sandbox'],
      sandboxHint: ['Текст проверяется только в памяти и никуда не сохраняется.', 'Text is scanned in memory only and never saved.'],
      sandboxPlaceholder: ['Вставьте фрагмент лога, конфига или заметки для проверки…', 'Paste a log, config, or note snippet to test…'],
      scanNowBtn: ['Проверить фрагмент', 'Scan snippet'],
      lintTitle: ['Детерминированная lint-проверка (без LLM)', 'Deterministic lint check (no LLM)'],
      lintHint: [
        'Проверяет бюджет и секреты слоя 0, дубли путей в черновиках, а при подключённом зеркале — битые [[ссылки]], пустые страницы и сироты.',
        'Checks Layer 0 budget & secrets, duplicate draft targets, and broken [[wikilinks]], stubs, and orphans in the local mirror.',
      ],
      saveSettings: ['Сохранить настройки', 'Save settings'],

      // Диалоги подтверждения
      discardDialogTitle: ['Закрыть без сохранения изменений?', 'Leave without saving changes?'],
      discardDialogBody: [
        'У вас есть несохранённые правки. Если перейти сейчас, они будут потеряны.',
        'You have unsaved edits. Leaving now will discard them.',
      ],
      keepEditing: ['Продолжить редактирование', 'Keep editing'],
      discardAndLeave: ['Выйти без сохранения', 'Discard and leave'],
      deleteDialogTitle: ['Удалить черновик?', 'Delete draft?'],
      deleteDialogConfirm: ['Удалить черновик', 'Delete draft'],
      cancel: ['Отмена', 'Cancel'],
      writeJsonDialogTitle: ['Записать .docwiki.json в репозиторий?', 'Write .docwiki.json to repository?'],
      writeJsonConfirm: ['Записать файл', 'Write file'],
      removeBindingDialogTitle: ['Снять привязку рабочей области?', 'Remove workspace binding?'],
      removeBindingConfirm: ['Снять привязку', 'Remove binding'],
      close: ['Закрыть', 'Close'],
      settingsQuickTitle: ['Память DocWiki', 'DocWiki Memory'],
      settingsQuickDesc: [
        'Управление подключением к DocWiki, очередью черновиков, личным слоем USER.md / MEMORY.md и привязкой рабочих областей.',
        'Manage DocWiki MCP connection, draft review queue, personal USER.md / MEMORY.md layer, and workspace bindings.',
      ],
      dataDirLabel: ['Локальный каталог данных', 'Local data directory'],

      // Новые строки UX v0.2: статистика базы знаний, Hero-поиск, Markdown-чтение и упрощённые настройки
      kpiKnowledge: ['База знаний DocWiki', 'DocWiki knowledge base'],
      kpiCoverage: ['Покрытие проектов', 'Project coverage'],
      kpiPersonal: ['Личный слой (Слой 0)', 'Personal layer (Layer 0)'],
      heroSearchTitle: ['Быстрый поиск по инженерной памяти', 'Quick engineering memory search'],
      heroSearchHint: [
        'Мгновенный поиск архитектурных решений, стендов, правил деплоя и инфраструктуры в активном пространстве DocWiki.',
        'Instantly find architecture decisions, testbeds, deploy runbooks, and infra standards in your active DocWiki space.',
      ],
      statsTitle: ['Статистика накопленных знаний', 'Accumulated knowledge statistics'],
      statsSubtitle: [
        'Распределение страниц по разделам и проектам. Дерево загружается только по кнопке.',
        'Pages by section and project. The tree loads only on request.',
      ],
      statsLoadBtn: ['Загрузить статистику', 'Load stats'],
      statsRefreshBtn: ['Обновить статистику', 'Refresh stats'],
      statsLoading: ['Загружаем структуру базы знаний из DocWiki…', 'Loading knowledge base structure from DocWiki…'],
      statsEmpty: ['В выбранном пространстве пока нет опубликованных страниц памяти.', 'No published memory pages in the selected space yet.'],
      statsInfraLegend: ['Слой 1 · Инфраструктура', 'Layer 1 · Infrastructure'],
      statsProjectsLegend: ['Слой 2 · Проекты', 'Layer 2 · Projects'],
      statsRootLegend: ['Корень пространства', 'Space root'],
      statsEmptyProjectsHint: ['Ожидают первой заметки:', 'Awaiting first note:'],
      agentToolsTitle: ['Инструменты агента DSH', 'DSH agent tools'],
      agentToolsHint: [
        'Доступны во всех чатах профиля и работают строго через настройки и сканер секретов плагина.',
        'Available across all profile chats, operating strictly through plugin settings and secret guard.',
      ],
      spaceChangeBtn: ['Сменить пространство', 'Switch space'],
      spaceCollapseBtn: ['Свернуть', 'Collapse'],
      copyIdBtn: ['Копировать ID', 'Copy ID'],
      copiedNotice: ['Идентификатор скопирован в буфер обмена.', 'ID copied to clipboard.'],
      viewFormatted: ['Чтение', 'Reader'],
      viewMarkdown: ['Markdown', 'Markdown'],
      viewEditor: ['Редактор', 'Editor'],
      viewPreview: ['Предпросмотр', 'Preview'],
      filterActive: ['В работе', 'Active'],
      filterSent: ['Отправлены', 'Sent'],
      filterPublished: ['Опубликованы', 'Published'],
      filterBound: ['Привязаны', 'Bound'],
      filterUnbound: ['Без привязки', 'Unbound'],
      remoteValOk: ['Проверка DocWiki (wiki_validate_draft) пройдена без замечаний', 'DocWiki validation (wiki_validate_draft) passed cleanly'],
      remoteValWarn: ['Замечания валидатора DocWiki', 'DocWiki validator remarks'],
      detachedWorkspaceNote: [
        'Путь привязан в настройках плагина, но каталог не входит в текущий список открытых рабочих областей DSH — запись .docwiki.json отключена.',
        'Path is bound in plugin settings, but not currently registered as an open DSH workspace — writing .docwiki.json is disabled.',
      ],
      corePolicyTitle: ['Безопасность, личный слой и проверка гигиены', 'Safety policy, personal layer & hygiene'],
      corePolicyHint: [
        'Ключевые правила работы с памятью: автопубликация после валидации, фильтр секретов и нулевой лишний контекст в промпте.',
        'Core memory rules: auto-publish after validation, secret guard, and zero unprompted prompt context bloat.',
      ],
      spaceTreeTitle: ['Структура пространства и очистка мусора', 'Space tree & cleanup'],
      spaceTreeHint: [
        'Просмотр разделов и открытых черновиков в выбранном пространстве DocWiki с безопасным удалением пустых папок.',
        'Inspect folders and open drafts in the selected DocWiki space and safely remove empty folders.',
      ],
      spaceTreeInspectBtn: ['Осмотреть дерево разделов', 'Inspect space tree'],
      spaceTreeInspecting: ['Сканируем…', 'Inspecting…'],
      spaceTreeDeleteEmptyBtn: ['Удалить пустую папку', 'Delete empty folder'],
      spaceTreeDiscardDraftBtn: ['Сбросить черновик', 'Discard draft'],
      advancedSettingsSummary: [
        'Расширенные параметры: адрес стенда, имя MCP-сервера, локальное Git-зеркало и поштучные правила сканера',
        'Advanced settings: server URL, MCP server name, local Git mirror, and individual scanner rules',
      ],
      injectPromptLabel: [
        'Всегда подмешивать полный текст USER.md и MEMORY.md в системный промпт каждого хода (расходует токены)',
        'Always inject full USER.md & MEMORY.md into every turn system prompt (consumes tokens)',
      ],
      // Сохранение сообщения из чата DSH (слот conversation.chat.assistant-actions)
      chatSaveTooltip: ['Сохранить сообщение в память DocWiki', 'Save message to DocWiki Memory'],
      chatSavedTooltip: ['Сохранено в память DocWiki', 'Saved to DocWiki Memory'],
      chatDialogTitle: ['Сохранить сообщение в память DocWiki', 'Save message to DocWiki Memory'],
      chatDialogSubtitle: [
        'Текст пройдёт фильтр секретов и валидацию DocWiki и сразу опубликуется в выбранном разделе.',
        'Text will pass secret guard and DocWiki validation and auto-publish to the selected section.',
      ],
      chatDestinationLabel: ['Куда сохранить', 'Destination'],
      chatCustomPathLabel: ['Путь раздела в пространстве DocWiki', 'Folder path in DocWiki space'],
      chatSaveSubmitBtn: ['Сохранить в память', 'Save to memory'],
      chatSavingProgress: ['Проверяем и публикуем в DocWiki', 'Validating & publishing to DocWiki'],
      chatLoadingMessage: ['Читаем текст сообщения из сессии…', 'Reading message text from session…'],
      chatEmptyMessageWarn: ['Не удалось прочитать текст ответа из сессии — вставьте или введите заметку вручную.', 'Could not read reply text from session — paste or type the note manually.'],
      chatSavedPublishedOk: ['Страница проверена и опубликована в DocWiki', 'Page validated and published in DocWiki'],
      chatSavedDraftWarn: ['Сохранено как черновик в DocWiki (есть замечания валидации или ручной режим)', 'Saved as draft in DocWiki (validation remarks or manual mode)'],
      chatSavedLayer0Ok: ['Запись добавлена в личный слой', 'Entry appended to personal layer'],
    };

    const RU_PLURAL = new Intl.PluralRules('ru');
    const EN_PLURAL = new Intl.PluralRules('en');

    function plural(lang, count, formsRu, formsEn) {
      const n = Math.abs(Number(count) || 0);
      if (lang === 'en') {
        const rule = EN_PLURAL.select(n);
        return `${n}\u00A0${rule === 'one' ? formsEn[0] : formsEn[1]}`;
      }
      const rule = RU_PLURAL.select(n);
      const word = rule === 'one' ? formsRu[0] : rule === 'few' ? formsRu[1] : formsRu[2];
      return `${n}\u00A0${word}`;
    }

    function formatBytes(bytes, lang) {
      const n = Math.max(0, Number(bytes) || 0);
      if (n < 1024) return `${n}\u00A0${lang === 'en' ? 'B' : 'Б'}`;
      return `${(n / 1024).toFixed(1)}\u00A0${lang === 'en' ? 'KiB' : 'КиБ'}`;
    }

    function formatTime(iso, lang) {
      if (!iso) return '—';
      try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '—';
        return d.toLocaleString(lang === 'en' ? 'en-US' : 'ru-RU', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        return '—';
      }
    }

    /** Сокращает 32-символьные hex-идентификаторы для аккуратного отображения в UI. */
    function shortId(id) {
      const s = String(id || '').trim();
      if (!s) return '—';
      if (/^[0-9a-f]{20,}$/i.test(s)) return `${s.slice(0, 6)}…${s.slice(-4)}`;
      return s.length > 26 ? `${s.slice(0, 14)}…${s.slice(-6)}` : s;
    }

    function formatSpaceName(spaceId, spaceTitle, activeConnection) {
      const id = String(spaceId || '').trim();
      if (!id) return '';
      if (spaceTitle && spaceTitle !== id) return spaceTitle;
      if (activeConnection && activeConnection.spaceId === id && activeConnection.spaceTitle) {
        return activeConnection.spaceTitle;
      }
      if (id === 'memory') return 'Память агентов (memory)';
      return shortId(id);
    }

    function safeDecodeDocwikiTarget(href) {
      const raw = String(href || '').trim();
      if (!raw) return '';
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }

    /** Безопасный React-рендерер Markdown (без dangerouslySetInnerHTML) с поддержкой таблиц, кода и ссылок DocWiki. */
    function MarkdownView({ text, onOpenDocwikiLink, lang }) {
      const src = String(text || '');

      const renderInline = (line, keyPrefix) => {
        const out = [];
        const tokenRe = /(!?\[([^\]]*)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*)/g;
        let last = 0;
        let m;
        let idx = 0;
        while ((m = tokenRe.exec(line)) !== null) {
          if (m.index > last) out.push(line.slice(last, m.index));
          const full = m[0];
          if (full.startsWith('![')) {
            const alt = m[2] || (lang === 'en' ? 'Screenshot' : 'Иллюстрация');
            const target = m[3] || '';
            out.push(
              h('span', { key: `${keyPrefix}-img-${idx++}`, className: 'dwm-md-img-chip', title: target },
                `🖼 ${alt}`,
                target ? h('code', null, target.replace(/^\.attachments\//, '')) : null,
              ),
            );
          } else if (full.startsWith('[')) {
            const label = m[2] || m[3] || '';
            const href = (m[3] || '').trim();
            const isExternal = /^https?:\/\//i.test(href);
            if (isExternal) {
              out.push(
                h('a', {
                  key: `${keyPrefix}-a-${idx++}`,
                  href,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'dwm-ext-link',
                }, label, ' ↗'),
              );
            } else {
              const decodedTarget = safeDecodeDocwikiTarget(href.split('#')[0]);
              out.push(
                onOpenDocwikiLink
                  ? h('button', {
                      key: `${keyPrefix}-wl-${idx++}`,
                      type: 'button',
                      className: 'dwm-md-wikilink',
                      title: decodedTarget,
                      onClick: () => onOpenDocwikiLink(decodedTarget),
                    }, label)
                  : h('span', { key: `${keyPrefix}-wl-${idx++}`, className: 'dwm-md-wikilink-static', title: decodedTarget }, label),
              );
            }
          } else if (m[4] !== undefined) {
            out.push(h('code', { key: `${keyPrefix}-c-${idx++}`, className: 'dwm-md-code-inline' }, m[4]));
          } else if (m[5] !== undefined) {
            out.push(h('strong', { key: `${keyPrefix}-b-${idx++}` }, m[5]));
          }
          last = m.index + full.length;
        }
        if (last < line.length) out.push(line.slice(last));
        return out;
      };

      const blocks = useMemo(() => {
        const lines = src.replace(/\r\n/g, '\n').split('\n');
        const els = [];
        let i = 0;
        while (i < lines.length) {
          const line = lines[i];
          if (!line.trim()) {
            i += 1;
            continue;
          }
          // Ограждённый блок кода
          const fence = line.match(/^```([\w-]*)\s*$/);
          if (fence) {
            const codeLines = [];
            i += 1;
            while (i < lines.length && !/^```\s*$/.test(lines[i])) {
              codeLines.push(lines[i]);
              i += 1;
            }
            if (i < lines.length) i += 1;
            els.push(
              h('pre', { key: `pre-${i}`, className: 'dwm-md-pre' },
                h('code', null, codeLines.join('\n')),
              ),
            );
            continue;
          }
          // Заголовок
          const heading = line.match(/^(#{1,4})\s+(.+)$/);
          if (heading) {
            const level = heading[1].length;
            const tag = level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5';
            els.push(h(tag, { key: `h-${i}`, className: `dwm-md-h dwm-md-h${level}` }, renderInline(heading[2].trim(), `h-${i}`)));
            i += 1;
            continue;
          }
          // Таблица GFM
          if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
            const splitRow = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
            const headers = splitRow(line);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
              rows.push(splitRow(lines[i]));
              i += 1;
            }
            els.push(
              h('div', { key: `tbl-${i}`, className: 'dwm-md-table-wrap' },
                h('table', { className: 'dwm-md-table' },
                  h('thead', null,
                    h('tr', null, headers.map((hd, hi) => h('th', { key: hi }, renderInline(hd, `th-${i}-${hi}`)))),
                  ),
                  h('tbody', null,
                    rows.map((row, ri) =>
                      h('tr', { key: ri }, headers.map((_, ci) => h('td', { key: ci }, renderInline(row[ci] || '', `td-${i}-${ri}-${ci}`)))),
                    ),
                  ),
                ),
              ),
            );
            continue;
          }
          // Цитата / alert
          if (/^>\s?/.test(line)) {
            const qLines = [];
            while (i < lines.length && /^>\s?/.test(lines[i])) {
              qLines.push(lines[i].replace(/^>\s?/, '').replace(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, ''));
              i += 1;
            }
            els.push(h('blockquote', { key: `bq-${i}`, className: 'dwm-md-quote' }, renderInline(qLines.join(' '), `bq-${i}`)));
            continue;
          }
          // Маркированный или нумерованный список
          if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
            const ordered = /^\s*\d+\.\s+/.test(line);
            const items = [];
            while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
              items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''));
              i += 1;
            }
            els.push(
              h(ordered ? 'ol' : 'ul', { key: `lst-${i}`, className: 'dwm-md-list' },
                items.map((it, li) => h('li', { key: li }, renderInline(it, `li-${i}-${li}`))),
              ),
            );
            continue;
          }
          // Обычный абзац
          const pLines = [];
          while (
            i < lines.length &&
            lines[i].trim() &&
            !/^(#{1,4}\s+|```|>\s?|\s*([-*]|\d+\.)\s+)/.test(lines[i])
          ) {
            pLines.push(lines[i].trim());
            i += 1;
          }
          els.push(h('p', { key: `p-${i}`, className: 'dwm-md-p' }, renderInline(pLines.join(' '), `p-${i}`)));
        }
        return els;
      }, [src, lang, onOpenDocwikiLink]);

      return h('article', { className: 'dwm-md-reader' }, blocks);
    }

    function detectLang(localeSvc) {
      try {
        const snap = localeSvc?.getSnapshot?.() || localeSvc?.getLocale?.();
        const id = typeof snap === 'string' ? snap : snap?.id || snap?.locale || snap?.active || '';
        if (/^en/i.test(id)) return 'en';
        if (/^ru/i.test(id)) return 'ru';
      } catch {
        // Игнорируем ошибку определения локали.
      }
      if (typeof navigator !== 'undefined' && /^en/i.test(navigator.language || '')) return 'en';
      return 'ru';
    }

    function getHashTab() {
      try {
        const raw = window.location.hash || '';
        const match = raw.match(/dwmTab=([a-z]+)/i);
        if (match && TABS.includes(match[1])) return match[1];
      } catch {
        // Игнорируем в средах без window.location.
      }
      return 'overview';
    }

    function setHashTab(tab) {
      try {
        const current = window.location.hash || '';
        if (current.includes('dwmTab=')) {
          const next = current.replace(/dwmTab=[a-z]+/i, `dwmTab=${tab}`);
          window.history.replaceState(null, '', next);
        } else {
          const sep = current && current !== '#' ? '&' : '#';
          window.history.replaceState(null, '', `${current || ''}${sep}dwmTab=${tab}`);
        }
      } catch {
        // Игнорируем ограничения History API.
      }
    }

    /** Безопасный вызов авторизованного маршрута хост-плагина. */
    async function apiCall(payload, signal) {
      const transport = globalThis.__DSH_TRANSPORT__?.fetch ?? globalThis.fetch.bind(globalThis);
      const isGet = payload === null;
      const res = await transport(API_PATH, {
        method: isGet ? 'GET' : 'POST',
        headers: isGet ? undefined : { 'Content-Type': 'application/json' },
        body: isGet ? undefined : JSON.stringify(payload),
        signal,
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res.ok) {
        const err = new Error(data?.error || `HTTP ${res.status}`);
        err.status = res.status;
        err.code = data?.code || 'HTTP_ERROR';
        err.retryAfterSeconds = data?.retryAfterSeconds ?? Number(res.headers.get('Retry-After') || 60);
        err.resumeCursor = data?.resumeCursor;
        throw err;
      }
      return data;
    }

    // Только для поиска и предпросмотра: один отменяемый повтор с того же шага индексации.
    async function readSearch(payload, signal, setWait) {
      try {
        return await apiCall(payload, signal);
      } catch (err) {
        const seconds = err.retryAfterSeconds;
        if (signal.aborted || err.status !== 429 || !Number.isInteger(seconds) || seconds < 0 || seconds > 60) throw err;
        const until = Date.now() + seconds * 1000;
        setWait({ until, seconds });
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', cancel);
            resolve();
          }, seconds * 1000);
          function cancel() {
            clearTimeout(timer);
            reject(signal.reason);
          }
          signal.addEventListener('abort', cancel, { once: true });
        });
        signal.throwIfAborted();
        setWait(null);
        return apiCall(err.resumeCursor ? { ...payload, cursor: err.resumeCursor } : payload, signal);
      }
    }

    // Отсчёт обновляет только эту строку, не перерисовывая результаты и текст открытой страницы.
    function SearchWait({ wait, cancel, tr, lang }) {
      const [left, setLeft] = useState(wait.seconds);
      useEffect(() => {
        const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((wait.until - Date.now()) / 1000))), 1000);
        return () => clearInterval(timer);
      }, [wait]);
      return h('div', { className: 'dwm-alert dwm-tabular', 'data-tone': 'info' },
        h('div', { className: 'dwm-action-group' },
          h('span', { role: 'status' }, tr('searchRetry')),
          h('span', { role: 'timer' }, `${left} ${lang === 'en' ? 's' : 'с'}`),
          h('button', { type: 'button', className: 'dwm-btn dwm-btn-secondary dwm-btn-sm', onClick: cancel }, tr('searchCancel')),
        ),
        h('progress', { max: wait.seconds || 1, value: wait.seconds - left, 'aria-label': tr('searchRetry'), style: { width: '100%', accentColor: 'var(--dwm-accent)' } }),
      );
    }

    /* ---------------- Иконки (SVG с aria-hidden="true") ---------------- */
    function DocWikiIcon({ size = 18, active = false }) {
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: active ? 2 : 1.75,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', { d: 'M3.5 8 12 3.8 20.5 8 12 12.2 3.5 8Z' }),
        h('path', { d: 'M3.5 12.5 12 16.7 20.5 12.5' }),
        h('path', { d: 'M3.5 17 12 21.2 20.5 17' }),
      );
    }

    function Icon({ name, size = 15 }) {
      const common = {
        width: size,
        height: size,
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      };
      switch (name) {
        case 'refresh':
          return h('svg', common, h('path', { d: 'M16.5 10a6.5 6.5 0 1 1-1.6-4.3' }), h('path', { d: 'M16.5 3.5v3.2h-3.2' }));
        case 'shield':
          return h('svg', common, h('path', { d: 'M10 2.5 16.5 5v4.6c0 4-2.7 6.8-6.5 7.9-3.8-1.1-6.5-3.9-6.5-7.9V5L10 2.5Z' }), h('path', { d: 'm7.5 10 1.7 1.7 3.5-3.6' }));
        case 'lock':
          return h('svg', common, h('rect', { x: 4.2, y: 9, width: 11.6, height: 8, rx: 2 }), h('path', { d: 'M6.8 9V6.5a3.2 3.2 0 1 1 6.4 0V9' }));
        case 'plus':
          return h('svg', common, h('path', { d: 'M10 4.2v11.6M4.2 10h11.6' }));
        case 'check':
          return h('svg', common, h('path', { d: 'm4.5 10.4 3.5 3.5 7.5-7.8' }));
        case 'alert':
          return h('svg', common, h('path', { d: 'M10 3.2 17 16H3L10 3.2Z' }), h('path', { d: 'M10 8v3.6M10 14h.01' }));
        case 'folder':
          return h('svg', common, h('path', { d: 'M2.8 5.5A1.5 1.5 0 0 1 4.3 4h3.5l1.6 1.8h6.3a1.5 1.5 0 0 1 1.5 1.5v7.2A1.5 1.5 0 0 1 15.7 16H4.3a1.5 1.5 0 0 1-1.5-1.5v-9Z' }));
        case 'trash':
          return h('svg', common, h('path', { d: 'M4.5 5.5h11M8 5.5V4h4v1.5M6 5.5l.7 10.2a1.3 1.3 0 0 0 1.3 1.2h4a1.3 1.3 0 0 0 1.3-1.2L14 5.5' }));
        case 'plug':
          return h('svg', common, h('path', { d: 'M7.5 3.5v4M12.5 3.5v4M5.5 7.5h9v2.2a4.5 4.5 0 0 1-9 0V7.5ZM10 14.2v2.8' }));
        case 'git':
          return h('svg', common, h('circle', { cx: 6, cy: 5, r: 2 }), h('circle', { cx: 14, cy: 5, r: 2 }), h('circle', { cx: 6, cy: 15, r: 2 }), h('path', { d: 'M6 7v6M14 7c0 3-2 4-8 4' }));
        case 'search':
          return h('svg', common, h('circle', { cx: 8.8, cy: 8.8, r: 5.2 }), h('path', { d: 'm13 13 3.5 3.5' }));
        case 'arrow':
          return h('svg', common, h('path', { d: 'M5 10h10M11 6l4 4-4 4' }));
        default:
          return null;
      }
    }

    /* ---------------- Модальный диалог подтверждения (<dialog>) ---------------- */
    function ConfirmDialog({ open, title, body, detail, confirmLabel, cancelLabel, tone = 'default', busy = false, onConfirm, onCancel }) {
      const dialogRef = useRef(null);
      const safeBtnRef = useRef(null);
      const returnFocusRef = useRef(null);

      useEffect(() => {
        const el = dialogRef.current;
        if (open) {
          if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
            returnFocusRef.current = document.activeElement;
          }
          if (!el) return;
          if (!el.open && typeof el.showModal === 'function') el.showModal();
          // Фокус по умолчанию на безопасном действии (Продолжить / Отмена).
          safeBtnRef.current?.focus({ preventScroll: true });
        } else {
          if (el?.open) el.close();
          if (returnFocusRef.current && typeof returnFocusRef.current.focus === 'function') {
            try { returnFocusRef.current.focus({ preventScroll: true }); } catch { /* noop */ }
            returnFocusRef.current = null;
          }
        }
      }, [open]);

      if (!open) return null;

      return h(
        'dialog',
        {
          ref: dialogRef,
          className: 'dwm-dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'dwm-dialog-title',
          onCancel: (e) => {
            e.preventDefault();
            if (!busy) onCancel();
          },
          onClick: (e) => {
            if (e.target === dialogRef.current && !busy) onCancel();
          },
        },
        h('div', { className: 'dwm-dialog-inner' },
          h('h2', { id: 'dwm-dialog-title', className: 'dwm-dialog-title' }, title),
          body && h('p', { className: 'dwm-dialog-body' }, body),
          detail && h('pre', { className: 'dwm-codebox' }, detail),
          h('div', { className: 'dwm-dialog-actions' },
            h('button', {
              ref: safeBtnRef,
              type: 'button',
              className: 'dwm-btn dwm-btn-secondary',
              disabled: busy,
              onClick: onCancel,
            }, cancelLabel),
            h('button', {
              type: 'button',
              className: tone === 'danger' ? 'dwm-btn dwm-btn-danger' : 'dwm-btn dwm-btn-primary',
              disabled: busy,
              onClick: onConfirm,
            }, confirmLabel),
          ),
        ),
      );
    }

    /* ---------------- Вспомогательные чистые элементы ---------------- */
    function StatusPill({ tone = 'idle', children, dot = true }) {
      return h(
        'span',
        { className: 'dwm-pill', 'data-tone': tone },
        dot && h('span', { className: 'dwm-dot', 'aria-hidden': 'true' }),
        h('span', null, children),
      );
    }

    function McpStatusMeta(mcp, tr, lang) {
      if (!mcp || !mcp.available) {
        return { tone: 'idle', label: tr('mcpUnavailable'), sub: '—' };
      }
      const sel = mcp.selected;
      if (!sel) {
        return { tone: 'warn', label: tr('mcpDisconnected'), sub: tr('noMcpDetected') };
      }
      if (sel.authPhase && ['starting', 'waiting-browser', 'exchanging', 'committing'].includes(sel.authPhase)) {
        return {
          tone: 'info',
          label: tr('mcpWaitingAuth'),
          sub: sel.authPhase === 'waiting-browser' ? tr('oauthWaitingHint') : sel.authPhase,
        };
      }
      switch (sel.state) {
        case 'connected':
          return {
            tone: 'ok',
            label: tr('mcpConnected'),
            sub: sel.toolCount !== null ? plural(lang, sel.toolCount, ['инструмент', 'инструмента', 'инструментов'], ['tool', 'tools']) : sel.name,
          };
        case 'waiting-authorization':
          return { tone: 'warn', label: tr('mcpWaitingAuth'), sub: sel.lastError || sel.name };
        case 'connecting':
        case 'reconnecting':
          return { tone: 'info', label: tr('mcpConnecting'), sub: sel.name };
        case 'failed':
          return { tone: 'err', label: tr('mcpError'), sub: sel.lastError || sel.name };
        default:
          return { tone: 'idle', label: tr('mcpDisconnected'), sub: sel.state };
      }
    }

    const CYR_MAP = {
      а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
      к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
      х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
    };
    function slugifySpaceId(text) {
      const low = String(text || '').trim().toLowerCase();
      let out = '';
      for (const ch of low) {
        if (CYR_MAP[ch] !== undefined) out += CYR_MAP[ch];
        else if (/[a-z0-9_-]/.test(ch)) out += ch;
        else if (/\s/.test(ch) || ch === '.') out += '-';
      }
      return out.replace(/-+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 60);
    }

    // Вкладку создаём в самом обработчике нажатия: мобильный браузер блокирует её после await.
    const LoginContext = React.createContext(null);
    function remoteCallback(url) {
      try {
        const redirect = new URL(url).searchParams.get('redirect_uri');
        return redirect && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(redirect).hostname)
          && new URL(redirect).origin !== window.location.origin;
      } catch { return false; }
    }

    /* ---------------- Переиспользуемый блок OAuth-управления общим MCP ---------------- */
    function McpOAuthCard({ snapshot, tr, lang, onMutation, requestConfirm, toast, compact = false }) {
      const mcp = snapshot.mcp;
      const cfg = snapshot.config;
      const sel = mcp?.selected;
      const mcpMeta = McpStatusMeta(mcp, tr, lang);
      const authPhase = sel?.authPhase || null;
      const authInFlight = Boolean(authPhase && ['starting', 'waiting-browser', 'exchanging', 'committing'].includes(authPhase));
      const authUrl = sel?.authorizationUrl || '';
      const grantedScopes = mcp?.grant?.scopes || [];
      const [busy, setBusy] = useState('');
      const [err, setErr] = useState('');

      const login = React.useContext(LoginContext);

      async function handleCancelOAuth() {
        setBusy('cancel');
        setErr('');
        try {
          const res = await apiCall({
            action: 'cancelMcpOAuth',
            serverName: cfg.connection.mcpServerName,
            attemptId: sel?.authAttemptId || undefined,
          });
          if (res.mcp) onMutation((prev) => ({ ...prev, mcp: res.mcp }));
        } catch (e) {
          setErr(e.message);
        } finally {
          setBusy('');
        }
      }

      function handleSignOut() {
        requestConfirm({
          title: tr('oauthSignOut'),
          body: lang === 'en'
            ? `Revoke local OAuth grant for shared MCP server “${cfg.connection.mcpServerName}”?`
            : `Удалить локальный OAuth-токен общего MCP-сервера «${cfg.connection.mcpServerName}»? Потребуется повторный вход.`,
          confirmLabel: tr('oauthSignOut'),
          cancelLabel: tr('cancel'),
          tone: 'danger',
          onConfirm: async () => {
            setBusy('signout');
            setErr('');
            try {
              const res = await apiCall({ action: 'signOutMcpOAuth', serverName: cfg.connection.mcpServerName });
              if (res.mcp) onMutation((prev) => ({ ...prev, mcp: res.mcp }));
              toast('ok', tr('oauthSignedOutNotice'));
            } catch (e) {
              setErr(e.message);
            } finally {
              setBusy('');
            }
          },
        });
      }

      async function handleRestart() {
        setBusy('restart');
        setErr('');
        try {
          const res = await apiCall({ action: 'restartMcp', serverName: cfg.connection.mcpServerName });
          if (res.mcp) onMutation((prev) => ({ ...prev, mcp: res.mcp }));
          toast('ok', lang === 'en' ? 'MCP server restarted.' : 'MCP-сервер перезапущен.');
        } catch (e) {
          setErr(e.message);
        } finally {
          setBusy('');
        }
      }

      return h('section', { className: 'dwm-card' },
        h('div', { className: 'dwm-card-head' },
          h('div', { className: 'dwm-min0' },
            h('h2', { className: 'dwm-h2' }, tr('mcpSharedTitle')),
            !compact && h('p', { className: 'dwm-muted-p' }, tr('mcpSharedHint')),
          ),
          h(StatusPill, { tone: mcpMeta.tone }, mcpMeta.label),
        ),

        err && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, err),

        !sel && h('p', { className: 'dwm-muted-p' }, tr('oauthCreate'), ' · ',
          cfg.connection.activeTarget === 'stage' ? cfg.connection.stageUrl : cfg.connection.serverUrl),
        authPhase === 'failed' && h('div', { role: 'alert', className: 'dwm-alert' }, sel.lastError || tr('mcpDisconnected')),
        authInFlight &&
          h('div', { className: 'dwm-alert', 'data-tone': 'info', role: 'status' },
            h('div', { className: 'dwm-stack-xs' },
              h('span', null, tr(remoteCallback(authUrl) ? 'oauthRemote' : authUrl ? 'oauthManual' : 'oauthStarting')),
              authUrl &&
                h('a', {
                  href: authUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer',
                  className: 'dwm-ext-link',
                }, tr('oauthOpenBrowser'), ' ↗'),
            ),
          ),

        grantedScopes.length > 0 &&
          h('div', { className: 'dwm-detected-row' },
            h('span', { className: 'dwm-muted-sm' }, `${tr('oauthScopesLabel')}:`),
            h('div', { className: 'dwm-chip-row' },
              grantedScopes.map((sc) => h('span', { key: sc, className: 'dwm-scope-badge' }, sc)),
            ),
          ),

        h('div', { className: 'dwm-action-group' },
          !authInFlight &&
            h('button', {
              type: 'button',
              className: mcp?.ready ? 'dwm-btn dwm-btn-secondary' : 'dwm-btn dwm-btn-primary',
              disabled: Boolean(busy) || login.busy || !mcp?.canAuthorize,
              onClick: login.start,
            }, h(Icon, { name: 'plug', size: 15 }), tr(login.busy ? 'oauthStarting' : sel ? 'oauthLogin' : 'oauthCreate')),
          authInFlight &&
            h('button', {
              type: 'button',
              className: 'dwm-btn dwm-btn-secondary',
              disabled: busy === 'cancel',
              onClick: handleCancelOAuth,
            }, tr('oauthCancel')),
          sel &&
            h('button', {
              type: 'button',
              className: 'dwm-btn dwm-btn-secondary',
              disabled: Boolean(busy),
              onClick: handleRestart,
            }, tr('mcpRestartBtn')),
          (mcp?.grant?.configured || mcp?.ready) &&
            h('button', {
              type: 'button',
              className: 'dwm-btn dwm-btn-danger-ghost',
              disabled: Boolean(busy),
              onClick: handleSignOut,
            }, tr('oauthSignOut')),
        ),
      );
    }

    /* ---------------- Выбор или создание пространства памяти DocWiki ---------------- */
    function SpaceSelectorCard({ snapshot, tr, lang, onMutation, toast, collapsible = false }) {
      const cfg = snapshot.config;
      const mcpReady = Boolean(snapshot.mcp?.ready || snapshot.mcp?.grant?.configured);
      const [spaces, setSpaces] = useState([]);
      const [organizations, setOrganizations] = useState([]);
      const [loadingSpaces, setLoadingSpaces] = useState(false);
      const [loadErr, setLoadErr] = useState('');
      const [mode, setMode] = useState('existing'); // 'existing' | 'create'
      const [pickedId, setPickedId] = useState(cfg.connection.spaceId || '');
      const [newTitle, setNewTitle] = useState('');
      const [newId, setNewId] = useState('');
      const [idTouched, setIdTouched] = useState(false);
      const [newOrgId, setNewOrgId] = useState(cfg.connection.spaceOrganizationId || '');
      const [saving, setSaving] = useState(false);
      const [expanded, setExpanded] = useState(() => !collapsible || !cfg.connection.spaceId);

      useEffect(() => {
        setPickedId(cfg.connection.spaceId || '');
      }, [cfg.connection.spaceId]);

      const fetchSpaces = useCallback(async () => {
        if (!mcpReady) return;
        setLoadingSpaces(true);
        setLoadErr('');
        try {
          const res = await apiCall({ action: 'listDocwikiSpaces' });
          const items = Array.isArray(res.items) ? res.items : [];
          const orgs = Array.isArray(res.organizations) ? res.organizations : [];
          setSpaces(items);
          setOrganizations(orgs);
          if (!newOrgId && orgs.length > 0) setNewOrgId(orgs[0]);
        } catch (err) {
          setLoadErr(err.message);
        } finally {
          setLoadingSpaces(false);
        }
      }, [mcpReady, newOrgId]);

      useEffect(() => {
        if (mcpReady && expanded) fetchSpaces();
      }, [mcpReady, expanded]);

      async function handleSelectExisting() {
        if (!pickedId) return;
        const chosen = spaces.find((s) => s.id === pickedId);
        setSaving(true);
        setLoadErr('');
        try {
          const res = await apiCall({
            action: 'saveConfig',
            expectedRevision: cfg.revision,
            patch: {
              connection: {
                spaceId: pickedId,
                spaceTitle: chosen?.title || pickedId,
                spaceOrganizationId: chosen?.organizationId || '',
              },
            },
          });
          onMutation((prev) => ({ ...prev, config: res.config, mcp: res.mcp || prev.mcp }));
          if (collapsible) setExpanded(false);
          toast('ok', tr('spaceSelectedNotice'));
        } catch (err) {
          setLoadErr(err.message);
        } finally {
          setSaving(false);
        }
      }

      async function handleCreateSpace(e) {
        e?.preventDefault?.();
        setSaving(true);
        setLoadErr('');
        try {
          const res = await apiCall({
            action: 'createDocwikiSpace',
            spaceId: newId.trim(),
            title: newTitle.trim(),
            organizationId: newOrgId.trim(),
            selectAfterCreate: true,
          });
          if (res.config) onMutation((prev) => ({ ...prev, config: res.config }));
          if (res.space) {
            setSpaces((prev) => [res.space, ...prev.filter((s) => s.id !== res.space.id)]);
            setPickedId(res.space.id);
          }
          setMode('existing');
          setNewTitle('');
          setNewId('');
          setIdTouched(false);
          if (collapsible) setExpanded(false);
          toast('ok', tr('spaceCreatedNotice'));
        } catch (err) {
          setLoadErr(err.message);
        } finally {
          setSaving(false);
        }
      }

      function copyActiveSpaceId() {
        if (!cfg.connection.spaceId) return;
        try {
          navigator.clipboard?.writeText(cfg.connection.spaceId);
          toast('info', tr('copiedNotice'));
        } catch {
          // Среда без буфера обмена.
        }
      }

      if (collapsible && cfg.connection.spaceId && !expanded) {
        return h('section', { className: 'dwm-card dwm-space-compact' },
          h('div', { className: 'dwm-space-compact-main' },
            h(StatusPill, { tone: 'ok' }, cfg.connection.spaceTitle || shortId(cfg.connection.spaceId)),
            h('code', { className: 'dwm-mono-path', title: cfg.connection.spaceId }, shortId(cfg.connection.spaceId)),
            h('button', {
              type: 'button',
              className: 'dwm-link-btn',
              onClick: copyActiveSpaceId,
            }, tr('copyIdBtn')),
          ),
          h('button', {
            type: 'button',
            className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
            onClick: () => setExpanded(true),
          }, tr('spaceChangeBtn')),
        );
      }

      return h('section', { className: 'dwm-card' },
        h('div', { className: 'dwm-card-head' },
          h('div', { className: 'dwm-min0' },
            h('h2', { className: 'dwm-h2' }, tr('spaceCardTitle')),
            h('p', { className: 'dwm-muted-p' }, tr('spaceCardHint')),
          ),
          h('div', { className: 'dwm-action-group' },
            h(StatusPill, { tone: cfg.connection.spaceId ? 'ok' : 'warn' },
              cfg.connection.spaceId ? (cfg.connection.spaceTitle || shortId(cfg.connection.spaceId)) : tr('spaceUnselected'),
            ),
            mcpReady &&
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-ghost dwm-btn-sm',
                disabled: loadingSpaces,
                onClick: fetchSpaces,
              }, h(Icon, { name: 'refresh', size: 14 }), tr('spaceRefreshBtn')),
            collapsible && cfg.connection.spaceId &&
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-ghost dwm-btn-sm',
                onClick: () => setExpanded(false),
              }, tr('spaceCollapseBtn')),
          ),
        ),

        !mcpReady
          ? h('div', { className: 'dwm-lock-note' },
              h(Icon, { name: 'lock', size: 14 }),
              h('span', null, tr('spaceNeedMcpHint')),
            )
          : h('div', { className: 'dwm-stack-sm' },
              loadErr && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, loadErr),

              h('div', { className: 'dwm-field' },
                h('label', { htmlFor: 'dwm-space-picker' }, tr('spaceExistingLabel')),
                h('div', { className: 'dwm-input-row' },
                  h('select', {
                    id: 'dwm-space-picker',
                    className: 'dwm-select',
                    disabled: loadingSpaces || saving,
                    value: mode === 'create' ? '__create__' : pickedId,
                    onChange: (e) => {
                      const val = e.target.value;
                      if (val === '__create__') {
                        setMode('create');
                      } else {
                        setMode('existing');
                        setPickedId(val);
                      }
                    },
                  },
                    h('option', { value: '' }, loadingSpaces ? tr('spaceLoading') : tr('spacePickPlaceholder')),
                    !spaces.some((s) => s.id === pickedId) && pickedId &&
                      h('option', { value: pickedId }, `${cfg.connection.spaceTitle || shortId(pickedId)} (${shortId(pickedId)})`),
                    spaces.map((sp) =>
                      h('option', { key: sp.id, value: sp.id },
                        `${sp.title} (${shortId(sp.id)})`,
                      ),
                    ),
                    h('option', { value: '__create__' }, tr('spaceCreateOption')),
                  ),
                  mode === 'existing' &&
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-primary',
                      disabled: saving || !pickedId || pickedId === cfg.connection.spaceId,
                      onClick: handleSelectExisting,
                    }, saving ? tr('saving') : tr('spaceApplyBtn')),
                ),
              ),

              mode === 'create' &&
                h('div', { className: 'dwm-subpanel' },
                  h('div', { className: 'dwm-form-grid' },
                    h('div', { className: 'dwm-field' },
                      h('label', { htmlFor: 'dwm-new-space-title' }, tr('spaceCreateTitleLabel')),
                      h('input', {
                        id: 'dwm-new-space-title',
                        type: 'text',
                        className: 'dwm-input',
                        placeholder: lang === 'en' ? 'Engineering Memory' : 'Память агентов',
                        value: newTitle,
                        onChange: (e) => {
                          const v = e.target.value;
                          setNewTitle(v);
                          if (!idTouched) setNewId(slugifySpaceId(v));
                        },
                      }),
                    ),
                    h('div', { className: 'dwm-field' },
                      h('label', { htmlFor: 'dwm-new-space-id' }, tr('spaceCreateIdLabel')),
                      h('input', {
                        id: 'dwm-new-space-id',
                        type: 'text',
                        className: 'dwm-input dwm-mono',
                        spellCheck: false,
                        placeholder: 'agent-memory',
                        value: newId,
                        onChange: (e) => {
                          setIdTouched(true);
                          setNewId(e.target.value);
                        },
                      }),
                    ),
                  ),
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-new-space-org' }, tr('spaceCreateOrgLabel')),
                    organizations.length > 0
                      ? h('select', {
                          id: 'dwm-new-space-org',
                          className: 'dwm-select',
                          value: newOrgId,
                          onChange: (e) => setNewOrgId(e.target.value),
                        },
                          h('option', { value: '' }, tr('spaceCreateOrgNone')),
                          organizations.map((oid) => h('option', { key: oid, value: oid }, shortId(oid))),
                        )
                      : h('input', {
                          id: 'dwm-new-space-org',
                          type: 'text',
                          className: 'dwm-input dwm-mono',
                          spellCheck: false,
                          placeholder: tr('spaceCreateOrgNone'),
                          value: newOrgId,
                          onChange: (e) => setNewOrgId(e.target.value),
                        }),
                  ),
                  h('div', { className: 'dwm-action-group' },
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-primary',
                      disabled: saving || !newTitle.trim() || !newId.trim(),
                      onClick: handleCreateSpace,
                    }, saving ? tr('spaceCreating') : tr('spaceCreateBtn')),
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-secondary',
                      disabled: saving,
                      onClick: () => setMode('existing'),
                    }, tr('cancel')),
                  ),
                ),
            ),
      );
    }

    /* ---------------- Вкладка 1: Обзор ---------------- */
    const AGENT_TOOLS = [
      'docwiki_memory_save',
      'docwiki_memory_search',
      'docwiki_memory_get_page',
      'docwiki_memory_save_draft',
      'docwiki_memory_send_draft',
      'docwiki_memory_publish_draft',
      'docwiki_memory_status',
      'docwiki_memory_layer0',
      'docwiki_memory_bind_project',
      'docwiki_memory_tree',
    ];

    function KnowledgeStatsCard({ stats, statsLoading, tr, lang, onRefreshStats, onQuickSearch, onCreateDraft }) {
      const [showAllSections, setShowAllSections] = useState(false);
      const total = stats?.totalPages || 0;
      const infra = stats?.infraPages || 0;
      const proj = stats?.projectPages || 0;
      const other = stats?.otherPages || 0;
      const sectionsWithPages = (stats?.sections || []).filter((s) => s.pageCount > 0);
      const visibleSections = showAllSections ? sectionsWithPages : sectionsWithPages.slice(0, 6);
      const emptyProjectSections = (stats?.sections || []).filter((s) => s.pageCount === 0 && s.layer === 'project');
      const maxSectionCount = Math.max(1, ...sectionsWithPages.map((s) => s.pageCount));

      const pct = (part) => (total > 0 ? Math.max(4, Math.round((part / total) * 100)) : 0);

      return h('section', { className: 'dwm-card', 'aria-labelledby': 'dwm-stats-h' },
        h('div', { className: 'dwm-card-head' },
          h('div', { className: 'dwm-min0' },
            h('h2', { id: 'dwm-stats-h', className: 'dwm-h2' }, tr('statsTitle')),
            h('p', { className: 'dwm-muted-p' }, tr('statsSubtitle')),
          ),
          h('button', {
            type: 'button',
            className: 'dwm-btn dwm-btn-ghost dwm-btn-sm',
            disabled: statsLoading,
            onClick: () => onRefreshStats(true),
          }, h(Icon, { name: 'refresh', size: 14 }), tr(stats ? 'statsRefreshBtn' : 'statsLoadBtn')),
        ),

        statsLoading && !stats
          ? h('p', { className: 'dwm-muted-p', role: 'status' }, tr('statsLoading'))
          : !stats ? null : total === 0
            ? h('div', { className: 'dwm-empty-inline' },
                h('p', { className: 'dwm-muted-p' }, tr('statsEmpty')),
                h('button', { type: 'button', className: 'dwm-btn dwm-btn-secondary dwm-btn-sm', onClick: onCreateDraft },
                  h(Icon, { name: 'plus', size: 14 }), tr('newDraft'),
                ),
              )
            : h('div', { className: 'dwm-stack-sm' },
                // Полоса распределения по слоям
                h('div', { className: 'dwm-dist-wrap' },
                  h('div', { className: 'dwm-dist-bar', role: 'img', 'aria-label': tr('statsTitle') },
                    infra > 0 && h('span', { className: 'dwm-dist-seg', 'data-layer': 'infra', style: { width: `${pct(infra)}%` } }),
                    proj > 0 && h('span', { className: 'dwm-dist-seg', 'data-layer': 'project', style: { width: `${pct(proj)}%` } }),
                    other > 0 && h('span', { className: 'dwm-dist-seg', 'data-layer': 'root', style: { width: `${pct(other)}%` } }),
                  ),
                  h('div', { className: 'dwm-dist-legend dwm-tabular' },
                    h('span', { className: 'dwm-legend-item' },
                      h('i', { className: 'dwm-legend-dot', 'data-layer': 'infra' }),
                      `${tr('statsInfraLegend')}: `,
                      h('strong', null, plural(lang, infra, ['страница', 'страницы', 'страниц'], ['page', 'pages'])),
                    ),
                    h('span', { className: 'dwm-legend-item' },
                      h('i', { className: 'dwm-legend-dot', 'data-layer': 'project' }),
                      `${tr('statsProjectsLegend')}: `,
                      h('strong', null, plural(lang, proj, ['страница', 'страницы', 'страниц'], ['page', 'pages'])),
                    ),
                    other > 0 &&
                      h('span', { className: 'dwm-legend-item' },
                        h('i', { className: 'dwm-legend-dot', 'data-layer': 'root' }),
                        `${tr('statsRootLegend')}: `,
                        h('strong', null, plural(lang, other, ['страница', 'страницы', 'страниц'], ['page', 'pages'])),
                      ),
                  ),
                ),

                // Горизонтальная диаграмма по разделам и проектам
                h('div', { className: 'dwm-bar-chart' },
                  visibleSections.map((sec) => {
                    const widthPct = Math.max(8, Math.round((sec.pageCount / maxSectionCount) * 100));
                    const firstPageTitle = sec.pages?.[0]?.name || sec.label;
                    return h('button', {
                      key: sec.path,
                      type: 'button',
                      className: 'dwm-bar-row',
                      title: `${sec.path} · ${sec.pages?.map((p) => p.name).join(', ')}`,
                      onClick: () => onQuickSearch(sec.layer === 'infra' ? 'Общая инфраструктура' : firstPageTitle),
                    },
                      h('div', { className: 'dwm-bar-label-col' },
                        h('span', { className: 'dwm-bar-layer-tag', 'data-layer': sec.layer }, sec.layer === 'infra' ? 'infra' : sec.layer === 'project' ? 'proj' : 'root'),
                        h('span', { className: 'dwm-bar-title dwm-truncate' }, sec.label),
                      ),
                      h('div', { className: 'dwm-bar-track' },
                        h('span', { className: 'dwm-bar-fill', 'data-layer': sec.layer, style: { width: `${widthPct}%` } }),
                      ),
                      h('span', { className: 'dwm-bar-count dwm-tabular' },
                        plural(lang, sec.pageCount, ['стр.', 'стр.', 'стр.'], ['pg', 'pgs']),
                      ),
                    );
                  }),
                ),
                sectionsWithPages.length > 6 &&
                  h('button', {
                    type: 'button',
                    className: 'dwm-link-btn',
                    style: { alignSelf: 'flex-start' },
                    onClick: () => setShowAllSections((v) => !v),
                  }, showAllSections
                    ? (lang === 'en' ? 'Show top 6 sections' : 'Свернуть до топ-6 разделов')
                    : (lang === 'en' ? `Show all ${sectionsWithPages.length} sections` : `Показать все разделы (${sectionsWithPages.length})`)),

                emptyProjectSections.length > 0 &&
                  h('div', { className: 'dwm-detected-row' },
                    h('span', { className: 'dwm-muted-sm' }, tr('statsEmptyProjectsHint')),
                    h('div', { className: 'dwm-chip-row' },
                      emptyProjectSections.map((sec) =>
                        h('span', { key: sec.path, className: 'dwm-scope-badge', title: sec.path }, sec.label),
                      ),
                    ),
                  ),
              ),
      );
    }

    function OverviewTab({ snapshot, statsLoading, onRefreshStats, onQuickSearch, tr, lang, onSelectTab, onCreateDraft, onRunLint, busyAction, onMutation, requestConfirm, toast }) {
      const { config, layer0, drafts, workspaces, mcp, lint, mirror } = snapshot;
      const [heroQuery, setHeroQuery] = useState('');
      const mcpMeta = McpStatusMeta(mcp, tr, lang);
      const pendingDrafts = drafts.filter((d) => d.status === 'review' || d.status === 'validated' || d.status === 'sent').length;
      const publishedDraftsCount = drafts.filter((d) => d.status === 'published').length;
      const boundWorkspaces = workspaces.filter((w) => w.binding && w.binding.enabled && w.binding.memoryPath);
      const sharedFolders = useMemo(() => {
        const set = new Set();
        for (const ws of boundWorkspaces) {
          for (const p of ws.binding?.sharedPaths || []) set.add(p);
        }
        return [...set];
      }, [boundWorkspaces]);

      const activeRulesCount = Object.values(config.security.rules || {}).filter(Boolean).length;
      const totalRulesCount = Object.keys(config.security.rules || {}).length || 8;
      const layer0Bytes = (layer0?.user?.bytes || 0) + (layer0?.memory?.bytes || 0);
      const layer0Max = (layer0?.user?.maxBytes || 4000) + (layer0?.memory?.maxBytes || 4000);

      const readiness = [
        {
          id: 'space',
          done: Boolean(config.connection.spaceId),
          label: `${tr('spaceLabel')}: ${config.connection.spaceTitle || shortId(config.connection.spaceId) || tr('spaceUnselected')}`,
          meta: config.connection.activeTarget === 'stage' ? config.connection.stageUrl : config.connection.serverUrl,
        },
        {
          id: 'mcp',
          done: mcpMeta.tone === 'ok',
          label: `MCP «${config.connection.mcpServerName}»`,
          meta: `${mcpMeta.label}${mcp?.selected?.toolCount != null ? ` · ${mcpMeta.sub}` : ''}`,
        },
        {
          id: 'scopes',
          done: config.connection.blockAutoPublish,
          label: config.connection.blockAutoPublish ? tr('autoPublishBlocked') : tr('autoPublishAllowed'),
          meta: (config.connection.scopes || []).join(', '),
        },
        {
          id: 'layer0',
          done: Boolean(layer0?.user?.content?.trim() || layer0?.memory?.content?.trim()),
          label: 'USER.md / MEMORY.md',
          meta: `${formatBytes(layer0Bytes, lang)} / ${formatBytes(layer0Max, lang)}`,
        },
        {
          id: 'mirror',
          done: Boolean(mirror?.available && mirror?.isGitRepo),
          optional: config.mode === 'mcp-only',
          label: tr('mirrorSectionTitle'),
          meta: mirror?.available ? `${mirror.branch} · ${plural(lang, mirror.markdownCount, ['файл', 'файла', 'файлов'], ['file', 'files'])}` : tr('modeMcp'),
        },
      ];

      const stats = snapshot.knowledgeStats;

      const layers = [
        {
          num: '0',
          accent: 'brand',
          title: tr('layer0Title'),
          desc: tr('layer0Desc'),
          metric: `${formatBytes(layer0Bytes, lang)} · ${config.layer0.injectIntoPrompt ? (lang === 'en' ? 'In prompt' : 'В промпте') : (lang === 'en' ? '0 B in prompt · on demand' : '0 Б в промпте · по запросу')}`,
          tab: 'personal',
        },
        {
          num: '1',
          accent: 'orchid',
          title: tr('layer1Title'),
          desc: tr('layer1Desc'),
          metric: stats
            ? `${plural(lang, stats.infraPages, ['страница', 'страницы', 'страниц'], ['page', 'pages'])} · ${sharedFolders[0] || 'infra'}`
            : (sharedFolders.length ? sharedFolders.slice(0, 3).join(', ') : 'infra'),
          tab: 'projects',
        },
        {
          num: '2',
          accent: 'brand',
          title: tr('layer2Title'),
          desc: tr('layer2Desc'),
          metric: stats
            ? `${plural(lang, stats.projectPages, ['страница', 'страницы', 'страниц'], ['page', 'pages'])} · ${boundWorkspaces.length}/${workspaces.length}`
            : `${plural(lang, boundWorkspaces.length, ['проект привязан', 'проекта привязаны', 'проектов привязано'], ['project bound', 'projects bound'])} (${workspaces.length})`,
          tab: 'projects',
        },
        {
          num: '3',
          accent: pendingDrafts > 0 ? 'warn' : 'ok',
          title: tr('layer3Title'),
          desc: tr('layer3Desc'),
          metric: pendingDrafts > 0
            ? plural(lang, pendingDrafts, ['черновик на проверке', 'черновика на проверке', 'черновиков на проверке'], ['draft in review', 'drafts in review'])
            : (publishedDraftsCount > 0
                ? `${tr('noDraftsShort')} · ${plural(lang, publishedDraftsCount, ['в журнале', 'в журнале', 'в журнале'], ['in log', 'in log'])}`
                : tr('noDraftsShort')),
          tab: 'drafts',
        },
      ];

      const quickTopics = [
        'Общая инфраструктура',
        'Проект Демо',
        'Проект DevOS',
        'Проект DocWiki',
        'WireGuard MikroTik',
      ];

      return h('div', { className: 'dwm-stack' },
        // Доминирующая точка входа (frontend-design): быстрый поиск по базе знаний
        mcp?.ready && config.connection.spaceId &&
          h('form', {
            className: 'dwm-card dwm-hero-search',
            onSubmit: (e) => {
              e.preventDefault();
              if (heroQuery.trim()) onQuickSearch(heroQuery.trim());
            },
          },
            h('div', { className: 'dwm-hero-top' },
              h('div', { className: 'dwm-min0' },
                h('label', { htmlFor: 'dwm-hero-search-input', className: 'dwm-h2' }, tr('heroSearchTitle')),
                h('p', { className: 'dwm-muted-p' }, tr('heroSearchHint')),
              ),
              h('button', { type: 'button', className: 'dwm-btn dwm-btn-secondary dwm-btn-sm', onClick: onCreateDraft },
                h(Icon, { name: 'plus', size: 14 }), tr('newDraft'),
              ),
            ),
            h('div', { className: 'dwm-input-row' },
              h('div', { className: 'dwm-search-wrap' },
                h(Icon, { name: 'search', size: 15 }),
                h('input', {
                  id: 'dwm-hero-search-input',
                  type: 'search',
                  className: 'dwm-input dwm-search-input',
                  placeholder: tr('searchPlaceholder'),
                  value: heroQuery,
                  onChange: (e) => setHeroQuery(e.target.value),
                }),
              ),
              h('button', { type: 'submit', className: 'dwm-btn dwm-btn-primary', disabled: !heroQuery.trim() },
                tr('searchBtn'),
              ),
            ),
            h('div', { className: 'dwm-chip-row' },
              quickTopics.map((topic) =>
                h('button', {
                  key: topic,
                  type: 'button',
                  className: 'dwm-chip',
                  onClick: () => onQuickSearch(topic),
                }, topic),
              ),
            ),
          ),

        h('div', { className: 'dwm-overview-grid' },
          // Левая колонка: статистика накопленных знаний + архитектура 4 слоёв
          h('div', { className: 'dwm-stack' },
            (!mcp?.ready || !config.connection.spaceId) &&
              h(McpOAuthCard, { snapshot, tr, lang, onMutation, requestConfirm, toast, compact: true }),
            h(SpaceSelectorCard, { snapshot, tr, lang, onMutation, toast, collapsible: true }),
            mcp?.ready && config.connection.spaceId &&
              h(KnowledgeStatsCard, {
                stats,
                statsLoading,
                tr,
                lang,
                onRefreshStats,
                onQuickSearch,
                onCreateDraft,
              }),
            h('section', { className: 'dwm-card', 'aria-labelledby': 'dwm-layers-h' },
            h('div', { className: 'dwm-card-head' },
              h('div', null,
                h('h2', { id: 'dwm-layers-h', className: 'dwm-h2' }, tr('layersTitle')),
                h('p', { className: 'dwm-muted-p' }, tr('layersHint')),
              ),
            ),
            h('div', { className: 'dwm-layer-list' },
              layers.map((layer) =>
                h('div', { key: layer.num, className: 'dwm-layer-row' },
                  h('span', { className: 'dwm-layer-num', 'data-accent': layer.accent, 'aria-hidden': 'true' }, layer.num),
                  h('div', { className: 'dwm-layer-body' },
                    h('div', { className: 'dwm-layer-top' },
                      h('strong', { className: 'dwm-layer-title' }, layer.title),
                      h('span', { className: 'dwm-layer-metric' }, layer.metric),
                    ),
                    h('p', { className: 'dwm-layer-desc' }, layer.desc),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'dwm-btn dwm-btn-ghost dwm-btn-sm',
                    onClick: () => onSelectTab(layer.tab),
                  }, tr('editBtn'), h(Icon, { name: 'arrow', size: 14 })),
                ),
              ),
            ),
          ),
        ),

        // Правая колонка: готовность контура, политика безопасности, быстрые действия, lint и инструменты
        h('div', { className: 'dwm-stack' },
          h('section', { className: 'dwm-card', 'aria-labelledby': 'dwm-ready-h' },
            h('div', { className: 'dwm-card-head' },
              h('h2', { id: 'dwm-ready-h', className: 'dwm-h2' }, tr('readinessTitle')),
              h('span', { className: 'dwm-tabular dwm-muted-sm' }, `${readiness.filter((r) => r.done).length}/${readiness.length}`),
            ),
            h('ul', { className: 'dwm-checklist' },
              readiness.map((item) =>
                h('li', { key: item.id, className: 'dwm-check-item' },
                  h('span', {
                    className: 'dwm-check-mark',
                    'data-state': item.done ? 'ok' : item.optional ? 'idle' : 'wait',
                    'aria-hidden': 'true',
                  }, item.done ? h(Icon, { name: 'check', size: 13 }) : '·'),
                  h('div', { className: 'dwm-check-text' },
                    h('span', { className: 'dwm-check-label' }, item.label),
                    h('span', { className: 'dwm-check-meta' }, item.meta),
                  ),
                  h(StatusPill, { tone: item.done ? 'ok' : item.optional ? 'idle' : 'warn', dot: false },
                    item.done ? tr('readyDone') : item.optional ? tr('readyOptional') : tr('readyWait'),
                  ),
                ),
              ),
            ),
          ),

          h('section', { className: 'dwm-card', 'aria-labelledby': 'dwm-policy-h' },
            h('div', { className: 'dwm-card-head' },
              h('h2', { id: 'dwm-policy-h', className: 'dwm-h2' }, tr('policyTitle')),
              h(Icon, { name: 'shield', size: 17 }),
            ),
            h('ul', { className: 'dwm-policy-list' },
              h('li', null, h(StatusPill, { tone: config.connection.autoPublish !== false ? 'ok' : 'info' }, config.connection.autoPublish !== false ? tr('autoPublishAllowed') : tr('autoPublishBlocked'))),
              h('li', null, h(StatusPill, { tone: config.layer0.injectIntoPrompt ? 'info' : 'ok' }, config.layer0.injectIntoPrompt ? tr('promptInjectOn') : tr('promptInjectOff'))),
              h('li', null, h(StatusPill, { tone: config.layer0.agentReadOnly ? 'ok' : 'warn' }, config.layer0.agentReadOnly ? tr('agentReadOnlyOn') : tr('agentReadOnlyOff'))),
              h('li', null, h(StatusPill, { tone: config.security.blockOnSecret ? 'ok' : 'warn' }, `${config.security.blockOnSecret ? tr('secretGuardOn') : tr('secretGuardOff')} (${activeRulesCount}/${totalRulesCount})`)),
            ),
          ),

          h('section', { className: 'dwm-card', 'aria-labelledby': 'dwm-actions-h' },
            h('div', { className: 'dwm-card-head' },
              h('h2', { id: 'dwm-actions-h', className: 'dwm-h2' }, tr('quickActionsTitle')),
            ),
            h('div', { className: 'dwm-quick-grid' },
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-primary',
                onClick: () => onSelectTab('search'),
              },
                h(Icon, { name: 'search', size: 15 }),
                tr('tabSearch'),
              ),
              h('button', { type: 'button', className: 'dwm-btn dwm-btn-secondary', onClick: onCreateDraft },
                h(Icon, { name: 'plus', size: 15 }),
                tr('newDraft'),
              ),
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-secondary',
                disabled: busyAction === 'lint',
                onClick: onRunLint,
              },
                h(Icon, { name: 'shield', size: 15 }),
                busyAction === 'lint' ? tr('runningLint') : tr('runLint'),
              ),
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-secondary',
                onClick: () => onSelectTab('settings'),
              },
                h(Icon, { name: 'plug', size: 15 }),
                tr('openSettings'),
              ),
            ),
          ),

          h('section', { className: 'dwm-card', 'aria-labelledby': 'dwm-lint-mini-h' },
            h('div', { className: 'dwm-card-head' },
              h('h2', { id: 'dwm-lint-mini-h', className: 'dwm-h2' }, tr('kpiHygiene')),
              lint?.ranAt && h('span', { className: 'dwm-muted-sm dwm-tabular' }, formatTime(lint.ranAt, lang)),
            ),
            !lint
              ? h('p', { className: 'dwm-muted-p' }, tr('lintNotRun'))
              : lint.summary.total === 0
                ? h('div', { className: 'dwm-inline-ok' }, h(Icon, { name: 'check', size: 16 }), tr('lintClean'))
                : h('div', { className: 'dwm-lint-summary' },
                    h(StatusPill, { tone: lint.summary.errors > 0 ? 'err' : 'ok' },
                      plural(lang, lint.summary.errors, ['ошибка', 'ошибки', 'ошибок'], ['error', 'errors']),
                    ),
                    h(StatusPill, { tone: lint.summary.warnings > 0 ? 'warn' : 'idle' },
                      plural(lang, lint.summary.warnings, ['предупреждение', 'предупреждения', 'предупреждений'], ['warning', 'warnings']),
                    ),
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-ghost dwm-btn-sm',
                      onClick: () => onSelectTab('settings'),
                    }, tr('editBtn')),
                  ),
          ),

          // Активные агентские инструменты плагина
          h('section', { className: 'dwm-card', 'aria-labelledby': 'dwm-tools-h' },
            h('div', { className: 'dwm-card-head' },
              h('div', { className: 'dwm-min0' },
                h('h2', { id: 'dwm-tools-h', className: 'dwm-h2' }, tr('agentToolsTitle')),
                h('p', { className: 'dwm-muted-sm' }, tr('agentToolsHint')),
              ),
              h(StatusPill, { tone: 'info', dot: false }, `${AGENT_TOOLS.length} MCP`),
            ),
            h('div', { className: 'dwm-chip-row' },
              AGENT_TOOLS.map((tName) =>
                h('span', { key: tName, className: 'dwm-scope-badge' }, tName.replace(/^docwiki_memory_/, '…_')),
              ),
            ),
          ),
        ),
        ),
      );
    }

    /* ---------------- Вкладка 2: Поиск по памяти DocWiki ---------------- */
    function SearchTab({ snapshot, tr, lang, onSelectTab, onCreateDraftFromPage, searchDraft }) {
      const login = React.useContext(LoginContext);
      const cfg = snapshot.config;
      const mcpReady = Boolean(snapshot.mcp?.ready || snapshot.mcp?.grant?.configured);
      const spaceId = cfg.connection.spaceId || '';
      const saved = searchDraft.current?.spaceId === spaceId ? searchDraft.current : null;
      const [query, setQuery] = useState(saved?.query || '');
      const [mode, setMode] = useState(saved?.mode || 'indexed'); // 'indexed' | 'scan'
      const [viewMode, setViewMode] = useState('formatted'); // 'formatted' | 'raw'
      const [busy, setBusy] = useState(false);
      const [err, setErr] = useState('');
      const [result, setResult] = useState(null);
      const [selectedPageId, setSelectedPageId] = useState('');
      const [pageData, setPageData] = useState(null);
      const [loadingPage, setLoadingPage] = useState(false);
      const [pageErr, setPageErr] = useState('');
      const [searchWait, setSearchWait] = useState(null);
      const [pageWait, setPageWait] = useState(null);
      const searchAbortRef = useRef(null);
      const pageAbortRef = useRef(null);

      // Текст остаётся в панели при переходе между вкладками, но не запускает повторный поиск.
      useEffect(() => {
        return () => { searchDraft.current = { spaceId, query, mode }; };
      }, [spaceId, query, mode, searchDraft]);

      useEffect(() => () => {
        searchAbortRef.current?.abort();
        pageAbortRef.current?.abort();
      }, []);

      // Прерываем и таймер, и возможный уже начатый повтор.
      const cancelPage = useCallback(() => {
        pageAbortRef.current?.abort();
        setPageWait(null);
        setLoadingPage(false);
        setPageData(null);
        setSelectedPageId('');
        setPageErr('');
      }, []);

      const openPage = useCallback(async (pageId) => {
        if (!pageId || !spaceId) return;
        cancelPage();
        const controller = new AbortController();
        pageAbortRef.current = controller;
        setSelectedPageId(pageId);
        setLoadingPage(true);
        setPageErr('');
        try {
          const res = await readSearch({ action: 'getDocwikiPage', spaceId, pageId }, controller.signal, setPageWait);
          if (!controller.signal.aborted) setPageData(res.page || null);
        } catch (ex) {
          if (controller.signal.aborted || ex?.name === 'AbortError') return;
          setPageErr(ex.message);
          setPageData(null);
        } finally {
          if (!controller.signal.aborted) setLoadingPage(false);
        }
      }, [spaceId, cancelPage]);

      const executeQuery = useCallback(async (rawQuery, appendCursor = '', overrideMode = mode) => {
        const cleanQ = String(rawQuery || '').trim();
        if (!cleanQ || !spaceId || !mcpReady) return;
        searchAbortRef.current?.abort();
        const controller = new AbortController();
        searchAbortRef.current = controller;
        setSearchWait(null);
        if (!appendCursor) {
          cancelPage();
          setResult(null);
        }
        setBusy(true);
        setErr('');
        try {
          const res = await readSearch({
            action: 'searchDocwiki',
            spaceId,
            query: cleanQ,
            cursor: appendCursor,
            mode: overrideMode,
          }, controller.signal, setSearchWait);
          if (controller.signal.aborted) return;
          if (appendCursor && !result?.indexing) {
            setResult((prev) => ({
              ...res,
              items: [...(prev?.items || []), ...(res.items || [])],
            }));
          } else {
            setResult(res);
            if (res.items?.[0]?.id) {
              openPage(res.items[0].id);
            } else {
              setSelectedPageId('');
              setPageData(null);
            }
          }
        } catch (ex) {
          if (controller.signal.aborted || ex?.name === 'AbortError') return;
          setErr(ex.message);
        } finally {
          if (!controller.signal.aborted) setBusy(false);
        }
      }, [spaceId, mcpReady, mode, result?.indexing, openPage, cancelPage]);

      function runSearch(e, appendCursor = '') {
        if (e) e.preventDefault();
        if (busy) return;
        if (appendCursor) executeQuery(result.query, appendCursor, result.mode);
        else executeQuery(query, '', mode);
      }

      useEffect(() => {
        const draft = searchDraft.current;
        if (draft?.spaceId !== spaceId || !draft?.run) return;
        draft.run = false;
        executeQuery(draft.query, '', 'indexed');
      }, [searchDraft, spaceId, executeQuery]);

      const handleOpenInternalLink = useCallback((targetTitle) => {
        if (!targetTitle) return;
        // Если страница известна из статистики знаний — открываем мгновенно по ID
        const known = (snapshot.knowledgeStats?.nodes || []).find(
          (n) => n.kind !== 'folder' && n.name.toLowerCase() === targetTitle.toLowerCase(),
        );
        if (known?.id) {
          openPage(known.id);
          return;
        }
        setQuery(targetTitle);
        setMode('indexed');
        executeQuery(targetTitle, '', 'indexed');
      }, [snapshot.knowledgeStats, openPage, executeQuery]);

      if (!mcpReady) {
        return h('section', { className: 'dwm-empty-box' },
          h(Icon, { name: 'lock', size: 22 }),
          h('h2', { className: 'dwm-h2' }, tr('searchTitle')),
          h('p', { className: 'dwm-muted-p dwm-measure' }, tr('spaceNeedMcpHint')),
          h('button', { type: 'button', className: 'dwm-btn dwm-btn-primary', disabled: login.busy,
            onClick: () => { onSelectTab('settings'); login.start(); } }, tr(snapshot.mcp?.selected ? 'oauthLogin' : 'oauthCreate')),
        );
      }

      if (!spaceId) {
        return h('section', { className: 'dwm-empty-box' },
          h(Icon, { name: 'folder', size: 22 }),
          h('h2', { className: 'dwm-h2' }, tr('searchTitle')),
          h('p', { className: 'dwm-muted-p dwm-measure' }, tr('draftNeedSpaceHint')),
          h('button', { type: 'button', className: 'dwm-btn dwm-btn-primary', onClick: () => onSelectTab('overview') }, tr('spaceCardTitle')),
        );
      }

      return h('div', { className: 'dwm-stack' },
        h('form', { className: 'dwm-card dwm-stack-sm', onSubmit: (e) => runSearch(e, '') },
          h('div', { className: 'dwm-card-head' },
            h('div', { className: 'dwm-min0' },
              h('h2', { className: 'dwm-h2' }, h('label', { htmlFor: 'dwm-memory-search-input' }, tr('searchTitle'))),
              h('p', { className: 'dwm-muted-sm' }, `${tr('spaceLabel')}: ${cfg.connection.spaceTitle || shortId(spaceId)} (${shortId(spaceId)})`),
            ),
            h('div', { className: 'dwm-seg', role: 'group', 'aria-label': tr('searchTitle') },
              h('button', {
                type: 'button',
                className: 'dwm-seg-btn',
                'aria-pressed': mode === 'indexed',
                disabled: busy,
                onClick: () => setMode('indexed'),
              }, tr('searchModeIndexed')),
              h('button', {
                type: 'button',
                className: 'dwm-seg-btn',
                'aria-pressed': mode === 'scan',
                disabled: busy,
                onClick: () => setMode('scan'),
              }, tr('searchModeScan')),
            ),
          ),
          h('div', { className: 'dwm-input-row' },
            h('div', { className: 'dwm-search-wrap', style: { flex: 1 } },
              h(Icon, { name: 'search', size: 15 }),
              h('input', {
                id: 'dwm-memory-search-input',
                type: 'search',
                readOnly: busy,
                className: 'dwm-input dwm-search-input',
                'aria-label': tr('searchPlaceholder'),
                placeholder: tr('searchPlaceholder'),
                value: query,
                onChange: (e) => { setQuery(e.target.value); setErr(''); },
              }),
            ),
            h('button', {
              type: 'submit',
              className: 'dwm-btn dwm-btn-primary',
              disabled: busy || !query.trim(),
            }, busy ? tr('searchingBtn') : err && !result ? tr('retry') : tr('searchBtn')),
          ),
          searchWait && h(SearchWait, { wait: searchWait, tr, lang, cancel: () => {
            searchAbortRef.current?.abort();
            setSearchWait(null);
            setBusy(false);
          } }),
          err && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, err),
          result?.indexing &&
            h('div', { className: 'dwm-alert', 'data-tone': 'info', role: 'status' },
              h('span', null, tr('searchIndexingNote')),
              result.next &&
                h('button', {
                  type: 'button',
                  className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                  disabled: busy,
                  onClick: () => runSearch(null, result.next),
                }, tr('searchContinueBtn')),
            ),
        ),

        !result && (busy || err || query.trim()) ? null : !result
          ? h('section', { className: 'dwm-empty-box' },
              h(Icon, { name: 'search', size: 22 }),
              h('h3', { className: 'dwm-h2' }, tr('searchEmptyTitle')),
              h('p', { className: 'dwm-muted-p dwm-measure' }, tr('searchEmptyHint')),
              h('div', { className: 'dwm-chip-row', style: { justifyContent: 'center' } },
                ['Общая инфраструктура', 'Проект Демо', 'Проект DevOS', 'K3s Node1', 'DocWiki MCP'].map((sample) =>
                  h('button', {
                    key: sample,
                    type: 'button',
                    className: 'dwm-chip',
                    onClick: () => {
                      setQuery(sample);
                      executeQuery(sample, '', mode);
                    },
                  }, sample),
                ),
              ),
            )
          : result.items.length === 0 && !result.indexing
            ? h('section', { className: 'dwm-empty-box' },
                h('strong', null, tr('searchNoMatches')),
                mode === 'indexed' &&
                  h('button', {
                    type: 'button',
                    className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                    onClick: () => setMode('scan'),
                  }, tr('searchModeScan')),
              )
            : h('div', { className: 'dwm-master-detail' },
                h('aside', { className: 'dwm-list-pane', 'aria-label': tr('tabSearch') },
                  h('div', { className: 'dwm-list-items' },
                    result.items.map((hit) =>
                      h('button', {
                        key: hit.id,
                        type: 'button',
                        className: 'dwm-list-item',
                        'data-active': selectedPageId === hit.id ? 'true' : 'false',
                        onClick: () => openPage(hit.id),
                      },
                        h('strong', { className: 'dwm-truncate' }, hit.name || hit.id),
                        hit.snippet && h('p', { className: 'dwm-snippet' }, hit.snippet),
                      ),
                    ),
                  ),
                  result.next && !result.indexing &&
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                      disabled: busy,
                      onClick: () => runSearch(null, result.next),
                    }, tr('searchMoreBtn')),
                ),
                h('section', { className: 'dwm-card dwm-detail-pane' },
                  pageWait ? h(SearchWait, { wait: pageWait, tr, lang, cancel: cancelPage }) : loadingPage
                    ? h('p', { className: 'dwm-muted-p' }, tr('searchLoadingPage'))
                    : pageErr
                      ? h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, pageErr,
                          h('button', { type: 'button', className: 'dwm-btn dwm-btn-secondary dwm-btn-sm', onClick: () => openPage(selectedPageId) }, tr('retry')))
                      : !pageData
                        ? h('p', { className: 'dwm-muted-p' }, tr('searchSelectHitHint'))
                        : h('div', { className: 'dwm-stack-sm' },
                            h('div', { className: 'dwm-card-head' },
                              h('div', { className: 'dwm-min0' },
                                h('h3', { className: 'dwm-h2 dwm-truncate' }, pageData.name),
                                h('span', { className: 'dwm-muted-sm dwm-mono', title: pageData.pageId }, `v${pageData.pageVersion || 0} · ${shortId(pageData.pageId)}`),
                              ),
                              h('div', { className: 'dwm-action-group' },
                                h('div', { className: 'dwm-seg', role: 'group', 'aria-label': tr('viewFormatted') },
                                  h('button', {
                                    type: 'button',
                                    className: 'dwm-seg-btn',
                                    'aria-pressed': viewMode === 'formatted',
                                    onClick: () => setViewMode('formatted'),
                                  }, tr('viewFormatted')),
                                  h('button', {
                                    type: 'button',
                                    className: 'dwm-seg-btn',
                                    'aria-pressed': viewMode === 'raw',
                                    onClick: () => setViewMode('raw'),
                                  }, tr('viewMarkdown')),
                                ),
                                pageData.webUrl &&
                                  h('a', {
                                    href: pageData.webUrl,
                                    target: '_blank',
                                    rel: 'noopener noreferrer',
                                    className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                                  }, tr('searchOpenInDocwiki'), ' ↗'),
                                pageData.canEdit &&
                                  h('button', {
                                    type: 'button',
                                    className: 'dwm-btn dwm-btn-primary dwm-btn-sm',
                                    onClick: () => onCreateDraftFromPage(pageData),
                                  }, tr('searchEditAsDraft')),
                              ),
                            ),
                            viewMode === 'formatted'
                              ? h(MarkdownView, { text: pageData.text || '', onOpenDocwikiLink: handleOpenInternalLink, lang })
                              : h('pre', { className: 'dwm-page-preview' }, pageData.text || ''),
                          ),
                ),
              ),
      );
    }

    /* ---------------- Вкладка 3: Черновики и входящие ---------------- */
    const NEW_DRAFT_TEMPLATE = '## Контекст\n\n## Решение\n\n## Связанные страницы\n';

    function DraftsTab({ snapshot, tr, lang, onMutation, setDirty, requestConfirm, toast, openNewSeq, seedDraft }) {
      const drafts = snapshot.drafts || [];
      const mcpReady = Boolean(snapshot.mcp?.ready || snapshot.mcp?.grant?.configured);
      const activeSpaceId = snapshot.config?.connection?.spaceId || '';
      const autoPublishEnabled = snapshot.config?.connection?.autoPublish !== false;
      const [query, setQuery] = useState('');
      const deferredQuery = useDeferredValue(query);
      // По умолчанию строго показываем только незавершённые черновики (опубликованные живут в «Журнале публикаций»).
      const [filter, setFilter] = useState('drafts'); // 'drafts' | 'journal' | 'secrets'
      const [editorMode, setEditorMode] = useState('editor'); // 'editor' | 'preview'
      const [selectedId, setSelectedId] = useState(
        () => drafts.find((d) => d.status !== 'published')?.id || drafts[0]?.id || null,
      );
      const [creatingNew, setCreatingNew] = useState(false);
      const handledSeqRef = useRef(0);
      const handledSeedRef = useRef(0);

      useEffect(() => {
        if (openNewSeq > 0 && openNewSeq !== handledSeqRef.current) {
          handledSeqRef.current = openNewSeq;
          setFilter('drafts');
          setCreatingNew(true);
        }
      }, [openNewSeq]);

      useEffect(() => {
        if (seedDraft && seedDraft.seq && seedDraft.seq !== handledSeedRef.current) {
          handledSeedRef.current = seedDraft.seq;
          setFilter('drafts');
          setCreatingNew(true);
          syncedRef.current = { key: '__seed_' + seedDraft.seq, rev: 0 };
          setForm({
            title: seedDraft.title || '',
            targetPath: seedDraft.targetPath || 'pages/edit',
            layer: seedDraft.layer || 'project',
            summary: seedDraft.summary || '',
            content: seedDraft.content || '',
            pageId: seedDraft.pageId || '',
          });
          setErrorMsg('');
        }
      }, [seedDraft]);

      const draftCounts = useMemo(() => ({
        drafts: drafts.filter((d) => d.status !== 'published').length,
        journal: drafts.filter((d) => d.status === 'published').length,
        secrets: drafts.filter((d) => d.status !== 'published' && d.secretCheck?.clean === false).length,
      }), [drafts]);

      const scopedDrafts = useMemo(() => {
        if (filter === 'journal') return drafts.filter((d) => d.status === 'published');
        if (filter === 'secrets') return drafts.filter((d) => d.status !== 'published' && d.secretCheck?.clean === false);
        return drafts.filter((d) => d.status !== 'published');
      }, [drafts, filter]);

      const selectedDraft = useMemo(
        () => (creatingNew ? null : scopedDrafts.find((d) => d.id === selectedId) || scopedDrafts[0] || null),
        [scopedDrafts, selectedId, creatingNew],
      );

      const defaultNewPath = useMemo(
        () => `projects/${(snapshot.workspaces?.[0]?.title || 'project').toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}/decision`,
        [snapshot.workspaces],
      );

      const [form, setForm] = useState(() => ({
        title: selectedDraft?.title || '',
        targetPath: selectedDraft?.targetPath || 'projects/sample/note',
        layer: selectedDraft?.layer || 'project',
        summary: selectedDraft?.summary || '',
        content: selectedDraft?.content || '',
        pageId: selectedDraft?.remote?.pageId || '',
      }));
      const [busy, setBusy] = useState('');
      const [errorMsg, setErrorMsg] = useState('');

      const activeKey = creatingNew ? '__new__' : (selectedDraft?.id || '__none__');
      const syncedRef = useRef({ key: '', rev: -1 });

      useEffect(() => {
        if (creatingNew) {
          if (syncedRef.current.key !== '__new__') {
            syncedRef.current = { key: '__new__', rev: 0 };
            setForm({
              title: '',
              targetPath: defaultNewPath,
              layer: 'project',
              summary: '',
              content: NEW_DRAFT_TEMPLATE,
              pageId: '',
            });
            setErrorMsg('');
          }
          return;
        }
        if (selectedDraft && (syncedRef.current.key !== selectedDraft.id || syncedRef.current.rev !== selectedDraft.revision)) {
          syncedRef.current = { key: selectedDraft.id, rev: selectedDraft.revision };
          setForm({
            title: selectedDraft.title,
            targetPath: selectedDraft.targetPath,
            layer: selectedDraft.layer,
            summary: selectedDraft.summary || '',
            content: selectedDraft.content,
            pageId: selectedDraft.remote?.pageId || '',
          });
          setErrorMsg('');
        }
      }, [activeKey, selectedDraft, creatingNew, defaultNewPath]);

      const isDirty = useMemo(() => {
        if (creatingNew) {
          return (
            form.title.trim() !== '' ||
            form.summary.trim() !== '' ||
            form.targetPath !== defaultNewPath ||
            form.content !== NEW_DRAFT_TEMPLATE
          );
        }
        if (!selectedDraft || selectedDraft.status === 'published') return false;
        return (
          form.title !== selectedDraft.title ||
          form.targetPath !== selectedDraft.targetPath ||
          form.layer !== selectedDraft.layer ||
          form.summary !== (selectedDraft.summary || '') ||
          form.content !== selectedDraft.content
        );
      }, [creatingNew, selectedDraft, form, defaultNewPath]);

      useEffect(() => {
        setDirty(isDirty);
        return () => setDirty(false);
      }, [isDirty, setDirty]);

      const filteredDrafts = useMemo(() => {
        const q = deferredQuery.trim().toLowerCase();
        return scopedDrafts.filter((d) => {
          if (!q) return true;
          return (
            d.title.toLowerCase().includes(q) ||
            d.targetPath.toLowerCase().includes(q) ||
            (d.summary || '').toLowerCase().includes(q) ||
            d.content.toLowerCase().includes(q)
          );
        });
      }, [scopedDrafts, deferredQuery]);

      function safeSwitch(nextFn) {
        if (!isDirty) {
          nextFn();
          return;
        }
        requestConfirm({
          title: tr('discardDialogTitle'),
          body: tr('discardDialogBody'),
          confirmLabel: tr('discardAndLeave'),
          cancelLabel: tr('keepEditing'),
          tone: 'danger',
          onConfirm: () => {
            setDirty(false);
            nextFn();
          },
        });
      }

      async function handleSave(e) {
        if (e) e.preventDefault();
        setErrorMsg('');
        if (!form.title.trim()) {
          setErrorMsg(lang === 'en' ? 'Enter a page title.' : 'Укажите заголовок страницы.');
          return;
        }
        setBusy('save');
        try {
          const res = await apiCall({
            action: 'upsertDraft',
            draft: {
              id: creatingNew ? undefined : selectedDraft?.id,
              expectedRevision: creatingNew ? undefined : selectedDraft?.revision,
              spaceId: snapshot.config.connection.spaceId,
              title: form.title,
              targetPath: form.targetPath,
              layer: form.layer,
              summary: form.summary,
              content: form.content,
              pageId: form.pageId || undefined,
            },
          });
          setCreatingNew(false);
          setFilter('drafts');
          setSelectedId(res.draft.id);
          syncedRef.current = { key: res.draft.id, rev: res.draft.revision };
          onMutation((prev) => ({ ...prev, drafts: res.drafts }));
          toast('ok', tr('savedNotice'));
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      async function handleSaveAndPublish() {
        setErrorMsg('');
        if (!form.title.trim()) {
          setErrorMsg(lang === 'en' ? 'Enter a page title.' : 'Укажите заголовок страницы.');
          return;
        }
        setBusy('saveAndPublish');
        try {
          const res = await apiCall({
            action: 'saveMemory',
            destination: 'docwiki',
            id: creatingNew ? undefined : selectedDraft?.id,
            spaceId: activeSpaceId,
            title: form.title,
            targetPath: form.targetPath,
            layer: form.layer,
            summary: form.summary,
            content: form.content,
            pageId: form.pageId || selectedDraft?.remote?.pageId || undefined,
            source: creatingNew ? 'manual' : (selectedDraft?.source || 'manual'),
            autoPublish: true,
          });
          setCreatingNew(false);
          if (res.drafts) onMutation((prev) => ({ ...prev, drafts: res.drafts }));
          if (res.outcome === 'published') {
            setFilter('journal');
            setSelectedId(res.draft.id);
            syncedRef.current = { key: res.draft.id, rev: res.draft.revision };
            toast('ok', tr('draftPublishedNotice'));
          } else {
            setFilter('drafts');
            setSelectedId(res.draft.id);
            syncedRef.current = { key: res.draft.id, rev: res.draft.revision };
            toast('warn', tr('chatSavedDraftWarn'));
          }
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      async function handleValidate() {
        if (!selectedDraft) return;
        setErrorMsg('');
        setBusy('validate');
        try {
          const res = await apiCall({ action: 'validateDraft', draftId: selectedDraft.id });
          syncedRef.current = { key: res.draft.id, rev: res.draft.revision };
          onMutation((prev) => ({ ...prev, drafts: res.drafts }));
          toast(res.draft.validation?.ok ? 'ok' : 'warn', res.draft.validation?.ok ? tr('validationOk') : tr('validationFail'));
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      async function handleSend() {
        if (!selectedDraft) return;
        setErrorMsg('');
        setBusy('send');
        try {
          const res = await apiCall({
            action: 'sendDraftToDocwiki',
            draftId: selectedDraft.id,
            spaceId: activeSpaceId,
            pageId: form.pageId || selectedDraft.remote?.pageId || undefined,
          });
          syncedRef.current = { key: res.draft.id, rev: res.draft.revision };
          onMutation((prev) => ({ ...prev, drafts: res.drafts }));
          toast('ok', tr('draftSentNotice'));
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      function handlePublish() {
        if (!selectedDraft?.remote?.draftId) return;
        const targetSpace = selectedDraft.remote.spaceId || activeSpaceId;
        const targetLabel = formatSpaceName(targetSpace, '', snapshot.config.connection);
        requestConfirm({
          title: tr('publishDialogTitle'),
          body: lang === 'en'
            ? `Publish “${selectedDraft.title}” to DocWiki space “${targetLabel}”? This updates main branch.`
            : `Опубликовать страницу «${selectedDraft.title}» в пространстве DocWiki «${targetLabel}»? Изменения попадут в основную ветку.`,
          detail: `spaceId: ${targetSpace}\ndraftId: ${selectedDraft.remote.draftId}\nrevision: ${selectedDraft.remote.revision}`,
          confirmLabel: tr('publishDialogConfirm'),
          cancelLabel: tr('cancel'),
          tone: 'default',
          onConfirm: async () => {
            setErrorMsg('');
            setBusy('publish');
            try {
              const res = await apiCall({
                action: 'publishDraftInDocwiki',
                draftId: selectedDraft.id,
                confirmed: true,
              });
              syncedRef.current = { key: res.draft.id, rev: res.draft.revision };
              onMutation((prev) => ({ ...prev, drafts: res.drafts }));
              setFilter('journal');
              setSelectedId(res.draft.id);
              toast('ok', tr('draftPublishedNotice'));
            } catch (err) {
              setErrorMsg(err.message);
            } finally {
              setBusy('');
            }
          },
        });
      }

      function handleDelete() {
        if (!selectedDraft) return;
        const isJournalItem = selectedDraft.status === 'published';
        requestConfirm({
          title: isJournalItem ? tr('removeJournalDialogTitle') : tr('deleteDialogTitle'),
          body: isJournalItem
            ? tr('removeJournalDialogBody')
            : (lang === 'en'
                ? `Delete draft “${selectedDraft.title}”? This cannot be undone.`
                : `Удалить черновик «${selectedDraft.title}»? Это действие нельзя отменить.`),
          confirmLabel: isJournalItem ? tr('removeJournalEntryBtn') : tr('deleteDialogConfirm'),
          cancelLabel: tr('cancel'),
          tone: 'danger',
          onConfirm: async () => {
            setBusy('delete');
            try {
              const res = await apiCall({ action: 'deleteDraft', draftId: selectedDraft.id });
              setCreatingNew(false);
              const nextInScope = res.drafts.find((d) =>
                isJournalItem ? d.status === 'published' : d.status !== 'published',
              );
              setSelectedId(nextInScope?.id || null);
              syncedRef.current = { key: '', rev: -1 };
              onMutation((prev) => ({ ...prev, drafts: res.drafts }));
              toast('ok', isJournalItem
                ? (lang === 'en' ? 'Entry removed from local log.' : 'Запись убрана из журнала.')
                : (lang === 'en' ? 'Draft deleted.' : 'Черновик удалён.'));
            } catch (err) {
              setErrorMsg(err.message);
            } finally {
              setBusy('');
            }
          },
        });
      }

      function handleEditPublishedAsNewDraft(item) {
        if (!item) return;
        safeSwitch(() => {
          setFilter('drafts');
          setCreatingNew(true);
          syncedRef.current = { key: '__edit_pub_' + item.id, rev: 0 };
          setForm({
            title: item.title || '',
            targetPath: item.targetPath || 'inbox',
            layer: item.layer || 'project',
            summary: item.summary || '',
            content: item.content || '',
            pageId: item.remote?.pageId || '',
          });
          setErrorMsg('');
        });
      }

      const statusLabel = (st) =>
        st === 'published'
          ? tr('draftStatusPublished')
          : st === 'validated'
            ? tr('draftStatusValidated')
            : st === 'sent'
              ? tr('draftStatusSent')
              : st === 'rejected'
                ? tr('draftStatusRejected')
                : tr('draftStatusReview');

      const hasSecrets = selectedDraft && !creatingNew && selectedDraft.secretCheck && !selectedDraft.secretCheck.clean;
      const sendDisabled = Boolean(busy) || isDirty || !selectedDraft || creatingNew || !mcpReady || !activeSpaceId || hasSecrets;
      const canPublish = Boolean(!creatingNew && selectedDraft?.remote?.draftId && selectedDraft?.status === 'sent' && !hasSecrets && !isDirty && mcpReady);
      const viewingPublished = Boolean(!creatingNew && selectedDraft?.status === 'published');

      return h('div', { className: 'dwm-stack' },
        // Панель поиска и фильтров
        h('div', { className: 'dwm-toolbar' },
          h('div', { className: 'dwm-search-wrap' },
            h(Icon, { name: 'search', size: 15 }),
            h('input', {
              type: 'search',
              className: 'dwm-input dwm-search-input',
              'aria-label': tr('draftsSearchPlaceholder'),
              placeholder: tr('draftsSearchPlaceholder'),
              value: query,
              onChange: (e) => setQuery(e.target.value),
            }),
          ),
          h('div', { className: 'dwm-seg', role: 'group', 'aria-label': tr('tabDrafts') },
            [
              ['drafts', `${tr('filterDraftsOnly')} (${draftCounts.drafts})`],
              ['journal', `${tr('filterJournal')} (${draftCounts.journal})`],
              ...(draftCounts.secrets > 0 || filter === 'secrets'
                ? [['secrets', `${tr('filterSecrets')} (${draftCounts.secrets})`]]
                : []),
            ].map(([id, label]) =>
              h('button', {
                key: id,
                type: 'button',
                className: 'dwm-seg-btn',
                'aria-pressed': filter === id,
                onClick: () => safeSwitch(() => {
                  setCreatingNew(false);
                  setFilter(id);
                }),
              }, label),
            ),
          ),
          h('button', {
            type: 'button',
            className: 'dwm-btn dwm-btn-primary',
            onClick: () => safeSwitch(() => {
              setFilter('drafts');
              setCreatingNew(true);
            }),
          }, h(Icon, { name: 'plus', size: 15 }), tr('newDraft')),
        ),

        // Чистое пустое состояние: в выбранном разделе («Черновики» или «Журнал публикаций») нет элементов
        scopedDrafts.length === 0 && !creatingNew
          ? h('section', { className: 'dwm-empty-box' },
              h('h2', { className: 'dwm-h2' }, filter === 'journal' ? tr('journalEmptyTitle') : tr('draftsEmptyTitle')),
              h('p', { className: 'dwm-muted-p dwm-measure' }, filter === 'journal' ? tr('journalEmptyHint') : tr('draftsEmptyHint')),
              h('div', { className: 'dwm-action-group' },
                h('button', {
                  type: 'button',
                  className: 'dwm-btn dwm-btn-primary',
                  onClick: () => {
                    setFilter('drafts');
                    setCreatingNew(true);
                  },
                }, h(Icon, { name: 'plus', size: 15 }), tr('newDraft')),
                filter !== 'journal' && draftCounts.journal > 0 &&
                  h('button', {
                    type: 'button',
                    className: 'dwm-btn dwm-btn-secondary',
                    onClick: () => setFilter('journal'),
                  }, `${tr('openJournalBtn')} (${draftCounts.journal})`),
              ),
            )
          : h('div', { className: 'dwm-master-detail' },
              // Список черновиков
              h('aside', { className: 'dwm-list-pane', 'aria-label': tr('kpiDrafts') },
                filteredDrafts.length === 0 && !creatingNew
                  ? h('div', { className: 'dwm-empty-inline' },
                      h('strong', null, tr('draftsFilteredEmptyTitle')),
                      h('p', { className: 'dwm-muted-sm' }, tr('draftsFilteredEmptyHint')),
                      h('button', {
                        type: 'button',
                        className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                        onClick: () => {
                          setQuery('');
                        },
                      }, tr('resetFilters')),
                    )
                  : h('div', { className: 'dwm-list-items' },
                      creatingNew &&
                        h('div', { className: 'dwm-list-item dwm-list-item-new', 'data-active': 'true' },
                          h('div', { className: 'dwm-list-item-top' },
                            h('strong', null, form.title.trim() || tr('newDraft')),
                            h(StatusPill, { tone: 'info', dot: false }, lang === 'en' ? 'Draft' : 'Новый'),
                          ),
                          h('span', { className: 'dwm-mono-path' }, form.targetPath || '…'),
                        ),
                      filteredDrafts.map((item) => {
                        const active = !creatingNew && selectedDraft?.id === item.id;
                        return h('button', {
                          key: item.id,
                          type: 'button',
                          className: 'dwm-list-item',
                          'data-active': active ? 'true' : 'false',
                          'aria-current': active ? 'true' : undefined,
                          onClick: () => safeSwitch(() => {
                            setCreatingNew(false);
                            setSelectedId(item.id);
                          }),
                        },
                          h('div', { className: 'dwm-list-item-top' },
                            h('strong', { className: 'dwm-truncate' }, item.title),
                            h(StatusPill, {
                              tone: !item.secretCheck?.clean ? 'err' : (item.status === 'published' || item.status === 'validated' || item.status === 'sent') ? 'ok' : 'warn',
                              dot: false,
                            }, !item.secretCheck?.clean ? `${tr('filterSecrets')}: ${item.secretCheck.count}` : statusLabel(item.status)),
                          ),
                          h('span', { className: 'dwm-mono-path', title: item.targetPath }, item.targetPath),
                          h('div', { className: 'dwm-list-item-meta' },
                            h('span', null, item.source === 'idle-review' ? tr('sourceIdle') : item.source === 'session' ? tr('sourceSession') : tr('sourceManual')),
                            h('span', { className: 'dwm-tabular' }, formatTime(item.updatedAt, lang)),
                          ),
                        );
                      }),
                    ),
              ),

              // Правая панель: карточка чтения опубликованной страницы (в Журнале) ИЛИ редактор черновика
              viewingPublished
                ? h('article', { className: 'dwm-card dwm-detail-pane' },
                    h('div', { className: 'dwm-card-head' },
                      h('div', { className: 'dwm-min0' },
                        h('h2', { className: 'dwm-h2 dwm-truncate' }, selectedDraft.title),
                        h('p', { className: 'dwm-muted-sm dwm-mono' },
                          `${selectedDraft.targetPath} · ${formatTime(selectedDraft.remote?.publishedAt || selectedDraft.updatedAt, lang)}`,
                        ),
                      ),
                      h(StatusPill, { tone: 'ok' }, tr('draftStatusPublished')),
                    ),
                    errorMsg && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, errorMsg),
                    selectedDraft.summary &&
                      h('p', { className: 'dwm-muted-p' }, selectedDraft.summary),
                    h('div', { className: 'dwm-alert', 'data-tone': 'ok', role: 'status' },
                      h('div', { className: 'dwm-remote-bar' },
                        h('span', null,
                          `${tr('remotePublishedReady')} · ${formatSpaceName(selectedDraft.remote?.spaceId || selectedDraft.spaceId, '', snapshot.config.connection)}`,
                        ),
                        (selectedDraft.remote?.publishedWebUrl || selectedDraft.remote?.webUrl) &&
                          h('a', {
                            href: selectedDraft.remote.publishedWebUrl || selectedDraft.remote.webUrl,
                            target: '_blank',
                            rel: 'noopener noreferrer',
                            className: 'dwm-ext-link',
                          }, tr('openInDocwiki'), ' ↗'),
                      ),
                    ),
                    h(MarkdownView, { text: selectedDraft.content || '', lang }),
                    h('div', { className: 'dwm-action-bar' },
                      h('div', { className: 'dwm-action-group' },
                        h('button', {
                          type: 'button',
                          className: 'dwm-btn dwm-btn-primary',
                          onClick: () => handleEditPublishedAsNewDraft(selectedDraft),
                        }, tr('editPublishedViaDraftBtn')),
                      ),
                      h('button', {
                        type: 'button',
                        className: 'dwm-btn dwm-btn-danger-ghost',
                        disabled: Boolean(busy),
                        onClick: handleDelete,
                      }, h(Icon, { name: 'trash', size: 14 }), tr('removeJournalEntryBtn')),
                    ),
                  )
                : h('form', { className: 'dwm-card dwm-detail-pane', onSubmit: handleSave },
                h('div', { className: 'dwm-card-head' },
                  h('div', { className: 'dwm-min0' },
                    h('h2', { className: 'dwm-h2 dwm-truncate' }, creatingNew ? tr('newDraft') : (selectedDraft?.title || tr('newDraft'))),
                    isDirty && h('span', { className: 'dwm-dirty-tag', role: 'status' }, tr('unsavedChanges')),
                  ),
                  !creatingNew && selectedDraft &&
                    h(StatusPill, { tone: hasSecrets ? 'err' : 'ok' },
                      hasSecrets
                        ? `${tr('secretsFoundTitle')}: ${selectedDraft.secretCheck.count}`
                        : tr('secretsClean'),
                    ),
                ),

                errorMsg && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, errorMsg),

                // Предупреждение о найденных секретах (только маскированные значения)
                hasSecrets &&
                  h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' },
                    h('strong', null, `${tr('secretsFoundTitle')} (${selectedDraft.secretCheck.count})`),
                    h('ul', { className: 'dwm-finding-list' },
                      selectedDraft.secretCheck.findings.map((f, idx) =>
                        h('li', { key: `${f.ruleId}-${f.line}-${f.column}-${idx}` },
                          h('code', null, f.masked),
                          h('span', null, ` · ${f.ruleId} · ${lang === 'en' ? 'line' : 'стр.'}\u00A0${f.line}:${f.column}`),
                        ),
                      ),
                    ),
                  ),

                // Результат валидации
                !creatingNew && selectedDraft?.validation &&
                  h('div', {
                    className: 'dwm-alert',
                    'data-tone': selectedDraft.validation.ok ? 'ok' : 'warn',
                    role: 'status',
                  },
                    h('strong', null, selectedDraft.validation.ok ? tr('validationOk') : tr('validationFail')),
                    selectedDraft.validation.issues.length > 0 &&
                      h('ul', { className: 'dwm-finding-list' },
                        selectedDraft.validation.issues.map((iss, idx) =>
                          h('li', { key: `${iss.code}-${idx}` }, iss.message),
                        ),
                      ),
                  ),

                // Результат серверной проверки DocWiki (wiki_validate_draft)
                !creatingNew && selectedDraft?.remote?.validation &&
                  (() => {
                    const rIssues = Array.isArray(selectedDraft.remote.validation.issues)
                      ? selectedDraft.remote.validation.issues
                      : [];
                    const rOk = rIssues.length === 0;
                    return h('div', {
                      className: 'dwm-alert',
                      'data-tone': rOk ? 'ok' : 'warn',
                      role: 'status',
                    },
                      h('strong', null, rOk ? tr('remoteValOk') : `${tr('remoteValWarn')} (${rIssues.length})`),
                      rIssues.length > 0 &&
                        h('ul', { className: 'dwm-finding-list' },
                          rIssues.slice(0, 8).map((ri, idx) =>
                            h('li', { key: `${ri.code || 'iss'}-${idx}` },
                              ri.line ? `стр.\u00A0${ri.line}: ` : '',
                              ri.message || ri.code,
                            ),
                          ),
                        ),
                    );
                  })(),

                h('div', { className: 'dwm-form-grid' },
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-draft-title' }, tr('draftTitleLabel')),
                    h('input', {
                      id: 'dwm-draft-title',
                      type: 'text',
                      className: 'dwm-input',
                      value: form.title,
                      required: true,
                      disabled: Boolean(busy),
                      maxLength: 180,
                      onChange: (e) => setForm((f) => ({ ...f, title: e.target.value })),
                    }),
                  ),
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-draft-layer' }, tr('draftLayerLabel')),
                    h('select', {
                      id: 'dwm-draft-layer',
                      className: 'dwm-select',
                      value: form.layer,
                      disabled: Boolean(busy),
                      onChange: (e) => setForm((f) => ({ ...f, layer: e.target.value })),
                    },
                      h('option', { value: 'project' }, tr('layerProject')),
                      h('option', { value: 'infra' }, tr('layerInfra')),
                      h('option', { value: 'inbox' }, tr('layerInbox')),
                      h('option', { value: 'personal' }, tr('layerPersonal')),
                    ),
                  ),
                ),

                h('div', { className: 'dwm-form-grid' },
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-draft-path' }, tr('draftPathLabel')),
                    h('input', {
                      id: 'dwm-draft-path',
                      type: 'text',
                      className: 'dwm-input dwm-mono',
                      spellCheck: false,
                      value: form.targetPath,
                      required: true,
                      disabled: Boolean(busy),
                      maxLength: 240,
                      onChange: (e) => setForm((f) => ({ ...f, targetPath: e.target.value })),
                    }),
                  ),
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-draft-summary' }, tr('draftSummaryLabel')),
                    h('input', {
                      id: 'dwm-draft-summary',
                      type: 'text',
                      className: 'dwm-input',
                      value: form.summary,
                      disabled: Boolean(busy),
                      maxLength: 320,
                      onChange: (e) => setForm((f) => ({ ...f, summary: e.target.value })),
                    }),
                  ),
                ),

                h('div', { className: 'dwm-field' },
                  h('div', { className: 'dwm-field-head' },
                    h('label', { htmlFor: 'dwm-draft-content' }, tr('draftContentLabel')),
                    h('div', { className: 'dwm-seg', role: 'group', 'aria-label': tr('draftContentLabel') },
                      h('button', {
                        type: 'button',
                        className: 'dwm-seg-btn',
                        'aria-pressed': editorMode === 'editor',
                        onClick: () => setEditorMode('editor'),
                      }, tr('viewEditor')),
                      h('button', {
                        type: 'button',
                        className: 'dwm-seg-btn',
                        'aria-pressed': editorMode === 'preview',
                        onClick: () => setEditorMode('preview'),
                      }, tr('viewPreview')),
                    ),
                  ),
                  editorMode === 'preview'
                    ? h(MarkdownView, { text: form.content || '', lang })
                    : h('textarea', {
                        id: 'dwm-draft-content',
                        className: 'dwm-textarea dwm-mono',
                        rows: 11,
                        value: form.content,
                        disabled: Boolean(busy),
                        onChange: (e) => setForm((f) => ({ ...f, content: e.target.value })),
                      }),
                ),

                // Явное объяснение ограничения отправки (Состояние #5: forbidden/read-only)
                !creatingNew && selectedDraft && (!mcpReady || !activeSpaceId || hasSecrets) &&
                  h('div', { className: 'dwm-lock-note' },
                    h(Icon, { name: 'lock', size: 14 }),
                    h('span', null, hasSecrets ? tr('draftSecretBlockedHint') : !mcpReady ? tr('draftMcpLockedHint') : tr('draftNeedSpaceHint')),
                  ),

                !creatingNew && selectedDraft?.remote?.draftId &&
                  h('div', { className: 'dwm-alert', 'data-tone': 'ok', role: 'status' },
                    h('div', { className: 'dwm-remote-bar' },
                      h('span', null,
                        selectedDraft.status === 'published'
                          ? `${tr('remotePublishedReady')} · ${formatSpaceName(selectedDraft.remote.spaceId, '', snapshot.config.connection)}`
                          : `${tr('remoteDraftReady')} · ${formatSpaceName(selectedDraft.remote.spaceId, '', snapshot.config.connection)} · #${shortId(selectedDraft.remote.draftId)}`,
                      ),
                      (selectedDraft.remote.publishedWebUrl || selectedDraft.remote.webUrl) &&
                        h('a', {
                          href: selectedDraft.remote.publishedWebUrl || selectedDraft.remote.webUrl,
                          target: '_blank',
                          rel: 'noopener noreferrer',
                          className: 'dwm-ext-link',
                        }, tr('openInDocwiki'), ' ↗'),
                    ),
                  ),

                h('div', { className: 'dwm-action-bar' },
                  h('div', { className: 'dwm-action-group' },
                    mcpReady && activeSpaceId && !hasSecrets &&
                      h('button', {
                        type: 'button',
                        className: 'dwm-btn dwm-btn-primary',
                        disabled: Boolean(busy) || !form.title.trim(),
                        onClick: handleSaveAndPublish,
                      }, busy === 'saveAndPublish' ? tr('publishing') : tr('saveAndPublishBtn')),
                    h('button', {
                      type: 'submit',
                      className: mcpReady && activeSpaceId && !hasSecrets ? 'dwm-btn dwm-btn-secondary' : 'dwm-btn dwm-btn-primary',
                      disabled: Boolean(busy) || !isDirty,
                    }, busy === 'save' ? tr('saving') : (autoPublishEnabled ? tr('saveAsDraftBtn') : tr('saveDraft'))),
                    !creatingNew && selectedDraft &&
                      h('button', {
                        type: 'button',
                        className: 'dwm-btn dwm-btn-secondary',
                        disabled: Boolean(busy) || isDirty,
                        onClick: handleValidate,
                      }, busy === 'validate' ? tr('validating') : tr('validateDraft')),
                    !creatingNew && selectedDraft &&
                      h('button', {
                        type: 'button',
                        className: 'dwm-btn dwm-btn-secondary',
                        disabled: sendDisabled,
                        title: hasSecrets ? tr('draftSecretBlockedHint') : !mcpReady ? tr('draftMcpLockedHint') : !activeSpaceId ? tr('draftNeedSpaceHint') : undefined,
                        onClick: handleSend,
                      }, busy === 'send' ? tr('sending') : tr('sendToDocwiki')),
                    canPublish &&
                      h('button', {
                        type: 'button',
                        className: 'dwm-btn dwm-btn-primary',
                        disabled: Boolean(busy),
                        onClick: handlePublish,
                      }, busy === 'publish' ? tr('publishing') : tr('publishToDocwiki')),
                  ),
                  !creatingNew && selectedDraft &&
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-danger-ghost',
                      disabled: Boolean(busy),
                      onClick: handleDelete,
                    }, h(Icon, { name: 'trash', size: 14 }), tr('deleteDraft')),
                ),
              ),
            ),
      );
    }

    /* ---------------- Вкладка 3: Личный слой (USER.md / MEMORY.md) ---------------- */
    function PersonalTab({ snapshot, tr, lang, onMutation, setDirty, onReload, toast }) {
      const layer0 = snapshot.layer0;
      const [userText, setUserText] = useState(layer0.user.content || '');
      const [memoryText, setMemoryText] = useState(layer0.memory.content || '');
      const [busy, setBusy] = useState(false);
      const [errorMsg, setErrorMsg] = useState('');
      const [isConflict, setIsConflict] = useState(false);
      const revRef = useRef(layer0.revision);

      useEffect(() => {
        if (layer0.revision !== revRef.current) {
          revRef.current = layer0.revision;
          setUserText(layer0.user.content || '');
          setMemoryText(layer0.memory.content || '');
          setErrorMsg('');
          setIsConflict(false);
        }
      }, [layer0.revision, layer0.user.content, layer0.memory.content]);

      const isDirty = userText !== (layer0.user.content || '') || memoryText !== (layer0.memory.content || '');

      useEffect(() => {
        setDirty(isDirty);
        return () => setDirty(false);
      }, [isDirty, setDirty]);

      const userBytes = useMemo(() => new TextEncoder().encode(userText).length, [userText]);
      const memoryBytes = useMemo(() => new TextEncoder().encode(memoryText).length, [memoryText]);
      const userOver = userBytes > layer0.user.maxBytes;
      const memoryOver = memoryBytes > layer0.memory.maxBytes;

      async function handleSave(e) {
        e.preventDefault();
        setErrorMsg('');
        setIsConflict(false);
        if (userOver || memoryOver) {
          setErrorMsg(tr('budgetExceeded'));
          return;
        }
        setBusy(true);
        try {
          const res = await apiCall({
            action: 'saveLayer0',
            userContent: userText,
            memoryContent: memoryText,
            expectedRevision: layer0.revision,
          });
          revRef.current = res.layer0.revision;
          onMutation((prev) => ({ ...prev, layer0: res.layer0 }));
          toast('ok', tr('savedNotice'));
        } catch (err) {
          setErrorMsg(err.message);
          if (err.status === 409) setIsConflict(true);
        } finally {
          setBusy(false);
        }
      }

      function renderBudget(bytes, max) {
        const pct = Math.min(100, Math.round((bytes / Math.max(1, max)) * 100));
        const tone = bytes > max ? 'err' : pct > 80 ? 'warn' : 'ok';
        return h('div', { className: 'dwm-budget' },
          h('div', { className: 'dwm-budget-head' },
            h('span', { className: 'dwm-tabular', 'data-tone': tone }, `${formatBytes(bytes, lang)} / ${formatBytes(max, lang)}`),
            h('span', { className: 'dwm-tabular dwm-muted-sm' }, `${pct}%`),
          ),
          h('div', { className: 'dwm-bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
            h('div', { className: 'dwm-bar-fill', 'data-tone': tone, style: { width: `${pct}%` } }),
          ),
        );
      }

      return h('form', { className: 'dwm-stack', onSubmit: handleSave },
        h('div', { className: 'dwm-banner-row' },
          h('p', { className: 'dwm-muted-p dwm-measure' }, tr('personalIntro')),
          h('div', { className: 'dwm-pill-group' },
            h(StatusPill, { tone: layer0.agentReadOnly ? 'ok' : 'warn' },
              layer0.agentReadOnly ? tr('agentReadOnlyOn') : tr('agentReadOnlyOff'),
            ),
            h(StatusPill, { tone: layer0.injectIntoPrompt ? 'info' : 'idle' },
              layer0.injectIntoPrompt ? tr('promptInjectOn') : tr('promptInjectOff'),
            ),
          ),
        ),

        errorMsg &&
          h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' },
            h('span', null, errorMsg),
            isConflict &&
              h('button', { type: 'button', className: 'dwm-btn dwm-btn-secondary dwm-btn-sm', onClick: onReload }, tr('reloadLatest')),
          ),

        h('div', { className: 'dwm-two-col' },
          // USER.md
          h('section', { className: 'dwm-card' },
            h('div', { className: 'dwm-card-head' },
              h('div', { className: 'dwm-min0' },
                h('label', { htmlFor: 'dwm-user-md', className: 'dwm-h2 dwm-mono' }, 'USER.md'),
                h('p', { className: 'dwm-muted-sm' }, tr('userMdDesc')),
              ),
              layer0.user.secretCheck && !layer0.user.secretCheck.clean &&
                h(StatusPill, { tone: 'err' }, `${tr('filterSecrets')}: ${layer0.user.secretCheck.count}`),
            ),
            renderBudget(userBytes, layer0.user.maxBytes),
            h('textarea', {
              id: 'dwm-user-md',
              className: 'dwm-textarea dwm-mono',
              rows: 13,
              'aria-invalid': userOver ? 'true' : undefined,
              placeholder: tr('userMdPlaceholder'),
              value: userText,
              disabled: busy,
              onChange: (e) => setUserText(e.target.value),
            }),
            h('span', { className: 'dwm-mono-path', title: layer0.user.path }, layer0.user.path),
          ),

          // MEMORY.md
          h('section', { className: 'dwm-card' },
            h('div', { className: 'dwm-card-head' },
              h('div', { className: 'dwm-min0' },
                h('label', { htmlFor: 'dwm-memory-md', className: 'dwm-h2 dwm-mono' }, 'MEMORY.md'),
                h('p', { className: 'dwm-muted-sm' }, tr('memoryMdDesc')),
              ),
              layer0.memory.secretCheck && !layer0.memory.secretCheck.clean &&
                h(StatusPill, { tone: 'err' }, `${tr('filterSecrets')}: ${layer0.memory.secretCheck.count}`),
            ),
            renderBudget(memoryBytes, layer0.memory.maxBytes),
            h('textarea', {
              id: 'dwm-memory-md',
              className: 'dwm-textarea dwm-mono',
              rows: 13,
              'aria-invalid': memoryOver ? 'true' : undefined,
              placeholder: tr('memoryMdPlaceholder'),
              value: memoryText,
              disabled: busy,
              onChange: (e) => setMemoryText(e.target.value),
            }),
            h('span', { className: 'dwm-mono-path', title: layer0.memory.path }, layer0.memory.path),
          ),
        ),

        h('div', { className: 'dwm-sticky-bar', 'data-dirty': isDirty ? 'true' : 'false' },
          h('span', { className: 'dwm-muted-sm', role: 'status' }, isDirty ? tr('unsavedChanges') : tr('secretsClean')),
          h('div', { className: 'dwm-action-group' },
            h('button', {
              type: 'button',
              className: 'dwm-btn dwm-btn-secondary',
              disabled: !isDirty || busy,
              onClick: () => {
                setUserText(layer0.user.content || '');
                setMemoryText(layer0.memory.content || '');
                setErrorMsg('');
              },
            }, tr('discardChanges')),
            h('button', {
              type: 'submit',
              className: 'dwm-btn dwm-btn-primary',
              disabled: !isDirty || busy || userOver || memoryOver,
            }, busy ? tr('saving') : tr('saveLayer0')),
          ),
        ),
      );
    }

    /* ---------------- Редактор привязки одного проекта (сброс через key={ws.path}) ---------------- */
    function WorkspaceBindingEditor({ ws, spaceId, configRevision, tr, lang, onMutation, setDirty, requestConfirm, toast }) {
      const initial = ws.binding || {
        enabled: true,
        memoryPath: ws.docwikiJson?.memory || '',
        sharedPaths: ws.docwikiJson?.shared || [],
        readOnlyShared: true,
        note: '',
      };
      const [enabled, setEnabled] = useState(initial.enabled !== false);
      const [memoryPath, setMemoryPath] = useState(initial.memoryPath || '');
      const [sharedRaw, setSharedRaw] = useState((initial.sharedPaths || []).join(', '));
      const [readOnlyShared, setReadOnlyShared] = useState(initial.readOnlyShared !== false);
      const [note, setNote] = useState(initial.note || '');
      const [busy, setBusy] = useState('');
      const [errorMsg, setErrorMsg] = useState('');

      const parsedShared = useMemo(
        () => sharedRaw.split(',').map((s) => s.trim()).filter(Boolean),
        [sharedRaw],
      );

      const isDirty = useMemo(() => {
        const origShared = (ws.binding?.sharedPaths || ws.docwikiJson?.shared || []).join(', ');
        const origPath = ws.binding?.memoryPath || ws.docwikiJson?.memory || '';
        const origEnabled = ws.binding ? ws.binding.enabled !== false : true;
        const origRo = ws.binding ? ws.binding.readOnlyShared !== false : true;
        const origNote = ws.binding?.note || '';
        return (
          enabled !== origEnabled ||
          memoryPath !== origPath ||
          sharedRaw !== origShared ||
          readOnlyShared !== origRo ||
          note !== origNote
        );
      }, [enabled, memoryPath, sharedRaw, readOnlyShared, note, ws]);

      useEffect(() => {
        setDirty(isDirty);
        return () => setDirty(false);
      }, [isDirty, setDirty]);

      const jsonPreview = useMemo(
        () =>
          JSON.stringify(
            {
              space: spaceId,
              memory: memoryPath.trim() || 'projects/<name>',
              shared: parsedShared,
            },
            null,
            2,
          ),
        [spaceId, memoryPath, parsedShared],
      );

      const PRESET_SHARED = ['infra', 'projects/devos', 'projects/demo', 'projects/network'];

      function togglePreset(path) {
        const set = new Set(parsedShared);
        if (set.has(path)) set.delete(path);
        else set.add(path);
        setSharedRaw([...set].join(', '));
      }

      async function handleSave(e) {
        e.preventDefault();
        setErrorMsg('');
        setBusy('save');
        try {
          const res = await apiCall({
            action: 'saveBinding',
            workspacePath: ws.path,
            expectedRevision: configRevision,
            binding: {
              enabled,
              memoryPath,
              sharedPaths: parsedShared,
              readOnlyShared,
              note,
            },
          });
          onMutation((prev) => ({ ...prev, config: res.config, workspaces: res.workspaces }));
          toast('ok', tr('savedNotice'));
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      function handleWriteJson() {
        requestConfirm({
          title: tr('writeJsonDialogTitle'),
          body: `${ws.path}\\.docwiki.json`,
          detail: jsonPreview,
          confirmLabel: tr('writeJsonConfirm'),
          cancelLabel: tr('cancel'),
          onConfirm: async () => {
            setBusy('writeJson');
            setErrorMsg('');
            try {
              const res = await apiCall({ action: 'writeDocwikiJson', workspacePath: ws.path });
              onMutation((prev) => ({ ...prev, workspaces: res.workspaces }));
              toast('ok', lang === 'en' ? '.docwiki.json saved.' : 'Файл .docwiki.json записан в проект.');
            } catch (err) {
              setErrorMsg(err.message);
            } finally {
              setBusy('');
            }
          },
        });
      }

      function handleRemove() {
        requestConfirm({
          title: tr('removeBindingDialogTitle'),
          body: lang === 'en'
            ? `Unbind workspace “${ws.title}”? Files inside the repository will not be deleted.`
            : `Снять привязку области «${ws.title}»? Файлы в репозитории затронуты не будут.`,
          confirmLabel: tr('removeBindingConfirm'),
          cancelLabel: tr('cancel'),
          tone: 'danger',
          onConfirm: async () => {
            setBusy('remove');
            setErrorMsg('');
            try {
              const res = await apiCall({
                action: 'saveBinding',
                workspacePath: ws.path,
                expectedRevision: configRevision,
                binding: null,
              });
              onMutation((prev) => ({ ...prev, config: res.config, workspaces: res.workspaces }));
              toast('ok', lang === 'en' ? 'Binding removed.' : 'Привязка снята.');
            } catch (err) {
              setErrorMsg(err.message);
            } finally {
              setBusy('');
            }
          },
        });
      }

      const folderSlug = (ws.title || 'project').toLowerCase().replace(/[^a-z0-9а-яё_-]+/gi, '-').replace(/^-+|-+$/g, '');

      return h('form', { className: 'dwm-card dwm-detail-pane', onSubmit: handleSave },
        h('div', { className: 'dwm-card-head' },
          h('div', { className: 'dwm-min0' },
            h('h2', { className: 'dwm-h2 dwm-truncate' }, ws.title),
            h('span', { className: 'dwm-mono-path', title: ws.path }, ws.path),
          ),
          h(StatusPill, { tone: ws.binding?.memoryPath ? 'ok' : 'idle' },
            ws.binding?.memoryPath ? tr('boundBadge') : tr('unboundBadge'),
          ),
        ),

        errorMsg && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, errorMsg),
        ws.docwikiJsonError && h('div', { className: 'dwm-alert', 'data-tone': 'warn', role: 'alert' }, `.docwiki.json: ${ws.docwikiJsonError}`),
        ws.detached && h('div', { className: 'dwm-lock-note' }, h(Icon, { name: 'folder', size: 14 }), h('span', null, tr('detachedWorkspaceNote'))),

        h('label', { className: 'dwm-checkbox-row' },
          h('input', {
            type: 'checkbox',
            checked: enabled,
            disabled: Boolean(busy),
            onChange: (e) => setEnabled(e.target.checked),
          }),
          h('span', null, tr('bindingEnabled')),
        ),

        h('div', { className: 'dwm-field' },
          h('div', { className: 'dwm-field-head' },
            h('label', { htmlFor: 'dwm-bind-path' }, tr('bindingMemoryPath')),
            h('button', {
              type: 'button',
              className: 'dwm-link-btn',
              disabled: Boolean(busy),
              onClick: () => setMemoryPath(`projects/${folderSlug || 'project'}`),
            }, tr('suggestPath')),
          ),
          h('input', {
            id: 'dwm-bind-path',
            type: 'text',
            className: 'dwm-input dwm-mono',
            spellCheck: false,
            placeholder: `projects/${folderSlug || 'sample'}`,
            value: memoryPath,
            disabled: Boolean(busy),
            onChange: (e) => setMemoryPath(e.target.value),
          }),
        ),

        h('div', { className: 'dwm-field' },
          h('label', { htmlFor: 'dwm-bind-shared' }, tr('bindingSharedPaths')),
          h('input', {
            id: 'dwm-bind-shared',
            type: 'text',
            className: 'dwm-input dwm-mono',
            spellCheck: false,
            placeholder: 'infra, projects/devos',
            value: sharedRaw,
            disabled: Boolean(busy),
            onChange: (e) => setSharedRaw(e.target.value),
          }),
          h('div', { className: 'dwm-chip-row' },
            PRESET_SHARED.map((preset) => {
              const active = parsedShared.includes(preset);
              return h('button', {
                key: preset,
                type: 'button',
                className: 'dwm-chip',
                'aria-pressed': active,
                disabled: Boolean(busy),
                onClick: () => togglePreset(preset),
              }, preset);
            }),
          ),
        ),

        h('label', { className: 'dwm-checkbox-row' },
          h('input', {
            type: 'checkbox',
            checked: readOnlyShared,
            disabled: Boolean(busy),
            onChange: (e) => setReadOnlyShared(e.target.checked),
          }),
          h('span', null, tr('bindingReadOnlyShared')),
        ),

        h('div', { className: 'dwm-field' },
          h('label', { htmlFor: 'dwm-bind-note' }, tr('bindingNote')),
          h('input', {
            id: 'dwm-bind-note',
            type: 'text',
            className: 'dwm-input',
            value: note,
            maxLength: 400,
            disabled: Boolean(busy),
            onChange: (e) => setNote(e.target.value),
          }),
        ),

        h('div', { className: 'dwm-field' },
          h('span', { className: 'dwm-label-static' }, tr('previewDocwikiJson')),
          h('pre', { className: 'dwm-codebox' }, jsonPreview),
        ),

        h('div', { className: 'dwm-action-bar' },
          h('div', { className: 'dwm-action-group' },
            h('button', {
              type: 'submit',
              className: 'dwm-btn dwm-btn-primary',
              disabled: Boolean(busy) || !isDirty,
            }, busy === 'save' ? tr('saving') : tr('saveBinding')),
            !ws.detached &&
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-secondary',
                disabled: Boolean(busy) || isDirty || !ws.binding?.memoryPath,
                title: isDirty ? tr('unsavedChanges') : undefined,
                onClick: handleWriteJson,
              }, tr('writeDocwikiJson')),
          ),
          ws.binding &&
            h('button', {
              type: 'button',
              className: 'dwm-btn dwm-btn-danger-ghost',
              disabled: Boolean(busy),
              onClick: handleRemove,
            }, tr('removeBinding')),
        ),
      );
    }

    /* ---------------- Вкладка 4: Проекты и маппинг ---------------- */
    function ProjectsTab({ snapshot, tr, lang, onMutation, setDirty, requestConfirm, toast }) {
      const workspaces = snapshot.workspaces || [];
      const [query, setQuery] = useState('');
      const deferredQuery = useDeferredValue(query);
      const [bindFilter, setBindFilter] = useState('all'); // 'all' | 'bound' | 'unbound'
      const [selectedPath, setSelectedPath] = useState(workspaces[0]?.path || '');
      const dirtyRef = useRef(false);

      const sectionPageCounts = useMemo(() => {
        const map = new Map();
        for (const sec of snapshot.knowledgeStats?.sections || []) {
          map.set(sec.path, sec.pageCount || 0);
        }
        return map;
      }, [snapshot.knowledgeStats]);

      const wsCounts = useMemo(() => {
        const bound = workspaces.filter((w) => Boolean(w.binding?.memoryPath)).length;
        return { all: workspaces.length, bound, unbound: workspaces.length - bound };
      }, [workspaces]);

      const handleChildDirty = useCallback((flag) => {
        dirtyRef.current = flag;
        setDirty(flag);
      }, [setDirty]);

      const filtered = useMemo(() => {
        const q = deferredQuery.trim().toLowerCase();
        return workspaces.filter((w) => {
          const isBound = Boolean(w.binding?.memoryPath);
          if (bindFilter === 'bound' && !isBound) return false;
          if (bindFilter === 'unbound' && isBound) return false;
          if (!q) return true;
          return (
            w.title.toLowerCase().includes(q) ||
            w.path.toLowerCase().includes(q) ||
            (w.binding?.memoryPath || '').toLowerCase().includes(q) ||
            (w.binding?.note || '').toLowerCase().includes(q)
          );
        });
      }, [workspaces, deferredQuery, bindFilter]);

      const selectedWs = useMemo(
        () => workspaces.find((w) => w.path === selectedPath) || filtered[0] || workspaces[0] || null,
        [workspaces, filtered, selectedPath],
      );

      function selectWorkspace(nextPath) {
        if (nextPath === selectedWs?.path) return;
        if (!dirtyRef.current) {
          setSelectedPath(nextPath);
          return;
        }
        requestConfirm({
          title: tr('discardDialogTitle'),
          body: tr('discardDialogBody'),
          confirmLabel: tr('discardAndLeave'),
          cancelLabel: tr('keepEditing'),
          tone: 'danger',
          onConfirm: () => {
            handleChildDirty(false);
            setSelectedPath(nextPath);
          },
        });
      }

      return h('div', { className: 'dwm-stack' },
        h('div', { className: 'dwm-toolbar' },
          h('div', { className: 'dwm-search-wrap' },
            h(Icon, { name: 'search', size: 15 }),
            h('input', {
              type: 'search',
              className: 'dwm-input dwm-search-input',
              'aria-label': tr('projectsSearchPlaceholder'),
              placeholder: tr('projectsSearchPlaceholder'),
              value: query,
              onChange: (e) => setQuery(e.target.value),
            }),
          ),
          h('div', { className: 'dwm-seg', role: 'group', 'aria-label': tr('tabProjects') },
            [
              ['all', `${tr('filterAll')} (${wsCounts.all})`],
              ['bound', `${tr('filterBound')} (${wsCounts.bound})`],
              ['unbound', `${tr('filterUnbound')} (${wsCounts.unbound})`],
            ].map(([id, label]) =>
              h('button', {
                key: id,
                type: 'button',
                className: 'dwm-seg-btn',
                'aria-pressed': bindFilter === id,
                onClick: () => setBindFilter(id),
              }, label),
            ),
          ),
        ),

        workspaces.length === 0
          ? h('section', { className: 'dwm-empty-box' },
              h('h2', { className: 'dwm-h2' }, tr('projectsEmptyTitle')),
              h('p', { className: 'dwm-muted-p dwm-measure' }, tr('projectsEmptyHint')),
            )
          : h('div', { className: 'dwm-master-detail' },
              h('aside', { className: 'dwm-list-pane', 'aria-label': tr('tabProjects') },
                filtered.length === 0
                  ? h('div', { className: 'dwm-empty-inline' },
                      h('strong', null, tr('draftsFilteredEmptyTitle')),
                      h('button', {
                        type: 'button',
                        className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                        onClick: () => {
                          setQuery('');
                          setBindFilter('all');
                        },
                      }, tr('resetFilters')),
                    )
                  : h('div', { className: 'dwm-list-items' },
                      filtered.map((ws) => {
                        const active = selectedWs?.path === ws.path;
                        const bound = Boolean(ws.binding?.memoryPath);
                        const cleanMemPath = (ws.binding?.memoryPath || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
                        const pageCount = cleanMemPath ? sectionPageCounts.get(cleanMemPath) : undefined;
                        return h('button', {
                          key: ws.path,
                          type: 'button',
                          className: 'dwm-list-item',
                          'data-active': active ? 'true' : 'false',
                          'aria-current': active ? 'true' : undefined,
                          onClick: () => selectWorkspace(ws.path),
                        },
                          h('div', { className: 'dwm-list-item-top' },
                            h('strong', { className: 'dwm-truncate' }, ws.title),
                            h(StatusPill, { tone: bound ? 'ok' : 'idle', dot: false },
                              bound
                                ? (typeof pageCount === 'number'
                                    ? plural(lang, pageCount, ['стр.', 'стр.', 'стр.'], ['pg', 'pgs'])
                                    : tr('boundBadge'))
                                : tr('unboundBadge'),
                            ),
                          ),
                          h('span', { className: 'dwm-mono-path', title: ws.path }, ws.binding?.memoryPath || ws.path),
                          h('div', { className: 'dwm-list-item-meta' },
                            h('span', { className: 'dwm-truncate' }, ws.binding?.note || (ws.hasDocwikiJson ? tr('hasConfigFile') : tr('noConfigFile'))),
                            ws.sessionCount > 0 &&
                              h('span', { className: 'dwm-tabular' }, plural(lang, ws.sessionCount, ['чат', 'чата', 'чатов'], ['chat', 'chats'])),
                          ),
                        );
                      }),
                    ),
              ),

              selectedWs &&
                h(WorkspaceBindingEditor, {
                  key: `${selectedWs.path}:${snapshot.config.revision}`,
                  ws: selectedWs,
                  spaceId: snapshot.config.connection.spaceId,
                  configRevision: snapshot.config.revision,
                  tr,
                  lang,
                  onMutation,
                  setDirty: handleChildDirty,
                  requestConfirm,
                  toast,
                }),
            ),
      );
    }

    /* ---------------- Вкладка 5: Подключение и гигиена ---------------- */
    function SpaceTreeCard({ snapshot, tr, lang, requestConfirm, toast, onTreeMutated }) {
      const spaceId = snapshot.config.connection.spaceId || '';
      const mcpReady = Boolean(snapshot.mcp?.ready || snapshot.mcp?.grant?.configured);
      const [tree, setTree] = useState(() =>
        snapshot.knowledgeStats?.nodes
          ? {
              spaceId: snapshot.knowledgeStats.spaceId,
              revision: snapshot.knowledgeStats.revision,
              homePageId: snapshot.knowledgeStats.homePageId,
              nodes: snapshot.knowledgeStats.nodes,
              remoteDrafts: snapshot.knowledgeStats.remoteDrafts || [],
            }
          : null,
      );
      const [busy, setBusy] = useState('');
      const [err, setErr] = useState('');

      async function loadTree() {
        if (!spaceId || !mcpReady) return;
        setBusy('inspect');
        setErr('');
        try {
          const res = await apiCall({ action: 'inspectSpaceTree', spaceId });
          setTree(res);
        } catch (ex) {
          setErr(ex.message);
        } finally {
          setBusy('');
        }
      }

      function handleDeleteEmptyFolder(folder) {
        requestConfirm({
          title: tr('spaceTreeDeleteEmptyBtn'),
          body: lang === 'en'
            ? `Delete empty folder “${folder.path}” from space “${snapshot.config.connection.spaceTitle || shortId(spaceId)}”?`
            : `Удалить пустую структурную папку «${folder.path}» из пространства «${snapshot.config.connection.spaceTitle || shortId(spaceId)}»?`,
          confirmLabel: tr('spaceTreeDeleteEmptyBtn'),
          cancelLabel: tr('cancel'),
          tone: 'danger',
          onConfirm: async () => {
            setBusy(`del-${folder.id}`);
            setErr('');
            try {
              await apiCall({
                action: 'deleteEmptyNode',
                spaceId,
                pageId: folder.id,
                confirmName: folder.name,
                confirmed: true,
              });
              toast('ok', lang === 'en' ? 'Empty folder removed.' : `Папка «${folder.path}» удалена.`);
              await loadTree();
              onTreeMutated?.();
            } catch (ex) {
              setErr(ex.message);
            } finally {
              setBusy('');
            }
          },
        });
      }

      function handleDiscardRemoteDraft(dr) {
        requestConfirm({
          title: tr('spaceTreeDiscardDraftBtn'),
          body: lang === 'en'
            ? `Discard remote DocWiki draft “${dr.name || shortId(dr.draftId)}”?`
            : `Сбросить открытый черновик «${dr.name || shortId(dr.draftId)}» в DocWiki?`,
          confirmLabel: tr('spaceTreeDiscardDraftBtn'),
          cancelLabel: tr('cancel'),
          tone: 'danger',
          onConfirm: async () => {
            setBusy(`dr-${dr.draftId}`);
            setErr('');
            try {
              await apiCall({
                action: 'discardRemoteDraft',
                spaceId,
                draftId: dr.draftId,
                expectedRevision: dr.revision || '',
                confirmed: true,
              });
              toast('ok', lang === 'en' ? 'Remote draft discarded.' : 'Черновик в DocWiki сброшен.');
              await loadTree();
              onTreeMutated?.();
            } catch (ex) {
              setErr(ex.message);
            } finally {
              setBusy('');
            }
          },
        });
      }

      const folders = (tree?.nodes || []).filter((n) => n.kind === 'folder');
      const pagesCount = (tree?.nodes || []).filter((n) => n.kind !== 'folder').length;
      const remoteDrafts = tree?.remoteDrafts || [];

      return h('section', { className: 'dwm-card' },
        h('div', { className: 'dwm-card-head' },
          h('div', { className: 'dwm-min0' },
            h('h2', { className: 'dwm-h2' }, tr('spaceTreeTitle')),
            h('p', { className: 'dwm-muted-p' }, tr('spaceTreeHint')),
          ),
          h('button', {
            type: 'button',
            className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
            disabled: Boolean(busy) || !spaceId || !mcpReady,
            onClick: loadTree,
          }, h(Icon, { name: 'folder', size: 14 }), busy === 'inspect' ? tr('spaceTreeInspecting') : tr('spaceTreeInspectBtn')),
        ),

        err && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, err),

        tree &&
          h('div', { className: 'dwm-stack-sm' },
            h('div', { className: 'dwm-kv-strip dwm-tabular' },
              h('span', null, plural(lang, pagesCount, ['опубликованная страница', 'опубликованные страницы', 'опубликованных страниц'], ['published page', 'published pages'])),
              h('span', null, plural(lang, folders.length, ['раздел', 'раздела', 'разделов'], ['folder', 'folders'])),
              h('span', null, plural(lang, remoteDrafts.length, ['черновик в DocWiki', 'черновика в DocWiki', 'черновиков в DocWiki'], ['remote draft', 'remote drafts'])),
              tree.revision && h('span', { className: 'dwm-mono' }, `HEAD ${shortId(tree.revision)}`),
            ),
            folders.length > 0 &&
              h('div', { className: 'dwm-tree-list' },
                folders.map((fld) =>
                  h('div', { key: fld.id, className: 'dwm-tree-row' },
                    h('div', { className: 'dwm-tree-main dwm-min0' },
                      h(Icon, { name: 'folder', size: 14 }),
                      h('code', { className: 'dwm-mono-path dwm-truncate' }, fld.path),
                    ),
                    h('div', { className: 'dwm-action-group' },
                      h('span', { className: 'dwm-muted-sm dwm-tabular' },
                        plural(lang, fld.childCount, ['элемент', 'элемента', 'элементов'], ['item', 'items']),
                      ),
                      fld.childCount === 0 &&
                        h('button', {
                          type: 'button',
                          className: 'dwm-btn dwm-btn-danger-ghost dwm-btn-sm',
                          disabled: Boolean(busy),
                          onClick: () => handleDeleteEmptyFolder(fld),
                        }, h(Icon, { name: 'trash', size: 13 }), tr('spaceTreeDeleteEmptyBtn')),
                    ),
                  ),
                ),
              ),
            remoteDrafts.length > 0 &&
              h('div', { className: 'dwm-tree-list' },
                remoteDrafts.map((dr) =>
                  h('div', { key: dr.draftId, className: 'dwm-tree-row' },
                    h('div', { className: 'dwm-tree-main dwm-min0' },
                      h(StatusPill, { tone: 'warn', dot: false }, tr('remoteDraftReady')),
                      h('span', { className: 'dwm-truncate' }, dr.name || shortId(dr.draftId)),
                    ),
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-danger-ghost dwm-btn-sm',
                      disabled: Boolean(busy),
                      onClick: () => handleDiscardRemoteDraft(dr),
                    }, h(Icon, { name: 'trash', size: 13 }), tr('spaceTreeDiscardDraftBtn')),
                  ),
                ),
              ),
          ),
      );
    }

    function SettingsTab({ snapshot, tr, lang, onMutation, setDirty, onReload, onRunLint, busyAction, toast, requestConfirm }) {
      const cfg = snapshot.config;
      const [draft, setDraft] = useState(() => structuredClone(cfg));
      const [busy, setBusy] = useState('');
      const [errorMsg, setErrorMsg] = useState('');
      const [isConflict, setIsConflict] = useState(false);
      const [probeResult, setProbeResult] = useState(null);
      const [sandboxText, setSandboxText] = useState('');
      const [sandboxResult, setSandboxResult] = useState(null);
      const [mirrorMsg, setMirrorMsg] = useState('');
      const revRef = useRef(cfg.revision);

      useEffect(() => {
        if (cfg.revision !== revRef.current) {
          revRef.current = cfg.revision;
          setDraft(structuredClone(cfg));
          setErrorMsg('');
          setIsConflict(false);
        }
      }, [cfg]);

      const isDirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(cfg), [draft, cfg]);

      useEffect(() => {
        setDirty(isDirty);
        return () => setDirty(false);
      }, [isDirty, setDirty]);

      const providers = snapshot.models?.providers || [];
      const currentProvider = providers.find((p) => p.id === draft.reviewer.provider);

      function updateNested(section, patch) {
        setDraft((prev) => ({
          ...prev,
          [section]: { ...prev[section], ...patch },
        }));
      }

      async function handleSave(e) {
        e.preventDefault();
        setErrorMsg('');
        setIsConflict(false);
        setBusy('save');
        try {
          const res = await apiCall({
            action: 'saveConfig',
            expectedRevision: cfg.revision,
            patch: {
              mode: draft.mode,
              connection: draft.connection,
              layer0: draft.layer0,
              reviewer: draft.reviewer,
              mirror: draft.mirror,
              security: draft.security,
            },
          });
          revRef.current = res.config.revision;
          setDraft(structuredClone(res.config));
          onMutation((prev) => ({
            ...prev,
            config: res.config,
            mcp: res.mcp,
            mirror: res.mirror,
            drafts: res.drafts,
            layer0: res.layer0,
          }));
          toast('ok', tr('savedNotice'));
        } catch (err) {
          setErrorMsg(err.message);
          if (err.status === 409) setIsConflict(true);
        } finally {
          setBusy('');
        }
      }

      async function handleProbeMcp() {
        setBusy('probe');
        setProbeResult(null);
        try {
          const res = await apiCall({ action: 'probeMcp', serverName: draft.connection.mcpServerName });
          setProbeResult(res);
          if (res.mcp) onMutation((prev) => ({ ...prev, mcp: res.mcp }));
        } catch (err) {
          setProbeResult({ ok: false, message: err.message });
        } finally {
          setBusy('');
        }
      }

      async function handleInspectMirror() {
        setBusy('inspectMirror');
        setMirrorMsg('');
        try {
          const res = await apiCall({ action: 'inspectMirror', repoPath: draft.mirror.repoPath });
          onMutation((prev) => ({ ...prev, mirror: res.mirror }));
          setMirrorMsg(res.mirror.available ? `${res.mirror.branch} · ${res.mirror.markdownCount} .md` : (res.mirror.error || ''));
        } catch (err) {
          setMirrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      async function handlePullMirror() {
        setBusy('pullMirror');
        setMirrorMsg('');
        try {
          const res = await apiCall({ action: 'pullMirror' });
          onMutation((prev) => ({ ...prev, mirror: res.mirror }));
          setMirrorMsg(res.output);
          toast('ok', lang === 'en' ? 'Mirror updated.' : 'Локальное зеркало обновлено.');
        } catch (err) {
          setMirrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      async function handleScanSandbox() {
        setBusy('scan');
        try {
          const res = await apiCall({ action: 'scanText', text: sandboxText, rules: draft.security.rules });
          setSandboxResult(res);
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setBusy('');
        }
      }

      const activeUrl =
        draft.connection.activeTarget === 'stage'
          ? draft.connection.stageUrl
          : draft.connection.serverUrl;

      return h('form', { className: 'dwm-stack', onSubmit: handleSave },
        errorMsg &&
          h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' },
            h('span', null, errorMsg),
            isConflict &&
              h('button', { type: 'button', className: 'dwm-btn dwm-btn-secondary dwm-btn-sm', onClick: onReload }, tr('reloadLatest')),
          ),

        h('div', { className: 'dwm-field' },
          h('label', { htmlFor: 'dwm-url' }, tr('serverUrlLabel')),
          h('input', {
            id: 'dwm-url', type: 'url', className: 'dwm-input dwm-mono',
            placeholder: 'https://wiki.example.org/mcp', spellCheck: false, value: activeUrl,
            onChange: (e) => {
              const key = draft.connection.activeTarget === 'stage' ? 'stageUrl' : 'serverUrl';
              updateNested('connection', { [key]: e.target.value });
            },
          }),
          !snapshot.mcp?.selected && h('span', { className: 'dwm-muted-sm' }, tr('enterEndpoint')),
        ),
        h('div', { className: 'dwm-two-col' },
          h(McpOAuthCard, { snapshot, tr, lang, onMutation, requestConfirm, toast }),
          h(SpaceSelectorCard, { snapshot, tr, lang, onMutation, toast }),
        ),

        // Двухколоночная сетка: слева политики безопасности и lint, справа дерево пространства и песочница секретов
        h('div', { className: 'dwm-two-col' },
        h('section', { className: 'dwm-card' },
          h('div', { className: 'dwm-card-head' },
            h('div', { className: 'dwm-min0' },
              h('h2', { className: 'dwm-h2' }, tr('corePolicyTitle')),
              h('p', { className: 'dwm-muted-p' }, tr('corePolicyHint')),
            ),
            h(Icon, { name: 'shield', size: 18 }),
          ),

          h('div', { className: 'dwm-check-stack' },
            h('label', { className: 'dwm-checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: draft.connection.autoPublish !== false,
                onChange: (e) => updateNested('connection', {
                  autoPublish: e.target.checked,
                  blockAutoPublish: !e.target.checked,
                }),
              }),
              h('span', null, tr('autoPublishLabel')),
            ),
            h('label', { className: 'dwm-checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: draft.connection.validateBeforeSend,
                onChange: (e) => updateNested('connection', { validateBeforeSend: e.target.checked }),
              }),
              h('span', null, tr('validateBeforeSendLabel')),
            ),
            h('label', { className: 'dwm-checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: draft.security.blockOnSecret,
                onChange: (e) => updateNested('security', { blockOnSecret: e.target.checked }),
              }),
              h('span', null, tr('blockOnSecretLabel')),
            ),
            h('label', { className: 'dwm-checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: draft.layer0.routingGuidance !== false,
                onChange: (e) => updateNested('layer0', { routingGuidance: e.target.checked }),
              }),
              h('span', null, tr('routingGuidanceLabel')),
            ),
            h('label', { className: 'dwm-checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: draft.layer0.injectIntoPrompt,
                onChange: (e) => updateNested('layer0', { injectIntoPrompt: e.target.checked }),
              }),
              h('span', null, tr('injectPromptLabel')),
            ),
            h('label', { className: 'dwm-checkbox-row' },
              h('input', {
                type: 'checkbox',
                checked: draft.layer0.agentReadOnly,
                onChange: (e) => updateNested('layer0', { agentReadOnly: e.target.checked }),
              }),
              h('span', null, tr('agentReadOnlyLabel')),
            ),
          ),

          h('div', { className: 'dwm-form-grid' },
            h('div', { className: 'dwm-field' },
              h('label', { htmlFor: 'dwm-max-user' }, tr('maxUserBytesLabel')),
              h('input', {
                id: 'dwm-max-user',
                type: 'number',
                inputMode: 'numeric',
                min: 512,
                max: 16384,
                step: 256,
                className: 'dwm-input dwm-tabular',
                value: draft.layer0.maxUserBytes,
                onChange: (e) => updateNested('layer0', { maxUserBytes: Number(e.target.value) }),
              }),
            ),
            h('div', { className: 'dwm-field' },
              h('label', { htmlFor: 'dwm-max-mem' }, tr('maxMemoryBytesLabel')),
              h('input', {
                id: 'dwm-max-mem',
                type: 'number',
                inputMode: 'numeric',
                min: 512,
                max: 16384,
                step: 256,
                className: 'dwm-input dwm-tabular',
                value: draft.layer0.maxMemoryBytes,
                onChange: (e) => updateNested('layer0', { maxMemoryBytes: Number(e.target.value) }),
              }),
            ),
          ),

          // Детерминированный lint
          h('div', { className: 'dwm-subpanel' },
            h('div', { className: 'dwm-card-head' },
              h('div', null,
                h('h3', { className: 'dwm-h3' }, tr('lintTitle')),
                h('p', { className: 'dwm-muted-sm' }, tr('lintHint')),
              ),
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                disabled: busyAction === 'lint',
                onClick: onRunLint,
              }, busyAction === 'lint' ? tr('runningLint') : tr('runLint')),
            ),
            snapshot.lint
              ? snapshot.lint.issues.length === 0
                ? h('div', { className: 'dwm-inline-ok' }, h(Icon, { name: 'check', size: 15 }), `${tr('lintClean')} · ${formatTime(snapshot.lint.ranAt, lang)}`)
                : h('ul', { className: 'dwm-lint-list' },
                    snapshot.lint.issues.map((iss, idx) =>
                      h('li', { key: `${iss.kind}-${iss.target}-${idx}`, className: 'dwm-lint-row' },
                        h(StatusPill, {
                          tone: iss.severity === 'error' ? 'err' : iss.severity === 'warn' ? 'warn' : 'info',
                          dot: false,
                        }, iss.severity),
                        h('code', { className: 'dwm-mono-path' }, iss.target),
                        h('span', null, iss.message),
                      ),
                    ),
                  )
              : h('p', { className: 'dwm-muted-sm' }, tr('lintNotRun')),
          ),
        ),

        // Правая колонка настроек: дерево разделов пространства + интерактивная проверка текста на секреты
        h('div', { className: 'dwm-stack' },
          h(SpaceTreeCard, {
            snapshot,
            tr,
            lang,
            requestConfirm,
            toast,
            onTreeMutated: onReload,
          }),
          h('section', { className: 'dwm-card' },
            h('div', { className: 'dwm-card-head' },
              h('div', { className: 'dwm-min0' },
                h('label', { htmlFor: 'dwm-sandbox-text', className: 'dwm-h2' }, tr('sandboxTitle')),
                h('p', { className: 'dwm-muted-sm' }, tr('sandboxHint')),
              ),
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-secondary dwm-btn-sm',
                disabled: busy === 'scan' || !sandboxText.trim(),
                onClick: handleScanSandbox,
              }, tr('scanNowBtn')),
            ),
            h('textarea', {
              id: 'dwm-sandbox-text',
              className: 'dwm-textarea dwm-mono',
              rows: 3,
              placeholder: tr('sandboxPlaceholder'),
              value: sandboxText,
              onChange: (e) => setSandboxText(e.target.value),
            }),
            sandboxResult &&
              (sandboxResult.clean
                ? h('div', { className: 'dwm-inline-ok', role: 'status' }, h(Icon, { name: 'check', size: 15 }), tr('secretsClean'))
                : h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' },
                    h('strong', null, `${tr('secretsFoundTitle')} (${sandboxResult.count})`),
                    h('ul', { className: 'dwm-finding-list' },
                      sandboxResult.findings.map((f, idx) =>
                        h('li', { key: `${f.ruleId}-${f.line}-${idx}` },
                          h('code', null, f.masked),
                          ` · ${f.ruleId} (${lang === 'en' ? 'line' : 'стр.'}\u00A0${f.line})`,
                        ),
                      ),
                    ),
                  )),
          ),
        ),
        ),

        // 3. Свёрнутые расширенные настройки (стенд, имя MCP, Git-зеркало, поштучные правила сканера)
        h('details', { className: 'dwm-advanced' },
          h('summary', { className: 'dwm-advanced-summary' }, tr('advancedSettingsSummary')),
          h('div', { className: 'dwm-advanced-body dwm-stack' },
            h('section', { className: 'dwm-card' },
              h('div', { className: 'dwm-card-head' },
                h('h2', { className: 'dwm-h2' }, tr('modeSectionTitle')),
                h(StatusPill, { tone: snapshot.mcp?.ready ? 'ok' : 'warn' }, McpStatusMeta(snapshot.mcp, tr, lang).label),
              ),
          h('div', { className: 'dwm-mode-grid', role: 'radiogroup', 'aria-label': tr('modeSectionTitle') },
            [
              ['mcp-only', tr('modeMcp'), tr('modeMcpDesc')],
              ['mcp-git-mirror', tr('modeMirror'), tr('modeMirrorDesc')],
            ].map(([value, title, desc]) =>
              h('button', {
                key: value,
                type: 'button',
                role: 'radio',
                'aria-checked': draft.mode === value,
                className: 'dwm-mode-card',
                'data-active': draft.mode === value ? 'true' : 'false',
                onClick: () => setDraft((prev) => ({
                  ...prev,
                  mode: value,
                  mirror: { ...prev.mirror, enabled: value === 'mcp-git-mirror' },
                })),
              },
                h('div', { className: 'dwm-mode-top' },
                  h('strong', null, title),
                  draft.mode === value && h(Icon, { name: 'check', size: 15 }),
                ),
                h('p', { className: 'dwm-muted-sm' }, desc),
              ),
            ),
          ),

          h('div', { className: 'dwm-form-grid' },
            h('div', { className: 'dwm-field' },
              h('label', { htmlFor: 'dwm-target' }, tr('targetPresetLabel')),
              h('select', {
                id: 'dwm-target',
                className: 'dwm-select',
                value: draft.connection.activeTarget,
                onChange: (e) => {
                  const v = e.target.value;
                  updateNested('connection', { activeTarget: v });
                },
              },
                h('option', { value: 'production' }, tr('targetProd')),
                h('option', { value: 'stage' }, tr('targetStage')),
                h('option', { value: 'custom' }, tr('targetCustom')),
              ),
            ),
          ),

          h('div', { className: 'dwm-form-grid' },
            h('div', { className: 'dwm-field' },
              h('label', { htmlFor: 'dwm-mcp-name' }, tr('mcpNameLabel')),
              h('div', { className: 'dwm-input-row' },
                h('input', {
                  id: 'dwm-mcp-name',
                  type: 'text',
                  className: 'dwm-input dwm-mono',
                  spellCheck: false,
                  value: draft.connection.mcpServerName,
                  onChange: (e) => updateNested('connection', { mcpServerName: e.target.value }),
                }),
                h('button', {
                  type: 'button',
                  className: 'dwm-btn dwm-btn-secondary',
                  disabled: busy === 'probe',
                  onClick: handleProbeMcp,
                }, busy === 'probe' ? tr('checkingConnection') : tr('checkConnection')),
              ),
            ),
            h('div', { className: 'dwm-field' },
              h('label', { htmlFor: 'dwm-space-id' }, tr('spaceIdLabel')),
              h('input', {
                id: 'dwm-space-id',
                type: 'text',
                className: 'dwm-input dwm-mono',
                spellCheck: false,
                value: draft.connection.spaceId,
                onChange: (e) => updateNested('connection', { spaceId: e.target.value }),
              }),
            ),
          ),

          // Обнаруженные MCP-серверы DSH
          h('div', { className: 'dwm-detected-row' },
            h('span', { className: 'dwm-muted-sm' }, tr('detectedMcpLabel')),
            snapshot.mcp?.servers?.length
              ? h('div', { className: 'dwm-chip-row' },
                  snapshot.mcp.servers.map((srv) =>
                    h('button', {
                      key: srv.name,
                      type: 'button',
                      className: 'dwm-chip',
                      'aria-pressed': draft.connection.mcpServerName === srv.name,
                      onClick: () => updateNested('connection', { mcpServerName: srv.name }),
                    }, `${srv.name} (${srv.state})`),
                  ),
                )
              : h('span', { className: 'dwm-muted-sm' }, tr('noMcpDetected')),
          ),

          probeResult &&
            h('div', { className: 'dwm-alert', 'data-tone': probeResult.ok ? 'ok' : 'warn', role: 'status' },
              probeResult.ok
                ? `${lang === 'en' ? 'MCP probe succeeded' : 'Проверка MCP успешна'} · ${plural(lang, probeResult.toolNames?.length || 0, ['инструмент', 'инструмента', 'инструментов'], ['tool', 'tools'])} (${probeResult.durationMs || 0}\u00A0мс)`
                : (probeResult.message || 'MCP probe failed'),
            ),
            ),

        // Локальное Git-зеркало (Этап 2)
        h('section', { className: 'dwm-card' },
          h('div', { className: 'dwm-card-head' },
            h('h2', { className: 'dwm-h2' }, tr('mirrorSectionTitle')),
            h(StatusPill, {
              tone: snapshot.mirror?.available ? 'ok' : draft.mode === 'mcp-git-mirror' ? 'warn' : 'idle',
            }, snapshot.mirror?.available ? `${snapshot.mirror.branch} · ${snapshot.mirror.markdownCount}\u00A0.md` : tr('readyOptional')),
          ),
          draft.mode === 'mcp-only'
            ? h('p', { className: 'dwm-muted-p' }, tr('mirrorStage1Hint'))
            : h('div', { className: 'dwm-stack-sm' },
                h('div', { className: 'dwm-form-grid' },
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-mirror-path' }, tr('mirrorRepoPathLabel')),
                    h('input', {
                      id: 'dwm-mirror-path',
                      type: 'text',
                      className: 'dwm-input dwm-mono',
                      spellCheck: false,
                      placeholder: 'D:\\work\\memory-mirror',
                      value: draft.mirror.repoPath,
                      onChange: (e) => updateNested('mirror', { repoPath: e.target.value }),
                    }),
                  ),
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-mirror-branch' }, tr('mirrorBranchLabel')),
                    h('input', {
                      id: 'dwm-mirror-branch',
                      type: 'text',
                      className: 'dwm-input dwm-mono',
                      spellCheck: false,
                      value: draft.mirror.branch,
                      onChange: (e) => updateNested('mirror', { branch: e.target.value }),
                    }),
                  ),
                ),
                h('label', { className: 'dwm-checkbox-row' },
                  h('input', {
                    type: 'checkbox',
                    checked: draft.mirror.autoPullOnSession,
                    onChange: (e) => updateNested('mirror', { autoPullOnSession: e.target.checked }),
                  }),
                  h('span', null, tr('mirrorAutoPullLabel')),
                ),
                snapshot.mirror?.available &&
                  h('div', { className: 'dwm-kv-strip dwm-tabular' },
                    h('span', null, `HEAD: ${snapshot.mirror.branch}`),
                    h('span', null, `↑${snapshot.mirror.ahead} ↓${snapshot.mirror.behind}`),
                    h('span', null, `${lang === 'en' ? 'Dirty' : 'Правки'}: ${snapshot.mirror.dirtyCount}`),
                    h('span', null, `Markdown: ${snapshot.mirror.markdownCount}`),
                    snapshot.mirror.lastCommit && h('span', { className: 'dwm-truncate' }, `${snapshot.mirror.lastCommit.hash} · ${snapshot.mirror.lastCommit.subject}`),
                  ),
                mirrorMsg && h('p', { className: 'dwm-muted-sm', role: 'status' }, mirrorMsg),
                h('div', { className: 'dwm-action-group' },
                  h('button', {
                    type: 'button',
                    className: 'dwm-btn dwm-btn-secondary',
                    disabled: busy === 'inspectMirror' || !draft.mirror.repoPath.trim(),
                    onClick: handleInspectMirror,
                  }, h(Icon, { name: 'git', size: 15 }), tr('mirrorInspectBtn')),
                  h('button', {
                    type: 'button',
                    className: 'dwm-btn dwm-btn-secondary',
                    disabled: busy === 'pullMirror' || !snapshot.mirror?.available || snapshot.mirror?.dirtyCount > 0 || isDirty,
                    onClick: handlePullMirror,
                  }, tr('mirrorPullBtn')),
                ),
              ),
        ),

        // Поштучные правила сканера секретов
        h('section', { className: 'dwm-card' },
          h('div', { className: 'dwm-card-head' },
            h('h2', { className: 'dwm-h2' }, tr('securitySectionTitle')),
          ),
          h('div', { className: 'dwm-rules-grid' },
            (snapshot.secretRules || []).map((rule) =>
              h('label', { key: rule.id, className: 'dwm-checkbox-row dwm-rule-cell' },
                h('input', {
                  type: 'checkbox',
                  checked: draft.security.rules?.[rule.id] !== false,
                  onChange: (e) =>
                    setDraft((prev) => ({
                      ...prev,
                      security: {
                        ...prev.security,
                        rules: { ...prev.security.rules, [rule.id]: e.target.checked },
                      },
                    })),
                }),
                h('span', null, lang === 'en' ? rule.labelEn : rule.labelRu),
              ),
            ),
          ),
          ),
        ),
        ),

        // Нижняя панель сохранения настроек
        h('div', { className: 'dwm-sticky-bar', 'data-dirty': isDirty ? 'true' : 'false' },
          h('span', { className: 'dwm-muted-sm dwm-mono-path', title: snapshot.dataDir },
            isDirty ? tr('unsavedChanges') : `${tr('dataDirLabel')}: ${snapshot.dataDir}`,
          ),
          h('div', { className: 'dwm-action-group' },
            h('button', {
              type: 'button',
              className: 'dwm-btn dwm-btn-secondary',
              disabled: !isDirty || Boolean(busy),
              onClick: () => {
                setDraft(structuredClone(cfg));
                setErrorMsg('');
              },
            }, tr('discardChanges')),
            h('button', {
              type: 'submit',
              className: 'dwm-btn dwm-btn-primary',
              disabled: !isDirty || Boolean(busy),
            }, busy === 'save' ? tr('saving') : tr('saveSettings')),
          ),
        ),
      );
    }

    /* ---------------- Главная рабочая панель (слот main) ---------------- */
    function DocWikiMemoryPanel({ localeSvc }) {
      const [lang, setLang] = useState(() => detectLang(localeSvc));
      const [snapshot, setSnapshot] = useState(null);
      const [loading, setLoading] = useState(true);
      const [refreshing, setRefreshing] = useState(false);
      const [loadError, setLoadError] = useState('');
      const [tab, setTab] = useState(() => getHashTab());
      const [openNewSeq, setOpenNewSeq] = useState(0);
      const [seedDraft, setSeedDraft] = useState(null);
      const searchDraft = useRef(null);
      const [statsLoading, setStatsLoading] = useState(false);
      const [busyAction, setBusyAction] = useState('');
      const [toastMsg, setToastMsg] = useState(null);
      const [confirmState, setConfirmState] = useState(null);
      const dirtyRef = useRef(false);
      const [hasDirty, setHasDirty] = useState(false);
      const toastTimerRef = useRef(null);
      const statsAbortRef = useRef(null);

      useEffect(() => {
        if (!localeSvc || typeof localeSvc.subscribe !== 'function') return undefined;
        return localeSvc.subscribe(() => setLang(detectLang(localeSvc)));
      }, [localeSvc]);

      const tr = useCallback(
        (key) => {
          const entry = STRINGS[key];
          if (!entry) return key;
          return lang === 'en' ? entry[1] : entry[0];
        },
        [lang],
      );

      const toast = useCallback((tone, text) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToastMsg({ tone, text });
        toastTimerRef.current = setTimeout(() => setToastMsg(null), 4200);
      }, []);

      useEffect(() => () => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      }, []);

      const setDirty = useCallback((flag) => {
        dirtyRef.current = Boolean(flag);
        setHasDirty(Boolean(flag));
      }, []);

      const loadSnapshot = useCallback(async (isBg = false, signal) => {
        if (isBg) setRefreshing(true);
        else setLoading(true);
        setLoadError('');
        try {
          const data = await apiCall(null, signal);
          if (!signal?.aborted) setSnapshot(data);
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) return;
          setLoadError(err?.message || 'Network error');
        } finally {
          if (!signal?.aborted) {
            setLoading(false);
            setRefreshing(false);
          }
        }
      }, []);

      useEffect(() => {
        const controller = new AbortController();
        loadSnapshot(false, controller.signal);
        return () => controller.abort();
      }, [loadSnapshot]);

      const loadKnowledgeStats = useCallback(async (forceRefresh = false) => {
        statsAbortRef.current?.abort();
        const controller = new AbortController();
        statsAbortRef.current = controller;
        setStatsLoading(true);
        try {
          const res = await apiCall({ action: 'getKnowledgeStats', refresh: Boolean(forceRefresh) }, controller.signal);
          if (!controller.signal.aborted && res?.knowledgeStats) {
            setSnapshot((prev) => prev?.config.connection.spaceId === res.knowledgeStats.spaceId ? { ...prev, knowledgeStats: res.knowledgeStats } : prev);
          }
        } catch (err) {
          if (!controller.signal.aborted) toast('err', err.message);
        } finally {
          if (!controller.signal.aborted) setStatsLoading(false);
        }
      }, [toast]);

      useEffect(() => () => statsAbortRef.current?.abort(), []);

      // Пока идёт OAuth-авторизация общего MCP-сервера — автоматически обновляем статус.
      const oauthInFlight = Boolean(
        snapshot?.mcp?.selected?.authPhase &&
        ['starting', 'waiting-browser', 'exchanging', 'committing'].includes(snapshot.mcp.selected.authPhase),
      );
      const popup = useRef(null);
      const pendingLogin = useRef(null);
      const closePopup = () => { popup.current?.close(); popup.current = null; };
      useEffect(() => () => { pendingLogin.current?.abort(); closePopup(); }, []);
      useEffect(() => {
        const url = snapshot?.mcp?.selected?.authorizationUrl;
        if (!oauthInFlight) { closePopup(); return; }
        if (url && popup.current) {
          try {
            if (remoteCallback(url) || !/^https:\/\//i.test(url)) { closePopup(); return; }
            popup.current.location.replace(url);
            popup.current = null;
          } catch { closePopup(); }
        }
      }, [oauthInFlight, snapshot?.mcp?.selected?.authorizationUrl]);

      useEffect(() => {
        if (!oauthInFlight) return undefined;
        const id = setInterval(() => { loadSnapshot(true); }, 1500);
        return () => clearInterval(id);
      }, [oauthInFlight, loadSnapshot]);

      const handleHeaderOAuth = useCallback(async () => {
        if (!snapshot || pendingLogin.current || oauthInFlight) return;
        const c = snapshot.config.connection;
        if (!snapshot.mcp?.selected && !(c.activeTarget === 'stage' ? c.stageUrl : c.serverUrl)) {
          switchTab('settings');
          toast('info', tr('enterEndpoint'));
          return;
        }
        const controller = new AbortController();
        pendingLogin.current = controller;
        try {
          popup.current = window.open('about:blank', '_blank');
          if (popup.current) {
            popup.current.opener = null;
            popup.current.document.title = tr('oauthStarting');
            popup.current.document.body.textContent = tr('oauthStarting');
          }
        } catch { closePopup(); }
        setBusyAction('oauth');
        try {
          const res = await apiCall({ action: 'startMcpOAuth', serverName: snapshot.config.connection.mcpServerName }, controller.signal);
          if (!res.mcp?.selected?.authPhase || ['failed', 'cancelled', 'authorized'].includes(res.mcp.selected.authPhase)) closePopup();
          if (res.mcp) setSnapshot((prev) => (prev ? { ...prev, mcp: res.mcp } : prev));
          toast('info', tr('oauthStartedNotice'));
        } catch (err) {
          closePopup();
          if (!controller.signal.aborted) toast('err', err.message);
        } finally {
          pendingLogin.current = null;
          setBusyAction('');
        }
      }, [snapshot, tr, toast, oauthInFlight, tab]);

      const switchTab = useCallback(
        (nextTab) => {
          if (nextTab === tab) return;
          if (tab === 'overview') {
            statsAbortRef.current?.abort();
            setStatsLoading(false);
          }
          if (!dirtyRef.current) {
            setTab(nextTab);
            setHashTab(nextTab);
            return;
          }
          setConfirmState({
            title: tr('discardDialogTitle'),
            body: tr('discardDialogBody'),
            confirmLabel: tr('discardAndLeave'),
            cancelLabel: tr('keepEditing'),
            tone: 'danger',
            onConfirm: () => {
              setDirty(false);
              setConfirmState(null);
              setTab(nextTab);
              setHashTab(nextTab);
            },
          });
        },
        [tab, tr, setDirty],
      );

      const handleRunLint = useCallback(async () => {
        setBusyAction('lint');
        try {
          const res = await apiCall({ action: 'runLint' });
          setSnapshot((prev) => (prev ? { ...prev, lint: res.lint } : prev));
          const total = res.lint?.summary?.total || 0;
          toast(total === 0 ? 'ok' : 'warn', total === 0 ? tr('lintClean') : plural(lang, total, ['замечание', 'замечания', 'замечаний'], ['issue', 'issues']));
        } catch (err) {
          toast('err', err.message);
        } finally {
          setBusyAction('');
        }
      }, [lang, tr, toast]);

      const handleQuickProbe = useCallback(async () => {
        if (!snapshot) return;
        setBusyAction('probe');
        try {
          const res = await apiCall({ action: 'probeMcp', serverName: snapshot.config.connection.mcpServerName });
          if (res.mcp) setSnapshot((prev) => (prev ? { ...prev, mcp: res.mcp } : prev));
          toast(res.ok ? 'ok' : 'warn', res.ok
            ? `${tr('mcpConnected')} · ${plural(lang, res.toolNames?.length || 0, ['инструмент', 'инструмента', 'инструментов'], ['tool', 'tools'])}`
            : (res.message || tr('mcpDisconnected')));
        } catch (err) {
          toast('err', err.message);
        } finally {
          setBusyAction('');
        }
      }, [snapshot, lang, tr, toast]);

      const requestConfirm = useCallback((cfg) => {
        setConfirmState({
          ...cfg,
          onConfirm: async () => {
            await cfg.onConfirm?.();
            setConfirmState(null);
          },
        });
      }, []);

      const handleTabKeyDown = useCallback(
        (e) => {
          const idx = TABS.indexOf(tab);
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            switchTab(TABS[(idx + 1) % TABS.length]);
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            switchTab(TABS[(idx - 1 + TABS.length) % TABS.length]);
          } else if (e.key === 'Home') {
            e.preventDefault();
            switchTab(TABS[0]);
          } else if (e.key === 'End') {
            e.preventDefault();
            switchTab(TABS[TABS.length - 1]);
          }
        },
        [tab, switchTab],
      );

      // Состояние #1: первичная загрузка (скелетон без скачка макета)
      if (loading && !snapshot) {
        return h('div', { className: 'dwm-root' },
          h('div', { className: 'dwm-shell', 'aria-busy': 'true' },
            h('div', { className: 'dwm-skel-head' }),
            h('div', { className: 'dwm-skel-ribbon' }),
            h('div', { className: 'dwm-skel-grid' },
              h('div', { className: 'dwm-skel-card' }),
              h('div', { className: 'dwm-skel-card' }),
            ),
            h('p', { className: 'dwm-sr-only', role: 'status' }, tr('loadingState')),
          ),
        );
      }

      // Состояние #4: критическая ошибка загрузки
      if (!snapshot && loadError) {
        return h('div', { className: 'dwm-root' },
          h('div', { className: 'dwm-shell' },
            h('section', { className: 'dwm-empty-box', role: 'alert' },
              h(Icon, { name: 'alert', size: 22 }),
              h('h1', { className: 'dwm-h1' }, tr('loadErrorTitle')),
              h('p', { className: 'dwm-muted-p dwm-measure' }, loadError),
              h('button', { type: 'button', className: 'dwm-btn dwm-btn-primary', onClick: () => loadSnapshot(false) }, tr('retry')),
            ),
          ),
        );
      }

      const mcpMeta = McpStatusMeta(snapshot.mcp, tr, lang);
      const pendingDrafts = (snapshot.drafts || []).filter((d) => d.status === 'review' || d.status === 'validated' || d.status === 'sent').length;
      const publishedDrafts = (snapshot.drafts || []).filter((d) => d.status === 'published').length;
      const boundCount = (snapshot.workspaces || []).filter((w) => w.binding?.memoryPath && w.binding.enabled).length;
      const totalWs = (snapshot.workspaces || []).length;
      const layer0BytesTotal = (snapshot.layer0?.user?.bytes || 0) + (snapshot.layer0?.memory?.bytes || 0);
      const layer0MaxTotal = (snapshot.layer0?.user?.maxBytes || 4000) + (snapshot.layer0?.memory?.maxBytes || 4000);
      const kStats = snapshot.knowledgeStats;

      const tabItems = [
        { id: 'overview', label: tr('tabOverview') },
        { id: 'search', label: tr('tabSearch') },
        { id: 'drafts', label: tr('tabDrafts'), count: pendingDrafts },
        { id: 'personal', label: tr('tabPersonal'), dirty: tab === 'personal' && hasDirty },
        { id: 'projects', label: tr('tabProjects'), count: boundCount },
        { id: 'settings', label: tr('tabSettings'), dirty: tab === 'settings' && hasDirty },
      ];

      return h(LoginContext.Provider, { value: { start: handleHeaderOAuth, busy: busyAction === 'oauth' } },
        h('div', { className: 'dwm-root' },
        h('div', { className: 'dwm-drag-band', 'data-window-drag': 'true', 'aria-hidden': 'true' }),
        h('div', { className: 'dwm-shell' },
          // Шапка панели
          h('header', { className: 'dwm-header' },
            h('div', { className: 'dwm-header-left' },
              h('div', { className: 'dwm-eyebrow' }, tr('eyebrow')),
              h('div', { className: 'dwm-title-row' },
                h('h1', { className: 'dwm-h1' }, tr('brand')),
                h(StatusPill, { tone: mcpMeta.tone }, mcpMeta.label),
                h(StatusPill, { tone: 'idle', dot: false },
                  snapshot.config.mode === 'mcp-git-mirror' ? tr('modeMirror') : tr('modeMcp'),
                ),
              ),
              h('p', { className: 'dwm-subtitle' }, tr('subtitle')),
            ),
            h('div', { className: 'dwm-header-actions' },
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-secondary',
                disabled: refreshing,
                onClick: () => loadSnapshot(true),
                'aria-label': tr('refresh'),
              }, h(Icon, { name: 'refresh', size: 15 }), h('span', { className: 'dwm-btn-label' }, refreshing ? tr('refreshing') : tr('refresh'))),
              h('button', {
                type: 'button',
                className: 'dwm-btn dwm-btn-primary',
                disabled: busyAction === 'probe' || busyAction === 'oauth' || oauthInFlight,
                onClick: snapshot.mcp?.ready ? handleQuickProbe : handleHeaderOAuth,
              },
                h(Icon, { name: 'plug', size: 15 }),
                snapshot.mcp?.ready
                  ? (busyAction === 'probe' ? tr('checkingConnection') : tr('checkConnection'))
                  : tr(busyAction === 'oauth' ? 'oauthStarting' : oauthInFlight ? 'mcpWaitingAuth' : snapshot.mcp?.selected ? 'oauthLogin' : 'oauthCreate'),
              ),
            ),
          ),

          // Единая компактная KPI-лента (4 ячейки с разделителями)
          h('div', { className: 'dwm-ribbon' },
            h('button', { type: 'button', className: 'dwm-kpi', onClick: () => switchTab('search') },
              h('span', { className: 'dwm-kpi-label' }, tr('kpiKnowledge')),
              h('strong', { className: 'dwm-kpi-val dwm-tabular' },
                kStats
                  ? plural(lang, kStats.totalPages, ['страница', 'страницы', 'страниц'], ['page', 'pages'])
                  : (snapshot.config.connection.spaceTitle || shortId(snapshot.config.connection.spaceId) || tr('spaceUnselected')),
              ),
              h('span', { className: 'dwm-kpi-sub' },
                kStats
                  ? `${snapshot.config.connection.spaceTitle || shortId(snapshot.config.connection.spaceId)} · ${plural(lang, kStats.totalFolders, ['раздел', 'раздела', 'разделов'], ['folder', 'folders'])}`
                  : `${snapshot.config.connection.mcpServerName} · ${mcpMeta.label}`,
              ),
            ),
            h('button', { type: 'button', className: 'dwm-kpi', onClick: () => switchTab('projects') },
              h('span', { className: 'dwm-kpi-label' }, tr('kpiCoverage')),
              h('strong', { className: 'dwm-kpi-val dwm-tabular' },
                kStats && kStats.boundProjectsTotal > 0
                  ? `${kStats.coveredProjectsCount}/${kStats.boundProjectsTotal}`
                  : `${boundCount}/${totalWs}`,
              ),
              h('span', { className: 'dwm-kpi-sub' },
                kStats && kStats.boundProjectsTotal > 0
                  ? `${Math.round((kStats.coveredProjectsCount / kStats.boundProjectsTotal) * 100)}% ${lang === 'en' ? 'projects with pages' : 'проектов со страницами'}`
                  : plural(lang, totalWs, ['область DSH', 'области DSH', 'областей DSH'], ['workspace', 'workspaces']),
              ),
            ),
            h('button', { type: 'button', className: 'dwm-kpi', onClick: () => switchTab('personal') },
              h('span', { className: 'dwm-kpi-label' }, tr('kpiPersonal')),
              h('strong', { className: 'dwm-kpi-val dwm-tabular' }, formatBytes(layer0BytesTotal, lang)),
              h('span', { className: 'dwm-kpi-sub' },
                snapshot.config.layer0.injectIntoPrompt
                  ? `${lang === 'en' ? 'of' : 'из'} ${formatBytes(layer0MaxTotal, lang)} · ${lang === 'en' ? 'in prompt' : 'в промпте'}`
                  : (lang === 'en' ? 'on demand · 0 B in prompt' : 'по запросу · 0 Б в промпте'),
              ),
            ),
            h('button', { type: 'button', className: 'dwm-kpi', onClick: () => switchTab('drafts') },
              h('span', { className: 'dwm-kpi-label' }, tr('kpiDrafts')),
              h('strong', { className: 'dwm-kpi-val dwm-tabular' }, String(pendingDrafts)),
              h('span', { className: 'dwm-kpi-sub' }, pendingDrafts > 0
                ? plural(lang, pendingDrafts, ['в работе', 'в работе', 'в работе'], ['active', 'active'])
                : (publishedDrafts > 0
                    ? `${tr('noDraftsShort')} · ${plural(lang, publishedDrafts, ['в журнале', 'в журнале', 'в журнале'], ['in log', 'in log'])}`
                    : tr('noDraftsShort'))),
            ),
          ),

          // Вкладки навигации
          h('div', {
            className: 'dwm-tabs',
            role: 'tablist',
            'aria-label': tr('navTabsLabel'),
            onKeyDown: handleTabKeyDown,
          },
            tabItems.map((item) =>
              h('button', {
                key: item.id,
                id: `dwm-tab-${item.id}`,
                type: 'button',
                role: 'tab',
                'aria-selected': tab === item.id,
                'aria-controls': `dwm-panel-${item.id}`,
                tabIndex: tab === item.id ? 0 : -1,
                className: 'dwm-tab',
                onClick: () => switchTab(item.id),
              },
                h('span', null, item.label),
                item.count > 0 && h('span', { className: 'dwm-tab-count dwm-tabular' }, String(item.count)),
                item.dirty && h('span', { className: 'dwm-tab-dirty', 'aria-label': tr('unsavedChanges') }),
              ),
            ),
          ),

          // Содержимое активной вкладки
          h('main', {
            id: `dwm-panel-${tab}`,
            role: 'tabpanel',
            'aria-labelledby': `dwm-tab-${tab}`,
            className: 'dwm-panel-body',
          },
            tab === 'overview' &&
              h(OverviewTab, {
                snapshot,
                statsLoading,
                onRefreshStats: loadKnowledgeStats,
                onQuickSearch: (q) => {
                  searchDraft.current = { spaceId: snapshot.config.connection.spaceId, query: q, mode: 'indexed', run: true };
                  switchTab('search');
                },
                tr,
                lang,
                onSelectTab: switchTab,
                onCreateDraft: () => {
                  setOpenNewSeq((n) => n + 1);
                  switchTab('drafts');
                },
                onRunLint: handleRunLint,
                busyAction,
                onMutation: setSnapshot,
                requestConfirm,
                toast,
              }),
            tab === 'search' &&
              h(SearchTab, {
                key: snapshot.config.connection.spaceId,
                snapshot,
                tr,
                lang,
                onSelectTab: switchTab,
                searchDraft,
                onCreateDraftFromPage: (pageData) => {
                  setSeedDraft({
                    seq: Date.now(),
                    title: pageData.name || '',
                    targetPath: `pages/${pageData.pageId || 'edit'}`,
                    summary: lang === 'en' ? `Edit of DocWiki page ${pageData.name}` : `Правка страницы DocWiki «${pageData.name}»`,
                    content: pageData.text || '',
                    pageId: pageData.pageId || '',
                  });
                  switchTab('drafts');
                },
              }),
            tab === 'drafts' &&
              h(DraftsTab, {
                snapshot,
                tr,
                lang,
                onMutation: setSnapshot,
                setDirty,
                requestConfirm,
                toast,
                openNewSeq,
                seedDraft,
              }),
            tab === 'personal' &&
              h(PersonalTab, {
                snapshot,
                tr,
                lang,
                onMutation: setSnapshot,
                setDirty,
                onReload: () => loadSnapshot(true),
                toast,
              }),
            tab === 'projects' &&
              h(ProjectsTab, {
                snapshot,
                tr,
                lang,
                onMutation: setSnapshot,
                setDirty,
                requestConfirm,
                toast,
              }),
            tab === 'settings' &&
              h(SettingsTab, {
                snapshot,
                tr,
                lang,
                onMutation: setSnapshot,
                setDirty,
                onReload: () => loadSnapshot(true),
                onRunLint: handleRunLint,
                busyAction,
                toast,
                requestConfirm,
              }),
          ),
        ),

        tab !== 'settings' && tab !== 'overview' && oauthInFlight && remoteCallback(snapshot.mcp.selected.authorizationUrl) &&
          h('div', { className: 'dwm-toast', 'data-tone': 'warn', role: 'alert' }, tr('oauthRemote')),
        // Уведомление-тост (role="status")
        toastMsg &&
          h('div', { className: 'dwm-toast', 'data-tone': toastMsg.tone, role: 'status', 'aria-live': 'polite' }, toastMsg.text),

        // Диалог подтверждения
        h(ConfirmDialog, {
          open: Boolean(confirmState),
          title: confirmState?.title || '',
          body: confirmState?.body || '',
          detail: confirmState?.detail || '',
          confirmLabel: confirmState?.confirmLabel || tr('close'),
          cancelLabel: confirmState?.cancelLabel || tr('cancel'),
          tone: confirmState?.tone || 'default',
          onConfirm: () => confirmState?.onConfirm?.(),
          onCancel: () => setConfirmState(null),
        }),
      ));
    }

    /* ---------------- Карточка в «Плагины» (plugins.bundle.config) и «Настройки» (settings.section) ---------------- */
    function CompactStatusCard({ localeSvc, openPanel, close, isSummaryOnly = false }) {
      const [lang, setLang] = useState(() => detectLang(localeSvc));
      const [data, setData] = useState(null);
      const [err, setErr] = useState('');

      useEffect(() => {
        if (!localeSvc || typeof localeSvc.subscribe !== 'function') return undefined;
        return localeSvc.subscribe(() => setLang(detectLang(localeSvc)));
      }, [localeSvc]);

      const tr = useCallback(
        (key) => (STRINGS[key] ? (lang === 'en' ? STRINGS[key][1] : STRINGS[key][0]) : key),
        [lang],
      );

      useEffect(() => {
        if (isSummaryOnly) return undefined;
        const controller = new AbortController();
        apiCall(null, controller.signal)
          .then((res) => { if (!controller.signal.aborted) setData(res); })
          .catch((e) => { if (!controller.signal.aborted && e?.name !== 'AbortError') setErr(e.message); });
        return () => controller.abort();
      }, [isSummaryOnly]);

      if (isSummaryOnly) return tr('pluginSummary');

      const mcpMeta = data ? McpStatusMeta(data.mcp, tr, lang) : null;

      return h('div', { className: 'dwm-compact-card' },
        h('div', { className: 'dwm-card-head' },
          h('div', { className: 'dwm-min0' },
            h('h3', { className: 'dwm-h2' }, tr('settingsQuickTitle')),
            h('p', { className: 'dwm-muted-sm' }, tr('settingsQuickDesc')),
          ),
          mcpMeta && h(StatusPill, { tone: mcpMeta.tone }, mcpMeta.label),
        ),
        err && h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, err),
        data &&
          h('div', { className: 'dwm-kv-strip dwm-tabular' },
            h('span', null, `${tr('spaceLabel')}: ${data.config.connection.spaceTitle || shortId(data.config.connection.spaceId) || tr('spaceUnselected')}`),
            h('span', null, data.config.mode === 'mcp-git-mirror' ? tr('modeMirror') : tr('modeMcp')),
            h('span', null, plural(lang, data.drafts.length, ['черновик', 'черновика', 'черновиков'], ['draft', 'drafts'])),
            h('span', null, data.config.connection.blockAutoPublish ? tr('autoPublishBlocked') : tr('autoPublishAllowed')),
          ),
        openPanel &&
          h('div', { className: 'dwm-action-group' },
            h('button', {
              type: 'button',
              className: 'dwm-btn dwm-btn-primary',
              onClick: () => {
                if (typeof close === 'function') close();
                openPanel();
              },
            }, tr('openPanel'), h(Icon, { name: 'arrow', size: 15 })),
          ),
      );
    }

    function BundleConfigSlot({ view, localeSvc, openPanel }) {
      return h(CompactStatusCard, { localeSvc, openPanel, isSummaryOnly: view === 'summary' });
    }

    function SettingsSectionSlot({ close, localeSvc, openPanel }) {
      return h('div', { className: 'dwm-settings-wrap' },
        h(CompactStatusCard, { localeSvc, openPanel, close, isSummaryOnly: false }),
      );
    }

    /* ---------------- Стили (строго на токенах хоста DSH --dsw-alias-*) ---------------- */
    const CSS = `
      .dwm-root, .dwm-compact-card, .dwm-settings-wrap, .dwm-dialog {
        --dwm-bg: var(--dsw-alias-bg-base);
        --dwm-surface: var(--dsw-alias-bg-layer-1);
        --dwm-surface-2: var(--dsw-alias-bg-layer-2);
        --dwm-overlay: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2));
        --dwm-border: var(--dsw-alias-border-l1);
        --dwm-border-strong: var(--dsw-alias-border-l2);
        --dwm-ink: var(--dsw-alias-label-primary);
        --dwm-muted: color-mix(in srgb, var(--dsw-alias-label-secondary) 84%, var(--dwm-ink));
        --dwm-accent: var(--dsw-alias-state-business-primary, #4081CC);
        --dwm-accent-solid: color-mix(in srgb, var(--dwm-accent) 74%, #0a162b);
        --dwm-accent-soft: color-mix(in srgb, var(--dwm-accent) 13%, var(--dwm-surface));
        --dwm-accent-ink: color-mix(in srgb, var(--dwm-accent) 78%, var(--dwm-ink));
        --dwm-orchid: #9861C6;
        --dwm-ok: var(--dsw-alias-state-success-primary);
        --dwm-warn: var(--dsw-alias-state-warn-primary);
        --dwm-err: var(--dsw-alias-state-error-primary);
        --dwm-err-solid: color-mix(in srgb, var(--dwm-err) 78%, #220909);
        --dwm-idle: var(--dsw-alias-state-idle-primary);
        color: var(--dwm-ink);
        font: inherit;
        font-size: 14px;
        line-height: 1.5;
        box-sizing: border-box;
      }
      .dwm-root *, .dwm-compact-card *, .dwm-dialog * { box-sizing: border-box; }
      .dwm-root {
        position: relative;
        height: 100%;
        width: 100%;
        overflow: auto;
        overscroll-behavior: contain;
        background: var(--dwm-bg);
      }
      .dwm-drag-band { height: 14px; width: 100%; flex: none; }
      .dwm-shell {
        max-width: 1120px;
        margin: 0 auto;
        padding: 8px clamp(16px, 3vw, 32px) 48px;
        display: flex;
        flex-direction: column;
        gap: 20px;
      }
      .dwm-min0 { min-width: 0; }
      .dwm-truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dwm-tabular { font-variant-numeric: tabular-nums; }
      .dwm-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; }
      .dwm-mono-path {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        color: var(--dwm-muted);
        overflow-wrap: anywhere;
      }
      .dwm-measure { max-width: 64ch; }
      .dwm-sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }

      /* Шапка */
      .dwm-header {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
      }
      .dwm-header-left { min-width: 0; flex: 1 1 320px; display: flex; flex-direction: column; gap: 6px; }
      .dwm-eyebrow {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--dwm-accent-ink);
      }
      .dwm-title-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; }
      .dwm-h1 { margin: 0; font-size: clamp(20px, 2.2vw, 24px); font-weight: 650; letter-spacing: -0.025em; line-height: 1.2; text-wrap: balance; }
      .dwm-h2 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.3; }
      .dwm-h3 { margin: 0; font-size: 13.5px; font-weight: 600; line-height: 1.35; }
      .dwm-subtitle { margin: 0; color: var(--dwm-muted); font-size: 13.5px; max-width: 68ch; }
      .dwm-muted-p { margin: 0; color: var(--dwm-muted); font-size: 13px; line-height: 1.5; }
      .dwm-muted-sm { margin: 0; color: var(--dwm-muted); font-size: 12px; line-height: 1.4; }
      .dwm-header-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }

      /* Единая KPI-лента */
      .dwm-ribbon {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        border: 1px solid var(--dwm-border);
        border-radius: 12px;
        background: var(--dwm-surface);
        overflow: hidden;
      }
      .dwm-kpi {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 3px;
        padding: 13px 16px;
        border: 0;
        border-right: 1px solid var(--dwm-border);
        background: transparent;
        color: inherit;
        text-align: start;
        cursor: pointer;
        min-width: 0;
        transition: background-color 140ms ease;
      }
      .dwm-kpi:last-child { border-right: 0; }
      .dwm-kpi:hover { background: var(--dwm-surface-2); }
      .dwm-kpi:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: -2px; }
      .dwm-kpi-label { font-size: 11.5px; font-weight: 500; color: var(--dwm-muted); }
      .dwm-kpi-val { font-size: 18px; font-weight: 650; line-height: 1.25; color: var(--dwm-ink); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .dwm-kpi-sub { font-size: 12px; color: var(--dwm-muted); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

      /* Вкладки */
      .dwm-tabs {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        border-bottom: 1px solid var(--dwm-border);
      }
      .dwm-tab {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-height: 38px;
        padding: 8px 13px;
        border: 0;
        border-bottom: 2px solid transparent;
        margin-bottom: -1px;
        background: transparent;
        color: var(--dwm-muted);
        font: inherit;
        font-size: 13.5px;
        font-weight: 500;
        cursor: pointer;
        border-radius: 6px 6px 0 0;
        transition: color 140ms ease, background-color 140ms ease, border-color 140ms ease;
      }
      .dwm-tab:hover { color: var(--dwm-ink); background: color-mix(in srgb, var(--dwm-surface-2) 60%, transparent); }
      .dwm-tab[aria-selected="true"] { color: var(--dwm-ink); font-weight: 600; border-bottom-color: var(--dwm-accent); }
      .dwm-tab:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: -2px; }
      .dwm-tab-count {
        font-size: 11px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 999px;
        background: var(--dwm-accent-soft);
        color: var(--dwm-accent-ink);
      }
      .dwm-tab-dirty {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--dwm-warn);
        flex: none;
      }
      .dwm-panel-body { display: flex; flex-direction: column; gap: 18px; min-width: 0; }

      /* Карточки и сетки */
      .dwm-stack { display: flex; flex-direction: column; gap: 18px; min-width: 0; }
      .dwm-stack-sm { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
      .dwm-overview-grid { display: grid; grid-template-columns: minmax(0, 1.38fr) minmax(0, 0.92fr); gap: 18px; align-items: start; }
      .dwm-two-col { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
      .dwm-card, .dwm-compact-card {
        display: flex;
        flex-direction: column;
        gap: 14px;
        padding: 18px;
        border: 1px solid var(--dwm-border);
        border-radius: 12px;
        background: var(--dwm-surface);
        min-width: 0;
      }
      .dwm-card-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; }
      .dwm-subpanel {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 14px;
        border: 1px solid var(--dwm-border);
        border-radius: 10px;
        background: var(--dwm-bg);
      }

      /* Слои архитектуры */
      .dwm-layer-list { display: flex; flex-direction: column; }
      .dwm-layer-row {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 12px 0;
        border-bottom: 1px solid var(--dwm-border);
      }
      .dwm-layer-row:first-child { padding-top: 2px; }
      .dwm-layer-row:last-child { border-bottom: 0; padding-bottom: 0; }
      .dwm-layer-num {
        width: 28px;
        height: 28px;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 13px;
        font-weight: 700;
        flex: none;
        background: var(--dwm-accent-soft);
        color: var(--dwm-accent-ink);
      }
      .dwm-layer-num[data-accent="orchid"] {
        background: color-mix(in srgb, var(--dwm-orchid) 16%, var(--dwm-surface));
        color: color-mix(in srgb, var(--dwm-orchid) 82%, var(--dwm-ink));
      }
      .dwm-layer-num[data-accent="ok"] {
        background: color-mix(in srgb, var(--dwm-ok) 15%, var(--dwm-surface));
        color: var(--dwm-ok);
      }
      .dwm-layer-num[data-accent="warn"] {
        background: color-mix(in srgb, var(--dwm-warn) 16%, var(--dwm-surface));
        color: var(--dwm-warn);
      }
      .dwm-layer-body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
      .dwm-layer-top { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
      .dwm-layer-title { font-size: 13.5px; font-weight: 600; }
      .dwm-layer-metric { font-size: 12px; color: var(--dwm-muted); font-variant-numeric: tabular-nums; }
      .dwm-layer-desc { margin: 0; font-size: 12.5px; color: var(--dwm-muted); }

      /* Чек-лист готовности и политика */
      .dwm-checklist, .dwm-policy-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
      .dwm-check-item {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 8px 10px;
        border-radius: 8px;
        background: var(--dwm-bg);
        border: 1px solid var(--dwm-border);
      }
      .dwm-check-mark {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: none;
        font-weight: 700;
      }
      .dwm-check-mark[data-state="ok"] { background: color-mix(in srgb, var(--dwm-ok) 18%, transparent); color: var(--dwm-ok); }
      .dwm-check-mark[data-state="wait"] { background: color-mix(in srgb, var(--dwm-warn) 18%, transparent); color: var(--dwm-warn); }
      .dwm-check-mark[data-state="idle"] { background: var(--dwm-surface-2); color: var(--dwm-muted); }
      .dwm-check-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
      .dwm-check-label { font-size: 13px; font-weight: 500; overflow-wrap: anywhere; }
      .dwm-check-meta { font-size: 11.5px; color: var(--dwm-muted); overflow-wrap: anywhere; }
      .dwm-quick-grid { display: flex; flex-wrap: wrap; gap: 8px; }

      /* Статусные пилюли */
      .dwm-pill-group { display: flex; flex-wrap: wrap; gap: 6px; }
      .dwm-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 9px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 500;
        line-height: 1.35;
        border: 1px solid var(--dwm-border);
        background: var(--dwm-bg);
        color: var(--dwm-muted);
        max-width: 100%;
      }
      .dwm-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: currentColor; }
      .dwm-pill[data-tone="ok"] {
        color: var(--dwm-ok);
        border-color: color-mix(in srgb, var(--dwm-ok) 35%, transparent);
        background: color-mix(in srgb, var(--dwm-ok) 10%, var(--dwm-bg));
      }
      .dwm-pill[data-tone="warn"] {
        color: var(--dwm-warn);
        border-color: color-mix(in srgb, var(--dwm-warn) 38%, transparent);
        background: color-mix(in srgb, var(--dwm-warn) 10%, var(--dwm-bg));
      }
      .dwm-pill[data-tone="err"] {
        color: var(--dwm-err);
        border-color: color-mix(in srgb, var(--dwm-err) 38%, transparent);
        background: color-mix(in srgb, var(--dwm-err) 10%, var(--dwm-bg));
      }
      .dwm-pill[data-tone="info"] {
        color: var(--dwm-accent-ink);
        border-color: color-mix(in srgb, var(--dwm-accent) 38%, transparent);
        background: var(--dwm-accent-soft);
      }

      /* Кнопки */
      .dwm-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        min-height: 36px;
        padding: 6px 14px;
        border-radius: 9px;
        border: 1px solid var(--dwm-border-strong);
        background: var(--dwm-surface-2);
        color: var(--dwm-ink);
        font: inherit;
        font-size: 13px;
        font-weight: 500;
        line-height: 1.3;
        cursor: pointer;
        transition: background-color 140ms ease, border-color 140ms ease, opacity 140ms ease;
      }
      .dwm-btn svg { flex: none; }
      .dwm-btn:hover:not(:disabled) { background: var(--dwm-overlay); }
      .dwm-btn:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: 2px; }
      .dwm-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      .dwm-btn-sm { min-height: 30px; padding: 4px 10px; font-size: 12.5px; }
      .dwm-btn-primary {
        background: var(--dwm-accent-solid);
        border-color: transparent;
        color: #ffffff;
        font-weight: 600;
      }
      .dwm-btn-primary:hover:not(:disabled) {
        background: color-mix(in srgb, var(--dwm-accent-solid) 86%, var(--dwm-ink));
      }
      .dwm-btn-secondary { background: var(--dwm-bg); border-color: var(--dwm-border-strong); color: var(--dwm-ink); }
      .dwm-btn-ghost { background: transparent; border-color: transparent; color: var(--dwm-muted); }
      .dwm-btn-ghost:hover:not(:disabled) { background: var(--dwm-surface-2); color: var(--dwm-ink); }
      .dwm-btn-danger {
        background: var(--dwm-err-solid);
        border-color: transparent;
        color: #ffffff;
        font-weight: 600;
      }
      .dwm-btn-danger-ghost {
        background: transparent;
        border-color: color-mix(in srgb, var(--dwm-err) 35%, transparent);
        color: var(--dwm-err);
      }
      .dwm-btn-danger-ghost:hover:not(:disabled) {
        background: color-mix(in srgb, var(--dwm-err) 12%, transparent);
      }
      .dwm-link-btn {
        border: 0;
        background: transparent;
        color: var(--dwm-accent-ink);
        font: inherit;
        font-size: 12px;
        font-weight: 500;
        padding: 2px 4px;
        cursor: pointer;
        border-radius: 4px;
      }
      .dwm-link-btn:hover:not(:disabled) { text-decoration: underline; }
      .dwm-link-btn:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: 2px; }

      /* Поля ввода и формы */
      .dwm-form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
      .dwm-form-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
      .dwm-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
      .dwm-field > label, .dwm-label-static { font-size: 12.5px; font-weight: 500; color: var(--dwm-muted); }
      .dwm-field-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .dwm-input, .dwm-select, .dwm-textarea {
        width: 100%;
        min-height: 36px;
        padding: 7px 10px;
        border-radius: 8px;
        border: 1px solid var(--dwm-border-strong);
        background: var(--dwm-bg);
        color: var(--dwm-ink);
        font: inherit;
        font-size: 13.5px;
        line-height: 1.45;
      }
      .dwm-textarea { min-height: 92px; resize: vertical; }
      .dwm-input:focus-visible, .dwm-select:focus-visible, .dwm-textarea:focus-visible {
        outline: 2px solid var(--dwm-accent);
        outline-offset: 1px;
        border-color: var(--dwm-accent);
      }
      .dwm-input[aria-invalid="true"], .dwm-textarea[aria-invalid="true"] { border-color: var(--dwm-err); }
      .dwm-input-row { display: flex; gap: 8px; align-items: stretch; }
      .dwm-input-row .dwm-input { flex: 1 1 auto; min-width: 0; }
      .dwm-checkbox-row {
        display: inline-flex;
        align-items: center;
        gap: 9px;
        min-height: 34px;
        font-size: 13px;
        cursor: pointer;
        user-select: none;
      }
      .dwm-checkbox-row input[type="checkbox"] {
        width: 16px;
        height: 16px;
        margin: 0;
        flex: none;
        accent-color: var(--dwm-accent);
        cursor: pointer;
      }
      .dwm-check-stack { display: flex; flex-direction: column; gap: 4px; }
      .dwm-rules-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 4px 14px; }
      .dwm-rule-cell { font-size: 12.5px; }

      /* Мастер-деталь и тулбар */
      .dwm-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
      .dwm-search-wrap { position: relative; flex: 1 1 240px; min-width: 0; display: flex; align-items: center; }
      .dwm-search-wrap svg { position: absolute; left: 10px; color: var(--dwm-muted); pointer-events: none; }
      .dwm-search-input { padding-left: 32px; }
      .dwm-seg { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--dwm-border-strong); border-radius: 9px; overflow: hidden; background: var(--dwm-bg); }
      .dwm-seg-btn {
        min-height: 34px;
        padding: 5px 11px;
        border: 0;
        border-right: 1px solid var(--dwm-border);
        background: transparent;
        color: var(--dwm-muted);
        font: inherit;
        font-size: 12.5px;
        cursor: pointer;
      }
      .dwm-seg-btn:last-child { border-right: 0; }
      .dwm-seg-btn[aria-pressed="true"] { background: var(--dwm-accent-soft); color: var(--dwm-accent-ink); font-weight: 600; }
      .dwm-seg-btn:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: -2px; }

      .dwm-master-detail { display: grid; grid-template-columns: minmax(250px, 330px) minmax(0, 1fr); gap: 16px; align-items: start; }
      .dwm-list-pane {
        border: 1px solid var(--dwm-border);
        border-radius: 12px;
        background: var(--dwm-surface);
        padding: 8px;
        min-width: 0;
      }
      .dwm-list-items { display: flex; flex-direction: column; gap: 6px; }
      .dwm-list-items { max-height: 580px; overflow-y: auto; padding-right: 2px; }
      .dwm-list-item {
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 4px;
        padding: 10px 12px;
        border-radius: 9px;
        border: 1px solid transparent;
        background: transparent;
        color: inherit;
        text-align: start;
        cursor: pointer;
        min-width: 0;
        transition: background-color 120ms ease, border-color 120ms ease;
      }
      .dwm-list-item:hover { background: var(--dwm-surface-2); }
      .dwm-list-item[data-active="true"] {
        background: var(--dwm-accent-soft);
        border-color: color-mix(in srgb, var(--dwm-accent) 42%, transparent);
      }
      .dwm-list-item:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: -2px; }
      .dwm-list-item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
      .dwm-list-item-meta { display: flex; justify-content: space-between; gap: 8px; font-size: 11.5px; color: var(--dwm-muted); }

      /* Режим (карточки-радиокнопки) */
      .dwm-mode-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
      .dwm-mode-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 14px;
        border-radius: 10px;
        border: 1px solid var(--dwm-border-strong);
        background: var(--dwm-bg);
        color: inherit;
        text-align: start;
        cursor: pointer;
      }
      .dwm-mode-card[data-active="true"] {
        border-color: var(--dwm-accent);
        background: var(--dwm-accent-soft);
      }
      .dwm-mode-card:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: 2px; }
      .dwm-mode-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13.5px; }

      /* Чипсы, полоса бюджета, алерты, бары */
      .dwm-chip-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
      .dwm-chip {
        min-height: 28px;
        padding: 3px 10px;
        border-radius: 999px;
        border: 1px solid var(--dwm-border-strong);
        background: var(--dwm-bg);
        color: var(--dwm-muted);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .dwm-chip[aria-pressed="true"] {
        background: var(--dwm-accent-soft);
        border-color: color-mix(in srgb, var(--dwm-accent) 45%, transparent);
        color: var(--dwm-accent-ink);
        font-weight: 600;
      }
      .dwm-chip:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: 2px; }
      .dwm-detected-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .dwm-kv-strip {
        display: flex;
        flex-wrap: wrap;
        gap: 6px 16px;
        padding: 10px 12px;
        border-radius: 8px;
        background: var(--dwm-bg);
        border: 1px solid var(--dwm-border);
        font-size: 12.5px;
        color: var(--dwm-muted);
      }

      .dwm-budget { display: flex; flex-direction: column; gap: 5px; }
      .dwm-budget-head { display: flex; justify-content: space-between; font-size: 12px; }
      .dwm-budget-head [data-tone="err"] { color: var(--dwm-err); font-weight: 600; }
      .dwm-budget-head [data-tone="warn"] { color: var(--dwm-warn); font-weight: 600; }
      .dwm-bar { height: 6px; border-radius: 999px; background: var(--dwm-surface-2); overflow: hidden; }
      .dwm-bar-fill { height: 100%; border-radius: 999px; background: var(--dwm-accent); transition: width 160ms ease; }
      .dwm-bar-fill[data-tone="warn"] { background: var(--dwm-warn); }
      .dwm-bar-fill[data-tone="err"] { background: var(--dwm-err); }

      .dwm-alert {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 11px 13px;
        border-radius: 9px;
        border: 1px solid var(--dwm-border);
        border-left: 3px solid var(--dwm-accent);
        background: var(--dwm-bg);
        font-size: 13px;
      }
      .dwm-alert[data-tone="err"] { border-left-color: var(--dwm-err); color: var(--dwm-err); }
      .dwm-alert[data-tone="warn"] { border-left-color: var(--dwm-warn); }
      .dwm-alert[data-tone="ok"] { border-left-color: var(--dwm-ok); }
      .dwm-finding-list, .dwm-lint-list { margin: 4px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; color: var(--dwm-ink); font-size: 12.5px; }
      .dwm-lint-list { list-style: none; padding-left: 0; }
      .dwm-lint-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 7px 10px; border-radius: 8px; background: var(--dwm-surface); border: 1px solid var(--dwm-border); }
      .dwm-lint-summary { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .dwm-inline-ok { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; color: var(--dwm-ok); font-weight: 500; }
      .dwm-lock-note {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 9px 12px;
        border-radius: 8px;
        background: var(--dwm-bg);
        border: 1px dashed var(--dwm-border-strong);
        font-size: 12.5px;
        color: var(--dwm-muted);
      }
      .dwm-dirty-tag {
        display: inline-block;
        margin-top: 3px;
        font-size: 11.5px;
        font-weight: 600;
        color: var(--dwm-warn);
      }
      .dwm-banner-row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
      .dwm-action-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding-top: 4px; }
      .dwm-action-group { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .dwm-sticky-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 12px 16px;
        border: 1px solid var(--dwm-border);
        border-radius: 12px;
        background: var(--dwm-surface);
      }
      .dwm-sticky-bar[data-dirty="true"] {
        border-color: color-mix(in srgb, var(--dwm-warn) 55%, var(--dwm-border));
      }
      .dwm-codebox {
        margin: 0;
        padding: 11px 13px;
        border-radius: 8px;
        border: 1px solid var(--dwm-border);
        background: var(--dwm-bg);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        line-height: 1.5;
        overflow: auto;
        max-height: 200px;
      }

      /* Пустые состояния */
      .dwm-empty-box {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 12px;
        padding: 40px 24px;
        border: 1px dashed var(--dwm-border-strong);
        border-radius: 12px;
        background: var(--dwm-surface);
      }
      .dwm-empty-inline {
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        gap: 8px;
        padding: 24px 12px;
        font-size: 13px;
      }

      /* Скелетон загрузки */
      .dwm-skel-head { height: 68px; border-radius: 12px; background: var(--dwm-surface); }
      .dwm-skel-ribbon { height: 74px; border-radius: 12px; background: var(--dwm-surface); }
      .dwm-skel-grid { display: grid; grid-template-columns: 1.3fr 1fr; gap: 16px; }
      .dwm-skel-card { height: 240px; border-radius: 12px; background: var(--dwm-surface); }

      /* Модальный диалог */
      .dwm-dialog {
        padding: 0;
        border: 1px solid var(--dwm-border-strong);
        border-radius: 16px;
        background: var(--dwm-surface);
        width: min(460px, calc(100vw - 24px));
        max-height: calc(100dvh - 32px);
        overflow: auto;
        box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
      }
      .dwm-dialog::backdrop {
        background: color-mix(in srgb, var(--dwm-bg) 62%, transparent);
        backdrop-filter: blur(3px);
      }
      .dwm-dialog-inner { padding: 20px 22px; display: flex; flex-direction: column; gap: 12px; }
      .dwm-dialog-title { margin: 0; font-size: 16px; font-weight: 650; }
      .dwm-dialog-body { margin: 0; font-size: 13.5px; color: var(--dwm-muted); overflow-wrap: anywhere; }
      .dwm-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 6px; }

      /* Тост */
      .dwm-toast {
        position: fixed;
        right: 24px;
        bottom: 24px;
        z-index: 90;
        padding: 9px 15px;
        border-radius: 10px;
        border: 1px solid var(--dwm-border-strong);
        background: var(--dwm-overlay);
        color: var(--dwm-ink);
        font-size: 13px;
        font-weight: 500;
        box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
        max-width: min(420px, calc(100vw - 32px));
      }
      .dwm-toast[data-tone="ok"] { border-color: color-mix(in srgb, var(--dwm-ok) 50%, var(--dwm-border)); }
      .dwm-toast[data-tone="warn"] { border-color: color-mix(in srgb, var(--dwm-warn) 50%, var(--dwm-border)); }
      .dwm-toast[data-tone="err"] { border-color: color-mix(in srgb, var(--dwm-err) 55%, var(--dwm-border)); color: var(--dwm-err); }
      .dwm-settings-wrap { padding: 4px 0; }

      /* Адаптивность (b2b-ru-ux + web-design-guidelines) */
      @media (max-width: 960px) {
        .dwm-ribbon { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .dwm-kpi:nth-child(2) { border-right: 0; }
        .dwm-kpi:nth-child(1), .dwm-kpi:nth-child(2) { border-bottom: 1px solid var(--dwm-border); }
        .dwm-overview-grid, .dwm-master-detail, .dwm-two-col { grid-template-columns: minmax(0, 1fr); }
        .dwm-form-grid-3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @media (max-width: 620px) {
        .dwm-ribbon, .dwm-form-grid, .dwm-form-grid-3, .dwm-mode-grid { grid-template-columns: minmax(0, 1fr); }
        .dwm-kpi { border-right: 0; border-bottom: 1px solid var(--dwm-border); }
        .dwm-kpi:last-child { border-bottom: 0; }
        .dwm-btn-label { display: none; }
        .dwm-input-row { flex-direction: column; }
      }
      @media (pointer: coarse) {
        .dwm-input, .dwm-select, .dwm-textarea { font-size: 16px; min-height: 44px; }
        .dwm-btn { min-height: 44px; }
      }
      @media (prefers-reduced-motion: reduce) {
        .dwm-root *, .dwm-dialog * { transition-duration: 0.001ms !important; animation-duration: 0.001ms !important; }
      }
      .dwm-stack-sm { display: flex; flex-direction: column; gap: 12px; }
      .dwm-stack-xs { display: flex; flex-direction: column; gap: 6px; }
      .dwm-ext-link { color: var(--dwm-accent-ink); font-weight: 600; text-decoration: underline; word-break: break-all; }
      .dwm-scope-badge {
        display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px;
        font-size: 11px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        background: var(--dwm-surface-2); border: 1px solid var(--dwm-border); color: var(--dwm-ink);
      }
      .dwm-snippet {
        margin: 4px 0 0; font-size: 12px; line-height: 1.45; color: var(--dwm-muted);
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .dwm-page-preview {
        margin: 0; padding: 14px; border-radius: 10px; background: var(--dwm-bg);
        border: 1px solid var(--dwm-border); color: var(--dwm-ink);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12.5px; line-height: 1.55; white-space: pre-wrap; word-break: break-word;
        max-height: 520px; overflow: auto;
      }
      .dwm-remote-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }

      /* Hero-поиск, компактная карточка пространства и статистика базы знаний */
      .dwm-hero-search {
        gap: 12px;
        border-color: color-mix(in srgb, var(--dwm-accent) 32%, var(--dwm-border));
        background: linear-gradient(
          180deg,
          color-mix(in srgb, var(--dwm-accent) 7%, var(--dwm-surface)),
          var(--dwm-surface)
        );
      }
      .dwm-hero-top { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
      .dwm-space-compact {
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        padding: 12px 16px;
        gap: 10px;
      }
      .dwm-space-compact-main { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-width: 0; }

      .dwm-dist-wrap { display: flex; flex-direction: column; gap: 8px; }
      .dwm-dist-bar {
        display: flex;
        width: 100%;
        height: 10px;
        border-radius: 999px;
        overflow: hidden;
        background: var(--dwm-surface-2);
        gap: 2px;
      }
      .dwm-dist-seg { height: 100%; border-radius: 999px; transition: width 220ms ease; }
      .dwm-dist-seg[data-layer="infra"], .dwm-legend-dot[data-layer="infra"], .dwm-bar-fill[data-layer="infra"] {
        background: var(--dwm-orchid);
      }
      .dwm-dist-seg[data-layer="project"], .dwm-legend-dot[data-layer="project"], .dwm-bar-fill[data-layer="project"] {
        background: var(--dwm-accent);
      }
      .dwm-dist-seg[data-layer="root"], .dwm-legend-dot[data-layer="root"], .dwm-bar-fill[data-layer="root"] {
        background: var(--dwm-muted);
      }
      .dwm-dist-legend { display: flex; flex-wrap: wrap; gap: 8px 16px; font-size: 12px; color: var(--dwm-muted); }
      .dwm-legend-item { display: inline-flex; align-items: center; gap: 6px; }
      .dwm-legend-item strong { color: var(--dwm-ink); font-weight: 600; }
      .dwm-legend-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; flex: none; }

      .dwm-bar-chart { display: flex; flex-direction: column; gap: 6px; }
      .dwm-bar-row {
        display: grid;
        grid-template-columns: minmax(140px, 195px) minmax(0, 1fr) auto;
        align-items: center;
        gap: 10px;
        width: 100%;
        padding: 6px 8px;
        border-radius: 8px;
        border: 1px solid transparent;
        background: var(--dwm-bg);
        color: inherit;
        font: inherit;
        text-align: start;
        cursor: pointer;
      }
      .dwm-bar-row:hover { border-color: var(--dwm-border-strong); background: var(--dwm-surface-2); }
      .dwm-bar-row:focus-visible { outline: 2px solid var(--dwm-accent); outline-offset: -2px; }
      .dwm-bar-label-col { display: flex; align-items: center; gap: 6px; min-width: 0; }
      .dwm-bar-layer-tag {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 10.5px;
        font-weight: 600;
        padding: 1px 6px;
        border-radius: 5px;
        flex: none;
        text-transform: uppercase;
      }
      .dwm-bar-layer-tag[data-layer="infra"] {
        background: color-mix(in srgb, var(--dwm-orchid) 16%, var(--dwm-surface));
        color: color-mix(in srgb, var(--dwm-orchid) 85%, var(--dwm-ink));
      }
      .dwm-bar-layer-tag[data-layer="project"] {
        background: var(--dwm-accent-soft);
        color: var(--dwm-accent-ink);
      }
      .dwm-bar-layer-tag[data-layer="root"] {
        background: var(--dwm-surface-2);
        color: var(--dwm-muted);
      }
      .dwm-bar-title { font-size: 12.5px; font-weight: 500; }
      .dwm-bar-track { height: 7px; border-radius: 999px; background: var(--dwm-surface-2); overflow: hidden; }
      .dwm-bar-fill { display: block; height: 100%; border-radius: 999px; }
      .dwm-bar-count { font-size: 12px; font-weight: 600; color: var(--dwm-muted); min-width: 44px; text-align: end; }

      /* Читалка Markdown */
      .dwm-md-reader {
        padding: 16px 18px;
        border-radius: 10px;
        border: 1px solid var(--dwm-border);
        background: var(--dwm-bg);
        max-height: 540px;
        overflow: auto;
        display: flex;
        flex-direction: column;
        gap: 10px;
        font-size: 13.5px;
        line-height: 1.6;
      }
      .dwm-md-h { margin: 6px 0 0; font-weight: 650; line-height: 1.3; color: var(--dwm-ink); }
      .dwm-md-h1 { font-size: 17px; margin-top: 0; padding-bottom: 6px; border-bottom: 1px solid var(--dwm-border); }
      .dwm-md-h2 { font-size: 15px; }
      .dwm-md-h3, .dwm-md-h4 { font-size: 13.5px; }
      .dwm-md-p { margin: 0; color: var(--dwm-ink); overflow-wrap: anywhere; }
      .dwm-md-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 4px; }
      .dwm-md-quote {
        margin: 0;
        padding: 8px 12px;
        border-left: 3px solid var(--dwm-accent);
        background: var(--dwm-surface);
        border-radius: 0 8px 8px 0;
        color: var(--dwm-muted);
        font-size: 13px;
      }
      .dwm-md-pre {
        margin: 0;
        padding: 11px 13px;
        border-radius: 8px;
        border: 1px solid var(--dwm-border);
        background: var(--dwm-surface);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
        line-height: 1.5;
        overflow-x: auto;
      }
      .dwm-md-code-inline {
        padding: 1px 5px;
        border-radius: 5px;
        border: 1px solid var(--dwm-border);
        background: var(--dwm-surface);
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 12px;
      }
      .dwm-md-wikilink {
        border: 0;
        padding: 0;
        background: transparent;
        color: var(--dwm-accent-ink);
        font: inherit;
        font-weight: 500;
        text-decoration: underline;
        text-underline-offset: 2px;
        cursor: pointer;
      }
      .dwm-md-wikilink:hover { color: var(--dwm-ink); }
      .dwm-md-wikilink-static { color: var(--dwm-accent-ink); font-weight: 500; }
      .dwm-md-img-chip {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        padding: 4px 10px;
        border-radius: 8px;
        border: 1px solid var(--dwm-border);
        background: var(--dwm-surface);
        font-size: 12.5px;
      }
      .dwm-md-table-wrap { overflow-x: auto; border: 1px solid var(--dwm-border); border-radius: 8px; }
      .dwm-md-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .dwm-md-table th, .dwm-md-table td {
        padding: 7px 10px;
        border-bottom: 1px solid var(--dwm-border);
        text-align: start;
        vertical-align: top;
      }
      .dwm-md-table th { background: var(--dwm-surface); font-weight: 600; color: var(--dwm-muted); }
      .dwm-md-table tr:last-child td { border-bottom: 0; }

      /* Дерево пространства и свёрнутый блок расширенных настроек */
      .dwm-tree-list { display: flex; flex-direction: column; gap: 6px; max-height: 215px; overflow-y: auto; }
      .dwm-tree-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 7px 10px;
        border-radius: 8px;
        border: 1px solid var(--dwm-border);
        background: var(--dwm-bg);
      }
      .dwm-tree-main { display: flex; align-items: center; gap: 8px; }
      .dwm-advanced {
        border: 1px solid var(--dwm-border);
        border-radius: 12px;
        background: var(--dwm-surface);
        padding: 12px 16px;
      }
      .dwm-advanced-summary {
        cursor: pointer;
        font-size: 13.5px;
        font-weight: 600;
        color: var(--dwm-muted);
        user-select: none;
      }
      .dwm-advanced-summary:hover { color: var(--dwm-ink); }
      .dwm-advanced-body { margin-top: 14px; }

      /* Кнопка сохранения сообщения под ответом ассистента в чате DSH (слот conversation.chat.assistant-actions) */
      .dwm-chat-action-btn {
        appearance: none;
        box-sizing: border-box;
        width: 28px;
        height: 28px;
        padding: 6px;
        border: none;
        border-radius: 28px;
        background: transparent;
        color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary, #8b949e));
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 140ms ease, color 140ms ease;
      }
      .dwm-chat-action-btn:hover {
        background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2, rgba(127, 127, 127, 0.14)));
        color: var(--dsw-alias-label-primary, #e6edf3);
      }
      .dwm-chat-action-btn:focus-visible {
        outline: 2px solid var(--dsw-alias-accent-primary, #4b83f2);
        outline-offset: 1px;
      }
      .dwm-chat-action-btn[data-saved="true"] {
        color: var(--dsw-alias-state-success, #3fb950);
      }

      /* Модальное окно сохранения ответа из чата (<dialog> в top-layer) */
      .dwm-chat-dialog {
        box-sizing: border-box;
        width: min(680px, calc(100vw - 32px));
        max-height: calc(100vh - 48px);
        margin: auto;
        padding: 0;
        border: 1px solid var(--dsw-alias-border-default, rgba(127, 127, 127, 0.25));
        border-radius: 14px;
        background: var(--dsw-alias-bg-layer-1, #151922);
        color: var(--dsw-alias-label-primary, #e6edf3);
        box-shadow: 0 22px 54px rgba(0, 0, 0, 0.45);
        font-family: var(--dsw-alias-font-sans, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
      }
      .dwm-chat-dialog::backdrop {
        background: rgba(8, 10, 15, 0.56);
        backdrop-filter: blur(2px);
      }
      .dwm-chat-dialog-inner {
        --dwm-bg: var(--dsw-alias-bg-base, #0e1117);
        --dwm-surface: var(--dsw-alias-bg-layer-1, #151922);
        --dwm-surface-2: var(--dsw-alias-bg-layer-2, #1c2230);
        --dwm-ink: var(--dsw-alias-label-primary, #e6edf3);
        --dwm-muted: var(--dsw-alias-label-secondary, #9aa4b2);
        --dwm-border: var(--dsw-alias-border-default, rgba(140, 152, 170, 0.22));
        --dwm-border-strong: var(--dsw-alias-border-strong, rgba(140, 152, 170, 0.38));
        --dwm-accent: var(--dsw-alias-accent-primary, #4b83f2);
        --dwm-accent-soft: color-mix(in srgb, var(--dwm-accent) 16%, var(--dwm-surface));
        --dwm-accent-ink: color-mix(in srgb, var(--dwm-accent) 78%, var(--dwm-ink));
        --dwm-ok: var(--dsw-alias-state-success, #2ea043);
        --dwm-warn: var(--dsw-alias-state-warning, #d29922);
        --dwm-err: var(--dsw-alias-state-danger, #f85149);
        padding: 18px 20px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .dwm-chat-dialog-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
      }
      .dwm-chat-dialog-title-wrap {
        display: flex;
        align-items: center;
        gap: 9px;
      }
      .dwm-chat-dialog-foot {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-top: 4px;
      }
    `;

    /* ---------------- Кнопка и диалог сохранения ответа ассистента из чата ---------------- */
    function ChatMessageSaveAction({ sessionId, messageId, useDocumentPortal, localeSvc }) {
      const lang = detectLang(localeSvc);
      const tr = useCallback((key) => {
        const pair = STRINGS[key];
        if (!pair) return key;
        return lang === 'en' ? pair[1] : pair[0];
      }, [lang]);

      const Portal = typeof useDocumentPortal === 'function' ? useDocumentPortal() : React.Fragment;
      const dialogRef = useRef(null);
      const [open, setOpen] = useState(false);
      const [loadingMsg, setLoadingMsg] = useState(false);
      const [saving, setSaving] = useState(false);
      const [elapsedMs, setElapsedMs] = useState(0);
      const [title, setTitle] = useState('');
      const [destination, setDestination] = useState('docwiki:inbox');
      const [targetPath, setTargetPath] = useState('inbox');
      const [destinations, setDestinations] = useState([
        { value: 'docwiki:inbox', targetPath: 'inbox', label: 'inbox' },
        { value: 'docwiki:infra', targetPath: 'infra', label: 'infra' },
        { value: 'layer0:memory', targetPath: 'MEMORY.md', label: 'MEMORY.md' },
        { value: 'layer0:user', targetPath: 'USER.md', label: 'USER.md' },
      ]);
      const [content, setContent] = useState('');
      const [viewMode, setViewMode] = useState('editor');
      const [spaceLabel, setSpaceLabel] = useState('');
      const [errorMsg, setErrorMsg] = useState('');
      const [receipt, setReceipt] = useState(null);
      const [savedBadge, setSavedBadge] = useState(false);

      // Открываем нативный <dialog> в top-layer документа.
      useEffect(() => {
        if (!open) return undefined;
        const el = dialogRef.current;
        if (el && typeof el.showModal === 'function' && !el.open) {
          try { el.showModal(); } catch { el.setAttribute('open', ''); }
        }
        return undefined;
      }, [open]);

      // Секундомер во время сохранения/валидации/публикации в DocWiki.
      useEffect(() => {
        if (!saving) {
          setElapsedMs(0);
          return undefined;
        }
        const t0 = Date.now();
        const id = setInterval(() => setElapsedMs(Date.now() - t0), 200);
        return () => clearInterval(id);
      }, [saving]);

      const handleOpen = useCallback(async () => {
        setOpen(true);
        setErrorMsg('');
        setReceipt(null);
        setViewMode('editor');
        setLoadingMsg(true);
        try {
          const info = await apiCall({
            action: 'getAssistantMessage',
            sessionId: sessionId || '',
            messageId: messageId || '',
          });
          if (Array.isArray(info?.destinations) && info.destinations.length > 0) {
            setDestinations(info.destinations);
          }
          const defDest = info?.suggestedPath ? `docwiki:${info.suggestedPath}` : (info?.destinations?.[0]?.value || 'docwiki:inbox');
          setDestination(defDest);
          setTargetPath(info?.suggestedPath || 'inbox');
          setTitle(info?.suggestedTitle || '');
          setContent(info?.text || '');
          setSpaceLabel(info?.spaceTitle || shortId(info?.spaceId || ''));
          if (!info?.found && !info?.text) {
            setErrorMsg(tr('chatEmptyMessageWarn'));
          }
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setLoadingMsg(false);
        }
      }, [sessionId, messageId, tr]);

      const handleClose = useCallback(() => {
        if (saving) return;
        try {
          if (dialogRef.current?.open && typeof dialogRef.current.close === 'function') {
            dialogRef.current.close();
          }
        } catch { /* noop */ }
        setOpen(false);
      }, [saving]);

      const isLayer0Dest = destination === 'layer0:memory' || destination === 'layer0:user';

      const handleDestinationChange = (nextVal) => {
        setDestination(nextVal);
        const hit = destinations.find((d) => d.value === nextVal);
        if (hit && !nextVal.startsWith('layer0:')) {
          setTargetPath(hit.targetPath);
        }
      };

      const handleSubmit = async (e) => {
        if (e) e.preventDefault();
        if (!content.trim()) {
          setErrorMsg(lang === 'en' ? 'Note text cannot be empty.' : 'Текст заметки не может быть пустым.');
          return;
        }
        setErrorMsg('');
        setSaving(true);
        try {
          const res = await apiCall({
            action: 'saveMemory',
            destination: isLayer0Dest ? destination : 'docwiki',
            title: title.trim() || undefined,
            targetPath: isLayer0Dest ? undefined : (targetPath.trim() || 'inbox'),
            content,
            source: 'session',
          });
          setReceipt(res);
          setSavedBadge(true);
        } catch (err) {
          setErrorMsg(err.message);
        } finally {
          setSaving(false);
        }
      };

      const publishedUrl =
        receipt?.published?.webUrl ||
        receipt?.draft?.remote?.publishedWebUrl ||
        receipt?.remote?.webUrl ||
        '';

      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'dwm-chat-action-btn',
          'data-saved': savedBadge ? 'true' : undefined,
          title: savedBadge ? tr('chatSavedTooltip') : tr('chatSaveTooltip'),
          'aria-label': savedBadge ? tr('chatSavedTooltip') : tr('chatSaveTooltip'),
          onClick: handleOpen,
        }, savedBadge ? h(Icon, { name: 'check', size: 15 }) : h(DocWikiIcon, { size: 16 })),

        open &&
          h(Portal, null,
            h('dialog', {
              ref: dialogRef,
              className: 'dwm-chat-dialog',
              'aria-labelledby': 'dwm-chat-save-title',
              onCancel: (e) => {
                if (saving) {
                  e.preventDefault();
                  return;
                }
                setOpen(false);
              },
              onClick: (e) => {
                if (e.target === dialogRef.current && !saving) handleClose();
              },
            },
              h('form', { className: 'dwm-chat-dialog-inner', onSubmit: handleSubmit },
                h('div', { className: 'dwm-chat-dialog-head' },
                  h('div', { className: 'dwm-min0' },
                    h('div', { className: 'dwm-chat-dialog-title-wrap' },
                      h(DocWikiIcon, { size: 18, active: true }),
                      h('h2', { id: 'dwm-chat-save-title', className: 'dwm-h2' }, tr('chatDialogTitle')),
                      spaceLabel && h(StatusPill, { tone: 'info', dot: false }, spaceLabel),
                    ),
                    h('p', { className: 'dwm-muted-sm' }, tr('chatDialogSubtitle')),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'dwm-btn dwm-btn-ghost dwm-btn-sm',
                    disabled: saving,
                    onClick: handleClose,
                  }, tr('close')),
                ),

                loadingMsg &&
                  h('div', { className: 'dwm-alert', 'data-tone': 'info', role: 'status' }, tr('chatLoadingMessage')),

                errorMsg &&
                  h('div', { className: 'dwm-alert', 'data-tone': 'err', role: 'alert' }, errorMsg),

                receipt &&
                  h('div', {
                    className: 'dwm-alert',
                    'data-tone': receipt.outcome === 'draft' ? 'warn' : 'ok',
                    role: 'status',
                  },
                    h('div', { className: 'dwm-remote-bar' },
                      h('strong', null,
                        receipt.outcome === 'published'
                          ? `${tr('chatSavedPublishedOk')} · ${receipt.draft?.targetPath || targetPath}`
                          : receipt.outcome === 'layer0'
                            ? `${tr('chatSavedLayer0Ok')} (${receipt.target})`
                            : tr('chatSavedDraftWarn'),
                      ),
                      publishedUrl &&
                        h('a', {
                          href: publishedUrl,
                          target: '_blank',
                          rel: 'noopener noreferrer',
                          className: 'dwm-ext-link',
                        }, tr('openInDocwiki'), ' ↗'),
                    ),
                  ),

                h('div', { className: 'dwm-form-grid' },
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-chat-dest' }, tr('chatDestinationLabel')),
                    h('select', {
                      id: 'dwm-chat-dest',
                      className: 'dwm-select',
                      value: destination,
                      disabled: saving || loadingMsg,
                      onChange: (e) => handleDestinationChange(e.target.value),
                    },
                      destinations.map((opt) =>
                        h('option', { key: opt.value, value: opt.value }, opt.label),
                      ),
                    ),
                  ),
                  !isLayer0Dest &&
                    h('div', { className: 'dwm-field' },
                      h('label', { htmlFor: 'dwm-chat-path' }, tr('chatCustomPathLabel')),
                      h('input', {
                        id: 'dwm-chat-path',
                        type: 'text',
                        className: 'dwm-input dwm-mono',
                        spellCheck: false,
                        value: targetPath,
                        disabled: saving || loadingMsg,
                        onChange: (e) => setTargetPath(e.target.value),
                      }),
                    ),
                ),

                !isLayer0Dest &&
                  h('div', { className: 'dwm-field' },
                    h('label', { htmlFor: 'dwm-chat-note-title' }, tr('draftTitleLabel')),
                    h('input', {
                      id: 'dwm-chat-note-title',
                      type: 'text',
                      className: 'dwm-input',
                      value: title,
                      maxLength: 180,
                      disabled: saving || loadingMsg,
                      onChange: (e) => setTitle(e.target.value),
                    }),
                  ),

                h('div', { className: 'dwm-field' },
                  h('div', { className: 'dwm-field-head' },
                    h('label', { htmlFor: 'dwm-chat-note-body' }, tr('draftContentLabel')),
                    h('div', { className: 'dwm-seg', role: 'group', 'aria-label': tr('draftContentLabel') },
                      h('button', {
                        type: 'button',
                        className: 'dwm-seg-btn',
                        'aria-pressed': viewMode === 'editor',
                        onClick: () => setViewMode('editor'),
                      }, tr('viewEditor')),
                      h('button', {
                        type: 'button',
                        className: 'dwm-seg-btn',
                        'aria-pressed': viewMode === 'preview',
                        onClick: () => setViewMode('preview'),
                      }, tr('viewPreview')),
                    ),
                  ),
                  viewMode === 'preview'
                    ? h(MarkdownView, { text: content, lang })
                    : h('textarea', {
                        id: 'dwm-chat-note-body',
                        className: 'dwm-textarea dwm-mono',
                        rows: 9,
                        value: content,
                        disabled: saving || loadingMsg,
                        onChange: (e) => setContent(e.target.value),
                      }),
                ),

                h('div', { className: 'dwm-chat-dialog-foot' },
                  h('span', { className: 'dwm-muted-sm dwm-tabular', role: 'status' },
                    saving
                      ? `${tr('chatSavingProgress')} (${(elapsedMs / 1000).toFixed(1)}\u00A0${lang === 'en' ? 's' : 'с'})…`
                      : '',
                  ),
                  h('div', { className: 'dwm-action-group' },
                    h('button', {
                      type: 'button',
                      className: 'dwm-btn dwm-btn-secondary',
                      disabled: saving,
                      onClick: handleClose,
                    }, receipt ? tr('close') : tr('cancel')),
                    !receipt &&
                      h('button', {
                        type: 'submit',
                        className: 'dwm-btn dwm-btn-primary',
                        disabled: saving || loadingMsg || !content.trim(),
                      }, saving ? tr('publishing') : tr('chatSaveSubmitBtn')),
                  ),
                ),
              ),
            ),
          ),
      );
    }

    /* ---------------- Регистрация клиентского плагина в Cordis ---------------- */
    function apply(ctx) {
      const localeSvc = typeof ctx.get === 'function' ? ctx.get('locale') : ctx.locale;
      const layoutSvc = typeof ctx.get === 'function' ? ctx.get('layout') : ctx.layout;
      const slotsSvc = typeof ctx.get === 'function' ? ctx.get('slots') : ctx.slots;

      // Регистрируем словари RU и EN.
      if (localeSvc && typeof localeSvc.register === 'function') {
        for (const [idx, code] of ['ru', 'en'].entries()) {
          const dict = Object.fromEntries(Object.entries(STRINGS).map(([k, pair]) => [k, pair[idx]]));
          ctx.effect(() => localeSvc.register(NS, code, dict), `docwiki-memory: locale ${code}`);
        }
      }

      // Подключаем стили с гарантированной очисткой при выгрузке/HMR.
      ctx.effect(() => {
        let el = null;
        try {
          el = document.createElement('style');
          el.setAttribute('data-plugin', 'dsh-docwiki-memory');
          el.textContent = CSS;
          document.head.appendChild(el);
        } catch {
          // Среда без DOM.
        }
        return () => {
          try {
            if (el && el.parentNode) el.parentNode.removeChild(el);
          } catch {
            // Игнорируем ошибку очистки.
          }
        };
      }, 'docwiki-memory: styles');

      const getBrandLabel = () => {
        const current = detectLang(localeSvc);
        return current === 'en' ? STRINGS.brand[1] : STRINGS.brand[0];
      };

      const openPanel =
        layoutSvc && typeof layoutSvc.selectPanel === 'function'
          ? () => layoutSvc.selectPanel(PANEL_ID)
          : undefined;

      if (!slotsSvc || typeof slotsSvc.inject !== 'function') {
        console.error('[dsh-docwiki-memory] служба slots недоступна');
        return;
      }

      // 1. Значок и пункт в левой боковой панели DSH
      ctx.effect(
        () =>
          slotsSvc.inject('sidebar.panellist', () =>
            slotsSvc.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 28,
                label: getBrandLabel,
                locale: NS,
              },
              DocWikiIcon,
            ),
          ),
        'docwiki-memory: sidebar entry',
      );

      // 2. Полноценная рабочая панель в центральной области (main)
      ctx.effect(
        () =>
          slotsSvc.inject('main', () =>
            slotsSvc.register(
              {
                name: 'main',
                key: PANEL_ID,
                locale: NS,
                inject: () => ({ localeSvc }),
              },
              DocWikiMemoryPanel,
            ),
          ),
        'docwiki-memory: main panel',
      );

      // 3. Карточка статуса на странице плагина («Плагины → Память DocWiki»)
      ctx.effect(
        () =>
          slotsSvc.inject('plugins.bundle.config', () =>
            slotsSvc.register(
              {
                name: 'plugins.bundle.config',
                key: BUNDLE_ID,
                locale: NS,
                inject: () => ({ localeSvc, openPanel }),
              },
              BundleConfigSlot,
            ),
          ),
        'docwiki-memory: bundle config',
      );

      // 4. Секция в окне «Настройки» DSH
      ctx.effect(
        () =>
          slotsSvc.inject('settings.section', () =>
            slotsSvc.register(
              {
                name: 'settings.section',
                id: PANEL_ID,
                order: 22,
                label: getBrandLabel,
                locale: NS,
                inject: () => ({ localeSvc, openPanel }),
              },
              SettingsSectionSlot,
            ),
          ),
        'docwiki-memory: settings section',
      );

      // 5. Кнопка «Сохранить сообщение в память DocWiki» под ответами ассистента в чате (как у Mnemon)
      ctx.effect(
        () =>
          slotsSvc.inject('conversation.chat.assistant-actions', () =>
            slotsSvc.register(
              {
                name: 'conversation.chat.assistant-actions',
                id: 'docwiki-memory-save',
                order: 90,
                locale: NS,
                inject: (sessionId) => ({
                  ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
                  localeSvc,
                }),
              },
              ChatMessageSaveAction,
            ),
          ),
        'docwiki-memory: chat assistant save action',
      );
    }

    return { inject: ['slots', 'locale'], apply };
  },
});
