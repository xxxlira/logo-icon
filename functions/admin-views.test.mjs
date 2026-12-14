import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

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
  assert.ok(admin.includes('esc(adminDateText(a.updatedAt||defaultIcon(a)?.date))'), '更新时间显示 updatedAt');
});

test('编辑保存时总是推进更新时间', () => {
  assert.ok(admin.includes('a.updatedAt=nowISO();'), '保存应更新时间');
  assert.ok(admin.includes('每次编辑保存的时间'), '应说明口径');
});

test('前台与后台市场链接文案一致', () => {
  assert.ok(index.includes("play\\.google\\.") && index.includes('Google Play'));
  assert.ok(admin.includes("play\\.google\\.") && admin.includes('Google Play'));
});
