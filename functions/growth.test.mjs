import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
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
  assert.ok(index.includes("case 'dlformat'"), '应有格式选择联动');
  assert.ok(index.includes('panel.querySelector(\'[data-act="dlformat"].on\')?.dataset.format'), '下载时读取当前选中格式');
  assert.ok(!index.includes('更多尺寸 / 格式'), '旧的两个按钮文案应移除');
});

test('按钮为 token 化拟物组件：五变体/五材质层/两尺寸', () => {
  // size unit 用 --u 表达，md=1px / lg=16/14 / sm=12/14
  assert.ok(index.includes('--u:1px; --label:14px'), 'md 基准 u=1px');
  assert.ok(index.includes('.btn.lg{--u:1.142857143px;--label:16px}'), 'lg 尺寸存在');
  assert.ok(index.includes('.btn.sm{--u:.857142857px;--label:12px;'), 'sm 兼容尺寸存在');
  // 五变体
  for (const v of ['primary','secondary','tertiary','ghost','text'])
    assert.ok(index.includes('.btn.'+v+'{'), '应有 '+v+' 变体');
  // 五材质层：face/edge/highlight/shade/drop 全部 token 化
  assert.ok(index.includes('linear-gradient(180deg,var(--face-a),var(--face-b))'), 'face 渐变');
  assert.ok(index.includes('--edge:') && index.includes('--hi:') && index.includes('--lo:'), 'edge/高光/暗部 token');
  assert.ok(index.includes('--drop-1:') && index.includes('--drop-2:'), '双层投影 token');
  // 状态：pressed 用等量 inset 层 + translateY，focus-visible，disabled
  assert.ok(index.includes('.btn:active{transform:translateY(var(--u))'), 'pressed 位移');
  assert.ok(index.includes('var(--press-hi),var(--press-line)'), 'pressed 等量 inset 层');
  assert.ok(index.includes('.btn:focus-visible{outline:'), 'focus-visible 焦点态');
  assert.ok(index.includes('.btn:disabled{opacity:.45'), 'disabled 态');
  // 所有长度按 u 缩放（高度/圆角/内边距）
  assert.ok(index.includes('height:calc(40*var(--u))') && index.includes('border-radius:calc(10*var(--u))'), '尺寸按 u 缩放');
});

test('详情页变体可切换：默认图标非数组首枚时 URL 仍唯一', () => {
  // 取一个「默认图标不是 icons[0]」的应用构造场景
  const app = db.apps.find(a => {
    const d = a.icons.find(i => i.type === 'default' && !i.archivedAt);
    return d && a.icons[0] && a.icons[0].id !== d.id;
  });
  assert.ok(app, '测试库应存在默认图标非首枚的应用');
  const def = app.icons.find(i => i.type === 'default' && !i.archivedAt);
  const other = app.icons[0];

  // 从 index.html 提取相关函数，注入 DB 与参数化 route()
  function fn(name) {
    const i = index.indexOf('function ' + name + '(');
    const st = index.indexOf('{', i); let d = 0;
    for (let j = st; j < index.length; j++) {
      if (index[j] === '{') d++;
      else if (index[j] === '}') { d--; if (d === 0) return index.slice(i, j + 1); }
    }
  }
  const slug = app.app.slug;
  const ctx = { URLSearchParams };
  vm.createContext(ctx);
  vm.runInContext(
    'const DB=' + JSON.stringify(db) + ';\n' +
    'let __q="";\n' +
    'function route(){return {path:"/apps/'+slug+'",p:new URLSearchParams(__q)}}\n' +
    'function __setQ(s){__q=s}\n' +
    [fn('appBySlug'), fn('urlName'), fn('defaultIcon'), fn('appPath'), fn('currentDetailIcon')].join('\n') +
    '\nthis.api={appPath,currentDetailIcon,__setQ};', ctx);
  const { appPath, currentDetailIcon, __setQ } = ctx.api;
  const urlDef = appPath(slug, def.id);
  const urlOther = appPath(slug, other.id);
  assert.notEqual(urlDef, urlOther, '默认图标与其它变体的 URL 必须不同，否则点击无反应');
  assert.equal(urlDef, '/apps/' + encodeURIComponent(slug), '默认图标走干净地址');
  assert.ok(urlOther.includes('icon=' + other.id), '非默认变体用 icon id 定位');
  __setQ('icon=' + encodeURIComponent(other.id));
  assert.equal(currentDetailIcon()?.id, other.id, '带 id 参数应解析到该变体');
  __setQ('');
  assert.equal(currentDetailIcon()?.id, def.id, '无参数应解析到默认图标');
});
