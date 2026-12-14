import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('./cms.js', import.meta.url), 'utf8');

function extractFn(name, s) {
  let i = s.indexOf('async function ' + name + '(');
  if (i < 0) i = s.indexOf('function ' + name + '(');
  if (i < 0) i = s.indexOf('const ' + name + '=');
  if (i < 0) throw new Error('未找到 ' + name);
  // 找到函数体起始 { 与配对 }
  let start = s.indexOf('{', i), d = 0, st = false;
  for (let j = start; j < s.length; j++) {
    if (s[j] === '{') { d++; st = true; }
    else if (s[j] === '}') { d--; if (st && d === 0) return s.slice(i, j + 1); }
  }
}

const KEYS = /const ENRICH_META_KEYS=\[[^\]]*\]/.exec(src)[0];
const fnSrc = extractFn('inheritEnrichmentMeta', src);

function makeFns(currentDb) {
  return new Function('readRepoFile', KEYS + '\n' + fnSrc + '\nreturn { inheritEnrichmentMeta };')(
    async () => JSON.stringify(currentDb)
  );
}

test('发布时继承现有采集字段，不丢失', async () => {
  const current = { apps: [
    { app: { slug: 'linktree' }, globalReleaseDate: '2022-07-11', latestVersion: '3.72.0', updateCheckedAt: '2026-12-10' },
    { app: { slug: 'mastodon' }, globalReleaseDate: '2021-07-30' },
  ] };
  const f = makeFns(current);
  // 客户端提交：linktree 缺字段；mastodon 有客户端新值，应保留
  const submitted = [
    { app: { slug: 'linktree' }, updatedAt: '2026-12-14' },
    { app: { slug: 'mastodon' }, globalReleaseDate: 'CLIENT_NEW' },
    { app: { slug: 'brand-new' } },
  ];
  const out = await f.inheritEnrichmentMeta(submitted, {});
  assert.equal(out[0].globalReleaseDate, '2022-07-11', '应继承缺失的全球上线');
  assert.equal(out[0].latestVersion, '3.72.0');
  assert.equal(out[0].updateCheckedAt, '2026-12-10');
  assert.equal(out[0].updatedAt, '2026-12-14', '不应改动客户端其它字段');
  assert.equal(out[1].globalReleaseDate, 'CLIENT_NEW', '客户端已有值不应被覆盖');
  assert.ok(!('globalReleaseDate' in out[2]), '新应用无历史数据保持不变');
});

test('读取现有库失败时优雅降级，不阻断发布', async () => {
  const f = new Function('readRepoFile', KEYS + '\n' + fnSrc + '\nreturn { inheritEnrichmentMeta };')(
    async () => { throw new Error('network'); }
  );
  const apps = [{ app: { slug: 'x' } }];
  const out = await f.inheritEnrichmentMeta(apps, {});
  assert.equal(out[0].app.slug, 'x');
});

test('发布流程确实调用了继承函数', () => {
  assert.ok(src.includes('norm.apps = await inheritEnrichmentMeta(norm.apps, env)'), '发布前应继承采集字段');
});
