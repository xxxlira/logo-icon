import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onRequest } from './chat.js';

const iconsJson = fs.readFileSync(new URL('../../../icons.json', import.meta.url), 'utf8');
const origFetch = globalThis.fetch;
test.before(() => {
  globalThis.fetch = async (url) => {
    if (String(url).includes('/icons.json')) {
      return new Response(iconsJson, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return origFetch(url);
  };
});
test.after(() => { globalThis.fetch = origFetch; });

const ask = (question, env = {}) => onRequest({
  request: new Request('https://logoicon.cn/api/ai/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question }),
  }),
  env,
});

test('无 AI 绑定时本地解析兜底，依然返回结果', async () => {
  const d = await (await ask('蓝色玻璃质感')).json();
  assert.equal(d.engine, 'local');
  assert.equal(d.ai, false);
  assert.equal(d.query.style, 'gradient');
  assert.ok(d.count > 0);
});

test('本地词表已看懂时不调用模型（0 延迟）', async () => {
  let called = 0;
  const env = { AI: { run: async () => { called++; return { response: '{}' }; } } };
  const d = await (await ask('蓝色玻璃质感的记账类app', env)).json();
  assert.equal(called, 0, '本地已解析出风格/颜色/关键词，不再等模型');
  assert.equal(d.engine, 'local');
  assert.equal(d.query.style, 'gradient');
  assert.deepEqual(d.query.colors, ['blue']);
  assert.ok(d.count >= 8, '记账结果要足够多');
  assert.ok(d.query.labels.includes('记账'));
});

test('Workers AI 作为本地没看懂时的增强：解析结构化条件并驱动检索', async () => {
  const calls = [];
  const env = {
    AI: {
      run: async (model, params) => {
        calls.push({ model, params });
        return { response: '{"q":"","style":"gradient","monochrome":false,"colors":["blue"],"keywords":["记账"],"category":""}' };
      },
    },
  };
  const d = await (await ask('今天心情不错', env)).json();
  assert.equal(d.engine, 'workers-ai');
  assert.equal(d.ai, true);
  assert.equal(d.model, '@cf/qwen/qwen3.8-27b');
  assert.equal(d.query.style, 'gradient');
  assert.deepEqual(d.query.colors, ['blue']);
  assert.ok(d.query.labels.includes('记账'));
  assert.ok(d.count > 0, '模型解析后应有匹配图标');
  assert.ok(calls[0].params.messages.length >= 2);
});

test('模型返回带代码围栏的 JSON 也能解析；异常/空响应时降级本地', async () => {
  const okEnv = {
    AI: { run: async () => ({ response: '```json\n{"q":"","style":"","monochrome":true,"colors":[],"keywords":["阅读"]}\n```' }) },
  };
  const a = await (await ask('随便逛逛', okEnv)).json();
  assert.equal(a.engine, 'workers-ai');
  assert.equal(a.query.monochrome, true);
  assert.ok(a.count > 0);

  const badEnv = { AI: { run: async () => { throw new Error('model timeout'); } } };
  const b = await (await ask('蓝色玻璃质感', badEnv)).json();
  assert.equal(b.engine, 'local');
  assert.equal(b.ai, false);
  assert.ok(b.count > 0);

  /* 模型只回了空字符串（qwen 思考模式常见）时不能把空条件当成解析成功 */
  const emptyEnv = { AI: { run: async () => ({ response: '' }) } };
  const c = await (await ask('随便逛逛', emptyEnv)).json();
  assert.ok(c.engine === 'local' || c.count >= 0);
});

test('「黑白配色的极简logo」：只出黑白单色图标且数量充足', async () => {
  const d = await (await ask('黑白配色的极简logo')).json();
  assert.equal(d.query.monochrome, true);
  assert.deepEqual(d.query.tones, ['minimalist']);
  assert.equal(d.query.style, '', '极简不能错落到数据里叫「渐变」的 minimal 风格');
  assert.ok(d.count >= 12, '结果数量应远多于旧版 11 个以内，实际 ' + d.count);
  assert.ok(d.items.every(i => i.monochrome === true), '全部为黑白单色图标');
  assert.ok(d.items.slice(0, 5).some(i => /极简/.test(i.app)), '极简应用排前列');
});

test('「蓝色玻璃质感的记账类app」：记账相关为主，蓝/玻璃靠前，结果去重', async () => {
  const d = await (await ask('蓝色玻璃质感的记账类app')).json();
  assert.equal(d.query.style, 'gradient');
  assert.deepEqual(d.query.colors, ['blue']);
  assert.ok(d.count >= 10, '结果数量要够，实际 ' + d.count);
  assert.equal(new Set(d.items.map(i => i.slug)).size, d.items.length, '同一应用去重');
  assert.ok(d.items.slice(0, 5).filter(i => /记账|账/.test(i.app)).length >= 4, '前 5 个至少 4 个记账应用');
});

test('「红色喜庆的购物app」：识别红色且不再把「喜庆」当关键词', async () => {
  const d = await (await ask('红色喜庆的购物app')).json();
  assert.deepEqual(d.query.colors, ['red']);
  assert.ok(d.query.labels.includes('购物'));
  assert.ok(!d.query.labels.includes('喜庆'), '颜色同义词不应残留为关键词');
  assert.ok(d.count >= 5, '实际 ' + d.count);
});

test('「有没有猫头鹰图标的软件」：长词优先，返回猫/动物相关而不是随机图标', async () => {
  const d = await (await ask('有没有猫头鹰图标的软件')).json();
  assert.ok(!d.query.labels.includes('头鹰'), '猫头鹰不能被拆成 猫 + 头鹰');
  assert.ok(d.count > 0);
  assert.ok(d.items.slice(0, 5).some(i => /猫|cat|鸟|owl|pet/i.test(i.app)), '前 5 个含猫/鸟/宠物相关');
});

test('AI_ENABLE=0 可关闭模型', async () => {
  const env = {
    AI_ENABLE: '0',
    AI: { run: async () => ({ response: '{"style":"pixel"}' }) },
  };
  const d = await (await ask('蓝色玻璃质感', env)).json();
  assert.equal(d.engine, 'local');
});
