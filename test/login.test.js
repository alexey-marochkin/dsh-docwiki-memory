import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiHandler } from '../index.js';
import { defaultConfig } from '../lib/store.js';

// Имитируем только контракт DSH, без сети и реальных данных профиля.
function fixture() {
  const config = defaultConfig();
  const servers = [], calls = [];
  const mcpManager = {
    list: () => servers,
    register(name, entry) {
      calls.push(entry);
      servers.push({ name, status: { state: 'waiting-authorization' } });
      return () => servers.pop();
    },
    startAuthorization(name) {
      calls.push(name);
      return servers[0].authorization = { phase: 'starting', id: 'example' };
    },
  };
  const api = createApiHandler({ mcpManager }, { loadConfig: () => config });
  const login = (serverName = 'docwiki') => api(new Request('https://localhost/api/docwiki-memory', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'startMcpOAuth', serverName }),
  }));
  return { config, servers, calls, login };
}

test('первый вход создаёт MCP до OAuth, повторный не дублирует запись', async () => {
  const { config, login, calls } = fixture();
  config.connection.serverUrl = 'https://wiki.example.org/mcp';
  const response = await login();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).mcp.selected.authPhase, 'starting');
  assert.equal((await login()).status, 200);
  assert.deepEqual(calls, [{ transport: 'streamable-http', url: config.connection.serverUrl,
    oauth: { credentialKey: 'mcp-client/docwiki', scope: config.connection.scopes.join(' ') } }, 'docwiki', 'docwiki']);
});

test('новая установка без адреса не создаёт MCP и не запускает OAuth', async () => {
  const { config, login, calls } = fixture();
  assert.equal(config.connection.serverUrl, '');
  const result = await login();
  assert.equal(result.status, 400);
  assert.deepEqual(calls, []);
});

test('вход не изменяет существующий сервер и не включает отключённый', async () => {
  const { servers, calls, login } = fixture();
  servers.push({ name: 'docwiki', status: { state: 'disabled' } });
  assert.equal((await login()).status, 409);
  servers[0].status.state = 'waiting-authorization';
  assert.equal((await login()).status, 200);
  assert.deepEqual(calls, ['docwiki']);
});

test('отклоняем неподходящий адрес и чужое имя без регистрации', async () => {
  const { config, calls, login } = fixture();
  assert.equal((await login('other')).status, 409);
  config.connection.serverUrl = 'http://example.org/mcp';
  assert.equal((await login()).status, 400);
  assert.deepEqual(calls, []);
});
