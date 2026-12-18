/* MCP Server（Streamable HTTP / JSON-RPC 2.0）
   端点：POST /api/mcp   （也支持 GET 返回能力说明）

   让 ChatGPT / Claude / WorkBuddy 等支持 MCP 的 AI 助手直接检索本图标库。
   工具：search_icons —— 自然语言 / 风格 / 配色 / 分类检索真实 App 图标。

   无状态实现：每次请求独立处理，不依赖会话，适合边缘环境。
   遵循 MCP 2025-06-18 Streamable HTTP 的最小可用子集：
     - POST JSON-RPC 请求 → JSON-RPC 响应
     - initialize 返回协议版本与能力
     - tools/list 列出工具
     - tools/call 执行工具
     - 支持客户端通过 Mcp-Session-Id 传回会话（本实现无状态，忽略即可） */

import { SECURITY_HEADERS } from '../lib/http-headers.js';
import { STYLE_MERGE, STYLE_ALIASES } from '../lib/publish-meta.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};
const PROTOCOL = '2025-06-18';

function reply(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS, ...CORS, ...extra,
    },
  });
}
function rpcError(id, code, message) {
  return reply({ jsonrpc: '2.0', id: id || null, error: { code, message } });
}
function norm(v) { return String(v == null ? '' : v).trim().toLowerCase(); }

function resolveNatural(q) {
  const s = String(q || '').trim();
  if (!s) return null;
  let best = null;
  for (const [alias, targets] of Object.entries(STYLE_ALIASES || {})) {
    if (s === alias || (alias.length >= 2 && s.includes(alias))) {
      if (!best || alias.length > best.alias.length) best = { alias, targets };
    }
  }
  if (!best) return null;
  const rest = s.replace(best.alias, '')
    .replace(/的|风格|图标|图片|logo|app|应用|找|一些|配色|设计|参考|给我|看看|里|中|有|哪些/gi, '').trim();
  return { ...best, rest: rest.length >= 2 ? rest : '' };
}
function textMatch(icon, needle) {
  const n = norm(needle);
  if (!n) return true;
  const hay = [icon.app, icon.slug, (icon.categories || []).join(' '), (icon.styleLabels || []).join(' ')]
    .join(' ').toLowerCase();
  return hay.includes(n);
}

async function searchIcons(args) {
  const res = await fetch(new URL('/icons.json', 'https://logoicon.cn'));
  if (!res.ok) throw new Error('索引读取失败 HTTP ' + res.status);
  const idx = await res.json();
  let list = Array.isArray(idx.icons) ? idx.icons : [];
  const q = String(args.q || '').trim();
  const style = STYLE_MERGE[args.style] || String(args.style || '');
  const category = String(args.category || '').trim();
  const mono = args.monochrome === true || args.monochrome === '1' || args.monochrome === 'true';
  const applied = [];

  const natural = resolveNatural(q);
  if (natural) {
    const wantsMono = (natural.targets || []).includes('@monochrome');
    const styles = (natural.targets || []).filter(x => x !== '@monochrome');
    if (wantsMono) { list = list.filter(i => i.monochrome === true); applied.push('monochrome'); }
    if (styles.length) { list = list.filter(i => (i.styles || []).some(s => styles.includes(s))); applied.push('style ' + styles.join(',')); }
    if (natural.rest) {
      const narrowed = list.filter(i => textMatch(i, natural.rest));
      if (narrowed.length) { list = narrowed; applied.push('text ' + natural.rest); }
    }
    applied.unshift('alias ' + natural.alias);
  } else if (q) {
    list = list.filter(i => textMatch(i, q));
    applied.push('text ' + q);
  }
  if (style) { list = list.filter(i => (i.styles || []).includes(style)); applied.push('style ' + style); }
  if (mono) { list = list.filter(i => i.monochrome === true); applied.push('monochrome'); }
  if (category) {
    const c = norm(category);
    list = list.filter(i => (i.categories || []).some(x => norm(x).includes(c)));
    applied.push('category ' + category);
  }

  const limit = Math.min(20, Math.max(1, parseInt(args.limit, 10) || 8));
  const items = list.slice(0, limit).map(i => ({
    app: i.app, slug: i.slug, url: i.url, thumb: i.thumb, hd: i.hd,
    palette: i.palette, styles: i.styleLabels || i.styles, categories: i.categories,
    designer: i.designer || '', monochrome: !!i.monochrome,
  }));
  return { total: list.length, returned: items.length, applied, version: idx.version || '', items };
}

const TOOLS = [{
  name: 'search_icons',
  description: '搜索 logoicon.cn 收录的真实 App 图标设计参考。支持自然语言（如「黑白配色」「拟人风格」「渐变风格的教育类 App」）、应用名、风格、配色与分类。返回应用名、详情页、色板 HEX、风格、设计师与可直接展示的图片 URL。',
  inputSchema: {
    type: 'object',
    properties: {
      q: { type: 'string', description: '自然语言或应用名，如「黑白配色」「拟人风格」「Cubox」' },
      style: { type: 'string', description: '风格 slug：skeuomorphic / glass / flat / minimal / gradient / line / 3d / pixel 等' },
      category: { type: 'string', description: '分类名，如「效率工具」「摄影与录像」' },
      monochrome: { type: 'boolean', description: '只要黑白/单色图标' },
      limit: { type: 'integer', description: '返回条数 1-20，默认 8', minimum: 1, maximum: 20 },
    },
  },
}];

async function handle(body) {
  const { jsonrpc, id, method, params } = body || {};
  if (jsonrpc !== '2.0') return rpcError(id, -32600, 'Invalid Request');
  if (method === 'initialize') {
    return reply({
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'logoicon-museum', version: '1.0.0' },
        instructions: '用 search_icons 查找真实 App 图标设计参考；可用自然语言描述风格、配色或分类。',
      },
    });
  }
  if (method === 'notifications/initialized' || method === 'initialized') {
    return reply({ jsonrpc: '2.0', id: id || null, result: {} });
  }
  if (method === 'ping') return reply({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return reply({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    const name = params && params.name;
    if (name !== 'search_icons') return rpcError(id, -32602, 'Unknown tool: ' + name);
    try {
      const result = await searchIcons((params && params.arguments) || {});
      return reply({
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result, isError: false },
      });
    } catch (e) {
      return reply({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '检索失败：' + e.message }], isError: true } });
    }
  }
  return rpcError(id, -32601, 'Method not found: ' + method);
}

export async function onRequest(ctx) {
  const req = ctx.request;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(req.url);
  if (req.method === 'GET') {
    return reply({
      service: 'logoicon.cn MCP Server', protocolVersion: PROTOCOL,
      endpoint: url.pathname, tools: TOOLS.map(t => t.name),
      usage: 'POST JSON-RPC: initialize / tools/list / tools/call',
    });
  }
  if (req.method !== 'POST') return reply({ error: 'Method Not Allowed' }, 405);
  let body;
  try { body = await req.json(); }
  catch (e) { return rpcError(null, -32700, 'Parse error'); }

  // 支持批量（数组）——逐条处理后返回数组
  if (Array.isArray(body)) {
    const out = [];
    for (const b of body) {
      const r = await handle(b);
      out.push(await r.json());
    }
    return reply(out);
  }
  return handle(body);
}
