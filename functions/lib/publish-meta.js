/* 发布时写出的 sitemap / llms.txt / 路由索引，以及风格词表。
   纯函数，Pages Functions 与本地刷新脚本共用，避免两套算法。 */

export const ORIGIN = 'https://logoicon.cn';

/* 风格 slug 是稳定筛选 ID，不能按英文词面改名，否则 ?style= 旧链接会换一批图标。
   中文名沿用馆藏实际画风（已对照缩略图：gradient 桶里是玻璃拟态，minimal 桶里是渐变，
   glass 桶里是拟物，skeuomorphic 桶里是拟人吉祥物）。name 写成与中文一致的英文设计术语，
   避免 API 只重复一个和 slug 拼写打架的中文。 */
export const STYLE_FIX = {
  flat: { name: 'Flat', zh: '扁平' },
  gradient: { name: 'Glass', zh: '玻璃' },
  line: { name: 'Line', zh: '线性' },
  text: { name: 'Wordmark', zh: '文字' },
  '3d': { name: '3D/Clay', zh: '3D/黏土' },
  minimal: { name: 'Gradient', zh: '渐变' },
  glass: { name: 'Skeuomorphic', zh: '拟物' },
  skeuomorphic: { name: 'Mascot', zh: '拟人' },
  'style-mwa1j4ggya0': { name: 'Illustration', zh: '手绘/插画' },
  pixel: { name: 'Pixel', zh: '像素' },
};

/* 旧 slug 并入现用 slug。路径 /style/<old> 会 301，?style=<old> 由前端继续认。 */
export const STYLE_MERGE = {
  'three-d': '3d',
  'hand-drawn': 'style-mwa1j4ggya0',
  'style-mwob8jy4wq2': 'gradient',
};

/* 自然语言别名。已有中文词继续指向原来的 slug，旧检索不换结果。
   只追加不会和现有 slug 抢匹配的英文短语。 */
export const STYLE_ALIASES = {
  '扁平': ['flat'],
  '玻璃': ['gradient'],
  '玻璃质感': ['gradient'],
  '玻璃风格': ['gradient'],
  'glassmorphism': ['gradient'],
  'frosted glass': ['gradient'],
  '线性': ['line'],
  '线框': ['line'],
  '文字': ['text'],
  '字标': ['text'],
  'wordmark': ['text'],
  '3D/黏土': ['3d'],
  '3D': ['3d'],
  '立体': ['3d'],
  '黏土': ['3d'],
  '渐变': ['minimal'],
  '拟物': ['glass'],
  '拟人': ['skeuomorphic'],
  '拟人化': ['skeuomorphic'],
  '卡通角色': ['skeuomorphic'],
  'mascot': ['skeuomorphic'],
  '手绘/插画': ['style-mwa1j4ggya0'],
  '手绘': ['style-mwa1j4ggya0'],
  '插画': ['style-mwa1j4ggya0'],
  'illustration': ['style-mwa1j4ggya0'],
  '像素': ['pixel'],
  '黑白': ['@monochrome'],
  '单色': ['@monochrome'],
  '无彩色': ['@monochrome'],
  'monochrome': ['@monochrome'],
  '黑白配色': ['@monochrome'],
};

export const LANGS = ['zh', 'zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru', 'it', 'nl', 'tr', 'ar', 'hi'];
export const COLORS = ['white', 'gray', 'black', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];

const SITEMAP_LIMIT = 45000;

export function urlName(name) {
  return String(name || '')
    .replace(/[\s|｜:：&＆,，、/／+＋()（）\[\]【】!！'’"“”•·]/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function applyStyleFix(styles) {
  return (Array.isArray(styles) ? styles : []).map(s => {
    if (!s || !s.slug || STYLE_MERGE[s.slug]) return s;
    const want = STYLE_FIX[s.slug];
    if (!want) return s;
    if (s.name === want.name && s.zh === want.zh) return s;
    return { ...s, name: want.name, zh: want.zh };
  }).filter(s => s && !STYLE_MERGE[s.slug]);
}

function day(value) {
  if (value == null || value === '') return '';
  const raw = String(value);
  const t = Date.parse(raw);
  if (!Number.isNaN(t)) return new Date(t).toISOString().slice(0, 10);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return m ? m[1] : '';
}

function maxDay(values, fallback) {
  let best = '';
  for (const v of values) {
    const d = day(v);
    if (d && d > best) best = d;
  }
  return best || day(fallback) || '';
}

function appTimes(entry) {
  const times = [entry && entry.updatedAt, entry && entry.app && entry.app.updatedAt];
  for (const ic of (entry && entry.icons) || []) times.push(ic && ic.updatedAt, ic && ic.date);
  return times;
}

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function abs(path) {
  const segs = String(path || '/').split('/');
  return ORIGIN + segs.map((s, i) => (i === 0 ? s : encodeURIComponent(s))).join('/');
}

function urlset(urls) {
  const body = urls.map(u => {
    const last = u.lastmod ? `<lastmod>${xmlEscape(u.lastmod)}</lastmod>` : '';
    return `  <url><loc>${xmlEscape(u.loc)}</loc>${last}</url>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;
}

function sitemapIndex(locs, lastmod) {
  const body = locs.map(loc => `  <sitemap><loc>${xmlEscape(loc)}</loc>${lastmod ? `<lastmod>${xmlEscape(lastmod)}</lastmod>` : ''}</sitemap>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</sitemapindex>\n`;
}

export function buildSitemapFiles(db, opt = {}) {
  const limit = opt.limit || SITEMAP_LIMIT;
  const generated = (db && db.generatedAt) || '';
  const siteDay = day(generated);
  const apps = (db && db.apps) || [];
  const urls = [
    { loc: abs('/'), lastmod: siteDay },
    { loc: abs('/about'), lastmod: siteDay },
    { loc: abs('/wall'), lastmod: siteDay },
    { loc: abs('/press'), lastmod: siteDay },
    { loc: abs('/zh/app/updated'), lastmod: siteDay },
  ];
  for (const c of (db && db.categories) || []) {
    if (!c || !c.slug) continue;
    const times = [];
    for (const a of apps) {
      const cats = (a.app && a.app.categories) || [];
      if (cats.some(x => x && x.slug === c.slug)) times.push(...appTimes(a));
    }
    urls.push({ loc: abs('/zh/app/category/' + c.slug), lastmod: maxDay(times, generated) });
  }
  const styles = applyStyleFix((db && db.styles) || []).filter(s => s && s.slug && !STYLE_MERGE[s.slug]);
  for (const s of styles) {
    const times = [];
    for (const a of apps) {
      const hit = (a.icons || []).some(ic => {
        const list = Array.isArray(ic && ic.styles) ? ic.styles : (ic && ic.style ? [ic.style] : []);
        return list.includes(s.slug);
      });
      if (hit) times.push(...appTimes(a));
    }
    urls.push({ loc: abs('/zh/app/style/' + s.slug), lastmod: maxDay(times, generated) });
  }
  /* 配色目录页：key 与前台 COLOR_GROUPS 一致，固定 11 个中频词落地页 */
  const COLOR_KEYS = ['white', 'gray', 'black', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];
  for (const key of COLOR_KEYS) urls.push({ loc: abs('/zh/app/color/' + key), lastmod: siteDay });
  /* 设计师目录页：只为馆内有图标的设计师生成，避免空页 */
  for (const d of (db && db.designers) || []) {
    const slug = d && (d.slug || d.name);
    if (!slug) continue;
    const ss = String(slug).toLowerCase();
    const used = apps.some(a => (a.icons || []).some(ic => {
      const x = ic && ic.designer;
      return x && String(x.slug || x.name || '').toLowerCase() === ss;
    }));
    if (used) urls.push({ loc: abs('/zh/app/designer/' + encodeURIComponent(String(slug))), lastmod: siteDay });
  }
  for (const a of apps) {
    const slug = a && a.app && a.app.slug;
    if (!slug) continue;
    urls.push({ loc: abs('/apps/' + slug), lastmod: maxDay(appTimes(a), generated) });
  }
  /* 生成型页面：配色工具页 + 单一全量人气榜（/best），由边缘函数即时生成。 */
  urls.push({ loc: abs('/tools/icon-palette-extractor'), lastmod: siteDay });
  urls.push({ loc: abs('/best'), lastmod: siteDay });
  if (urls.length <= limit) return { 'sitemap.xml': urlset(urls) };
  const files = {};
  const parts = [];
  for (let i = 0; i < urls.length; i += limit) {
    const n = parts.length + 1;
    const name = 'sitemap-' + n + '.xml';
    parts.push(name);
    files[name] = urlset(urls.slice(i, i + limit));
  }
  files['sitemap.xml'] = sitemapIndex(parts.map(name => abs('/' + name)), siteDay);
  return files;
}

export function summarizeIcons(icons) {
  const styleCounts = {};
  let monochrome = 0;
  for (const ic of icons || []) {
    if (ic && ic.monochrome) monochrome++;
    for (const s of (ic && ic.styles) || []) styleCounts[s] = (styleCounts[s] || 0) + 1;
  }
  return { iconCount: (icons || []).length, monochrome, styleCounts };
}

export function buildLlmsTxt(db, iconsIndex) {
  const icons = (iconsIndex && iconsIndex.icons) || [];
  const stats = summarizeIcons(icons);
  const apps = (db && db.apps) || [];
  const appCount = apps.length;
  const iconCount = stats.iconCount || (iconsIndex && iconsIndex.iconCount) || 0;
  const version = (iconsIndex && iconsIndex.version) || (db && db.publishId) || '';
  const generated = (db && db.generatedAt) || (iconsIndex && iconsIndex.generatedAt) || '';
  const styles = applyStyleFix((iconsIndex && iconsIndex.styles) || (db && db.styles) || []);
  const styleLines = styles.filter(s => s && s.slug).map(s => {
    const n = stats.styleCounts[s.slug] || 0;
    return `- [\`?style=${s.slug}\`](${ORIGIN}/zh/app/style/${encodeURIComponent(s.slug)}): ${s.zh} / ${s.name}（${n} 枚，slug \`${s.slug}\`）`;
  });
  const want = ['linktree-link-in-bio-creator', 'luma', 'mastodon'];
  const have = new Set(apps.map(a => a && a.app && a.app.slug));
  const examples = want.filter(s => have.has(s));
  if (!examples.length && apps[0] && apps[0].app) examples.push(apps[0].app.slug);
  const exampleLines = examples.map(s => `- [${ORIGIN}/apps/${s}](${ORIGIN}/apps/${s})`);
  return `# logo icon / Logo Icon Museum

> 收录 ${appCount} 个应用、${iconCount} 枚 App 图标的中文设计参考库。每枚图标含 3-5 个代表性配色、风格、分类、设计师、平台与高清图 URL。
> 数据版本 ${version || '（见 /icons.json 的 version）'}，generatedAt ${generated || '见 /icons.json'}。图片 URL 为绝对 HTTPS 地址。

详情页只有一套地址：\`/apps/{slug}\`。显示名路径会 301 到 slug。完整 URL 列表在 [/sitemap.xml](${ORIGIN}/sitemap.xml)，每条图标的 \`url\` 字段与 sitemap 相同。应用可带 \`summary\`（产品简介）；字段为空或不写时，详情页和更新列表都不展示简介。更新列表在 \`/{lang}/app/updated\`，按月纵向排列。

检索规则：自然语言先查 styleAliases；「黑白 / 单色 / monochrome」对应 icons.json 的 monochrome=true（${stats.monochrome} 枚）。\`style\` 参数与路径里的风格值用 slug，不要按 slug 的英文拼写猜测画风。slug 是稳定 ID，中文名和 English 才是这批图标的设计术语。一枚图标可以有多个风格，所以下面的枚数加总会大于 ${iconCount}。

## 数据文件

- [/icons.json](${ORIGIN}/icons.json): 全量结构化索引，字段含 palette / styles / styleLabels / monochrome / thumb / hd / url；有产品简介时带 summary
- [/openapi.json](${ORIGIN}/openapi.json): REST 检索接口描述
- [/api/search](${ORIGIN}/api/search?q=%E9%BB%91%E7%99%BD%E9%85%8D%E8%89%B2): 只读检索，支持 q / style / monochrome / category / limit
- [/api/mcp](${ORIGIN}/api/mcp): MCP Server（JSON-RPC 2.0 / Streamable HTTP），AI 助手可直接调用 search_icons 工具；POST initialize / tools/list / tools/call
- [/openapi.json](${ORIGIN}/openapi.json): REST 接口机器描述（OpenAPI 3.1）
- [/sitemap.xml](${ORIGIN}/sitemap.xml): 首页、关于、图标墙、媒体页、更新列表、分类、风格、全部应用详情

## 工具与榜单页

- [/tools/icon-palette-extractor](${ORIGIN}/tools/icon-palette-extractor): App 图标配色提取器，Canvas 本地取色、复制 HEX、生成 CSS 变量、按配色找相似图标
- [/best](${ORIGIN}/best): 全量 App 图标人气榜，社区按爱心数投票排名，含全部图标与 ItemList 结构化数据

## 风格（slug 不变，名称按馆藏画风）

${styleLines.join('\n')}

旧的中文检索词仍指向原来的 slug（例如「玻璃」→ \`gradient\`，「渐变」→ \`minimal\`，「拟物」→ \`glass\`，「拟人」→ \`skeuomorphic\`）。\`?style=three-d\` 仍等于 \`3d\`。

## 配色

- 黑白 / 单色：monochrome=true（${stats.monochrome} 枚）
- 色系：/zh/app/color/black|gray|white|red|orange|yellow|green|teal|blue|purple|pink

## 详情页示例

${exampleLines.join('\n')}

## 其他页面

- [/about](${ORIGIN}/about): 关于本站
- [/wall](${ORIGIN}/wall): 图标墙
- [/press](${ORIGIN}/press): 媒体与资源
- [/zh/app/updated](${ORIGIN}/zh/app/updated): 按月更新列表
- [/.well-known/security.txt](${ORIGIN}/.well-known/security.txt): 安全反馈
`;
}

export function buildRouteIndex(db) {
  const apps = (db && db.apps) || [];
  const slugs = [];
  const slugSet = new Set();
  for (const a of apps) {
    const slug = a && a.app && a.app.slug;
    if (!slug) continue;
    slugs.push(slug);
    slugSet.add(String(slug).toLowerCase());
  }
  const owners = new Map();
  for (const a of apps) {
    const slug = a && a.app && a.app.slug;
    if (!slug) continue;
    const key = urlName(a.app.name).toLowerCase();
    if (!key || key === String(slug).toLowerCase() || slugSet.has(key)) continue;
    if (!owners.has(key)) owners.set(key, new Set());
    owners.get(key).add(slug);
  }
  const alias = {};
  const ambiguous = [];
  for (const [key, set] of owners) {
    if (set.size === 1) alias[key] = [...set][0];
    else ambiguous.push(key);
  }
  ambiguous.sort();
  return {
    generatedAt: (db && db.generatedAt) || '',
    langs: LANGS.slice(),
    colors: COLORS.slice(),
    categories: ((db && db.categories) || []).map(c => c && c.slug).filter(Boolean),
    styles: applyStyleFix((db && db.styles) || []).map(s => s && s.slug).filter(s => s && !STYLE_MERGE[s]),
    styleRedirects: { ...STYLE_MERGE },
    designers: ((db && db.designers) || []).map(d => d && d.slug).filter(Boolean),
    slugs,
    alias,
    ambiguous,
  };
}
