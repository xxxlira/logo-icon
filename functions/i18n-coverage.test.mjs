import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const data = fs.readFileSync(new URL('../i18n-data.js', import.meta.url), 'utf8');
const rowsDecl = data.match(/const I18N_ROWS = \[[\s\S]*?\];/)[0];
const rowsBlock = rowsDecl.slice(rowsDecl.indexOf('[') + 1, rowsDecl.lastIndexOf(']'));
const rows = [...rowsBlock.matchAll(/\[((?:"(?:[^"\\]|\\.)*",){14}"(?:[^"\\]|\\.)*")\]/g)]
  .map(m => [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(x => x[1]));
const keys = new Set(rows.map(r => r[0]));
const LANGS = ['zh-CN','zh-TW','en','ja','ko','es','fr','de','pt','ru','it','nl','tr','ar','hi'];

/* 关键：必须真正执行数组声明。行间漏逗号会让 ["a"]["b"] 变成属性访问，
   正则看不出问题，但浏览器运行时报 "Cannot read properties of undefined" → 白屏。 */
test('I18N_ROWS 是可执行的合法数组（防漏逗号导致白屏）', () => {
  const ctx = {};
  vm.createContext(ctx);
  assert.doesNotThrow(() => vm.runInContext(rowsDecl + '\nthis.rows = I18N_ROWS;', ctx));
  const live = ctx.rows;
  assert.ok(Array.isArray(live), 'I18N_ROWS 必须是数组');
  assert.ok(live.length >= 180, `数组行数异常: ${live.length}`);
  assert.ok(live.every(r => Array.isArray(r) && r.length === 15), '每行必须 15 列');
  assert.equal(typeof live.find(r => r[0] === '配色工具')?.[14], 'string', '配色工具行可正常读取');
});

test('I18N_ROWS 每行 15 列且无重复 key', () => {
  assert.ok(rows.length >= 180, '映射表应覆盖足够文案');
  for (const r of rows) assert.equal(r.length, 15, `${r[0]} 应有 15 种语言`);
  assert.equal(keys.size, rows.length, '不应有重复 key');
});

test('t() 产出的导航文案都已国际化', () => {
  for (const k of ['配色工具','图标榜单','更多'])
    assert.ok(keys.has(k), `${k} 应可在切换语言时翻译`);
});

test('详情页与筛选栏固定文案已国际化', () => {
  const required = [
    '关于作者','同开发者应用','已登记设计师','个人网站','暂无更新记录',
    '未设置风格','未设置类型','搜索 APP 名称','关闭搜索','已下载',
    '独立开发者','排序','精选展示','网站 Logo','未提供','暂无展示图标',
    '没有找到匹配的应用','补充设计师署名','图标预览',
  ];
  for (const k of required) assert.ok(keys.has(k), `${k} 应已收录`);
});

test('下载与提示文案已国际化', () => {
  for (const k of ['选择格式与尺寸后下载','查看当日更新，按图片上传时间排序','社交平台链接或设计师个人网站'])
    assert.ok(keys.has(k), `${k} 应已收录`);
});

test('变量模板覆盖动态文案', () => {
  assert.ok(keys.has('{x} 图标预览'), '图标预览动态文案');
  assert.ok(keys.has('放大查看{x}图标'), '放大查看动态文案');
  assert.ok(keys.has('＋ 更多 ({n})'), '更多计数动态文案');
});

test('语言列表与映射列数一致', () => {
  assert.equal(LANGS.length, 15);
  assert.ok(index.includes('const I18N_LANGS = ['));
  assert.ok(index.includes('<script src="/i18n-data.js"></script>'), 'index.html 同步加载独立词表');
});

test('界面固定文案与模板已收录（留言、搜索、空态、筛选标题）', () => {
  const required = [
    'AI 搜索','打开菜单','平台','节日','Web网站','设计稿','全部节日',
    '按{x}排序','{x}筛选','｜','、','{n} 个应用','{n} 枚图标','{n} 枚节日图标','{n} 个品牌','{n} 枚设计','· {n} 张',
    '{n} / {n} · 应用市场宣传图','{x} · 更新 {x}','{x} · 历史版本','查看第 {n} 张宣传图','上一张','下一张',
    '正在理解你的描述…','相关图标数量：{n}','理解为：','没找到匹配的图标','本地语义解析','搜索结果',
    '还没有品牌设计','馆藏还是空的','页面加载遇到问题','重新加载',
    '留言 / 提意见','提点意见？或者只是想留言','这里输入内容','留个名字（选填）','请填写此内容。','提交中…','已收到，谢谢你的留言','提交失败，请稍后再试',
  ];
  for (const k of required) assert.ok(keys.has(k), `${k} 应已收录`);
  for (const r of rows) for (let i = 1; i < 15; i++) assert.ok(r[i] && r[i].trim(), `${r[0]} 第 ${i + 1} 列不能为空`);
});
