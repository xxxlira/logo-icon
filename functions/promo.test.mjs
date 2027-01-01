import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const cms = fs.readFileSync(new URL('./api/cms.js', import.meta.url), 'utf8');

test('前台：宣传图模块独立于相关图片，插在相关图片上方', () => {
  assert.ok(index.includes('function promoImagesOf(a)'), '独立读取函数');
  assert.ok(index.includes('function promoImagesSection(a)'), '独立渲染函数');
  const view = index.slice(index.indexOf('function viewApp(slug)'), index.indexOf('/* 点击详情页主图'));
  assert.ok(view.indexOf('promoImagesSection(a)') < view.indexOf('relatedImagesSection(a)'), '宣传图在相关图片前');
});

test('前台：宣传图空时不渲染 + 进度条 + 灯箱', () => {
  assert.ok(index.includes('if(!imgs.length)return \'\''), '空则不显示');
  assert.ok(index.includes('class="promo-track"') && index.includes('class="promo-thumb"'), '横排+进度条');
  assert.ok(index.includes('height:8px') && index.includes('border-radius:99px'), '进度条8px大圆角');
  assert.ok(index.includes('function wirePromoStrip()'), '进度条交互');
  assert.ok(index.includes('function openPromoLightbox'), '灯箱');
  assert.ok(index.includes("case 'promolb'"), '灯箱左右切换');
});

test('设计师官网按钮：首页同款外链图标+个人主页文案+多语言', () => {
  assert.ok(index.includes('${externalIconSVG()}${esc(t(\'personalHomepage\'))}'), '官网按钮带外链图标+个人主页文案');
  assert.ok(index.includes('personalHomepage:{en:'), 'i18n 字典定义 personalHomepage');
  const i18nData = fs.readFileSync(new URL('../i18n-data.js', import.meta.url), 'utf8');
  assert.ok(i18nData.includes('["个人主页","個人主頁","Personal homepage"'), 'I18N_ROWS 有个人主页多语言行');
});

test('设计师框：有/无设计师两状态都统一成 lifelog 样式(btn sm+14px)', () => {
  assert.ok(index.includes('<div class="ds-copy"><div class="ds-name">${bi(\'knowDesigner\')}'), '无设计师用 ds-copy/ds-name');
  assert.ok(index.includes('<button class="btn sm" data-act="suggestdesigner"'), '无设计师按钮用 btn sm(lifelog同款)');
  assert.ok(index.includes('<a class="btn sm" href="${esc(dsSite)}"'), '有设计师官网按钮也用 btn sm');
  assert.ok(index.includes('.ds-id{color:var(--muted-foreground);font-size:14px'), '副标题字号14px与lifelog一致');
  assert.ok(!index.includes('class="site-btn"'), '不再用 site-btn 小按钮');
});

test('渐进加载：缩略图先出图，高清后台淡入替换', () => {
  assert.ok(admin.includes('thumbUrl:thumbUrl'), '上传生成缩略图');
  assert.ok(index.includes('x.thumbUrl||x.url'), '前台优先用缩略图');
  assert.ok(index.includes('data-hd='), '高清路径挂在 data-hd');
  assert.ok(index.includes('function upgradePromoHD'), '后台升级高清');
  assert.ok(index.includes('promo-hd-fade'), '高清淡入动画');
  assert.ok(cms.includes("-thumb.' + td.ext"), 'CMS拆缩略图文件');
  assert.ok(cms.includes("f==='promothumb'") === false && admin.includes("f==='promothumb'"), 'applyPublishRefs映射thumbUrl');
});

test('路径识别：所有站点图片白名单都含 promo', () => {
  for (const [name, s] of [['index', index], ['admin', admin], ['cms', cms]]) {
    const bare = s.match(/\(icons\|thumbs\|related\)\\\//g) || [];
    assert.equal(bare.length, 0, name + ' 不能有不含 promo 的路径正则');
  }
  assert.ok(index.includes('(icons|thumbs|related|promo)\\/'), 'index isSitePath 含 promo');
});

test('前台：宣传图用 imgTag 复用点阵加载动画', () => {
  assert.ok(index.includes('imgTag(src,\'promo-img\''), '宣传图走 imgTag(渐进用缩略图src)');
  assert.ok(!index.includes('<img src="${esc(asset(x.url))}" alt="${esc(a.app.name)} 应用市场宣传图'), '不再手写 img');
});

test('前台：进度条不 hover 变色，灯箱切换不闪白', () => {
  assert.ok(!index.includes('.promo-sbar:hover .promo-thumb'), '进度条无 hover 变色');
  assert.ok(index.includes('function renderPromoLightbox(first)'), '灯箱分为首次/切换');
  assert.ok(index.includes("if($('#layer .promo-lightbox')){LB_NAV={list,i,name:PROMO_LB.name,render:()=>renderPromoLightbox()};renderPromoLightbox();return}"), '切换不重建DOM');
  assert.ok(index.includes('class="promo-lb-img"'), '独立图片元素');
  assert.ok(index.includes("img.style.opacity='0'") && index.includes("img.style.opacity='1'"), '淡入淡出过渡');
  assert.ok(index.includes('.promo-lb-img{') && index.includes('transition:opacity'), 'CSS过渡');
  assert.ok(index.includes('pre.onload=show'), '预加载后再显示');
});

test('前台：设计师框左侧两行+右侧官网按钮', () => {
  assert.ok(index.includes('class="ds-copy"') && index.includes('class="ds-name"') && index.includes('class="ds-id"'), '左侧两行');
  assert.ok(index.includes("class=\"btn sm\" href=\"${esc(dsSite)}\"") && index.includes("t('personalHomepage')"), '个人主页按钮用btn sm');
  assert.ok(!index.includes('社交平台ID：'), '去掉旧前缀');
});

test('后台：宣传图上传管理独立于相关图片', () => {
  assert.ok(admin.includes('function promoImagesOf(a)') && admin.includes('function promoImagesAdminHTML'), '后台独立管理');
  assert.ok(admin.includes("id:\'pm-file\'"), '独立上传控件');
  assert.ok(admin.includes('data-act="pmadd"') && admin.includes('data-act="pmfetch"'), '添加+拉取按钮');
  assert.ok(admin.includes('function addPromoImages') && admin.includes('function fetchPromoFromStore'), '上传与拉取函数');
  assert.ok(admin.includes("a.app.promoImages=list"), '写入独立字段');
});

test('发布去重：promoImages 参与 dedupe，空提交被跳过', () => {
  assert.ok(cms.includes("for (const pm of ((a && a.app && a.app.promoImages) || [])) {"), 'dedupe 含 promoImages');
  assert.ok(cms.includes("await tryReuse(pm, 'thumbUrl')"), 'dedupe 含缩略图');
  assert.ok(cms.includes('if (tree && tree.sha === baseCommit.tree.sha) return baseSha;'), '空提交跳过');
});

test('同步进度：分阶段文字+扫光进度条+等待计时', () => {
  assert.ok(admin.includes('syncStage') && admin.includes('syncStart'), '同步阶段字段');
  assert.ok(admin.includes('function setSync(stage,state,msg)'), '阶段更新helper');
  assert.ok(admin.includes('function startSyncTimer()'), '等待计时器');
  assert.ok(admin.includes('class="sync-progress"'), '进度条DOM');
  assert.ok(admin.includes('@keyframes sync-sweep'), '扫光动画');
  assert.ok(admin.includes("已等待 '+sec+' 秒"), '等待秒数');
});

test('发布重试：宣传图 dataURL 能对齐成相对路径，避免死循环', () => {
  assert.ok(admin.includes("(icons|thumbs|related|promo)\\/"), 'alignPublishedImages 的 SITE 正则含 promo');
  assert.ok(admin.includes('if(pendingPubId()&&hasIconDataURL(DB))await alignPublishedImages();'), '发布前先对齐已上传图片');
  assert.ok(admin.includes("for(const pm of ((a.app||{}).promoImages)||[])"), 'hasIconDataURL 检测 promo');
});

test('后台：宣传图保留高清（2800px 上限，如 1242x2688）', () => {
  assert.equal((admin.match(/2800\/Math\.max\(W,H\)/g) || []).length, 2, '两处压缩逻辑都提到 2800px');
  assert.ok(!admin.includes('1400/Math.max'), '不得再用 1400 上限压小图');
  assert.ok(admin.includes("toDataURL('image/webp',.9)"), 'webp 质量 0.9');
});

test('发布链路：promoImages 拆成 promo/ 静态文件', () => {
  assert.ok(admin.includes("'promo/'+zipName(a.app.slug)"), '后台导出拆文件');
  assert.ok(cms.includes("push('promo/' + name"), 'CMS 保存拆文件');
  assert.ok(cms.includes('(icons|thumbs|related|promo)'), 'CMS 白名单含 promo');
  assert.ok(cms.includes("field: 'promo'"), '引用映射');
});

test('后端：App Store 宣传图抓取 API 需鉴权', () => {
  assert.ok(cms.includes("action === 'promofetch'"), 'action 存在');
  assert.ok(cms.includes('async function fetchAppPromoUrls'), '抓取函数');
  assert.ok(cms.includes('/1290x2796bb.webp'), '请求高清版(宽x高都得给)');
  assert.ok(!cms.includes('/1290x0bb.'), '不能用 1290x0（Apple CDN 返回400）');
  assert.ok(cms.includes('PurpleSource'), '只取真实宣传图');
  assert.ok(cms.includes("src.replace(/\\/\\d+x\\d+[^/]*$/, '')"), '按base去重');
  const seg = cms.slice(cms.indexOf("action === 'promofetch'"), cms.indexOf("action === 'promofetch'") + 500);
  assert.ok(seg.includes('authed(request, env)'), '需登录');
});

test('大图灯箱：相关图片与宣传图支持左右热区点击与方向键切换', () => {
  for (const [name, html] of [['前台', index], ['后台', admin]]) {
    assert.ok(html.includes('class="lb-hot left" data-act="lbstep"'), name + '左侧点击热区');
    assert.ok(html.includes('class="lb-hot right" data-act="lbstep"'), name + '右侧点击热区');
    assert.ok(html.includes("case 'lbstep':case 'promolb':lbStep(+el.dataset.v);break;") || html.includes("case 'lbstep':lbStep(+el.dataset.v);break;"), name + '热区切换事件');
    assert.ok(html.includes("e.key==='ArrowLeft'||e.key==='ArrowRight'"), name + '键盘方向键切换');
    assert.ok(html.includes('function lbStep(n)') && html.includes('LB_NAV.i=(LB_NAV.i+n+'), name + '循环切换');
    assert.ok(html.includes('const pre=new Image();pre.onload=show;'), name + '预加载避免闪烁');
  }
  assert.ok(index.includes('LB_NAV={list,i,name:PROMO_LB.name'), '前台宣传图也接入通用切换');
});
