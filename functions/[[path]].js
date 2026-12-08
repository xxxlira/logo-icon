/* HTML 路由。
   已知前台页面返回 index.html 且 HTTP 200；未知路径仍是前台界面，但 HTTP 404。
   /admin 及其子路径返回 admin.html，不把前台壳子先塞给后台。
   应用显示名、/apps/{slug}/1、旧风格 slug 301 到稳定地址。
   馆藏 JSON 也走这里，用 Cache API 放进边缘；其余带扩展名的请求原样交给 ASSETS。 */

import { SECURITY_HEADERS, HTML_CACHE, HTML_404_CACHE, CATALOG_FILES } from './lib/http-headers.js';
import { matchRoute, prepareIndex } from './lib/match-route.js';

let routeIndex;
const shells = new Map();

function security(headers) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  return headers;
}

function responseEtag(file, status) {
  if (!file.etag) return '';
  if (status !== 404) return file.etag;
  /* 200 和 404 共用同一份 HTML。ETag 必须带上状态，否则一条地址从 404 变成
     已发布应用时，浏览器会拿旧 404 的 304，继续把新页面当成不存在。 */
  return 'W/"404-' + file.etag.replace(/^W\//, '').replace(/"/g, '') + '"';
}

function etagMatches(header, etag) {
  if (!header || !etag) return false;
  return header.split(',').some(s => s.trim() === etag);
}

async function loadIndex(env, origin) {
  if (routeIndex) return routeIndex;
  try {
    const res = await env.ASSETS.fetch(new Request(new URL('/route-index.json', origin)));
    if (!res.ok) return null;
    routeIndex = prepareIndex(await res.json());
    return routeIndex;
  } catch (e) {
    return null;
  }
}

async function loadShell(env, origin, name) {
  const cached = shells.get(name);
  if (cached) return cached;
  const res = await env.ASSETS.fetch(new Request(new URL(name, origin)));
  if (!res.ok) throw new Error(name + ' missing');
  const file = { body: await res.arrayBuffer(), etag: res.headers.get('etag') || '' };
  shells.set(name, file);
  return file;
}

function htmlResponse(file, status, request, opts) {
  const headers = security(new Headers());
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', status === 404 ? HTML_404_CACHE : HTML_CACHE);
  const etag = responseEtag(file, status);
  if (etag) headers.set('ETag', etag);
  if (status === 404 || (opts && opts.noindex)) headers.set('X-Robots-Tag', 'noindex');
  if (etag && etagMatches(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === 'HEAD' ? null : file.body, { status, headers });
}

function lastSegmentHasDot(pathname) {
  const seg = pathname.split('/').filter(Boolean).pop() || '';
  return seg.includes('.');
}

/* JSON 不是默认可缓存扩展名，静态资源会一直 DYNAMIC。这里用 colo 的 Cache API
   把馆藏目录留下来。X-Catalog-Cache 是我们自己的命中标记；CF-Cache-Status 仍可能
   被平台改回 DYNAMIC，因为扩展名本身不在默认缓存列表里。 */
async function catalogResponse(request, env, url) {
  const spec = CATALOG_FILES[url.pathname];
  if (!spec) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: security(new Headers({ Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' })),
    });
  }
  const key = new Request(url.origin + url.pathname + url.search, { method: 'GET' });
  let hit = null;
  try { hit = await caches.default.match(key); } catch (e) { hit = null; }
  if (hit) return finishCatalog(hit, 'HIT', request);
  const asset = await env.ASSETS.fetch(new Request(new URL(url.pathname, url.origin), { method: 'GET' }));
  const headers = new Headers(asset.headers);
  headers.set('Content-Type', spec.type);
  headers.set('Cache-Control', spec.cache);
  headers.set('CDN-Cache-Control', spec.cdn);
  if (spec.cors) headers.set('Access-Control-Allow-Origin', '*');
  headers.set('X-Content-Type-Options', 'nosniff');
  security(headers);
  const body = await asset.arrayBuffer();
  const fresh = new Response(body, { status: asset.status, headers });
  if (asset.ok) {
    try { await caches.default.put(key, fresh.clone()); } catch (e) { /* 缓存写失败仍返回源 */ }
  }
  return finishCatalog(fresh, asset.ok ? 'MISS' : 'BYPASS', request);
}

function finishCatalog(res, status, request) {
  const headers = new Headers(res.headers);
  headers.set('X-Catalog-Cache', status);
  headers.set('CF-Cache-Status', status);
  const etag = headers.get('etag') || '';
  if (etag && etagMatches(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers });
  }
  if (request.method === 'HEAD') return new Response(null, { status: res.status, headers });
  return new Response(res.body, { status: res.status, headers });
}

export async function onRequest(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  /* 分享图已改名为 /og-v6.png。缺失的静态文件会被 Pages 回退成首页 HTML 200，
     爬虫还会把旧地址当成一张图。这里直接 404，查询参数也算在内。 */
  if (url.pathname === '/og.png') {
    const headers = security(new Headers({
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': HTML_404_CACHE,
      'X-Robots-Tag': 'noindex',
    }));
    return new Response(request.method === 'HEAD' ? null : 'Not Found', { status: 404, headers });
  }
  if (CATALOG_FILES[url.pathname]) return catalogResponse(request, env, url);
  if (lastSegmentHasDot(url.pathname)) {
    return env.ASSETS.fetch(request);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: security(new Headers({ Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' })),
    });
  }
  const index = await loadIndex(env, url.origin);
  const hit = matchRoute(url.pathname, index || { slugs: null });
  if (hit.status === 301 && hit.location) {
    const dest = new URL(hit.location, url.origin);
    dest.search = url.search;
    const headers = security(new Headers());
    headers.set('Location', dest.toString());
    headers.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    return new Response(null, { status: 301, headers });
  }
  const shellName = hit.shell === 'admin' ? '/admin.html' : '/index.html';
  let file;
  try {
    file = await loadShell(env, url.origin, shellName);
  } catch (e) {
    return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  return htmlResponse(file, hit.status === 404 ? 404 : 200, request, { noindex: hit.shell === 'admin' });
}
