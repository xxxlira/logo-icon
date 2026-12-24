/* ============================================================================
 * logo icon · 站内 AI 搜索（Cloudflare Workers AI 优先，本地规则兜底）
 * 路由：POST /api/ai/chat
 *
 * 思路：让模型把用户的自然语言描述解析成结构化检索参数
 *       (q / style / category / monochrome / colors / keywords)，
 *       再用站内 /icons.json 检索真实图标；模型不可用或超时则无缝降级到本地解析。
 *
 * 引擎优先级：
 *   1. Workers AI（绑定名 AI，默认 @cf/zai-org/glm-4.7-flash，可用 AI_MODEL 覆盖）
 *      —— 跑在 Cloudflare 自身网络，无需外部出站，免费额度内，不依赖 API key，规避 Gemini 502。
 *   2. Gemini Flash（仅当 GEMINI_ENABLE=1 且配置 GEMINI_API_KEY 时）
 *   3. 本地规则解析 localQuery（永远可用，零延迟）
 * ========================================================================== */

import { SECURITY_HEADERS } from '../../lib/http-headers.js';
import { STYLE_MERGE, STYLE_ALIASES } from '../../lib/publish-meta.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};
const MODEL = 'gemini-2.5-flash';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent';
const DEFAULT_WORKERS_MODEL = '@cf/qwen/qwen3.8-27b';
const COLOR_ZH = {
  red: '红色', orange: '橙色', yellow: '黄色', green: '绿色', teal: '青色',
  blue: '蓝色', purple: '紫色', pink: '粉色', white: '白色', gray: '灰色', black: '黑色',
};
const STYLE_PROMPT = '扁平=flat；玻璃/玻璃质感/glassmorphism=gradient；渐变=minimal；拟物=glass；拟人/吉祥物/卡通角色=skeuomorphic；手绘/插画=style-mwa1j4ggya0；线性/线框=line；文字/字标=text；3D/黏土/立体=3d；像素=pixel';

function reply(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...CORS },
  });
}
function norm(v) { return String(v == null ? '' : v).trim().toLowerCase(); }

const STYLE_SLUGS = Object.keys(STYLE_MERGE || {}).concat(
  Object.keys(STYLE_ALIASES || {}).reduce((a, k) => a.concat((STYLE_ALIASES[k] || [])), [])
).filter(x => x && !x.startsWith('@'));
const STYLE_LIST = Array.from(new Set(STYLE_SLUGS)).slice(0, 40).join(', ');

/* 统一结构化查询字段，防止模型输出脏数据 */
function normalizeQuery(raw, fallback = {}) {
  const q = {
    q: '', style: '', category: '', monochrome: false,
    colors: [], keywords: [], limit: 8,
  };
  if (!raw || typeof raw !== 'object') return { ...q, ...fallback };
  q.q = String(raw.q || '').trim().slice(0, 80);
  let st = norm(raw.style);
  if (STYLE_ALIASES[st]) st = norm((STYLE_ALIASES[st] || []).find(x => !x.startsWith('@')) || '');
  q.style = STYLE_MERGE[st] || st.slice(0, 40);
  q.category = String(raw.category || '').trim().slice(0, 40);
  q.monochrome = raw.monochrome === true || q.style === '@monochrome';
  q.colors = Array.isArray(raw.colors)
    ? Array.from(new Set(raw.colors.map(x => norm(x)).filter(x => COLOR_ZH[x]))).slice(0, 3)
    : [];
  q.keywords = Array.isArray(raw.keywords)
    ? Array.from(new Set(raw.keywords.map(x => String(x || '').trim().slice(0, 40)).filter(Boolean))).slice(0, 6)
    : [];
  q.limit = Math.min(12, Math.max(1, parseInt(raw.limit, 10) || 8));
  return q;
}

/* 本地关键词解析：不依赖任何外部 API，覆盖常见中文描述，作为模型降级路径 */
function localQuery(question) {
  const s = String(question || '').trim();
  const q = { q: '', style: '', category: '', monochrome: false, colors: [], keywords: [], limit: 8 };
  let best = null;
  for (const [alias, targets] of Object.entries(STYLE_ALIASES || {})) {
    if (s === alias || (alias.length >= 2 && s.includes(alias))) {
      if (!best || alias.length > best.alias.length) best = { alias, targets };
    }
  }
  if (best) {
    const mono = (best.targets || []).includes('@monochrome');
    const styles = (best.targets || []).filter(x => x !== '@monochrome');
    if (mono) q.monochrome = true;
    if (styles.length) q.style = STYLE_MERGE[styles[0]] || styles[0];
    const rest = s.replace(best.alias, '').replace(/的|风格|图标|图片|logo|app|应用|找|一些|配色|设计|参考|给我|看看|里|中|有|哪些/gi, '').trim();
    if (rest.length >= 2) q.q = rest;
  } else {
    q.q = s;
  }
  return q;
}

/* Cloudflare Workers AI：原生绑定，零外部出站，中文理解好且免费 */
function parseModelJson(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('模型未返回 JSON');
  return JSON.parse(s.slice(a, b + 1));
}

async function toWorkersAI(question, env) {
  const model = env.AI_MODEL || DEFAULT_WORKERS_MODEL;
  const messages = [
    {
      role: 'system',
      content: '你是图标库检索解析器。把用户的中文或英文描述转成结构化检索参数，只输出一个 JSON 对象，不要解释、不要 Markdown。\n'
        + '字段：q(具体app名或核心检索词，不要把颜色/风格/分类词放进q)、style(单个风格slug或空字符串)、'
        + 'monochrome(是否黑白单色布尔)、colors(颜色数组，从 red,orange,yellow,green,teal,blue,purple,pink,white,gray,black 选最多3个)、'
        + 'keywords(主体/行业/场景关键词数组，最多6个，如 记账、猫咪、阅读)、category(分类名或空字符串)。\n'
        + '风格映射：' + STYLE_PROMPT + '。\n'
        + '示例：「蓝色玻璃质感的记账类app」→ {"q":"","style":"gradient","monochrome":false,"colors":["blue"],"keywords":["记账"],"category":""}\n'
        + '示例：「找一些黑白极简的阅读器」→ {"q":"","style":"minimal","monochrome":true,"colors":[],"keywords":["阅读"],"category":""}',
    },
    { role: 'user', content: question },
  ];
  const base = { messages, max_tokens: 220, temperature: 0.1 };
  let out;
  try {
    out = await env.AI.run(model, { ...base, response_format: { type: 'json_object' } });
  } catch (e) {
    /* 个别模型不支持 json_object，去掉它重试 */
    out = await env.AI.run(model, base);
  }
  const text = typeof out === 'string' ? out
    : (out && (out.response || (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content))) || '';
  return normalizeQuery(parseModelJson(text), localQuery(question));
}

/* 让 Gemini 输出结构化查询参数（可选增强） */
async function toQuery(question, key) {
  const prompt = `你是图标检索助手。把用户的中文需求转成 JSON 检索参数，只输出 JSON，不要解释。
可选字段：q(应用名/关键词字符串), style(风格slug，从这些里选：${STYLE_LIST}), category(分类名), monochrome(布尔，黑白单色), limit(1-12整数)。
用户问题：${question}
只输出如下格式的 JSON：{"q":"","style":"","category":"","monochrome":false,"limit":8}`;
  const body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  let r;
  try { r = await fetch(GEMINI_URL + '?key=' + encodeURIComponent(key), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal,
  }); } finally { clearTimeout(timer); }
  if (!r.ok) throw new Error('Gemini HTTP ' + r.status);
  const j = await r.json();
  const text = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts
    && j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text) || '';
  return normalizeQuery(parseModelJson(text), localQuery(question));
}

/* 色相归类，与前台 colorFamily / matchesColor 同口径 */
function colorFamily(hex) {
  const h = String(hex || '');
  if (!/^#[0-9a-f]{6}$/i.test(h)) return '';
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2 / 255;
  if (d < 18) return l < .18 ? 'black' : l < .35 ? 'dark gray' : l < .55 ? 'gray' : l < .8 ? 'light gray' : 'white';
  let hue = 0;
  if (mx === r) hue = ((g - b) / d) % 6;
  else if (mx === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  hue *= 60; if (hue < 0) hue += 360;
  if (hue < 15 || hue >= 345) return 'red';
  if (hue < 45) return 'orange';
  if (hue < 70) return 'yellow';
  if (hue < 160) return 'green';
  if (hue < 200) return 'teal';
  if (hue < 255) return 'blue';
  if (hue < 290) return 'purple';
  return 'pink';
}
function matchesColor(icon, key) {
  return (icon.palette || []).some(p => {
    const f = colorFamily(p);
    return f === key || (key === 'gray' && f.includes('gray'));
  });
}

/* 复用 icons.json 做本地检索（与 /api/search 同口径） */
function textMatch(icon, needle) {
  const n = norm(needle);
  if (!n) return true;
  const hay = [icon.app, icon.slug, icon.summary, (icon.categories || []).join(' '),
    (icon.styleLabels || icon.styles || []).join(' '), (icon.palette || []).join(' ')].join(' ').toLowerCase();
  return hay.includes(n);
}

async function searchIcons(q) {
  const res = await fetch(new URL('/icons.json', 'https://logoicon.cn'));
  if (!res.ok) throw new Error('索引读取失败 HTTP ' + res.status);
  const idx = await res.json();
  const all = Array.isArray(idx.icons) ? idx.icons : [];

  /* 合并模型结果与本地别名解析出的条件 */
  const s = String(q.q || '').trim();
  let best = null;
  for (const [alias, targets] of Object.entries(STYLE_ALIASES || {})) {
    if (s === alias || (alias.length >= 2 && s.includes(alias))) {
      if (!best || alias.length > best.alias.length) best = { alias, targets };
    }
  }
  const styleTargets = [];
  if (q.style && !styleTargets.includes(q.style)) styleTargets.push(q.style);
  let mono = q.monochrome === true;
  if (best) {
    for (const t of (best.targets || [])) {
      if (t === '@monochrome') mono = true;
      else if (!styleTargets.includes(t)) styleTargets.push(t);
    }
  }
  const words = Array.from(new Set(
    (q.keywords || []).concat(s ? s.replace(/的|风格|图标|图片|logo|app|应用|找|一些|配色|设计|参考|给我|看看|里|中|有|哪些/gi, '') : '')
      .map(x => norm(x)).filter(x => x.length >= 2)
  ));
  const category = norm(q.category);
  const colors = q.colors || [];
  const P = {
    style: i => !styleTargets.length || (i.styles || []).some(x => styleTargets.includes(x)),
    mono: i => !mono || i.monochrome === true,
    color: i => !colors.length || colors.some(k => matchesColor(i, k)),
    cat: i => !category || (i.categories || []).some(x => norm(x).includes(category)),
    text: i => !words.length || words.some(w => textMatch(i, w)),
  };
  const levels = [
    ['style', 'mono', 'color', 'cat', 'text'], ['style', 'mono', 'color', 'text'],
    ['style', 'color', 'text'], ['mono', 'color', 'text'], ['style', 'mono'],
    ['style', 'color'], ['color', 'text'], ['style'], ['color'], ['text'], [],
  ];
  let list = [];
  for (const level of levels) {
    const hit = level.reduce((arr, key) => arr.filter(P[key]), all);
    if (hit.length) { list = hit; break; }
  }
  return list.slice(0, q.limit).map(i => ({
    app: i.app, slug: i.slug, url: i.url, thumb: i.thumb,
    palette: i.palette, styles: i.styleLabels || i.styles, categories: i.categories,
  }));
}

/* 让模型写一句简短中文说明（可选，仅 Gemini 开启时） */
async function summarize(question, count, key) {
  try {
    const prompt = `用户问：「${question}」。你在图标库里找到了 ${count} 个匹配结果。用一句简短中文（不超过30字）说明找到了什么，不要列表、不要 Markdown。`;
    const r = await fetch(GEMINI_URL + '?key=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 60 } }),
    });
    if (!r.ok) return '';
    const j = await r.json();
    return ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts
      && j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text) || '').trim();
  } catch (e) { return ''; }
}

export async function onRequest(ctx) {
  const req = ctx.request;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'Method Not Allowed' }, 405);
  const env = ctx.env || {};
  let body;
  try { body = await req.json(); } catch (e) { return reply({ error: '请求格式错误' }, 400); }
  const question = String(body.question || '').trim().slice(0, 200);
  if (!question) return reply({ error: '请输入问题' }, 400);

  const fallback = normalizeQuery(localQuery(question), {});
  let query = fallback, engine = 'local', model = '', aiError = '';
  const aiBound = !!(env.AI && typeof env.AI.run === 'function');
  /* 首选 Workers AI：绑定 AI 即自动生效，超时/报错无缝退回本地解析 */
  if (aiBound && env.AI_ENABLE !== '0') {
    const candidates = env.AI_MODEL ? [env.AI_MODEL] : [DEFAULT_WORKERS_MODEL, '@cf/zai-org/glm-4.7-flash'];
    for (const m of candidates) {
      try {
        query = await toWorkersAI(question, { ...env, AI_MODEL: m });
        engine = 'workers-ai';
        model = m;
        break;
      } catch (e) { aiError = String(e && e.message || e).slice(0, 200); query = fallback; }
    }
  }
  /* Gemini 为可选增强，默认关闭（Workers 出站到 Google 在部分环境 502） */
  if (engine === 'local' && env.GEMINI_API_KEY && env.GEMINI_ENABLE === '1') {
    try {
      query = normalizeQuery(await toQuery(question, env.GEMINI_API_KEY), fallback);
      engine = 'gemini';
      model = MODEL;
    } catch (e) { query = fallback; }
  }
  const usedAI = engine !== 'local';
  try {
    let items = await searchIcons(query);
    if (!items.length && usedAI) { query = fallback; items = await searchIcons(query); }
    const summary = items.length ? ('找到 ' + items.length + ' 个匹配图标') : '没找到匹配的图标，换个说法试试';
    return reply({ query, items, summary, count: items.length, ai: usedAI, engine, model, aiBound, ...(aiError ? { aiError } : {}) });
  } catch (e) {
    return reply({ error: '检索暂时不可用：' + (e && e.message ? e.message : '未知错误') }, 502);
  }
}
