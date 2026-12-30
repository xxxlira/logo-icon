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
  assert.ok(html.includes('href="/best"'), '缺少图标榜单入口');
  assert.ok(html.includes('updates:{'), '缺少 updates 文案');
});

test('主导航一级保留图标墙，配色工具/图标榜单收进更多菜单', () => {
  assert.ok(html.includes('href="#/wall"'), '图标墙应在主导航');
  // renderNav 中：更多菜单按钮与图标墙是 nav-right 的一级，配色工具/图标榜单只在 more-menu 内
  const renderNav = html.slice(html.indexOf('function renderNav()'), html.indexOf('function closeNavMenu'));
  assert.ok(renderNav.includes('data-act="moretoggle"'), '更多按钮应在主导航');
  // 配色工具/图标榜单在 renderNav 里只出现一次（在 more-menu 内），没有单独的一级入口
  const toolLinks = (renderNav.match(/href="\/tools\/icon-palette-extractor"/g) || []).length;
  const bestLinks = (renderNav.match(/href="\/best"/g) || []).length;
  assert.equal(toolLinks, 1, '配色工具应只在更多菜单出现一次');
  assert.equal(bestLinks, 1, '图标榜单应只在更多菜单出现一次');
});

test('更新记录已移出一级导航，收进更多菜单', () => {
  const renderNav = html.slice(html.indexOf('function renderNav()'), html.indexOf('function closeNavMenu'));
  const primary = /<div class="nav-primary">([\s\S]*?)<\/div>/.exec(renderNav);
  assert.ok(primary, '应有 nav-primary');
  assert.ok(!primary[1].includes('updateBadgeHTML'), '更新记录不应在一级导航');
  assert.ok(primary[1].includes('APP') && primary[1].includes('品牌设计') && !primary[1].includes('>Web</a>'), '一级导航为 APP + 品牌设计');
  // 更多菜单里保留更新记录（带徽标）
  assert.ok(renderNav.includes('#/app/updated'), '更新记录应在更多菜单');
  assert.ok(renderNav.includes('more-badge'), '更新数量徽标应显示在更多菜单');
});

test('加载动画点阵避开导航栏，且有波点不消失的兜底', () => {
  // 点阵绘制时按导航矩形跳过
  assert.ok(html.includes('img.imgfx-on') && html.includes('background-image:radial-gradient'), '点阵画在图片自身背景，不会溢出或盖导航');
  assert.ok(!html.includes('id="fx-layer"'), '无全屏点阵canvas');
  // decode 卡住时的超时兜底
  assert.ok(html.includes('setTimeout(reveal,2500)'), '应有 decode 超时兜底');
  // 缓存命中直接出图
  assert.ok(html.includes('imgHasRealImage'), '应有缓存命中检查');
  // 新方案点阵随 imgfx-on class 移除自动消失，无需清屏
});

test('入口链接是真实路径（整页跳转），不是 SPA 哈希路由', () => {
  const tool = /href="(\/tools\/icon-palette-extractor)"/.exec(html);
  assert.ok(tool && tool[1].startsWith('/'), '入口应为真实路径');
  const best = /href="(\/best)"/.exec(html);
  assert.ok(best && best[1].startsWith('/'));
});

test('固定 Logo 悬停投影限制在圆形内', () => {
  assert.ok(html.includes('.brand{position:relative;isolation:isolate;overflow:hidden;border-radius:50%'), '圆形裁剪悬停光晕');
  assert.ok(html.includes('bl-glow'), '保留晶体微光层');
  assert.ok(html.includes('.brand:hover .bl-glow{opacity:.42;transform:scale(1.12)}'), '悬停光晕调淡且不外扩');
});

test('顶部搜索框背景与悬停色与导航按钮一致', () => {
  assert.ok(html.includes('border-radius:22px;background:rgba(0,0,0,.05);color:#8a8a8a;font-size:14px;text-align:left;transition:background .15s,color .15s}'), '搜索框底色同 .nav-link');
  assert.ok(html.includes('.nav-search-btn:hover{background:rgba(0,0,0,.08);color:#262626}'), '浅色悬停同 .nav-link:hover');
  assert.ok(html.includes('html[data-theme="dark"] .nav-search-btn,\nhtml[data-theme="dark"] .nav.menu-open .nav-search-btn{background:rgba(255,255,255,.06);color:#bdbdb6}'), '深色底色同 .nav-link');
  assert.ok(html.includes('html[data-theme="dark"] .nav-search-btn:hover{background:rgba(255,255,255,.12);color:#f4f4f2}'), '深色悬停同 .nav-link:hover');
  assert.ok(!html.includes('.nav-search-btn:hover{background:#fff'), '浅色悬停不再用纯白');
});
