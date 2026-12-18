/* 图标爱心投票 API —— Cloudflare KV 存储

   路由（Pages 文件系统自动路由）：
     GET  /api/votes?slugs=a,b,c&uid=<匿名ID>   批量取票数 + 当前用户点过哪些
     POST /api/votes  { slug, uid, op: 'like'|'unlike' }   点赞/取消

   身份：浏览器匿名 ID（前端 localStorage 生成的 UUID），不是登录。
   去重：KV 里每个 uid 存一个 Set（用 JSON 数组），同一图标只能点一次；
         "不限制喜欢图标数量" = 一个 uid 可对多个不同 slug 点赞。
   容错：KV 未绑定时 GET 返回全 0、POST 返回 503，前端优雅降级，不影响站点。

   KV 键设计：
     v:<slug>        → 票数字符串（整数）
     u:<uid>         → 该用户点过赞的 slug 数组 JSON
   并发安全：KV 是最终一致，票数用 read-modify-write，极低频率下足够；
   去重以 u:<uid> 为准（同一 uid 对同 slug 的重复 POST 幂等）。 */

import { SECURITY_HEADERS } from '../lib/http-headers.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};
const BINDING = 'LOGOICON_VOTES';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const UID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
/* 榜单是全量单页（/best），图标数可达 800+。上限必须覆盖全部图标，
   否则排序靠后的图标拿不到票数、点赞红心也会丢失（历史 bug：上限 200）。 */
const MAX_SLUGS = 1000;

function json(obj, status = 200, cache) {
  const h = { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...CORS };
  if (cache) h['Cache-Control'] = cache;
  return new Response(JSON.stringify(obj), { status, headers: h });
}
function kvOf(env) {
  return env && env[BINDING] && typeof env[BINDING].get === 'function' ? env[BINDING] : null;
}
async function getCount(kv, slug) {
  const raw = await kv.get('v:' + slug);
  const n = parseInt(raw || '0', 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
async function getUserLikes(kv, uid) {
  const raw = await kv.get('u:' + uid, { type: 'json' });
  return Array.isArray(raw) ? raw : [];
}

export async function onRequest(ctx) {
  const { request, env } = ctx;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const kv = kvOf(env);
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const allSlugs = String(url.searchParams.get('slugs') || '').split(',').map(s => s.trim()).filter(s => SLUG_RE.test(s));
    const uid = String(url.searchParams.get('uid') || '');
    const validUid = UID_RE.test(uid) ? uid : '';
    if (!kv) {
      return json({ votes: {}, liked: [], configured: false }, 200, 'public, max-age=30');
    }
    /* liked 用全量 slugs 过滤，不受票数查询上限影响：用户点过赞的图标即使
       排在 200 名之后，红心也必须保留。票数只统计前 MAX_SLUGS 个，防 URL 过长滥用。 */
    const liked = validUid ? (await getUserLikes(kv, validUid)).filter(s => allSlugs.includes(s)) : [];
    const slugs = allSlugs.slice(0, MAX_SLUGS);
    const counts = {};
    await Promise.all(slugs.map(async s => { counts[s] = await getCount(kv, s); }));
    return json({ votes: counts, liked, configured: true }, 200, 'public, max-age=30');
  }

  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); }
    catch (e) { return json({ error: '请求体不是合法 JSON' }, 400); }
    const slug = String(body.slug || '');
    const uid = String(body.uid || '');
    const op = body.op === 'unlike' ? 'unlike' : 'like';
    if (!SLUG_RE.test(slug)) return json({ error: 'slug 不合法' }, 400);
    if (!UID_RE.test(uid)) return json({ error: '用户标识不合法' }, 400);
    if (!kv) return json({ error: '投票存储未配置', configured: false }, 503);

    const likes = await getUserLikes(kv, uid);
    const has = likes.includes(slug);
    let count = await getCount(kv, slug);

    if (op === 'like') {
      if (has) {
        // 幂等：已点过直接返回当前票数，不重复计数
        return json({ ok: true, voted: false, count, configured: true });
      }
      likes.push(slug);
      count = count + 1;
    } else {
      if (!has) return json({ ok: true, voted: false, count, configured: true });
      const i = likes.indexOf(slug);
      if (i >= 0) likes.splice(i, 1);
      count = Math.max(0, count - 1);
    }

    await kv.put('v:' + slug, String(count));
    await kv.put('u:' + uid, JSON.stringify(likes));
    return json({ ok: true, voted: true, count, configured: true });
  }

  return json({ error: 'Method Not Allowed' }, 405);
}
