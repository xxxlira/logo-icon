import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const db = JSON.parse(fs.readFileSync(new URL('../site-db.json', import.meta.url), 'utf8'));

/* 抽取纯函数并注入最小环境执行 */
function extractFn(name, s) {
  const i = s.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('缺少函数 ' + name);
  let d = 0, st = false;
  for (let j = i; j < s.length; j++) {
    if (s[j] === '{') { d++; st = true; }
    else if (s[j] === '}') { d--; if (st && d === 0) return s.slice(i, j + 1); }
  }
}

test('后台新增各字段空缺筛选', () => {
  const fields = /const MISSING_FIELDS=\[([\s\S]*?)\];/.exec(admin);
  assert.ok(fields, '应有空缺字段定义');
  for (const k of ['storeUrl', 'website', 'globalReleaseDate', 'latestVersion', 'developer', 'categories', 'designer', 'palette', 'hd', 'icon']) {
    assert.ok(fields[1].includes("k:'" + k + "'"), '缺少字段 ' + k);
  }
  assert.ok(admin.includes('id="app-missing"'), '应有空缺筛选下拉');
  assert.ok(admin.includes("ADMIN.appMissing||appFieldMissing(a,ADMIN.appMissing)"), '应按空缺过滤');
  assert.ok(admin.includes("el.id==='app-missing'"), '应有 change 处理');
});

test('空缺筛选对真实数据判断正确', () => {
  const setup = '';
  const f = new Function(setup + extractFn('appFieldMissing', admin) + '\nreturn { appFieldMissing };')();
  const withStore = db.apps.find(a => a.app.storeUrl);
  const noStore = db.apps.find(a => !a.app.storeUrl);
  assert.equal(f.appFieldMissing(withStore, 'storeUrl'), false);
  assert.equal(f.appFieldMissing(noStore, 'storeUrl'), true);
  const withGlobal = db.apps.find(a => a.globalReleaseDate);
  const noGlobal = db.apps.find(a => !a.globalReleaseDate);
  assert.equal(f.appFieldMissing(withGlobal, 'globalReleaseDate'), false);
  assert.equal(f.appFieldMissing(noGlobal, 'globalReleaseDate'), true);
});

test('默认排序为更新日期新到旧，无日期排最后', () => {
  const f = new Function(
    "function defaultIcon(a){return (a.icons||[])[0]||{}};" +
    extractFn('clockStamp', admin) + '\n' +
    extractFn('adminUpdateStamp', admin) + '\n' + extractFn('sortAdminApps', admin) +
    '\nreturn { sortAdminApps };'
  )();
  const a = { app: { name: 'old' }, icons: [{ updatedAt: '2020-01-01T00:00:00.000Z' }], updatedAt: '2020-01-01T00:00:00.000Z' };
  const b = { app: { name: 'new' }, icons: [{ updatedAt: '2026-12-10T08:00:00.000Z' }], updatedAt: '2026-12-10T08:00:00.000Z' };
  const c = { app: { name: 'none' }, icons: [{}] };
  const sorted = f.sortAdminApps([a, c, b], 'desc');
  assert.equal(sorted[0].app.name, 'new', '新的在前');
  assert.equal(sorted[1].app.name, 'old', '旧的在后');
  assert.equal(sorted[2].app.name, 'none', '无日期排最后');
  // 默认值就是 desc
  assert.ok(/appSort:'desc'/.test(admin), 'appSort 默认 desc');
  assert.ok(admin.includes('value="desc"') && admin.includes('新→旧（默认）'), '下拉默认文案应为新到旧');
});

test('市场链接按域名显示 App Store / Google Play / TestFlight', () => {
  assert.ok(index.includes('storeLabel'), '应按平台生成链接文案');
  assert.ok(index.includes('play\\.google\\.'), '应识别 Google Play');
  assert.ok(index.includes('Google Play'), '应显示 Google Play');
  assert.ok(index.includes('testflight\\.apple\\.com'), '应识别 TestFlight');
  assert.ok(index.includes('${esc(storeLabel)}'), '链接应使用动态文案');
});
