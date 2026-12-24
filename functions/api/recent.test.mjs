import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from './recent.js';

function makeKV() {
  const store = new Map();
  return {
    get: async (k, opt) => {
      const v = store.has(k) ? store.get(k) : null;
      return v === null ? null : (opt && opt.type === 'json' ? JSON.parse(v) : v);
    },
    put: async (k, v, opt) => { store.set(k, String(v)); store.set(k + ':ttl', opt && opt.expirationTtl); },
    _store: store,
  };
}
const req = (ip, method = 'GET', body) => new Request('https://logoicon.cn/api/recent', {
  method,
  headers: { 'CF-Connecting-IP': ip, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
const ctx = (kv, r) => ({ request: r, env: kv ? { LOGOICON_VOTES: kv } : {} });

test('KV 未绑定时降级返回空历史', async () => {
  const res = await onRequest(ctx(null, req('1.2.3.4')));
  const d = await res.json();
  assert.equal(res.status, 200);
  assert.equal(d.configured, false);
  assert.deepEqual(d.recent, []);
  assert.match(res.headers.get('cache-control') || '', /no-store/);
});

test('按 IP 隔离历史，且只存哈希键不落明文 IP', async () => {
  const kv = makeKV();
  await onRequest(ctx(kv, req('1.2.3.4', 'POST', { q: '蓝色玻璃质感' })));
  await onRequest(ctx(kv, req('5.6.7.8', 'POST', { q: '熊猫读书' })));
  const a = await (await onRequest(ctx(kv, req('1.2.3.4')))).json();
  const b = await (await onRequest(ctx(kv, req('5.6.7.8')))).json();
  assert.deepEqual(a.recent, ['蓝色玻璃质感']);
  assert.deepEqual(b.recent, ['熊猫读书']);
  const keys = [...kv._store.keys()];
  assert.ok(keys.some(k => k.startsWith('h:')));
  assert.ok(!keys.some(k => k.includes('1.2.3.4')), '不能存明文 IP');
});

test('去重、倒序、3 天过期与 TTL', async () => {
  const kv = makeKV();
  const now = Date.now();
  /* 预置过期/旧词到该 IP 对应的哈希键，再走 POST 验证去重与过期清理 */
  const ipKey = async ip => 'h:' + Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(ip + '|logoicon-recent-v1'))), b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  const key = await ipKey('9.9.9.9');
  kv._store.set(key, JSON.stringify([
    { q: '过期词', ts: now - 4 * 86400000 },
    { q: '旧词', ts: now - 86400000 },
    { q: '重复词', ts: now - 1000 },
  ]));
  const res = await onRequest(ctx(kv, req('9.9.9.9', 'POST', { q: '重复词' })));
  const d = await res.json();
  assert.equal(d.recent[0], '重复词');
  assert.equal(d.recent.filter(x => x === '重复词').length, 1, '去重');
  assert.ok(!d.recent.includes('过期词'), '超过 3 天应剔除');
  assert.ok(d.recent.includes('旧词'), '3 天内保留');
  assert.equal(kv._store.get(key + ':ttl'), 3 * 86400, 'KV TTL 为 3 天');
});

test('空词 400、非法方法 405', async () => {
  const kv = makeKV();
  assert.equal((await onRequest(ctx(kv, req('1.1.1.1', 'POST', { q: '   ' })))).status, 400);
  assert.equal((await onRequest(ctx(kv, req('1.1.1.1', 'DELETE')))).status, 405);
});
