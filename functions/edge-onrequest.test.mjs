import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onRequest } from './[[path]].js';

const read = p => fs.readFileSync(new URL('../' + p, import.meta.url));
const files = {
  '/index.html': read('index.html'),
  '/admin.html': read('admin.html'),
  '/route-index.json': read('route-index.json'),
  '/site-db.json': read('site-db.json'),
  '/icons.json': read('icons.json'),
  '/manifest.json': read('manifest.json'),
  '/openapi.json': read('openapi.json'),
};

const env = {
  ASSETS: {
    fetch(req) {
      const path = new URL(req.url).pathname;
      const body = files[path];
      if (!body) return new Response('Not Found', { status: 404 });
      return new Response(body, { status: 200, headers: { etag: 'W/"asset-' + path.replace(/\W/g, '') + '"' } });
    },
  },
};

const get = async (path, headers) => {
  const res = await onRequest({ request: new Request('https://logoicon.cn' + path, { headers }), env });
  return { res, text: await res.text() };
};

const db = JSON.parse(files['/site-db.json'].toString('utf8'));
const slugA = db.apps[0].app.slug;
const slugB = db.apps[1].app.slug;
const nameA = db.apps[0].app.name;

test('详情页返回 200 且 HTML 已注入独立 SEO 元素', async () => {
  const { res, text } = await get('/apps/' + slugA);
  assert.equal(res.status, 200);
  assert.ok(text.includes('<title>' + nameA.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;') + ' Icon'));
  assert.ok(text.includes('<link rel="canonical" href="https://logoicon.cn/apps/' + slugA + '">'));
  assert.ok(text.includes('application/ld+json'));
  assert.ok(text.includes('seo-index-card'));
  assert.equal(res.headers.get('X-Robots-Tag'), null);
});

test('两个详情页的 ETag 不同，避免 304 串页', async () => {
  const a = await get('/apps/' + slugA);
  const b = await get('/apps/' + slugB);
  const ea = a.res.headers.get('etag');
  const eb = b.res.headers.get('etag');
  assert.ok(ea && eb);
  assert.notEqual(ea, eb);
});

test('同一页带正确 If-None-Match 返回 304', async () => {
  const first = await get('/apps/' + slugA);
  const second = await get('/apps/' + slugA, { 'if-none-match': first.res.headers.get('etag') });
  assert.equal(second.res.status, 304);
});

test('未知 slug 仍返回 404 且带 noindex，不注入正文', async () => {
  const { res, text } = await get('/apps/this-app-does-not-exist-9999');
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('X-Robots-Tag'), 'noindex');
  assert.ok(!text.includes('seo-index-card'));
});

test('首页保留原有 meta，不被注入', async () => {
  const { res, text } = await get('/');
  assert.equal(res.status, 200);
  assert.ok(text.includes('<title>logo icon</title>'));
  assert.ok(!text.includes('seo-index-card'));
});

test('显示名 301 跳转仍正常', async () => {
  const alias = JSON.parse(files['/route-index.json'].toString('utf8'));
  const from = Object.keys(alias.alias)[0];
  const res = await onRequest({ request: new Request('https://logoicon.cn/apps/' + encodeURIComponent(from)), env });
  assert.equal(res.status, 301);
  assert.ok(res.headers.get('location').includes('/apps/' + alias.alias[from]));
});

test('工具页通过边缘函数返回独立 HTML', async () => {
  const { res, text } = await get('/tools/icon-palette-extractor');
  assert.equal(res.status, 200);
  assert.ok(text.includes('<!doctype html>'));
  assert.ok(text.includes('App Icon Color Palette Extractor'));
  assert.ok(text.includes('id="tool-data"'));
  assert.ok(!text.includes('data-manifest="1"'), '不应走 SPA 壳');
});

test('榜单页通过边缘函数返回独立 HTML', async () => {
  const { res, text } = await get('/best');
  assert.equal(res.status, 200);
  assert.ok(text.includes('App Icon Ranking'));
  assert.ok(text.includes('ItemList'));
  assert.ok(text.includes('id="votewall"'));
  assert.ok(!text.includes('data-manifest="1"'));
});

test('旧分类榜单路径返回 404', async () => {
  const { res } = await get('/best/productivity-app-icons');
  assert.equal(res.status, 404);
});

test('JSON 馆藏文件仍走原逻辑', async () => {
  const { res, text } = await get('/icons.json');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.ok(JSON.parse(text).icons.length > 0);
});
