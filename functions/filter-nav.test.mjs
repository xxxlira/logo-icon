import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('筛选新增「平台」与「排序」两个 tab', () => {
  assert.ok(html.includes("const DEFAULT_APP_TAB_ORDER=['all','indie','category','color','style','type','designer','sort','festival'];"), '默认 APP 筛选项含平台与排序');
  assert.ok(html.includes("type:'平台',designer:'设计师',sort:'排序'"), '缺少平台/排序文案');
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
  assert.ok(html.includes("if(tab==='type'||tab==='sort'||tab==='festival')return base"), 'type/sort 不应生成路径段');
  assert.ok(html.includes("HOME_FILTER_KEYS=['tab'"), 'HOME_FILTER_KEYS 应含新键');
  assert.ok(html.includes("'type','order','festival','industry','brandstyle','brandcolor','brandsort']"), '应清理 type/order 与品牌筛选参数');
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
  assert.ok(html.includes("tab==='sort'?'order':tab==='festival'?'festival'"), 'key 映射必须包含 type→type、sort→order、festival→festival');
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

test('APP/Web 合并为 APP，平台显示全部平台', () => {
  assert.ok(html.includes('const SHOW_BRAND_NAV=false;') && html.includes('${SHOW_BRAND_NAV?`<a') && !html.includes('>Web</a>'), '导航暂只显示 APP，品牌设计入口可通过开关展示');
  assert.ok(!html.includes("if(pf==='app')out=out.filter(i=>!isWebPlatform"), 'APP 不再排除 Web 图标');
  assert.ok(html.includes("if(p.get('type'))out=out.filter(i=>i.platform===p.get('type'));"), '平台筛选覆盖全部平台');
});

test('品牌设计独立筛选项 + 纯图片瀑布流 + 后台两套排序', () => {
  assert.ok(html.includes('function brandFilterNav(p){'), '品牌设计独立筛选栏');
  assert.ok(html.includes('function brandWaterfallHTML(list){') && html.includes('class="pin-card"') && html.includes('function layoutPinGrid('), 'Pinterest 最短列纯图片瀑布流');
  assert.ok(html.includes('function brandHeroHTML(){') && html.includes('<h1>brand logo</h1>') && html.includes('data-act="explorebrand"'), '品牌页顶部与 APP 一致');
  assert.ok(!html.includes('brand-cap') && !html.includes('brand-stage'), '卡片不展示文字');
  assert.ok(html.includes('DEFAULT_BRAND_TAB_ORDER') && html.includes('DEFAULT_APP_TAB_ORDER'), '两套独立顺序配置');
  assert.ok(html.includes('cleanTabOrder(DB.settings.filterTabOrder,DEFAULT_APP_TAB_ORDER)'), '前台按配置顺序渲染 APP 筛选项');
  const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(admin.includes('function initTabOrder(){') && admin.includes('id="to-list-app"') && admin.includes('id="to-list-brand"'), '后台两套排序面板');
  assert.ok(admin.includes('function viewAdminBrandEdit(id){') && admin.includes('id="admin-pin-grid"'), '后台瀑布流与详情编辑页');
  assert.ok(admin.includes('brand-detail-card') && admin.includes('class="back"'), '独立详情工作台布局');
  assert.ok(admin.includes('function paletteSwatchesHTML(') && admin.includes('paletteFromUrl(thumbUrl)'), '相关配色从图片自动识别');
  assert.ok(admin.includes('id="bd-palette"') && admin.includes('class="swatch"') && admin.includes("case 'copyhex'"), '与APP一致的色卡组件与点击复制');
  assert.ok(!admin.includes("id=\"bd-palette\" value=") && !admin.includes('相关配色</span><input'), '不再手工输入相关配色');
  assert.ok(html.includes("BRAND_TAB_LABELS={all:'全部图标',industry:'分类',brandstyle:'风格',brandcolor:'配色',brandsort:'排序'}"), '品牌筛选文案按要求修改');
  assert.ok(html.includes('const tabLabels=') && admin.includes('sort-label') && admin.includes('brandTabLabels'), '后台可编辑文案与排序');
  assert.ok(admin.includes('id="bd-name"') && admin.includes('id="bd-style"') && admin.includes('id="bd-industry"') && admin.includes('id="bd-source"') && admin.includes('id="bd-palette"'), '品牌设计五项字段');
  assert.ok(admin.includes('data-act="brandnew"') && !admin.includes('case \'uploadbrand\':'), '删除快捷上传，按钮跳详情页');
  assert.ok(admin.includes('case \'branddeletedetail\':'), '详情页可删除');
  assert.ok(admin.includes('brandDesigns'), '品牌设计数据随发布写入');
});

test('工具页采用主站设计规范', () => {
  assert.ok(html.length > 0);
  // 工具页在 generated-pages.js 里，单独校验
  const gp = fs.readFileSync(new URL('./lib/generated-pages.js', import.meta.url), 'utf8');
  assert.ok(gp.includes('class="hero"'), '工具页应有 hero 区');
  assert.ok(gp.includes('class="input search"'), '应用主站 input 规范');
  assert.ok(gp.includes('class="btn sm"'), '应用主站 btn 规范');
});

test('节日版 Logo：变体级标注、空节日自动隐藏、同款网格（不含节日内排序）', () => {
  assert.ok(html.includes("festival:'节日'") && html.includes("const DEFAULT_FESTIVALS="), '筛选项新增节日与默认节日');
  assert.ok(html.includes('function orderedFestivals(p){') && html.includes('festivalRows()'), '只取节日变体');
  assert.ok(html.includes('iconBrowseRow') && html.includes('festival:ic.festival||null'), '节日标注挂在变体级');
  assert.ok(html.includes('filter(f=>byName.get(f)>0)'), '无内容的节日自动隐藏');
  assert.ok(!html.includes('data-act="festsort"') && html.includes('DEFAULT_SORT_OPTIONS'), '节日内不提供排序入口，一级排序保留');
  assert.ok(html.includes('festOrder.indexOf(a.festival)-festOrder.indexOf(b.festival)||iconUpdateStamp(b)-iconUpdateStamp(a)'), '节日内默认顺序按真实编辑时间倒序，不再按设计日期');
  assert.ok(html.includes('const canonFestival=(v,list)=>{') && html.includes('normalizeFestivalTags(DB);') && html.includes("canonFestival(p.get('festival'))"), '节日别名（圣诞/圣诞节、中秋/中秋节）载入时归一化，筛选按归一化名称匹配');
  const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(admin.includes('id="iu-festival"') && admin.includes('i.festival=$(\'#iu-festival\')?.value||null;'), '后台变体编辑可标注节日');
  assert.ok(admin.includes('function initFestivalAdmin(){') && admin.includes('id="fest-order-list"') && admin.includes('id="sort-order-list"'), '后台节日与排序选项管理');
});

test('图标更新日期独立字段，收录日期保留不共用', () => {
  assert.ok(html.includes("date:{en:'Updated Date',zh:'更新日期'}"), '前台图标日期文案改为更新日期');
  assert.ok(html.includes("updatedDate:ic.updatedDate||''"), '图标行带独立 updatedDate');
  assert.ok(html.includes("function iconUpdateStamp(row){const e=editTime(row);return e||Date.parse(row&&row.updatedDate||'')||0}"), '更新时间排序优先真实编辑时钟，缺省回退更新日期');
  const cms = fs.readFileSync(new URL('./api/cms.js', import.meta.url), 'utf8');
  assert.ok(cms.includes("updatedDate: ic.updatedDate || ''"), 'icons.json 输出 updatedDate');
  const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(admin.includes('id="iu-date" value="${(i.updatedDate||\'\').slice(0,10)}"'), '编辑图标弹窗改更新日期');
  assert.ok(admin.includes("i.updatedDate=$('#iu-date').value||'';"), '保存独立更新日期');
  assert.ok(admin.includes("i.updatedDate=v||'';markIconUpdated(a,i);"), 'setIconDate 写更新日期');
  assert.ok(admin.includes("i.updatedDate=updToday();i.updatedAt=nowISO();"), '换图推进更新日期');
  assert.ok(admin.includes('date:collectedDateOf(a),updatedDate:'), '新增图标保留收录日期并另写更新日期');
  assert.ok(admin.includes('function applyCollectionDate(a,d){'), '收录日期逻辑保留');
});
