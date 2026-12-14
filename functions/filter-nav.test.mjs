import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('筛选新增「类型」与「排序」两个 tab', () => {
  const nav = html.slice(html.indexOf('const tabs=['), html.indexOf('const row1='));
  assert.ok(nav.includes("['type','类型']"), '缺少类型 tab');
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
  assert.ok(html.includes('designerCount(d.slug,icons)'), '设计师统计应传当前板块 icons');
  assert.ok(html.includes('.filter(o=>o.count>0)'), '无匹配设计师应过滤');
});

test('更新入口只在更多菜单，无外部更新按钮', () => {
  // updateBadgeHTML 只定义未调用（外部不再渲染更新按钮）
  const calls = (html.match(/updateBadgeHTML\(/g) || []).length;
  assert.equal(calls, 1, 'updateBadgeHTML 应只有定义、无调用');
  assert.ok(html.includes('id="more-menu"'), '更新入口应在更多菜单');
  assert.ok(html.includes('href="#/app/updated"'), '更多菜单内应保留更新记录');
});

test('工具页采用主站设计规范', () => {
  assert.ok(html.length > 0);
  // 工具页在 generated-pages.js 里，单独校验
  const gp = fs.readFileSync(new URL('./lib/generated-pages.js', import.meta.url), 'utf8');
  assert.ok(gp.includes('class="hero"'), '工具页应有 hero 区');
  assert.ok(gp.includes('class="input search"'), '应用主站 input 规范');
  assert.ok(gp.includes('class="btn sm"'), '应用主站 btn 规范');
});
