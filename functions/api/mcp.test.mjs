import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onRequest } from './mcp.js';

const idx = JSON.parse(fs.readFileSync(new URL('../../icons.json', import.meta.url), 'utf8'));

function env() {
  return {
    ASSETS: { fetch: async () => new Response('') },
  };
}
// 覆盖全局 fetch，让 MCP 读到测试用 icons.json
const originalFetch = globalThis.fetch;
test.before(() => {
  globalThis.fetch = async (input) => {
    const u = String(input && input.url || input);
    if (u.includes('icons.json')) return new Response(JSON.stringify(idx), { status: 200 });
    return originalFetch(input);
  };
});
test.after(() => { globalThis.fetch = originalFetch; });

async function rpc(method, params, id = 1) {
  const req = new Request('https://logoicon.cn/api/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  const res = await onRequest({ request: req, env: env() });
  return { status: res.status, body: await res.json() };
}

test('GET 返回服务说明', async () => {
  const res = await onRequest({ request: new Request('https://logoicon.cn/api/mcp'), env: env() });
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.ok(body.service.includes('MCP'));
  assert.ok(body.tools.includes('search_icons'));
});

test('initialize 返回协议版本与能力', async () => {
  const { body } = await rpc('initialize', {});
  assert.equal(body.result.protocolVersion, '2025-06-18');
  assert.ok(body.result.capabilities.tools);
  assert.ok(body.result.serverInfo.name);
});

test('tools/list 列出 search_icons 及参数 schema', async () => {
  const { body } = await rpc('tools/list', {});
  assert.ok(body.result.tools.length >= 4, '至少4个工具');
  const t = body.result.tools.find(x=>x.name==='search_icons');
  assert.ok(t, '有search_icons');
  assert.ok(t.inputSchema.properties.q);
  assert.ok(t.inputSchema.properties.monochrome);
});

test('tools/call 自然语言「黑白配色」返回单色图标', async () => {
  const { body } = await rpc('tools/call', { name: 'search_icons', arguments: { q: '黑白配色', limit: 5 } });
  assert.equal(body.result.isError, false);
  const out = JSON.parse(body.result.structuredContent ? JSON.stringify(body.result.structuredContent) : body.result.content[0].text);
  assert.ok(out.applied.some(a => a.includes('monochrome') || a.includes('黑白')));
  assert.ok(out.returned <= 5);
  assert.ok(out.items.every(i => i.monochrome === true));
});

test('tools/call 按应用名检索', async () => {
  const name = idx.icons[0].app;
  const { body } = await rpc('tools/call', { name: 'search_icons', arguments: { q: name, limit: 3 } });
  const out = JSON.parse(JSON.stringify(body.result.structuredContent));
  assert.ok(out.total >= 1);
  assert.ok(out.items[0].app);
  assert.ok(out.items[0].url.includes('/apps/'));
});

test('未知工具与未知方法返回 JSON-RPC 错误', async () => {
  const t = await rpc('tools/call', { name: 'nope', arguments: {} });
  assert.equal(t.body.error.code, -32602);
  const m = await rpc('unknown_method', {});
  assert.equal(m.body.error.code, -32601);
});

test('批量请求返回数组', async () => {
  const req = new Request('https://logoicon.cn/api/mcp', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'initialize' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    ]),
  });
  const res = await onRequest({ request: req, env: env() });
  const body = await res.json();
  assert.ok(Array.isArray(body));
  assert.equal(body.length, 2);
  assert.equal(body[0].id, 1);
  assert.equal(body[1].id, 2);
});
