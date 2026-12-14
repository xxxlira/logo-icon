import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveGeneratedPage, esc } from './generated-pages.js';

const db = JSON.parse(fs.readFileSync(new URL('../../site-db.json', import.meta.url), 'utf8'));

test('生成页导航与主站风格一致', () => {
  const p = resolveGeneratedPage('/tools/icon-palette-extractor', db);
  assert.ok(p.html.includes('class="nav-inner"'));
  assert.ok(p.html.includes('--accent:#2f6df6'), '应使用主站强调色');
  assert.ok(p.html.includes('Open Runde'), '应使用主站字体');
  assert.ok(p.html.includes('data-theme="dark"'), '应支持深色主题');
  assert.ok(p.html.includes('class="brand"'));
  // 导航含入口链接
  assert.ok(p.html.includes('配色工具') && p.html.includes('图标榜单') && p.html.includes('图标墙'));
  // 不应残留旧的紫色系
  assert.ok(!p.html.includes('#4f46e5'));
});

test('工具页：路由命中且生成自包含 HTML', () => {
  const p = resolveGeneratedPage('/tools/icon-palette-extractor', db);
  assert.ok(p);
  assert.equal(p.kind, 'tool');
  assert.ok(p.html.startsWith('<!doctype html>'));
  assert.ok(p.html.includes('App Icon Color Palette Extractor'));
  assert.ok(p.html.includes('<title>'));
  assert.ok(p.html.includes('application/ld+json'));
  assert.ok(p.html.includes('WebApplication'));
  assert.ok(!p.html.includes('src="https://cdn'));
  assert.ok(!p.html.includes('<link rel="stylesheet" href="http'));
});

test('工具页内嵌真实馆藏数据且已转义', () => {
  const p = resolveGeneratedPage('/tools/icon-palette-extractor', db);
  assert.ok(p.html.includes('id="tool-data"'));
  assert.ok(p.html.includes('type="application/json"'));
  assert.ok(!p.html.includes('<script>') || p.html.includes('tool-data'));
  // 数据里若含 < 必须被转义成 \u003c
  const m = /<script id="tool-data" type="application\/json">([\s\S]*?)<\/script>/.exec(p.html);
  assert.ok(m);
  assert.ok(!m[1].includes('</script>'));
  const data = JSON.parse(m[1]);
  assert.equal(data.length, db.apps.filter(a => a && a.app && a.app.slug && a.icons && a.icons[0] && String(a.icons[0].url || '') && !String(a.icons[0].url || '').startsWith('data:')).length);
});

test('工具页包含可工作的交互元素', () => {
  const p = resolveGeneratedPage('/tools/icon-palette-extractor', db);
  for (const id of ['q', 'grid', 'preview', 'swatches', 'cssout', 'copyall', 'copycss', 'download', 'similar']) {
    assert.ok(p.html.includes('id="' + id + '"'), '缺少元素 ' + id);
  }
  assert.ok(p.html.includes('getImageData'), '缺少 Canvas 取色');
  assert.ok(p.html.includes('navigator.clipboard'), '缺少复制功能');
});

test('榜单页：有效分类生成独立页面', () => {
  const cat = db.categories.find(c => c && c.slug === 'productivity');
  assert.ok(cat);
  const p = resolveGeneratedPage('/best/productivity-app-icons', db);
  assert.ok(p);
  assert.equal(p.kind, 'best');
  assert.ok(p.html.includes(cat.name + ' 图标人气榜'));
  assert.ok(p.html.includes('CollectionPage'));
  assert.ok(p.html.includes('ItemList'));
  assert.ok(p.html.includes('BreadcrumbList'));
});

test('榜单页内嵌真实图标数据并含爱心投票逻辑', () => {
  const expected = db.apps.filter(a => a && a.app && (a.app.categories || []).some(c => String(c.slug).toLowerCase() === 'productivity')).length;
  const p = resolveGeneratedPage('/best/productivity-app-icons', db);
  assert.ok(p.html.includes('>' + expected + ' 枚') || p.html.includes(expected + ' 枚'));
  assert.ok(p.html.includes('id="votewall"'), '缺少榜单容器');
  assert.ok(p.html.includes('/api/votes'), '缺少投票接口调用');
  assert.ok(p.html.includes('heartbtn'), '缺少爱心按钮');
  assert.ok(p.html.includes('logoicon_uid'), '缺少匿名 ID');
  assert.ok(p.html.includes('.sort('), '缺少按票数排序');
  assert.ok(p.html.includes('/apps/'));
});

test('榜单页匿名ID去重：一个用户可对多图标点赞但同一图标只一次', () => {
  const p = resolveGeneratedPage('/best/productivity-app-icons', db);
  // 前端用 liked 数组 includes 判重，op 区分 like/unlike
  assert.ok(p.html.includes('liked.indexOf(x.s)>=0'));
  assert.ok(p.html.includes("op=on?'unlike':'like'"));
});

test('榜单页：未知分类与错误路径不命中', () => {
  assert.equal(resolveGeneratedPage('/best/nonexistent-category-app-icons', db), null);
  assert.equal(resolveGeneratedPage('/best/productivity', db), null);
  assert.equal(resolveGeneratedPage('/tools/unknown', db), null);
  assert.equal(resolveGeneratedPage('/apps/slug', db), null);
});

test('尾斜杠归一化命中', () => {
  assert.ok(resolveGeneratedPage('/tools/icon-palette-extractor/', db));
  assert.ok(resolveGeneratedPage('/best/productivity-app-icons/', db));
});

test('HTML 转义正确', () => {
  assert.equal(esc('A & <b> "q" \'x\''), 'A &amp; &lt;b&gt; &quot;q&quot; &#39;x&#39;');
});
