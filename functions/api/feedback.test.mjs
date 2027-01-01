import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from './feedback.js';

const ENV = { ADMIN_PASSWORD: 'test-password-1234', GITHUB_TOKEN: '0123456789abcdef' };

function makeKV() {
  const store = new Map();
  return {
    get: async (k, opt) => {
      if (!store.has(k)) return null;
      const v = store.get(k);
      return opt && opt.type === 'json' ? JSON.parse(v) : v;
    },
    put: async (k, v, opt) => { store.set(k, String(v)); if (opt && opt.expirationTtl) store.set(k + ':ttl', opt.expirationTtl); },
    delete: async k => { store.delete(k); },
    list: async (opt = {}) => {
      const prefix = opt.prefix || '';
      const names = [...store.keys()].filter(k => k.startsWith(prefix) && !k.endsWith(':ttl')).sort();
      return { keys: names.slice(0, opt.limit || 1000).map(name => ({ name })), list_complete: true };
    },
    _store: store,
  };
}

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function cookieFor(env) {
  const exp = Date.now() + 3600e3;
  const body = b64url(new TextEncoder().encode(JSON.stringify({ exp })));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('im-cms|' + env.ADMIN_PASSWORD),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))));
  return 'im_cms=' + body + '.' + sig;
}

function req(method, { ip = '1.2.3.4', body, headers = {} } = {}) {
  const h = { ...headers };
  if (ip) h['CF-Connecting-IP'] = ip;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return new Request('https://logoicon.cn/api/feedback', {
    method, headers: h, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  });
}

const ctx = (env, r) => ({ request: r, env });

test('KV 未绑定时提交返回 503，GET 需要管理员配置', async () => {
  let res = await onRequest(ctx({}, req('POST', { body: { content: '你好' } })));
  assert.equal(res.status, 503);
  res = await onRequest(ctx({}, req('GET')));
  assert.equal(res.status, 503);
});

test('提交校验：内容为空返回 400，超长内容被截断，非法 JSON 返回 400', async () => {
  const kv = makeKV();
  const env = { ...ENV, LOGOICON_VOTES: kv };
  let res = await onRequest(ctx(env, req('POST', { body: { content: '   ' } })));
  assert.equal(res.status, 400);
  res = await onRequest(ctx(env, req('POST', { body: '{oops' })));
  assert.equal(res.status, 400);
  res = await onRequest(ctx(env, req('POST', { body: { content: 'x'.repeat(1500), name: 'n'.repeat(80) } })));
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.ok, true);
  const saved = JSON.parse(kv._store.get('fb:' + d.id));
  assert.equal(saved.content.length, 1000);
  assert.equal(saved.name.length, 40);
  assert.ok(kv._store.keys().some(k => k.startsWith('fb:')));
});

test('跨站来源提交被拒绝', async () => {
  const kv = makeKV();
  const env = { ...ENV, LOGOICON_VOTES: kv };
  const res = await onRequest(ctx(env, req('POST', { body: { content: 'hi' }, headers: { Origin: 'https://evil.example' } })));
  assert.equal(res.status, 403);
});

test('同一 IP 每小时超过 10 条被限流，不同 IP 互不影响', async () => {
  const kv = makeKV();
  const env = { ...ENV, LOGOICON_VOTES: kv };
  for (let i = 0; i < 10; i++) {
    const r = await onRequest(ctx(env, req('POST', { ip: '9.9.9.9', body: { content: 'msg ' + i } })));
    assert.equal(r.status, 200);
  }
  let r = await onRequest(ctx(env, req('POST', { ip: '9.9.9.9', body: { content: 'one more' } })));
  assert.equal(r.status, 429);
  r = await onRequest(ctx(env, req('POST', { ip: '8.8.8.8', body: { content: 'other ip' } })));
  assert.equal(r.status, 200);
  assert.ok(![...kv._store.keys()].some(k => k.includes('9.9.9.9')), '不能存明文 IP');
});

test('管理员读取列表：未登录 401，登录后最新在前且不含被删除项', async () => {
  const kv = makeKV();
  const env = { ...ENV, LOGOICON_VOTES: kv };
  await onRequest(ctx(env, req('POST', { ip: '1.1.1.1', body: { content: '第一条', name: '阿伦' } })));
  await new Promise(r => setTimeout(r, 5));
  await onRequest(ctx(env, req('POST', { ip: '2.2.2.2', body: { content: '第二条' } })));

  let res = await onRequest(ctx(env, req('GET')));
  assert.equal(res.status, 401);

  const cookie = await cookieFor(env);
  res = await onRequest(ctx(env, req('GET', { headers: { Cookie: cookie } })));
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.ok, true);
  assert.equal(d.items.length, 2);
  assert.equal(d.items[0].content, '第二条');
  assert.equal(d.items[0].name, '');
  assert.equal(d.items[1].content, '第一条');
  assert.equal(d.items[1].name, '阿伦');
  assert.match(String(d.items[0].id), /^\d{14}-[a-z0-9]+$/);

  const id = d.items[0].id;
  res = await onRequest(ctx(env, req('DELETE', { headers: { Cookie: cookie, Origin: 'https://evil.example' } })));
  assert.equal(res.status, 403);
  res = await onRequest(ctx(env, req('GET', { headers: { Cookie: 'im_cms=bad.sig' } })));
  assert.equal(res.status, 401);
  res = await onRequest(ctx(env, req('DELETE', { headers: { Cookie: cookie, Origin: 'https://logoicon.cn' } })));
  assert.equal(res.status, 400);
  res = await onRequest(ctx(env, new Request('https://logoicon.cn/api/feedback?id=' + encodeURIComponent(id), {
    method: 'DELETE', headers: { Cookie: cookie, Origin: 'https://logoicon.cn' },
  })));
  assert.equal(res.status, 200);
  assert.equal(JSON.parse(await res.text()).ok, true);

  res = await onRequest(ctx(env, req('GET', { headers: { Cookie: cookie } })));
  const d2 = await res.json();
  assert.equal(d2.items.length, 1);
  assert.equal(d2.items[0].content, '第一条');
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
});

test('不支持的方法返回 405', async () => {
  const kv = makeKV();
  const env = { ...ENV, LOGOICON_VOTES: kv };
  const res = await onRequest(ctx(env, req('PUT')));
  assert.equal(res.status, 405);
});
