import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const db = JSON.parse(fs.readFileSync(new URL('../site-db.json', import.meta.url), 'utf8'));
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

test('全球上线时间已回填且格式正确', () => {
  const withDate = db.apps.filter(a => a && a.globalReleaseDate);
  assert.ok(withDate.length > 500, '应覆盖大部分 App');
  assert.ok(withDate.every(a => /^\d{4}-\d{2}-\d{2}$/.test(a.globalReleaseDate)), '日期应为 YYYY-MM-DD');
  const linktree = db.apps.find(a => a.app && a.app.slug === 'linktree-link-in-bio-creator');
  assert.equal(linktree.globalReleaseDate, '2022-07-11');
});

test('回填未破坏核心数据', () => {
  const linktree = db.apps.find(a => a.app && a.app.slug === 'linktree-link-in-bio-creator');
  assert.ok(linktree.app.name);
  assert.ok(linktree.icons.length >= 1);
  assert.ok(Array.isArray(linktree.icons[0].palette));
});

test('详情页展示全球上线时间', () => {
  assert.ok(index.includes('全球上线'), '详情页应有全球上线字段');
  assert.ok(index.includes('a.globalReleaseDate'), '应从 entry 读取');
});

test('上线时间排序使用全球首发日期（异常/缺失回退收录日期）', () => {
  assert.ok(index.includes('globalRelease:a.globalReleaseDate'), '行数据应带全球首发日期');
  assert.ok(index.includes('const releaseOf=i=>'), '上线排序应使用全球首发');
  assert.ok(index.includes("i.globalRelease&&Date.parse(i.globalRelease)"), '应解析全球首发日期');
  assert.ok(index.includes('g<=Date.now()'), '应排除未来异常日期');
  // 默认排序仍用收录日期，未被改动
  assert.ok(index.includes('return list.slice().sort((x,y)=>upTime(y.uploadedAt)-upTime(x.uploadedAt))'));
});

test('后台有更新核查提醒，且只提醒不自动改', () => {
  assert.ok(admin.includes('function pendingUpdateReviews'), '应有待核查判断');
  assert.ok(admin.includes('updateReviewHTML()'), '应在应用列表渲染提醒');
  assert.ok(admin.includes("case 'appchecked'"), '应可标记已核查');
  assert.ok(admin.includes('lastVersionReleaseDate'), '应对比版本日期');
  assert.ok(admin.includes('updateCheckedAt'), '应记录核查时间');
  // 不能出现自动替换图标的逻辑（latestArtworkUrl 只记录不下载）
  assert.ok(!/latestArtworkUrl[^\n]*download/.test(admin), '不应自动下载替换图标');
});

test('采集脚本只产出候选文件，不改库不下载图标', () => {
  const s = fs.readFileSync(new URL('../scripts/enrich-itunes.mjs', import.meta.url), 'utf8');
  assert.ok(s.includes('Lookup API'), '应使用 Lookup API');
  assert.ok(s.includes('releaseDate'), '应采集全球上线');
  assert.ok(s.includes('currentVersionReleaseDate'), '应采集版本日期');
  assert.ok(s.includes('不写入 site-db.json'), '应声明不改库');
  assert.ok(!s.includes('downloadIcon'), '不应下载图标');
});
