/* 留言 / 提意见 API —— 前台「更多 → 留言 / 提意见」提交，后台「留言管理」读取与删除

   路由（Pages 文件系统自动路由）：
     POST   /api/feedback            { content, name? }  访客提交（限流：每 IP 每小时 10 条）
     GET    /api/feedback            管理员读取最近 100 条（最新在前）
     DELETE /api/feedback?id=<id>    管理员删除一条

   身份：管理员沿用 /api/cms 的签名 Cookie（im_cms，HMAC-SHA256，需 ADMIN_PASSWORD 与 GITHUB_TOKEN）；
        访客不存明文 IP，只把 IP 哈希用于限流键。
   存储：复用 LOGOICON_VOTES KV 绑定；每条留言一个键 fb:<14 位时间戳>-<随机>，可按时间排序列出。
   缓存：private, no-store，留言内容不进 CDN。 */

import { SECURITY_HEADERS } from '../lib/http-headers.js';

const KV_BINDING = 'LOGOICON_VOTES';
const PREFIX = 'fb:';
const RL_PREFIX = 'fb-rl:';
const COOKIE = 'im_cms';
const MAX_CONTENT = 1000;
const MAX_NAME = 40;
const MAX_BODY = 8 * 1024;
const MAX_LIST = 100;
const RL_WINDOW = 3600;
const RL_MAX = 10;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      ...SECURITY_HEADERS,
    },
  });
}

function kvOf(env) {
  return env && env[KV_BINDING] && typeof env[KV_BINDING].get === 'function' ? env[KV_BINDING] : null;
}

/* ---------------------------------------------------------------- 管理员会话（与 cms.js 同款签名 Cookie） */

function configured(env) {
  return typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length >= 8
      && typeof env.GITHUB_TOKEN === 'string' && env.GITHUB_TOKEN.length > 10;
}

function b64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function mac(payload, env) {
  const k = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode('im-cms|' + env.ADMIN_PASSWORD),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(payload));
  return b64url(new Uint8Array(sig));
}

async function authed(request, env) {
  const raw = request.headers.get('Cookie') || '';
  const hit = raw.split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='));
  if (!hit) return false;
  const token = hit.slice(COOKIE.length + 1);
  const dot = token.lastIndexOf('.');
  if (dot < 1) return false;
  const body = token.slice(0, dot), sig = token.slice(dot + 1);
  let expected;
  try { expected = await mac(body, env); } catch (e) { return false; }
  if (sig.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff) return false;
  try {
    const p = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')));
    return !!(p && typeof p.exp === 'number' && p.exp > Date.now());
  } catch (e) { return false; }
}

function sameOrigin(request, url) {
  const o = request.headers.get('Origin') || request.headers.get('Referer') || '';
  if (!o) return false;
  try { return new URL(o).host === url.host; } catch (e) { return false; }
}

/* ---------------------------------------------------------------- 访客限流键（IP 哈希，不落明文） */

function clientIp(request) {
  const cf = String(request.headers.get('CF-Connecting-IP') || '').trim();
  if (cf) return cf;
  const xf = String(request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
  if (xf) return xf;
  return String(request.headers.get('x-real-ip') || '').trim() || 'unknown';
}

async function ipHash(request, env) {
  const raw = clientIp(request) + '|' + (env.RECENT_SALT || 'logoicon-recent-v1');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 32);
}

function cleanText(v, max) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, max);
}

function newId(now) {
  const rand = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  return String(now).padStart(14, '0') + '-' + rand;
}

function publicItem(v) {
  if (!v || typeof v !== 'object' || !v.id) return null;
  return {
    id: String(v.id),
    content: String(v.content || ''),
    name: String(v.name || ''),
    ts: Number(v.ts) || 0,
  };
}

export async function onRequest(ctx) {
  try {
    const { request, env } = ctx;
    const url = new URL(request.url);
    const method = request.method;
    const kv = kvOf(env);

    if (method === 'POST') {
      if (!kv) return json({ error: '服务暂不可用' }, 503);
      const origin = request.headers.get('Origin') || '';
      if (origin && !sameOrigin(request, url)) return json({ error: '请求来源不合法' }, 403);
      const len = Number(request.headers.get('Content-Length') || 0);
      if (len > MAX_BODY) return json({ error: '内容过长' }, 413);
      const text = await request.text();
      if (text.length > MAX_BODY) return json({ error: '内容过长' }, 413);
      let body;
      try { body = JSON.parse(text); } catch (e) { return json({ error: '请求体不是合法 JSON' }, 400); }
      const content = cleanText(body && body.content, MAX_CONTENT);
      const name = cleanText(body && body.name, MAX_NAME);
      if (!content) return json({ error: '内容不能为空' }, 400);

      const rlKey = RL_PREFIX + await ipHash(request, env);
      const used = Number(await kv.get(rlKey)) || 0;
      if (used >= RL_MAX) return json({ error: '提交过于频繁，请稍后再试' }, 429);
      await kv.put(rlKey, String(used + 1), { expirationTtl: RL_WINDOW });

      const now = Date.now();
      const id = newId(now);
      const item = { id, content, name, ts: now };
      await kv.put(PREFIX + id, JSON.stringify(item));
      return json({ ok: true, id });
    }

    if (method === 'GET') {
      if (!configured(env)) return json({ error: '在线 CMS 尚未配置' }, 503);
      if (!await authed(request, env)) return json({ error: '未登录' }, 401);
      if (!kv) return json({ ok: true, items: [], total: 0, configured: false });
      let keys = [];
      try {
        const listed = await kv.list({ prefix: PREFIX, limit: 1000 });
        keys = (listed && Array.isArray(listed.keys) ? listed.keys : [])
          .map(k => String(k && k.name || '')).filter(n => n.startsWith(PREFIX)).sort();
      } catch (e) { keys = []; }
      const take = keys.slice(-MAX_LIST);
      const items = (await Promise.all(take.map(k =>
        Promise.resolve().then(() => kv.get(k, { type: 'json' })).catch(() => null)
      ))).map(publicItem).filter(Boolean).reverse();
      return json({ ok: true, items, total: keys.length, configured: true });
    }

    if (method === 'DELETE') {
      if (!configured(env)) return json({ error: '在线 CMS 尚未配置' }, 503);
      if (!sameOrigin(request, url)) return json({ error: '请求来源不合法' }, 403);
      if (!await authed(request, env)) return json({ error: '未登录' }, 401);
      if (!kv) return json({ error: '服务暂不可用' }, 503);
      const id = String(url.searchParams.get('id') || '');
      if (!/^\d{14}-[a-z0-9]{1,12}$/.test(id)) return json({ error: '留言不存在' }, 400);
      await kv.delete(PREFIX + id);
      return json({ ok: true });
    }

    return json({ error: 'Method Not Allowed' }, 405);
  } catch (e) {
    return json({ error: '服务暂不可用' }, 500);
  }
}
