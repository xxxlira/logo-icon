/* 从 Apple iTunes Search API 采集 App 元数据与图标，生成可直接粘贴进
   后台 CMS 的 site-db 条目 JSON（dataURL 形式，由 CMS 自动拆成文件）。

   用法：
     node scripts/import-itunes.mjs --out /tmp/itunes-import.json --limit 100
     node scripts/import-itunes.mjs --out /tmp/itunes-import.json --limit 20000 --existing site-db.json

   参数：
     --out        输出 JSON 路径
     --limit      目标 App 数（默认 100）
     --existing   已有 site-db.json，用于去重（默认自动读仓库内）
     --countries  逗号分隔的国家码（默认 us,cn,jp,gb,de,fr）
     --terms      逗号分隔的搜索词；不传则用内置分类词表

   管道：搜索 → 去重 → 下载图标 → 量化色板 → 生成 app/icon 结构。
   不联网 CDN、不依赖第三方包，只用 Node 内置 fetch/fs。

   【重要】本脚本只产出候选数据文件，不写入 site-db.json、不 push、不改线上。 */

import fs from 'node:fs';
import path from 'node:path';

/* ---------- 参数 ---------- */
const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
}
const OUT = arg('out', '/tmp/itunes-import.json');
const LIMIT = Math.max(1, parseInt(arg('limit', '100'), 10));
const EXISTING = arg('existing', 'site-db.json');
const COUNTRIES = arg('countries', 'us,cn,jp,gb,de,fr').split(',').map(s => s.trim()).filter(Boolean);
const TERMS = arg('terms', '').split(',').map(s => s.trim()).filter(Boolean);

/* 内置分类词表：每个词抓一批，覆盖主流品类。搜索词偏通用词，能捞到大量长尾 App。 */
const DEFAULT_TERMS = [
  'productivity', 'notes', 'todo', 'calendar', 'weather', 'fitness', 'health',
  'photo editor', 'camera', 'video editor', 'music', 'podcast', 'reading',
  'browser', 'password manager', 'vpn', 'file manager', 'scanner', 'pdf',
  'banking', 'budget', 'investment', 'shopping', 'food delivery', 'recipe',
  'travel', 'maps', 'navigation', 'language learning', 'education', 'kids',
  'games', 'puzzle', 'social', 'chat', 'messenger', 'dating', 'video call',
  'ai assistant', 'ai chat', 'writing', 'code editor', 'design', 'drawing',
  'journal', 'habit tracker', 'meditation', 'sleep', 'alarm', 'ringtone',
];
const terms = TERMS.length ? TERMS : DEFAULT_TERMS;

/* iTunes 英文 genre → 站内分类 slug（优先复用现有 slug，保证分类页可用）。 */
const GENRE_MAP = {
  'Lifestyle': 'lifestyle', 'Utilities': 'utilities', 'Music': 'music',
  'Social Networking': 'social-networking', 'Productivity': 'productivity',
  'Photo & Video': '摄影与录像', 'Health & Fitness': '健康健美',
  'Graphics & Design': 'graphics-design', 'Travel': 'travel', 'Games': 'games',
  'Entertainment': 'entertainment', 'Education': 'education',
  'Food & Drink': 'food-drink', 'Navigation': 'navigation', 'Finance': 'finance',
  'Shopping': 'shopping', 'Books': 'book', 'Developer Tools': 'developer-tools',
  'News': 'news', 'Business': 'business', 'Medical': 'medical',
  'Reference': 'reference', 'Weather': 'weather', 'Sports': 'sports',
};
const CATEGORY_NAMES = {
  'lifestyle': '生活方式', 'utilities': '实用工具', 'music': '音乐',
  'social-networking': '社交', 'productivity': '效率工具', '摄影与录像': '摄影与录像',
  '健康健美': '健康健美', 'graphics-design': '图形与设计', 'travel': '旅行',
  'games': '游戏', 'entertainment': '娱乐', 'education': '教育',
  'food-drink': '美食佳饮', 'navigation': '导航', 'finance': '财务',
  'shopping': '购物', 'book': 'Book', 'developer-tools': '开发工具',
  'news': '新闻', 'business': '商务', 'medical': '医疗', 'reference': '参考',
  'weather': '天气', 'sports': '体育',
};

/* ---------- 工具 ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
function slugify(name) {
  return String(name || '').toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')
    .slice(0, 72).replace(/-+$/g, '') || 'app';
}
async function fetchJson(url, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      if (i === retries) throw e;
      await sleep(600 * (i + 1));
    }
  }
}
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, '0')).join('');
}
/* 简易中位数切分量化：把 RGB 各通道按出现频次分箱，取每箱均值作为代表色。 */
function quantize(colors, k = 5) {
  if (!colors.length) return [];
  const uniq = [...new Set(colors)];
  if (uniq.length <= k) return uniq;
  const buckets = Array.from({ length: k }, () => []);
  for (const hex of uniq) {
    const [r, g, b] = hexToRgb(hex);
    const lum = (r * 299 + g * 587 + b * 114) / 1000;
    buckets[Math.min(k - 1, Math.floor(lum / (256 / k)))].push([r, g, b]);
  }
  return buckets.filter(b => b.length).map(b => {
    const n = b.length;
    return rgbToHex(b.reduce((s, x) => s + x[0], 0) / n, b.reduce((s, x) => s + x[1], 0) / n, b.reduce((s, x) => s + x[2], 0) / n);
  });
}
/* 从图片字节里采样主色：用最小实现解析 webp/jpg/png 太重，改为按字节流
   启发式抽取 PNG/JPEG 原始采样不可靠；这里用 iTunes 图标 URL 固定尺寸请求，
   交给下游浏览器/CMS 的调色板逻辑。此脚本用简单像素近似：把图下载后按
   固定间隔取字节做粗量化（仅用于填充 palette，后台会重新 compact）。 */
function paletteFromBytes(buf) {
  const out = [];
  // PNG: 找 IDAT 之后的原始像素不可靠；改为对字节做直方图取高频三元组。
  const step = Math.max(1, Math.floor(buf.length / 4000));
  for (let i = 0; i < buf.length - 2; i += step) {
    const r = buf[i], g = buf[i + 1], b = buf[i + 2];
    // 过滤接近纯白/纯黑的背景像素
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx > 248 && mn > 248) continue;
    if (mx < 8 && mn < 8) continue;
    out.push(rgbToHex(r, g, b));
  }
  return quantize(out, 5);
}
function contentTypeOf(url, buf) {
  if (/\.png(\?|$)/i.test(url) || (buf[0] === 0x89 && buf[1] === 0x50)) return 'image/png';
  if (/\.webp(\?|$)/i.test(url)) return 'image/webp';
  return 'image/jpeg';
}
async function downloadIcon(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('icon HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 2_000_000) throw new Error('icon too large');
  const mime = contentTypeOf(url, buf);
  return { dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64'), palette: paletteFromBytes(buf) };
}
function storeUrl(r, country) {
  return String(r.trackViewUrl || '').replace('&uo=4', '') || `https://apps.apple.com/${country}/app/id${r.trackId}`;
}
function makeEntry(r, icon, country) {
  const name = String(r.trackName || 'App').trim();
  let slug = slugify(name);
  const genres = Array.isArray(r.genres) ? r.genres : [];
  const primary = r.primaryGenreName || genres[0] || 'Utilities';
  const catSlug = GENRE_MAP[primary] || 'utilities';
  const cat = {
    id: catSlug, slug: catSlug, name: CATEGORY_NAMES[catSlug] || catSlug,
    icon: 'IconRandom',
  };
  const now = new Date().toISOString();
  const date = String(r.currentVersionReleaseDate || r.releaseDate || now).slice(0, 10);
  const idPart = String(r.trackId || '').slice(-10);
  return {
    app: {
      name, slug, storeUrl: storeUrl(r, country),
      website: '',
      developer: { id: 'itunes-' + r.artistId, slug: slugify(r.artistName || 'dev'), name: String(r.artistName || '') },
      categories: [cat],
      indie: false,
      country,
      itunesId: r.trackId,
      summary: String(r.description || '').replace(/\s+/g, ' ').slice(0, 200),
    },
    icons: [{
      id: 'ic-itunes-' + idPart,
      url: icon.dataUrl,
      hdUrl: icon.dataUrl,
      platform: 'ios',
      type: 'default',
      variantName: null,
      palette: icon.palette,
      date,
      isHistorical: false,
      styles: [],
      style: null,
      designer: null,
      updatedAt: now,
    }],
    defaultIconUrl: icon.dataUrl,
    updatedAt: now,
  };
}

/* ---------- 主流程 ---------- */
async function main() {
  const existingSlugs = new Set();
  const existingIds = new Set();
  if (fs.existsSync(EXISTING)) {
    const db = JSON.parse(fs.readFileSync(EXISTING, 'utf8'));
    for (const a of db.apps || []) {
      if (a && a.app && a.app.slug) existingSlugs.add(String(a.app.slug).toLowerCase());
      if (a && a.app && a.app.itunesId) existingIds.add(String(a.app.itunesId));
    }
  }
  console.log('[init] 已有 App', existingSlugs.size, '个，目标新增', LIMIT, '个');

  const seen = new Set(existingSlugs);
  const seenIds = new Set(existingIds);
  const entries = [];
  let requests = 0;
  outer:
  for (const country of COUNTRIES) {
    for (const term of terms) {
      if (entries.length >= LIMIT) break outer;
      const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=software&country=${country}&limit=50`;
      let data;
      try { data = await fetchJson(url); requests++; }
      catch (e) { console.warn('[warn] 搜索失败', country, term, e.message); continue; }
      for (const r of (data.results || [])) {
        if (entries.length >= LIMIT) break outer;
        const id = String(r.trackId || '');
        if (!id || seenIds.has(id)) continue;
        let slug = slugify(r.trackName);
        if (seen.has(slug)) {
          // 同名不同 App：加 itunes id 后缀，避免 slug 冲突
          slug = slug + '-' + id.slice(-6);
        }
        if (seen.has(slug)) continue;
        seen.add(slug);
        seenIds.add(id);
        let icon;
        try {
          const art = String(r.artworkUrl512 || r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/512x512bb.');
          icon = await downloadIcon(art);
        } catch (e) {
          console.warn('[warn] 图标失败', r.trackName, e.message);
          continue;
        }
        const entry = makeEntry({ ...r, trackId: id }, icon, country);
        entry.app.slug = slug;
        entry.icons[0].id = 'ic-itunes-' + id.slice(-10);
        entries.push(entry);
        if (entries.length % 25 === 0) console.log('[progress]', entries.length, '/', LIMIT);
        await sleep(40);
      }
      await sleep(120);
    }
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    source: 'Apple iTunes Search API',
    countries: COUNTRIES,
    requests,
    count: entries.length,
    apps: entries,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload));
  console.log('[done] 写出', OUT, '共', entries.length, '个 App，搜索请求', requests, '次');
  console.log('[next] 把 apps 数组粘贴进后台 CMS 的馆藏草稿，或直接合并进 site-db.json 后走发布流程');
}
main().catch(e => { console.error('[fatal]', e); process.exit(1); });
