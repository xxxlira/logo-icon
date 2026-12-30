import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

function extractFn(name, s) {
  const i = s.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('缺少 ' + name);
  let d = 0, st = false;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') { d++; st = true; }
    else if (s[j] === '}') { d--; if (st && d === 0) return s.slice(i, j + 1); }
  }
}

test('首屏分批渲染：gridHTML 接受 limit，首批有限节点', () => {
  assert.ok(html.includes('function gridHTML(icons,tab,limit)'), 'gridHTML 应有 limit 参数');
  assert.ok(html.includes('const HOME_BATCH_SIZE=80'), '首批 80 个');
  assert.ok(html.includes('Math.min(limit==null?icons.length:limit,icons.length)'), '按 limit 截断');
  const g = extractFn('gridHTML', html).replace(/if\(!icons\.length\)\{[\s\S]*?\n  \}/, 'if(!icons.length)return "EMPTY";');
  const stub = 'function columns(){return 8};function appPath(s){return s};function esc(s){return s};function asset(u){return u};function placeholderFor(){return ""};const FX_TRANSPARENT="";function imgTag(u,c,a,e,p){return p?"<img fetchpriority=high>":"<img class=lazy-img>"}';
  const { gridHTML } = new Function(stub + g + '\nreturn { gridHTML };')();
  const icons = Array.from({ length: 793 }, (_, i) => ({ url: '/t/' + i, app: { slug: 's' + i, name: 'N' + i }, id: 'i' + i }));
  const first = gridHTML(icons, 'all', 80);
  const two = gridHTML(icons, 'all', 160);
  assert.equal((first.match(/<a class="tile"/g) || []).length, 80, '首批应为 80 个');
  assert.equal((two.match(/<a class="tile"/g) || []).length, 160, '两批应为 160 个');
  assert.ok(gridHTML(icons, 'all', undefined).includes('<a class="tile"'), 'limit 缺省应渲染全部');
});

test('滚动哨兵追加批次，并在筛选/探索时重置', () => {
  assert.ok(html.includes('function wireHomeSentinel'), '应有滚动哨兵');
  assert.ok(html.includes('function appendHomeBatch'), '应有追加批次');
  assert.ok(html.includes('HOME_BATCH.limit>=HOME_BATCH.total'), '全部加载后停止');
  assert.ok(html.includes('resetHomeBatch();'), 'render 入口应重置批次');
  assert.ok(html.includes('case \'explore\''), '探索分支存在');
  const explore = html.slice(html.indexOf("case 'explore'"), html.indexOf("case 'fpick'"));
  assert.ok(explore.includes('resetHomeBatch()'), '探索换一批应重置批次');
});

test('首屏图片高优先级，其余懒加载', () => {
  assert.ok(html.includes('fetchpriority="high"'), '应有高优先级标记');
  assert.ok(html.includes('ri<2'), '仅前两行高优先级');
  const img = extractFn('imgTag', html);
  const stub = 'function placeholderFor(){return ""};function asset(u){return u};const PLACEHOLDER="";const FILE_MODE=false;const FX_TRANSPARENT="";function esc(s){return String(s)}';
  const f = new Function(stub + img + '\nreturn { imgTag };')();
  const high = f.imgTag('/a.webp', '', 'A', false, true);
  const lazy = f.imgTag('/b.webp', '', 'B', false, false);
  assert.ok(high.includes('fetchpriority="high"') && high.includes('loading="eager"'), '首屏图应高优先级且立即加载');
  assert.ok(lazy.includes('class="lazy-img') && lazy.includes('data-src='), '其余图应懒加载');
});

test('发布提速：前置等待缩短 + 并发写 blob + 目录树缓存', () => {
  const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  const cms = fs.readFileSync(new URL('./api/cms.js', import.meta.url), 'utf8');
  assert.ok(admin.includes('const PRE_PROBE_BUDGET=6000;'), '前置核对预算降到 6s');
  assert.ok(admin.includes('CMS_GET_TIMEOUT=15000;') && admin.includes('PRE_VERIFY_TIMEOUT=12000'), 'GET 超时缩短');
  assert.ok(!admin.includes("cmsGet('session',PRE_SESSION_TIMEOUT).catch(e=>{preErr=e;return null}),\n      verifyPublish(pubId),\n      alreadySynced()"), '前置核对不再下载 1.1MB 清单');
  assert.ok(admin.includes('if(!(o.refs&&o.refs.length))await alignPublishedImages();'), '发布成功后不再重复拉清单');
  assert.ok(cms.includes('const BATCH_SIZE = 16;') && cms.includes('const CONC = 5;'), '并发写 blob 且单批 16 张');
  assert.ok(cms.includes('async function repoTree(env)'), '目录树缓存');
});

test('详情页变体丝滑切换（无缩放）+ 变体名称', () => {
  assert.ok(html.includes('.detail-main img.imgfx-in{animation:none}'), '详情主图跳过缩放揭示动画');
  assert.ok(html.includes('function smoothDetailSwap(prevSrc){'), '变体切换走 crossfade');
  assert.ok(html.includes("pre.className='img-prev'") && html.includes("'img-cur'"), '旧图留底淡出、新图淡入');
  assert.ok(html.includes('class="variant-name">${esc(i.variantName||\'默认\')}'), '变体图下显示变体名称');
  assert.ok(html.includes("imgTag(ic?.url,'',a.app.name,true)"), '详情主图直接加载避免占位闪烁');
});

test('发布批次控制最终提交子请求不超 Cloudflare 50 上限', () => {
  const cms = fs.readFileSync(new URL('./api/cms.js', import.meta.url), 'utf8');
  assert.ok(cms.includes('const BATCH_SIZE = 16;'), '每批图片降到 16 张');
  assert.ok(cms.includes('const FINAL_IMAGE_CAP = 10;'), '最终提交最多带 10 张图');
  assert.ok(cms.includes('remaining > BATCH_SIZE || remaining > FINAL_IMAGE_CAP'), '超限先走 [CI Skip] 图片批');
  assert.ok(cms.includes('const items = (needChunk ? [] : images)'), '最终批只写剩余图片');
});

test('前后台变体均按图标更新日期从大到小排列', () => {
  assert.ok(html.includes("all=a.icons.filter(i=>!i.archivedAt).sort((x,y)=>iconTime(y)-iconTime(x))"), '前台全部变体按更新日期降序');
  const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(admin.includes("a.icons.slice().sort((x,y)=>iconTime(y)-iconTime(x)).map(i=>iconEditHTML(a,i))"), '后台变体按更新日期降序');
});

test('变体切换不被规范URL的序号覆盖（?icon=id 精确定位）', () => {
  assert.ok(!html.includes("idx>1?'/'+idx:''"), '规范URL不再追加1基序号路径段');
  assert.ok(html.includes('旧版 /apps/name/N 链接仍由 route() 兼容解析'), '保留旧数字链接兼容');
});
