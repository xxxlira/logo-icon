/* 前台 HTML 路由。
   已知页面返回 index.html 且 HTTP 200；未知路径仍是同一套界面，但 HTTP 404。
   应用显示名、/apps/{slug}/1、旧风格 slug 301 到稳定地址。
   静态资源不进这里（见 _routes.json 的 exclude）；带扩展名的漏网请求原样交给 ASSETS。 */

import { SECURITY_HEADERS, HTML_CACHE, HTML_404_CACHE } from './lib/http-headers.js';
import { matchRoute, prepareIndex } from './lib/match-route.js';

let routeIndex;
let shell;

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

async function loadShell(env, origin) {
  if (shell) return shell;
  const res = await env.ASSETS.fetch(new Request(new URL('/index.html', origin)));
  if (!res.ok) throw new Error('index.html missing');
  shell = { body: await res.arrayBuffer(), etag: res.headers.get('etag') || '' };
  return shell;
}

function htmlResponse(file, status, request) {
  const headers = security(new Headers());
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', status === 404 ? HTML_404_CACHE : HTML_CACHE);
  const etag = responseEtag(file, status);
  if (etag) headers.set('ETag', etag);
  if (status === 404) headers.set('X-Robots-Tag', 'noindex');
  if (etag && etagMatches(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === 'HEAD' ? null : file.body, { status, headers });
}

function lastSegmentHasDot(pathname) {
  const seg = pathname.split('/').filter(Boolean).pop() || '';
  return seg.includes('.');
}

export async function onRequest(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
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
  let file;
  try {
    file = await loadShell(env, url.origin);
  } catch (e) {
    return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  return htmlResponse(file, hit.status === 404 ? 404 : 200, request);
}
