import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('主站导航：更新/关于/配色工具/图标榜单收进「更多」菜单', () => {
  assert.ok(html.includes('id="more-menu"'), '缺少更多菜单');
  assert.ok(html.includes('data-act="moretoggle"'), '缺少更多按钮');
  assert.ok(html.includes('case \'moretoggle\''), '缺少更多菜单点击处理');
  // 四项都在更多菜单里
  assert.ok(html.includes('href="#/app/updated"'), '缺少更新记录');
  assert.ok(html.includes('href="#/about"'), '缺少关于');
  assert.ok(html.includes('href="/tools/icon-palette-extractor"'), '缺少配色工具入口');
  assert.ok(html.includes('href="/best/productivity-app-icons"'), '缺少图标榜单入口');
  assert.ok(html.includes('updates:{'), '缺少 updates 文案');
});

test('主导航一级保留图标墙，配色工具/图标榜单收进更多菜单', () => {
  assert.ok(html.includes('href="#/wall"'), '图标墙应在主导航');
  // renderNav 中：更多菜单按钮与图标墙是 nav-right 的一级，配色工具/图标榜单只在 more-menu 内
  const renderNav = html.slice(html.indexOf('function renderNav()'), html.indexOf('function closeNavMenu'));
  assert.ok(renderNav.includes('data-act="moretoggle"'), '更多按钮应在主导航');
  // 配色工具/图标榜单在 renderNav 里只出现一次（在 more-menu 内），没有单独的一级入口
  const toolLinks = (renderNav.match(/href="\/tools\/icon-palette-extractor"/g) || []).length;
  const bestLinks = (renderNav.match(/href="\/best\/productivity-app-icons"/g) || []).length;
  assert.equal(toolLinks, 1, '配色工具应只在更多菜单出现一次');
  assert.equal(bestLinks, 1, '图标榜单应只在更多菜单出现一次');
});

test('入口链接是真实路径（整页跳转），不是 SPA 哈希路由', () => {
  const tool = /href="(\/tools\/icon-palette-extractor)"/.exec(html);
  assert.ok(tool && tool[1].startsWith('/'), '入口应为真实路径');
  const best = /href="(\/best\/productivity-app-icons)"/.exec(html);
  assert.ok(best && best[1].startsWith('/'));
});
