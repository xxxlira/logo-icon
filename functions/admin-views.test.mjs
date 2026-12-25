import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function extractFn(name, s) {
  const i = s.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('缺少函数 ' + name);
  let d = 0, st = false;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') { d++; st = true; }
    else if (s[j] === '}') { d--; if (st && d === 0) return s.slice(i, j + 1); }
  }
}

test('快速上传模块已删除', () => {
  assert.ok(!admin.includes('async function quickUpload'), 'quickUpload 函数应删除');
  assert.ok(!admin.includes("case 'quickupload'"), 'quickupload 事件应删除');
  assert.ok(!admin.includes('<h2>快速上传'), '不应再有快速上传模块标题');
  assert.ok(!admin.includes('qu-file') && !admin.includes('qu-app'), '快速上传表单应删除');
});

test('应用管理改为二级导航：列表/导入/更新提醒', () => {
  assert.ok(admin.includes("appView:'list'"), '应有 appView 状态');
  assert.ok(admin.includes("data-act=\"appview\" data-v=\"list\""), '应用列表 tab');
  assert.ok(admin.includes("data-act=\"appview\" data-v=\"import\""), 'App Store 导入 tab');
  assert.ok(admin.includes("data-act=\"appview\" data-v=\"updates\""), '更新提醒 tab');
  assert.ok(admin.includes("case 'appview'"), '应有切换处理');
  assert.ok(admin.includes("ADMIN.appView==='import'"), '导入视图分支');
  assert.ok(admin.includes("ADMIN.appView==='updates'"), '更新视图分支');
});

test('二级导航 seg 使用圆角胶囊与规范字号', () => {
  assert.ok(admin.includes('.admin-shell .seg{'), '应有 seg 样式定义');
  assert.ok(admin.includes('border-radius:999px'), '胶囊圆角');
  assert.ok(admin.includes('.admin-shell .seg button{'), '应有 seg 按钮样式');
  assert.ok(/\.admin-shell \.seg button\{[^}]*font-size:14px/.test(admin), '字号 14px');
  assert.ok(/\.admin-shell \.seg button\.on\{[^}]*background:#fff/.test(admin), '选中态白底');
});

test('图标预览可点击全屏查看高清大图', () => {
  assert.ok(admin.includes('data-act="iconview"'), '图标预览应有查看动作');
  assert.ok(admin.includes('function openIconLightbox'), '应有图标大图灯箱函数');
  assert.ok(admin.includes("case 'iconview':openIconLightbox"), '应绑定查看事件');
  assert.ok(admin.includes('ic.hdUrl||ic.url'), '大图优先用高清原图');
  assert.ok(admin.includes('高清原图 1024px'), '应标注高清来源');
  assert.ok(admin.includes('.icon-view-zoom'), '应有可点击查看的角标提示');
});

test('App Store 导入自动填充上线日/官网/更新时间', () => {
  // 搜索结果映射：分开保留 iTunes 的三个字段
  assert.ok(admin.includes('globalDate:String(x.releaseDate||\'\')'), '全球最早上线取 releaseDate');
  assert.ok(admin.includes('website:cleanUrl(x.sellerUrl'), '开发者官网取 sellerUrl');
  assert.ok(admin.includes('lastVersionReleaseDate:r.versionDate'), '版本日期回填供更新提醒');
  assert.ok(admin.includes('latestVersion:r.version'), '版本号回填');
  // 写入：收录日期/编辑日期=今天，官网取自导入结果，图标上线日仍是版本发布日
  assert.ok(admin.includes('website:r.website||\'\''), '导入写入官网');
  assert.ok(admin.includes('collectedAt:today,updatedAt:nowISO(),enteredAt:nowISO()'), '收录日期为当天、更新时间和录入时间是精确时间');
  assert.ok(admin.includes('globalReleaseDate:r.globalDate'), '导入写入全球上线日');
});

test('更新提醒含一键前往应用市场按钮', () => {
  assert.ok(admin.includes('storeLinkLabel'), '应按域名生成市场名称');
  assert.ok(admin.includes('target="_blank" rel="noopener"'), '市场链接新窗口打开');
  assert.ok(admin.includes('前往应用市场查看'), '应有市场按钮提示');
  assert.ok(admin.includes('Google Play') && admin.includes('TestFlight'), '应识别各市场');
});

test('列表列名改为更新时间与上线时间', () => {
  assert.ok(admin.includes('<th>更新时间</th><th>上线时间</th>'), '应有两列');
  assert.ok(!admin.includes('<th>更新日期</th>'), '不应再有更新日期列名');
  assert.ok(admin.includes('a.globalReleaseDate?esc(a.globalReleaseDate)'), '上线时间显示全球首发');
  assert.ok(admin.includes('esc(adminEditDateText(a))'), '更新时间显示带时分秒的编辑时间');
});

test('编辑保存时总是推进更新时间', () => {
  assert.ok(admin.includes('a.updatedAt=nowISO();'), '保存应更新时间');
  assert.ok(admin.includes('每次编辑保存的时间'), '应说明口径');
});

test('基本信息含收录日期/全球最早上线日期/编辑日期三个字段', () => {
  assert.ok(admin.includes('id="ed-date"'), '应有收录日期输入框');
  assert.ok(admin.includes('id="ed-global"'), '应有全球最早上线日期输入框');
  assert.ok(admin.includes('id="ed-updated"') && admin.includes('readonly'), '编辑日期只读显示');
  assert.ok(admin.includes('function collectedDateOf'), '收录日期应有独立取值函数');
  assert.ok(admin.includes('function adminDateTimeText'), '编辑日期应格式化到分钟');
  assert.ok(admin.includes('a?.collectedAt||defaultIcon(a)?.date'), '收录日期回退链');
});

test('三个日期分别保存、互不影响', () => {
  assert.ok(admin.includes('a.collectedAt=d'), '收录日期写入 collectedAt');
  assert.ok(admin.includes('a.globalReleaseDate=gd'), '全球上线写入 globalReleaseDate');
  assert.ok(admin.includes('collectedAt:date,globalReleaseDate:globalDate'), '新建时写入两个日期');
  assert.ok(admin.includes("const globalDate=$('#na-global')?.value"), '新建读取全球上线日期输入');
});

test('独立开发者勾选位于基本信息栏目开发者字段下', () => {
  const basic = admin.slice(admin.indexOf('<h2>基本信息</h2>'), admin.indexOf('<h2>链接与产品简介</h2>'));
  assert.ok(basic.includes('id="ed-dev"'), '基本信息含开发者字段');
  assert.ok(basic.includes('id="ed-indie"'), '独立开发者勾选在基本信息栏目内');
  assert.ok(basic.indexOf('id="ed-dev"') < basic.indexOf('id="ed-indie"'), '勾选位于开发者字段下方');
});

test('前台与后台市场链接文案一致', () => {
  assert.ok(index.includes("play\\.google\\.") && index.includes('Google Play'));
  assert.ok(admin.includes("play\\.google\\.") && admin.includes('Google Play'));
});


test('编辑日期按北京时间显示（UTC+8，含跨天）', () => {
  const fnSrc = admin.match(/function adminDateTimeText\(v\)\{[\s\S]*?\n\}/)[0];
  const ctx = { adminDateText: (s) => String(s).slice(0, 10) };
  vm.createContext(ctx);
  vm.runInContext(fnSrc + '\nthis.f = adminDateTimeText;', ctx);
  assert.equal(ctx.f('2026-12-15T05:50:27.944Z'), '2026-12-15 13:50', '05:50Z 应显示 13:50');
  assert.equal(ctx.f('2026-12-14T23:30:00.000Z'), '2026-12-15 07:30', '跨天正确');
  assert.equal(ctx.f('2026-12-15T16:05:00.000Z'), '2026-12-16 00:05', '跨天到次日');
});

test('后台日期默认值统一用 UTC+8 的 updToday，无裸 UTC 日期', () => {
  assert.equal((admin.match(/new Date\(\)\.toISOString\(\)\.slice\(0,10\)/g)||[]).length, 0,
    '不应有裸 UTC 日期（凌晨会算成昨天）');
  assert.ok(admin.includes('function updToday(){return new Date(Date.now()+8*3600*1000)'),
    'updToday 应为 UTC+8');
  assert.ok(admin.includes('value="${updToday()}"'), '新建/添加图标默认日期用 updToday');
});

test('新建写入精确编辑时间，纯日期不当作编辑时间', () => {
  assert.ok(admin.includes('collectedAt:date,globalReleaseDate:globalDate,updatedAt:nowISO(),enteredAt:nowISO()'),
    '新建应用 updatedAt 应为精确时间');
  assert.ok(admin.includes('collectedAt:today,updatedAt:nowISO(),enteredAt:nowISO()'), '导入应用 updatedAt 应为精确时间');
  const fnSrc = extractFn('clockStamp', admin) + '\n' + extractFn('adminUpdateStamp', admin);
  const ctx = { defaultIcon: () => ({}) };
  vm.createContext(ctx);
  vm.runInContext(fnSrc + '\nthis.f = adminUpdateStamp;', ctx);
  assert.equal(ctx.f({ updatedAt: '2026-12-15', icons: [] }), 0, '纯日期不是编辑时间');
  assert.ok(ctx.f({ updatedAt: '2026-12-15T08:30:00.000Z', icons: [] }) > 0, '带时分秒的才是编辑时间');
});

test('后台可编辑搜索示例文案，前台从 DB.settings 读取', () => {
  assert.ok(admin.includes('const DEFAULT_SEARCH_EXAMPLES='), '后台有默认打字机示例');
  assert.ok(admin.includes('id="se-examples"') && admin.includes('id="se-try"'), '后台有两类示例编辑框');
  assert.ok(admin.includes("case 'savesearchexamples':") && admin.includes("case 'resetsearchexamples':"), '后台有保存/恢复动作');
  assert.ok(admin.includes('DB.settings.searchExamples=ex;DB.settings.searchTry=tr;'), '保存写入 settings');
  assert.ok(index.includes('const searchExamples=()=>') && index.includes('const searchTry=()=>'), '前台按 settings 读取');
  assert.ok(!index.includes("window.__SEARCH_EXAMPLES=['蓝色玻璃质感的记账类app'"), '前台不再硬编码示例');
});

test('未发布草稿保护不依赖 CMS 登录态，避免自动同步覆盖', () => {
  const fn = s => /function draftInfo\(\)\{[\s\S]*?\n\}/.exec(s)[0];
  for (const [name, src] of [['后台', admin], ['前台', index]]) {
    const f = fn(src);
    assert.ok(!f.includes('CLOUD.available'), name + ' 草稿标记不应依赖 CLOUD.available');
    assert.ok(!f.includes('CLOUD.authed'), name + ' 草稿标记不应依赖 CLOUD.authed');
    assert.ok(f.includes('localStorage.getItem(DRAFT_KEY)'), name + ' 应读取本机草稿标记');
  }
  assert.ok(admin.includes("toast('本地空间已满：改动暂存于当前会话"), '配额溢出时明确提示');
});
