import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('筛选新增「平台」与「排序」两个 tab', () => {
  const nav = html.slice(html.indexOf('const allTabs=['), html.indexOf('const row1='));
  assert.ok(nav.includes("['type','平台']"), '缺少平台 tab');
  assert.ok(nav.includes("['sort','排序']"), '缺少排序 tab');
});

test('四种排序：更新时间正/倒序、上线时间正/倒序', () => {
  assert.ok(html.includes("order==='updated-asc'"), '缺少更新时间正序');
  assert.ok(html.includes("order==='updated-desc'"), '缺少更新时间倒序');
  assert.ok(html.includes("order==='date-asc'"), '缺少上线时间正序');
  assert.ok(html.includes("order==='date-desc'"), '缺少上线时间倒序');
  // 排序选项文案
  assert.ok(html.includes('更新时间 ↓') && html.includes('更新时间 ↑'));
  assert.ok(html.includes('上线时间 ↓') && html.includes('上线时间 ↑'));
});

test('类型筛选走查询参数，不进路径（边缘路由白名单不含 type/sort）', () => {
  assert.ok(html.includes("if(tab==='type'||tab==='sort')return base"), 'type/sort 不应生成路径段');
  assert.ok(html.includes("HOME_FILTER_KEYS=['tab'"), 'HOME_FILTER_KEYS 应含新键');
  assert.ok(html.includes("'type','order']"), '应清理 type/order 参数');
});

test('设计师统计按当前板块口径，且无匹配不显示', () => {
  assert.ok(html.includes('designerCount(d.slug,sectionVariantIcons(p))'), '设计师统计应传当前板块的全部变体');
  assert.ok(html.includes('.filter(o=>o.count>0)'), '无匹配设计师应过滤');
});

test('更新入口只在更多菜单，无外部更新按钮', () => {
  // updateBadgeHTML 只定义未调用（外部不再渲染更新按钮）
  const calls = (html.match(/updateBadgeHTML\(/g) || []).length;
  assert.equal(calls, 1, 'updateBadgeHTML 应只有定义、无调用');
  assert.ok(html.includes('id="more-menu"'), '更新入口应在更多菜单');
  assert.ok(html.includes('href="#/app/updated"'), '更多菜单内应保留更新记录');
});

test('排序/类型选项的 data-k 必须是 order/type（误用 designer 会导致空列表）', () => {
  const mapping = /const key=tab==='category'\?'category':tab==='color'\?'color':tab==='style'\?'style':tab==='type'\?'type':tab==='sort'\?'order':'designer';/.exec(html);
  assert.ok(mapping, 'key 映射必须包含 type→type、sort→order');
  assert.ok(html.includes("fpick")); // 确认 fpick 用 el.dataset.k 作为过滤键
  assert.ok(html.includes("p.set('tab',el.dataset.t);p.set(el.dataset.k,v)"), 'fpick 应以 dataset.k 为参数名');
});

test('排序/类型 tab 在生成的 URL 中保留 tab 参数（否则排序点了没反应）', () => {
  // 从 index.html 抽取 homePath / homeURL，用桩函数 urlLang 执行
  function extractFn(name, s) {
    const i = s.indexOf('function ' + name + '(');
    if (i < 0) throw new Error('缺少函数 ' + name);
    let d = 0, st = false;
    for (let j = i; j < s.length; j++) {
      if (s[j] === '{') { d++; st = true; }
      else if (s[j] === '}') { d--; if (st && d === 0) return s.slice(i, j + 1); }
    }
  }
  const src = extractFn('homePath', html) + '\n' + extractFn('homeURL', html);
  const { homeURL } = new Function('urlLang', src + '\nreturn { homeURL };')(() => 'zh');

  const sortUrl = homeURL(new URLSearchParams('tab=sort&order=date-asc&platform=app'));
  assert.ok(sortUrl.includes('tab=sort'), '排序 URL 必须保留 tab=sort');
  assert.ok(sortUrl.includes('order=date-asc'), '排序 URL 必须保留 order');

  const typeUrl = homeURL(new URLSearchParams('tab=type&type=ios&platform=app'));
  assert.ok(typeUrl.includes('tab=type'), '类型 URL 必须保留 tab=type');
  assert.ok(typeUrl.includes('type=ios'), '类型 URL 必须保留 type');

  // 传统分类 tab 仍走路径，不受影响
  const catUrl = homeURL(new URLSearchParams('tab=category&category=productivity&platform=app'));
  assert.ok(catUrl.includes('/category/productivity'), '分类仍走漂亮路径');
});

test('显式排序优先于自由探索洗牌（否则点排序毫无变化）', () => {
  // orderedIcons 中探索判断必须带 !order 条件
  assert.ok(html.includes('if(EXPLORE.on&&!order)return seededShuffle'), '探索不能覆盖显式排序');
  assert.ok(!html.includes('if(EXPLORE.on)return seededShuffle(list,EXPLORE.seed);'), '不应有无条件探索洗牌');
  // render 入口统一：只要带 order 就关探索（覆盖 ftab/fpick/fclear/直接打开URL所有路径）
  assert.ok(html.includes("p.get('order')&&EXPLORE.on)EXPLORE.set(false)"), '排序视图应统一关闭探索');
});

test('Web 板块隐藏类型与排序筛选，且不被残留参数过滤成空', () => {
  assert.ok(html.includes("k!=='type'&&k!=='sort'"), 'Web tab 应过滤掉类型/排序');
  assert.ok(html.includes("if(web)return (t==='category'"), 'Web 下 homeTab 应忽略类型/排序');
  assert.ok(html.includes("p.get('type')&&pf!=='web'"), 'Web 下类型过滤应跳过');
});

test('工具页采用主站设计规范', () => {
  assert.ok(html.length > 0);
  // 工具页在 generated-pages.js 里，单独校验
  const gp = fs.readFileSync(new URL('./lib/generated-pages.js', import.meta.url), 'utf8');
  assert.ok(gp.includes('class="hero"'), '工具页应有 hero 区');
  assert.ok(gp.includes('class="input search"'), '应用主站 input 规范');
  assert.ok(gp.includes('class="btn sm"'), '应用主站 btn 规范');
});
