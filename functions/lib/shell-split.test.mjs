import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CATALOG_FILES } from './http-headers.js';

const root = new URL('../../', import.meta.url);
const pub = fs.readFileSync(new URL('index.html', root), 'utf8');
const admin = fs.readFileSync(new URL('admin.html', root), 'utf8');

test('public html does not ship the admin implementation', () => {
  assert.equal(pub.includes('function adminShell'), false);
  assert.equal(pub.includes('function viewAdmin'), false);
  assert.equal(pub.includes('function publishNow'), false);
  assert.equal(pub.includes('function probeCMS'), false);
  assert.equal(pub.includes('function syncOnlineDB'), false);
  assert.equal(pub.includes('id="kubai-sprite"'), false);
  assert.equal(pub.includes('.admin-shell{'), false);
  assert.match(pub, /function viewHome/);
  assert.match(pub, /function renderNav/);
  assert.match(pub, /<script src="\/i18n-data\.js"><\/script>/);
  const i18n = fs.readFileSync(new URL('../../i18n-data.js', import.meta.url), 'utf8');
  assert.match(i18n, /const I18N_ROWS/);
  assert.match(pub, /loadExternalSiteDB\(/);
  assert.equal(pub.includes("href=\"#/admin"), false);
  assert.equal(pub.includes("'#/admin'"), false);
});

test('admin editor can link to a public app without the public shell', () => {
  assert.match(admin, /function appPath\(/);
  assert.equal(admin.includes('const I18N_ROWS'), false);
  assert.equal(admin.includes('function viewHome'), false);
  assert.equal(admin.includes('function renderNav'), false);
});

test('admin entry is chinese-only and does not boot the public shell', () => {
  assert.equal(admin.includes('const I18N_ROWS'), false);
  assert.equal(admin.includes('const I18N ='), false);
  assert.equal(admin.includes('function viewHome'), false);
  assert.equal(admin.includes('function renderNav'), false);
  assert.equal(admin.includes('function viewWall'), false);
  assert.equal(admin.includes('loadExternalSiteDB('), false);
  assert.match(admin, /function viewCloudLogin/);
  assert.match(admin, /function probeCMS/);
  assert.match(admin, /打开前台/);
  assert.match(admin, /href="\/">打开前台/);
  assert.match(admin, /<meta name="robots" content="noindex">/);
  assert.match(admin, /id="site-db"/);
  assert.match(admin, /name="site-db-version"/);
  assert.doesNotMatch(admin, /syncOnlineDB\(\{silent:true\}\);\s*syncOnlineDB/);
});

test('catalog json is marked cacheable for the edge helper', () => {
  for (const path of ['/site-db.json', '/manifest.json', '/icons.json', '/openapi.json', '/route-index.json']) {
    assert.ok(CATALOG_FILES[path], path);
    assert.match(CATALOG_FILES[path].cache, /s-maxage=\d+/);
    assert.match(CATALOG_FILES[path].cdn, /s-maxage=\d+/);
  }
  assert.match(CATALOG_FILES['/site-db.json'].cache, /max-age=60/);
  assert.equal(CATALOG_FILES['/site-db.json'].cors, true);
});

test('split documents are smaller than the old combined shell', () => {
  assert.ok(pub.length < 360000, 'public ' + pub.length);
  assert.ok(admin.length < 360000, 'admin ' + admin.length);
  assert.ok(pub.length + admin.length > 400000);
});
