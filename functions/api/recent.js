/* 最近搜索 API —— 按访客 IP 维度存储（Cloudflare KV）

   路由（Pages 文件系统自动路由）：
     GET  /api/recent             读取当前 IP 最近 3 天的搜索词（最多 8 条）
     POST /api/recent { q }      写入一条搜索词（去重、倒序、最多保留 30 条）

   身份：Cloudflare CF-Connecting-IP（回退 X-Forwarded-For / X-Real-IP）；
        只把 IP 做 SHA-256 哈希后截取作为 KV 键的一部分，不落明文 IP。
   存储：复用现有 LOGOICON_VOTES KV 绑定，键 h:<hash>，TTL = 3 天（每次写入续期）。
   缓存：private, no-store，防止边缘/CDN 把某个 IP 的历史串给其他访客。
   降级：KV 未绑定时 GET 返回 { recent: [], configured: false }，前端回退本地历史。 */

import { SECURITY_HEADERS } from '../lib/http-headers.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};
const BINDING = 'LOGOICON_VOTES';
const HIST_DAYS = 3;
const TTL = HIST_DAYS * 86400;
const MAX_ITEMS = 30;
const MAX_RETURN = 8;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      ...SECURITY_HEADERS,
      ...CORS,
    },
  });
}

function kvOf(env) {
  return env && env[BINDING] && typeof env[BINDING].get === 'function' ? env[BINDING] : null;
}

function clientIp(request) {
  const cf = String(request.headers.get('CF-Connecting-IP') || '').trim();
  if (cf) return cf;
  const xf = String(request.headers.get('x-forwarded-for') || '').trim();
  const first = xf.split(',')[0].trim();
  if (first) return first;
  return String(request.headers.get('x-real-ip') || '').trim() || 'unknown';
}

async function ipKey(request, env) {
  const raw = clientIp(request) + '|' + (env.RECENT_SALT || 'logoicon-recent-v1');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  return 'h:' + hex.slice(0, 32);
}

function clean(arr, now = Date.now()) {
  const cut = now - HIST_DAYS * 86400000;
  const seen = new Set();
  const out = [];
  if (!Array.isArray(arr)) return out;
  for (const x of arr) {
    if (!x || typeof x.q !== 'string') continue;
    const q = x.q.trim().slice(0, 100);
    const ts = Number(x.ts) || 0;
    if (!q || ts < cut || seen.has(q)) continue;
    seen.add(q);
    out.push({ q, ts });
  }
  return out.sort((a, b) => b.ts - a.ts).slice(0, MAX_ITEMS);
}

function strings(arr) {
  return arr.slice(0, MAX_RETURN).map(x => x.q);
}

export async function onRequest(ctx) {
  const { request, env } = ctx;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const kv = kvOf(env);
  if (!kv) return json({ recent: [], configured: false }, 200);
  const key = await ipKey(request, env);

  if (request.method === 'GET') {
    const raw = await kv.get(key, { type: 'json' });
    return json({ recent: strings(clean(raw)), configured: true });
  }

  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); }
    catch (e) { return json({ error: '请求体不是合法 JSON' }, 400); }
    const q = String(body && body.q || '').trim().slice(0, 100);
    if (!q) return json({ error: '搜索词不能为空' }, 400);
    const now = Date.now();
    const arr = clean(await kv.get(key, { type: 'json' }), now);
    const i = arr.findIndex(x => x.q === q);
    if (i >= 0) arr.splice(i, 1);
    arr.unshift({ q, ts: now });
    const list = arr.slice(0, MAX_ITEMS);
    await kv.put(key, JSON.stringify(list), { expirationTtl: TTL });
    return json({ recent: strings(list), configured: true });
  }

  return json({ error: 'Method Not Allowed' }, 405);
}
