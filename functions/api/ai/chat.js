/* ============================================================================
 * logo icon · 站内 AI 助手（Gemini Flash 免费额度）
 * 路由：POST /api/ai/chat
 *
 * 思路：不让模型读全量图标（省 token、省钱），只让它把用户自然语言
 * 转成结构化检索参数（q / style / category / monochrome / limit），
 * 再用站内 icons.json 检索真实结果，最后让模型写一句中文说明。
 *
 * 环境变量：GEMINI_API_KEY（Google AI Studio 免费获取）
 * 免费额度：gemini-2.5-flash 1500 次/天、15 次/分钟，个人站够用。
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

function reply(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...CORS },
  });
}
function norm(v) { return String(v == null ? '' : v).trim().toLowerCase(); }

/* 可用风格 slug 列表（给模型做约束，避免它编造） */
const STYLE_SLUGS = Object.keys(STYLE_MERGE || {}).concat(
  Object.keys(STYLE_ALIASES || {}).reduce((a, k) => a.concat((STYLE_ALIASES[k] || [])), [])
).filter(x => x && !x.startsWith('@'));
const STYLE_LIST = Array.from(new Set(STYLE_SLUGS)).slice(0, 40).join(', ');

/* 本地关键词解析：不依赖任何外部 API，覆盖常见中文描述。
   与 MCP 的 resolveNatural 同口径，作为 Gemini 不可用时的降级，也是首选路径。 */
function localQuery(question) {
  const s = String(question || '').trim();
  const q = { q: '', style: '', category: '', monochrome: false, limit: 8 };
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

/* 让 Gemini 输出结构化查询参数 */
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
  let q = {};
  try { q = JSON.parse(text); } catch (e) { q = {}; }
  return {
    q: String(q.q || '').slice(0, 80),
    style: STYLE_MERGE[q.style] || String(q.style || '').slice(0, 40),
    category: String(q.category || '').slice(0, 40),
    monochrome: q.monochrome === true,
    limit: Math.min(12, Math.max(1, parseInt(q.limit, 10) || 8)),
  };
}

/* 复用 icons.json 做本地检索（与 /api/search 同口径） */
function textMatch(icon, needle) {
  const n = norm(needle);
  if (!n) return true;
  const hay = [icon.app, icon.slug, (icon.categories || []).join(' '), (icon.styleLabels || []).join(' ')].join(' ').toLowerCase();
  return hay.includes(n);
}
async function searchIcons(q) {
  const res = await fetch(new URL('/icons.json', 'https://logoicon.cn'));
  if (!res.ok) throw new Error('索引读取失败 HTTP ' + res.status);
  const idx = await res.json();
  let list = Array.isArray(idx.icons) ? idx.icons : [];

  /* 自然语言别名（黑白/拟人/玻璃等） */
  const s = String(q.q || '').trim();
  let best = null;
  for (const [alias, targets] of Object.entries(STYLE_ALIASES || {})) {
    if (s === alias || (alias.length >= 2 && s.includes(alias))) {
      if (!best || alias.length > best.alias.length) best = { alias, targets };
    }
  }
  if (best) {
    const mono = (best.targets || []).includes('@monochrome');
    const styles = (best.targets || []).filter(x => x !== '@monochrome');
    if (mono) list = list.filter(i => i.monochrome === true);
    if (styles.length) list = list.filter(i => (i.styles || []).some(x => styles.includes(x)));
    const rest = s.replace(best.alias, '').replace(/的|风格|图标|图片|logo|app|应用|找|一些|配色|设计|参考|给我|看看|里|中|有|哪些/gi, '').trim();
    if (rest.length >= 2) { const n = list.filter(i => textMatch(i, rest)); if (n.length) list = n; }
  } else if (s) {
    const n = list.filter(i => textMatch(i, s));
    if (n.length) list = n;
  }
  if (q.style) list = list.filter(i => (i.styles || []).includes(q.style));
  if (q.monochrome) list = list.filter(i => i.monochrome === true);
  if (q.category) { const c = norm(q.category); list = list.filter(i => (i.categories || []).some(x => norm(x).includes(c))); }
  return list.slice(0, q.limit).map(i => ({
    app: i.app, slug: i.slug, url: i.url, thumb: i.thumb,
    palette: i.palette, styles: i.styleLabels || i.styles, categories: i.categories,
  }));
}

/* 让模型写一句简短中文说明（可选，失败不影响结果） */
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
  /* 本地解析先给出可用结果；Gemini 仅在配置了 key 时做增强，失败则降级，绝不让用户看到报错 */
  const fallback = localQuery(question);
  let query = fallback, usedAI = false;
  /* Gemini 增强默认关闭：Workers 出站到 Google 在部分环境会 502。
     需要时设 GEMINI_ENABLE=1 开启；默认走本地解析，稳定且免费。 */
  if (env.GEMINI_API_KEY && env.GEMINI_ENABLE === '1') {
    try { query = await toQuery(question, env.GEMINI_API_KEY); usedAI = true; }
    catch (e) { query = fallback; }
  }
  try {
    let items = await searchIcons(query);
    /* AI 查询无结果时，回退到本地查询再试一次 */
    if (!items.length && usedAI) { query = fallback; items = await searchIcons(query); }
    const summary = items.length ? ('找到 ' + items.length + ' 个匹配图标') : '没找到匹配的图标，换个说法试试';
    return reply({ query, items, summary, count: items.length, ai: usedAI });
  } catch (e) {
    return reply({ error: '检索暂时不可用：' + (e && e.message ? e.message : '未知错误') }, 502);
  }
}
