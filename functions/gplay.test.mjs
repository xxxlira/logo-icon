import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const cms = fs.readFileSync(new URL('./api/cms.js', import.meta.url), 'utf8');
const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');

function extractFn(name, src) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('缺少 ' + name);
  let d = 0, st = false;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') { d++; st = true; }
    else if (src[j] === '}') { d--; if (st && d === 0) return src.slice(i, j + 1); }
  }
}

test('后端：gplay 查询 API 存在且需登录', () => {
  assert.ok(cms.includes('async function fetchGplayApp'), '抓 Play 应用函数');
  assert.ok(cms.includes("action === 'gplay'"), 'gplay action');
  assert.ok(cms.includes("action === 'gplayicon'"), '图标代理 action');
  const seg = cms.slice(cms.indexOf("action === 'gplay'"), cms.indexOf("action === 'gplay'") + 400);
  assert.ok(seg.includes('authed(request, env)'), '需登录');
});

test('后端：图标代理有域名白名单，防当免费代理滥用', () => {
  const seg = cms.slice(cms.indexOf("action === 'gplayicon'"), cms.indexOf("action === 'gplay'", cms.indexOf("action === 'gplayicon'") + 10));
  assert.ok(seg.includes('googleusercontent'), '只允许 Play 图标域名');
  assert.ok(seg.includes('arrayBuffer'), '返回二进制');
});

test('后端：schema.org 解析正确', () => {
  const code = extractFn('parseGplayHtml', cms) + '\nreturn parseGplayHtml;';
  const parse = new Function(code)();
  const sample = '<script type="application/ld+json">{"@context":"http://schema.org","@type":"SoftwareApplication","name":"Test App","author":{"name":"Test Dev"},"image":"https://play-lh.googleusercontent.com/abc","applicationCategory":"GAME","aggregateRating":{"ratingValue":"4.5"}}</script>';
  const r = parse(sample, 'com.test.app');
  assert.equal(r.name, 'Test App');
  assert.equal(r.developer, 'Test Dev');
  assert.equal(r.icon, 'https://play-lh.googleusercontent.com/abc');
  assert.equal(r.score, '4.5');
});

test('前端：包名/链接解析', () => {
  const code = extractFn('parseGplayPackage', cms) + '\nreturn parseGplayPackage;';
  const parse = new Function(code)();
  assert.equal(parse('com.whatsapp'), 'com.whatsapp');
  assert.equal(parse('https://play.google.com/store/apps/details?id=com.spotify.music'), 'com.spotify.music');
  assert.equal(parse('https://evil.com/?id=x'), '');
});

test('后台：Play 导入 tab 与查询/代理链路', () => {
  assert.ok(admin.includes("importSource:'appstore'"), '来源状态');
  assert.ok(admin.includes('data-act="importsrc" data-v="gplay"'), 'Google Play tab');
  assert.ok(admin.includes("action=gplay&pkg="), '查询走 API');
  assert.ok(admin.includes("action=gplayicon&u="), '图标走代理');
  assert.ok(admin.includes("r.source==='gplay'"), '导入按来源区分');
});

test('Play 导入：类型为 Android，全球上线日期用更新日期', () => {
  assert.ok(admin.includes('function gplayTypeSlug()'), 'Android 类型函数');
  assert.ok(admin.includes("slug:'android'") && admin.includes("name:'Android'"), '创建 Android 类型');
  assert.ok(admin.includes("r.source==='gplay'?gplayTypeSlug()"), 'Play 用 Android 类型');
  assert.ok(admin.includes('date:gdate,globalDate:gdate'), '上线日期用更新日期');
  assert.ok(cms.includes('new Date(ts).toISOString().slice(0, 10)'), '更新日期规范化为 ISO');
});
