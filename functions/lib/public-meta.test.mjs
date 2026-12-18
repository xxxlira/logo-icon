import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  STYLE_ALIASES, STYLE_FIX, buildRouteIndex, buildSitemapFiles, buildLlmsTxt, urlName,
} from './publish-meta.js';
import { matchRoute } from './match-route.js';

const db = JSON.parse(fs.readFileSync(new URL('../../site-db.json', import.meta.url), 'utf8'));
const index = buildRouteIndex(db);

test('style aliases keep the historical Chinese mapping', () => {
  assert.deepEqual(STYLE_ALIASES['玻璃'], ['gradient']);
  assert.deepEqual(STYLE_ALIASES['渐变'], ['minimal']);
  assert.deepEqual(STYLE_ALIASES['拟物'], ['glass']);
  assert.deepEqual(STYLE_ALIASES['拟人'], ['skeuomorphic']);
  assert.equal(STYLE_FIX.gradient.zh, '玻璃');
  assert.equal(STYLE_FIX.gradient.name, 'Glass');
  assert.equal(STYLE_FIX.minimal.zh, '渐变');
  assert.equal(STYLE_FIX.minimal.name, 'Gradient');
  assert.equal(STYLE_FIX.glass.name, 'Skeuomorphic');
  assert.equal(STYLE_FIX.skeuomorphic.name, 'Mascot');
});

test('display-name paths redirect to the stable slug', () => {
  assert.equal(urlName('Luma：活动与邀请'), 'Luma-活动与邀请');
  const hit = matchRoute('/apps/Luma-活动与邀请', index);
  assert.equal(hit.status, 301);
  assert.equal(hit.location, '/apps/luma');
  assert.equal(matchRoute('/apps/luma', index).status, 200);
  assert.deepEqual(matchRoute('/apps/luma/2', index), { status: 200 });
  const one = matchRoute('/apps/luma/1', index);
  assert.equal(one.status, 301);
  assert.equal(one.location, '/apps/luma');
  assert.equal(matchRoute('/en/apps/Luma-活动与邀请/2', index).location, '/en/apps/luma/2');
});

test('slug wins when a display name collides with it', () => {
  assert.equal(matchRoute('/apps/sleep', index).status, 200);
  assert.equal(matchRoute('/apps/Sleep', index).location, '/apps/sleep');
  assert.equal(matchRoute('/apps/sleep-2', index).status, 200);
});

test('unknown paths are 404 and real sections stay 200', () => {
  for (const path of ['/', '/about', '/wall', '/press', '/en', '/zh', '/zh/app/updated', '/app/category/social-networking', '/zh/app/style/flat', '/app/color/blue', '/admin', '/admin/apps/luma']) {
    assert.equal(matchRoute(path, index).status, 200, path);
  }
  assert.equal(matchRoute('/admin', index).shell, 'admin');
  assert.equal(matchRoute('/admin/apps/luma', index).shell, 'admin');
  assert.equal(matchRoute('/zh/admin', index).shell, 'admin');
  assert.equal(matchRoute('/', index).shell, undefined);
  for (const path of ['/this-page-should-not-exist-xyz-999', '/updates', '/apps/no-such-app', '/apps', '/about/extra', '/app/category/not-a-real-category', '/app/style/not-a-style', '/../secret']) {
    assert.equal(matchRoute(path, index).status, 404, path);
  }
  const legacy = matchRoute('/zh/web/style/three-d/more', index);
  assert.equal(legacy.status, 301);
  assert.equal(legacy.location, '/zh/web/style/3d/more');
  assert.equal(matchRoute('/apps/%E6%9C%AA%E7%9F%A5', index).status, 200);
});

test('sitemap lists apps, categories, styles, updates, and about', () => {
  const files = buildSitemapFiles(db);
  assert.ok(files['sitemap.xml']);
  assert.equal(files['sitemap.xml'].includes('<sitemapindex'), false);
  const xml = files['sitemap.xml'];
  assert.match(xml, /https:\/\/logoicon\.cn\/</);
  assert.match(xml, /\/about</);
  assert.match(xml, /\/zh\/app\/updated</);
  assert.match(xml, /\/zh\/app\/category\/social-networking</);
  assert.match(xml, /\/zh\/app\/style\/flat</);
  assert.match(xml, /\/apps\/luma</);
  assert.match(xml, /<lastmod>20\d\d-\d\d-\d\d<\/lastmod>/);
  const n = xml.split('<url>').length - 1;
  const colorPages = 11;
  const designerPages = db.designers.filter(d => {
    const ss = String((d && (d.slug || d.name)) || '').toLowerCase();
    return ss && db.apps.some(a => (a.icons || []).some(ic => {
      const x = ic && ic.designer;
      return x && String(x.slug || x.name || '').toLowerCase() === ss;
    }));
  }).length;
  assert.equal(n, 1 + 3 + 1 + db.categories.length + db.styles.length + colorPages + designerPages + db.apps.length + 2);
  const split = buildSitemapFiles(db, { limit: 2 });
  assert.match(split['sitemap.xml'], /<sitemapindex/);
  assert.ok(split['sitemap-1.xml']);
});

test('llms.txt uses live counts and the stable style scheme', () => {
  const icons = JSON.parse(fs.readFileSync(new URL('../../icons.json', import.meta.url), 'utf8'));
  const text = buildLlmsTxt(db, icons);
  assert.match(text, new RegExp(db.apps.length + ' 个应用'));
  assert.match(text, /\/apps\/\{slug\}/);
  assert.match(text, /玻璃/);
  assert.match(text, /slug `gradient`/);
  assert.doesNotMatch(text, /343 个应用/);
});
