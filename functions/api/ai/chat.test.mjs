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

test('Workers AI 绑定后解析结构化条件并驱动检索', async () => {
  const calls = [];
  const env = {
    AI: {
      run: async (model, params) => {
        calls.push({ model, params });
        return { response: '{"q":"","style":"gradient","monochrome":false,"colors":["blue"],"keywords":["记账"],"category":""}' };
      },
    },
  };
  const d = await (await ask('蓝色玻璃质感的记账类app', env)).json();
  assert.equal(d.engine, 'workers-ai');
  assert.equal(d.ai, true);
  assert.equal(d.model, '@cf/zai-org/glm-4.7-flash');
  assert.equal(d.query.style, 'gradient');
  assert.deepEqual(d.query.colors, ['blue']);
  assert.deepEqual(d.query.keywords, ['记账']);
  assert.ok(d.count > 0, '模型解析后应有匹配图标');
  assert.ok(calls[0].params.messages.length >= 2);
});

test('模型返回带代码围栏的 JSON 也能解析；异常时降级本地', async () => {
  const okEnv = {
    AI: { run: async () => ({ response: '```json\n{"q":"","style":"minimal","monochrome":true,"colors":[],"keywords":["阅读"]}\n```' }) },
  };
  const a = await (await ask('黑白极简的阅读器', okEnv)).json();
  assert.equal(a.engine, 'workers-ai');
  assert.equal(a.query.monochrome, true);
  assert.deepEqual(a.query.keywords, ['阅读']);

  const badEnv = { AI: { run: async () => { throw new Error('model timeout'); } } };
  const b = await (await ask('蓝色玻璃质感', badEnv)).json();
  assert.equal(b.engine, 'local');
  assert.equal(b.ai, false);
  assert.ok(b.count > 0);
});

test('AI_ENABLE=0 可关闭模型', async () => {
  const env = {
    AI_ENABLE: '0',
    AI: { run: async () => ({ response: '{"style":"pixel"}' }) },
  };
  const d = await (await ask('蓝色玻璃质感', env)).json();
  assert.equal(d.engine, 'local');
});
