import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveSeoMeta } from './lib/seo-meta.js';
import { buildSitemapFiles } from './lib/publish-meta.js';

const db = JSON.parse(fs.readFileSync(new URL('../site-db.json', import.meta.url), 'utf8'));
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('配色目录页有独立 SEO', () => {
  const m = resolveSeoMeta(db, '/zh/app/color/blue');
  assert.ok(m, '蓝色页应有 SEO meta');
  assert.ok(m.title.includes('蓝色') && m.title.includes('Blue'));
  assert.ok(m.canonical.includes('/zh/app/color/blue'));
  assert.ok(m.description.toLowerCase().includes('blue'));
  const bad = resolveSeoMeta(db, '/zh/app/color/notacolor');
  assert.equal(bad, null, '未知配色不应注入');
});

test('设计师目录页有独立 SEO', () => {
  const d = db.designers[0];
  const m = resolveSeoMeta(db, '/zh/app/designer/' + encodeURIComponent(d.slug || d.name));
  assert.ok(m, '设计师页应有 SEO meta');
  assert.ok(m.title.includes(d.name));
  assert.ok(m.canonical.includes('/app/designer/'));
});

test('sitemap 包含配色与设计师目录页', () => {
  const sm = buildSitemapFiles(db)['sitemap.xml'];
  const colorPages = (sm.match(/\/app\/color\//g) || []).length;
  const designerPages = (sm.match(/\/app\/designer\//g) || []).length;
  assert.equal(colorPages, 11, '应有 11 个配色页');
  assert.ok(designerPages >= 1, '应有设计师页');
});

test('详情页下载矩阵支持多尺寸与格式', () => {
  assert.ok(index.includes('function downloadIcon(url,name,hd,size,format)'), '下载函数应支持 size/format');
  assert.ok(index.includes("format==='webp'?'webp':'png'"), '应支持 webp');
  assert.ok(index.includes('data-size="${sz}"'), '应有尺寸按钮');
  assert.ok(index.includes('data-format="webp"') && index.includes('data-format="png"'), '应有格式按钮');
  assert.ok(index.includes('dl-panel'), '应有下载面板');
  assert.ok(index.includes('el.dataset.size,el.dataset.format'), '点击应传递参数');
});
