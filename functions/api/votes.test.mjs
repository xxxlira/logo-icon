import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequest } from './votes.js';

/* 内存版 KV，模拟 Cloudflare KV 的 get/put(含 type:'json') */
function makeKV() {
  const store = new Map();
  return {
    get: async (k, opt) => {
      const v = store.has(k) ? store.get(k) : null;
      if (v === null) return null;
      return opt && opt.type === 'json' ? JSON.parse(v) : v;
    },
    put: async (k, v) => { store.set(k, String(v)); },
    _store: store,
  };
}
const uid = 'u_test123456789';
const ctx = (kv, req) => ({ request: req, env: kv ? { LOGOICON_VOTES: kv } : {} });
const post = (kv, body) => onRequest(ctx(kv, new Request('https://logoicon.cn/api/votes', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})));
const get = (kv, qs) => onRequest(ctx(kv, new Request('https://logoicon.cn/api/votes?' + qs)));

test('KV 未配置时 GET 返回全 0 且 configured=false，不报错', async () => {
  const res = await get(null, 'slugs=flipaclip-2d&uid=' + uid);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.configured, false);
  assert.deepEqual(body.votes, {});
});

test('KV 未配置时 POST 返回 503', async () => {
  const res = await post(null, { slug: 'flipaclip-2d', uid, op: 'like' });
  assert.equal(res.status, 503);
});

test('点赞累加票数并记录用户', async () => {
  const kv = makeKV();
  const r1 = await (await post(kv, { slug: 'flipaclip-2d', uid, op: 'like' })).json();
  assert.equal(r1.count, 1);
  assert.equal(r1.voted, true);
  const r2 = await (await post(kv, { slug: 'flipaclip-2d', uid: 'u_other99999', op: 'like' })).json();
  assert.equal(r2.count, 2);
});

test('同一用户对同一图标重复点赞是幂等的', async () => {
  const kv = makeKV();
  await post(kv, { slug: 'mastodon', uid, op: 'like' });
  const again = await (await post(kv, { slug: 'mastodon', uid, op: 'like' })).json();
  assert.equal(again.count, 1);
  assert.equal(again.voted, false);
});

test('取消点赞后票数回退，且可再次点赞', async () => {
  const kv = makeKV();
  await post(kv, { slug: 'luma', uid, op: 'like' });
  const un = await (await post(kv, { slug: 'luma', uid, op: 'unlike' })).json();
  assert.equal(un.count, 0);
  const again = await (await post(kv, { slug: 'luma', uid, op: 'like' })).json();
  assert.equal(again.count, 1);
});

test('一个用户可喜欢多个图标（不限制数量）', async () => {
  const kv = makeKV();
  await post(kv, { slug: 'a-app', uid, op: 'like' });
  await post(kv, { slug: 'b-app', uid, op: 'like' });
  await post(kv, { slug: 'c-app', uid, op: 'like' });
  const body = await (await get(kv, 'slugs=a-app,b-app,c-app&uid=' + uid)).json();
  assert.equal(body.liked.length, 3);
  assert.deepEqual(new Set(body.liked), new Set(['a-app', 'b-app', 'c-app']));
});

test('点赞的图标排在 200 名之后仍能显示红心（不被截断）', async () => {
  const kv = makeKV();
  await post(kv, { slug: 'late-app-250', uid, op: 'like' });
  await post(kv, { slug: 'late-app-700', uid, op: 'like' });
  // 构造 799 个图标，被点赞的两个排在第 250 / 700 位
  const slugs = Array.from({ length: 799 }, (_, i) => 'icon-' + i);
  slugs[249] = 'late-app-250';
  slugs[699] = 'late-app-700';
  const body = await (await get(kv, 'slugs=' + slugs.join(',') + '&uid=' + uid)).json();
  assert.ok(body.liked.includes('late-app-250'), '第 250 位的点赞应保留');
  assert.ok(body.liked.includes('late-app-700'), '第 700 位的点赞应保留');
  assert.equal(body.liked.length, 2);
});

test('非法 slug / uid 被拒绝', async () => {
  const kv = makeKV();
  assert.equal((await post(kv, { slug: 'Bad Slug!', uid, op: 'like' })).status, 400);
  assert.equal((await post(kv, { slug: 'ok-app', uid: 'x', op: 'like' })).status, 400);
});

test('GET 批量返回票数与当前用户点过的图标', async () => {
  const kv = makeKV();
  await post(kv, { slug: 'x-app', uid, op: 'like' });
  const body = await (await get(kv, 'slugs=x-app,y-app&uid=' + uid)).json();
  assert.equal(body.votes['x-app'], 1);
  assert.equal(body.votes['y-app'], 0);
  assert.ok(body.liked.includes('x-app'));
  assert.ok(!body.liked.includes('y-app'));
});
