import test from 'node:test';
import assert from 'node:assert/strict';
import { createDocwikiClient } from '../lib/docwiki-mcp.js';
import { createApiHandler, createMemoryActions } from '../index.js';

// Запросы панели и агента идут через общий клиент без настоящего гранта и сети.
function fixture(reply) {
  const calls = [];
  const ctx = { credentials: { readRecord: async () => ({ kind: 'grant', payload: {
    type: 'mcp-oauth-grant', serverUrl: 'https://wiki.test/mcp', tokens: { access_token: 'test' },
  } }) } };
  const client = createDocwikiClient(ctx, { fetch: async (_, init) => {
    const { name, arguments: args } = JSON.parse(init.body).params;
    calls.push({ name, args });
    const data = reply(name, args, calls.length);
    return data instanceof Response ? data : Response.json({ result: { structuredContent: data } });
  } });
  const store = { loadConfig: () => ({ connection: { spaceId: 'space' } }) };
  const actions = createMemoryActions(ctx, store, { docwikiClient: client });
  const handler = createApiHandler(ctx, store, {}, actions);
  const post = (body) => handler(new Request('http://localhost/api/docwiki-memory', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  return { ctx, calls, actions, client, post };
}

const hit = { items: [{ pageId: 'gh', name: 'GitHub' }], total: 1 };
const limited = (seconds) => new Response('rate limited', { status: 429, headers: { 'Retry-After': seconds } });

test('120 запросов в минуту: двойное обновление статистики не забирает квоту у поиска github', async () => {
  const { calls, post, actions } = fixture((name, args, number) => {
    if (number > 120) return limited('60');
    if (name === 'wiki_search_indexed') return hit;
    if (name !== 'wiki_list_children') return {};
    if (args.parentId === 'branch') return { items: [{ pageId: 'gh', name: 'GitHub', childCount: 0 }] };
    if (args.parentId) return { items: [] };
    const offset = Number(args.cursor || 0);
    const items = Array.from({ length: 50 }, (_, i) => ({ pageId: `leaf-${offset + i}`, childCount: 0 }));
    if (!offset) items[0] = { pageId: 'branch', kind: 'page', name: 'Dev', childCount: 1 };
    return { items, next: offset < 100 ? String(offset + 50) : '' };
  });
  const stats = await Promise.allSettled([actions.getKnowledgeStats(), actions.getKnowledgeStats({ refresh: true })]);
  const result = await post({ action: 'searchDocwiki', query: 'github' });
  assert.equal(result.status, 200, `HTTP ${result.status} после ${calls.length - 1} вызовов MCP`);
  assert.equal((await result.json()).items[0].name, 'GitHub');
  for (const r of stats) {
    assert.equal(r.value.knowledgeStats.totalPages, 151);
    assert.equal(r.value.knowledgeStats.nodes[1].path, 'Dev/GitHub');
  }
  assert.equal(calls.length, 7); // пространство + три порции корня + ветка + черновики + поиск
});

test('старый MCP без childCount: потомки страницы не теряются', async () => {
  const { client } = fixture((name, args) => {
    if (name !== 'wiki_list_children') return {};
    if (!args.parentId) return { items: [{ pageId: 'branch', name: 'Dev' }] };
    return args.parentId === 'branch' ? hit : { items: [] };
  });
  const tree = await client.inspectSpaceTree({ spaceId: 'space' });
  assert.equal(tree.nodes[1].path, 'Dev/GitHub');
});

test('панель сообщает срок из 429 и не повторяет запрос без участия клиента', async () => {
  const { post, calls } = fixture(() => limited('17'));
  const result = await post({ action: 'searchDocwiki', query: 'github' });
  assert.equal(result.status, 429);
  assert.equal(result.headers.get('Retry-After'), '17');
  assert.equal((await result.json()).retryAfterSeconds, 17);
  const preview = await post({ action: 'getDocwikiPage', pageId: 'gh' });
  assert.equal(preview.status, 429);
  assert.equal(calls.length, 1, 'до конца окна предпросмотр не должен повторно вызывать MCP');
});

test('после ограничения панель продолжает с курсора незаконченной индексации', async () => {
  const { post, calls } = fixture((_, args, n) => {
    if (!args.cursor) return { indexing: true, next: 'part2' };
    return n === 2 ? limited('0') : hit;
  });
  const payload = { action: 'searchDocwiki', query: 'github' };
  const first = await post(payload);
  assert.equal(first.status, 429);
  const retry = await post({ ...payload, cursor: (await first.json()).resumeCursor });
  assert.equal((await retry.json()).items[0].id, 'gh');
  assert.deepEqual(calls.map(c => c.args.cursor), [undefined, 'part2', 'part2']);
});

test('отмена ожидания 429 не отправляет повторный запрос', async () => {
  const { actions, calls, post } = fixture(() => limited('60'));
  await post({ action: 'searchDocwiki', query: 'github' });
  const controller = new AbortController();
  const pending = actions.searchDocwiki({ query: 'github' }, { signal: controller.signal });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls.length, 1);
});

test('квота внутри JSON-RPC без заголовка даёт окно в минуту без коротких повторов', async () => {
  const { post, calls } = fixture(() => Response.json({ result: { isError: true, content: [{ type: 'text', text: 'rate_limited' }] } }));
  const result = await post({ action: 'searchDocwiki', query: 'github', mode: 'scan' });
  assert.equal(result.status, 429);
  assert.equal(result.headers.get('Retry-After'), '60');
  assert.equal(calls.length, 1);
});

test('действующий ещё минуту грант не запускает probe при поиске', async () => {
  const { ctx, actions } = fixture(() => hit);
  let probes = 0;
  ctx.mcpManager = { probe: async () => { probes++; } };
  const record = await ctx.credentials.readRecord();
  record.payload.expiresAt = Date.now() + 60_000;
  ctx.credentials.readRecord = async () => record;
  await actions.searchDocwiki({ query: 'github' });
  assert.equal(probes, 0);
});

test('неудачный обход при 429 не подменяет статистику неполным снимком', async () => {
  const { actions, calls } = fixture((name, _, n) => name === 'wiki_list_drafts' && n === 3 ? limited('0') : {});
  await assert.rejects(actions.getKnowledgeStats(), { code: 'RATE_LIMITED' });
  await actions.getKnowledgeStats();
  assert.equal(calls.length, 6);
});

test('поиск агента после 429 повторяет только текущий шаг индексации', async () => {
  const { actions, calls } = fixture((_, args, n) => {
    if (!args.cursor) return { indexing: true, next: 'part2' };
    return n === 2 ? limited('0') : hit;
  });
  const result = await actions.searchDocwiki({ query: 'github' });
  assert.equal(result.items[0].id, 'gh');
  assert.deepEqual(calls.map(c => c.args.cursor), [undefined, 'part2', 'part2']);
});

test('повторный 429 при поиске и первый 429 при записи завершают вызов', async () => {
  const { actions, client, calls } = fixture(() => limited('0'));
  await assert.rejects(actions.searchDocwiki({ query: 'github', mode: 'scan' }), { code: 'RATE_LIMITED' });
  assert.equal(calls.length, 2);
  await assert.rejects(client.createSpace({ spaceId: 'xx', title: 'Test' }), { code: 'RATE_LIMITED' });
  assert.equal(calls.length, 3);
});
