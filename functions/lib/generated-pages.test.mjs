import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveGeneratedPage, esc } from './generated-pages.js';

const db = JSON.parse(fs.readFileSync(new URL('../../site-db.json', import.meta.url), 'utf8'));

test('生成页导航与主站风格一致', () => {
  const p = resolveGeneratedPage('/tools/icon-palette-extractor', db);
  assert.ok(p.html.includes('class="nav-inner"'));
  assert.ok(p.html.includes('--accent:#2f6df6'), '应使用主站强调色');
  assert.ok(p.html.includes('--font:"Open Runde"'), '应使用主站字体');
  assert.ok(p.html.includes('Open Runde Fallback'), '应有度量覆盖的回退字体');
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

test('榜单页：/best 生成全量单一榜单', () => {
  const p = resolveGeneratedPage('/best', db);
  assert.ok(p);
  assert.equal(p.kind, 'best');
  assert.ok(p.html.includes('CollectionPage'));
  assert.ok(p.html.includes('ItemList'));
  assert.ok(p.html.includes('BreadcrumbList'));
  assert.ok(p.html.includes('App Icon Ranking'));
});

test('榜单页内嵌全部图标数据并含爱心投票逻辑', () => {
  const p = resolveGeneratedPage('/best', db);
  assert.ok(p.html.includes('id="votewall"'), '缺少榜单容器');
  assert.ok(p.html.includes('/api/votes'), '缺少投票接口调用');
  assert.ok(p.html.includes('heartbtn'), '缺少爱心按钮');
  assert.ok(p.html.includes('logoicon_uid'), '缺少匿名 ID');
  assert.ok(p.html.includes('.sort('), '缺少按票数排序');
  // 内嵌数据条数 = 全部 App（无分类筛选）
  const m = /var ITEMS=(\[[\s\S]*?\]);/.exec(p.html);
  assert.ok(m, '应内嵌 ITEMS 数据');
  const data = JSON.parse(m[1]);
  assert.equal(data.length, db.apps.filter(a => a && a.app && a.app.slug).length);
});

test('榜单页无筛选、无说明文字、无配色色块', () => {
  const p = resolveGeneratedPage('/best', db);
  // 只检查榜单数据项里没有色板字段（导航里的「配色工具」文字不算）
  const i = p.html.indexOf('var ITEMS=');
  assert.ok(i >= 0, '应内嵌 ITEMS');
  const dataText = p.html.slice(i, p.html.indexOf('var uidKey', i));
  assert.ok(!dataText.includes('"p":') && !dataText.includes('"palette"'), '图标数据项不应含色板字段');
  assert.ok(!p.html.includes('class="dots"'), '不应有色板色块');
  assert.ok(!p.html.includes('About this collection'), '不应有说明文字');
  assert.ok(!p.html.includes('Common styles'), '不应有筛选/风格文字');
  assert.ok(!p.html.includes('class="stat"'), '不应有统计筛选块');
  assert.ok(!p.html.includes('id="votehint"'), '不应有说明提示文字');
  // 保留图标名与爱心
  assert.ok(p.html.includes('class="appname"'));
  assert.ok(p.html.includes('class="heartbtn'));
});

test('榜单页匿名ID去重：一个用户可对多图标点赞但同一图标只一次', () => {
  const p = resolveGeneratedPage('/best', db);
  assert.ok(p.html.includes('liked.indexOf(x.s)>=0'));
  assert.ok(p.html.includes("op=on?'unlike':'like'"));
});

test('旧分类榜单路径不再命中', () => {
  assert.equal(resolveGeneratedPage('/best/productivity-app-icons', db), null);
  assert.equal(resolveGeneratedPage('/best/nonexistent-category-app-icons', db), null);
  assert.equal(resolveGeneratedPage('/tools/unknown', db), null);
  assert.equal(resolveGeneratedPage('/apps/slug', db), null);
});

test('/best 尾斜杠归一化命中', () => {
  assert.ok(resolveGeneratedPage('/best/', db));
});

test('HTML 转义正确', () => {
  assert.equal(esc('A & <b> "q" \'x\''), 'A &amp; &lt;b&gt; &quot;q&quot; &#39;x&#39;');
});

test('生成页默认展示 type=default 图标，不被变体或历史版本顶掉', () => {
  const withExtra = db.apps.find(a => (a.icons || []).some(i => i.type === 'historical' || i.type === 'variant')
    && (a.icons || []).some(i => i.type === 'default' && !i.archivedAt));
  assert.ok(withExtra, '应有同时包含默认版本与变体/历史版本的应用');
  const def = withExtra.icons.find(i => i.type === 'default' && !i.archivedAt);
  for (const path of ['/best', '/tools/icon-palette-extractor']) {
    const p = resolveGeneratedPage(path, db);
    assert.ok(p.html.includes(def.url), path + ' 应使用默认版本缩略图 ' + def.url);
  }
});
