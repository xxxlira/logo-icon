/* 边缘 SEO 注入：让每个前台页面拿到独立的 title / description / canonical /
   Open Graph / JSON-LD，以及一段可被抓取的正文。

   设计约束：
   - 纯函数，不依赖 Workers / Node API，供 Functions 与本地测试共用。
   - 只改 head 里的固定锚点和在 body 末尾追加一个数据卡片，不碰 SPA 的脚本与样式系统。
   - 所有插入值都做 HTML 转义，避免馆藏数据里的引号/尖括号破坏文档或注入脚本。 */

import { STYLE_FIX, LANGS } from './publish-meta.js';

const ORIGIN = 'https://logoicon.cn';
const SITE_NAME = 'logo icon';
const BASE_DESC = 'logo icon-浏览、发现优秀的图标设计';
const RESERVED = new Set(['apps', 'about', 'wall', 'press', 'admin', 'app', 'web']);

export function htmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function clean(value) {
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
}

function decodeSeg(seg) {
  try { return decodeURIComponent(seg); }
  catch (e) { return null; }
}

function splitPath(pathname) {
  const raw = String(pathname || '/');
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    const dec = decodeSeg(seg);
    if (dec == null || dec === '..' || dec.includes('/') || dec.includes('\\') || dec.includes('\0')) return null;
    if (dec === 'fxdev') continue;
    parts.push(dec);
  }
  return parts;
}

function styleName(slug) {
  const hit = STYLE_FIX[slug];
  return clean(hit && hit.name) || clean(slug) || '';
}

function unique(list) {
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const v = clean(item);
    if (v && !seen.has(v)) { seen.add(v); out.push(v); }
  }
  return out;
}

function absolute(path) {
  if (/^https?:\/\//i.test(path || '')) return path;
  return ORIGIN + '/' + String(path || '').replace(/^\/+/, '');
}

function platformOf(entry) {
  const platforms = unique((entry.icons || []).map(ic => ic && ic.platform));
  if (platforms.length === 1) return platforms[0];
  if (platforms.includes('ios') && platforms.length === 1) return 'iOS';
  return platforms.join(' / ') || 'iOS';
}

function paletteOf(entry) {
  const colors = [];
  for (const ic of entry.icons || []) {
    for (const c of (ic && ic.palette) || []) {
      if (/^#[0-9a-fA-F]{3,8}$/.test(String(c))) colors.push(String(c).toUpperCase());
    }
  }
  return unique(colors).slice(0, 5);
}

function iconImage(entry) {
  /* 外部 SEO 图同样以默认版本为准，避免变体/历史版本导入后覆盖默认图 */
  const icons = (entry && entry.icons) || [];
  const first = icons.find(i => i && i.type === 'default' && !i.archivedAt)
    || icons.find(i => i && !i.archivedAt)
    || icons[0] || {};
  return absolute(first.hdUrl || first.url || entry.defaultIconUrl || '');
}

function findApp(db, slug) {
  const key = clean(slug).toLowerCase();
  for (const entry of (db && db.apps) || []) {
    const app = entry && entry.app;
    if (app && String(app.slug || '').toLowerCase() === key) return entry;
  }
  return null;
}

function findCategory(db, slug) {
  const key = clean(slug).toLowerCase();
  for (const c of (db && db.categories) || []) {
    if (c && String(c.slug || '').toLowerCase() === key) return c;
  }
  return null;
}

function findStyle(db, slug) {
  const key = clean(slug).toLowerCase();
  for (const s of (db && db.styles) || []) {
    if (s && String(s.slug || '').toLowerCase() === key) return s;
  }
  return null;
}

function jsonLd(graph) {
  return '<script type="application/ld+json">' + JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': graph,
  }).replace(/</g, '\\u003c') + '</script>';
}

/* 色板语义分析：把 hex 转成人类可读的设计描述，作为真实信息增量。 */
function colorWords(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length < 6) return '';
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  if (Number.isNaN(r + g + b)) return '';
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (mx > 245 && mn > 245) return 'white';
  if (mx < 20 && mn < 20) return 'black';
  if (d < 22) return mx > 200 ? 'light gray' : (mx < 70 ? 'near black' : 'gray');
  if (r === mx && g >= b) return g > r * 0.75 ? 'orange' : 'red';
  if (g === mx) return b > g * 0.7 ? 'teal' : 'green';
  return r > b * 0.8 && g > b * 0.8 ? 'purple' : (b > r * 1.2 ? 'blue' : 'violet');
}

function paletteAnalysis(palette) {
  if (!palette.length) return '';
  const words = unique(palette.map(colorWords).filter(Boolean));
  const monochrome = words.every(w => ['white', 'black', 'gray', 'light gray', 'near black'].includes(w));
  if (monochrome) return 'This icon uses a monochrome palette built from ' + words.join(', ') + ', a restrained neutral direction common in productivity and utility apps.';
  return 'The palette combines ' + words.slice(0, 4).join(', ') + ', giving the icon its distinctive visual character.';
}

function commentary(name, styles, palette, categories) {
  const bits = [];
  if (styles.length) bits.push('Stylistically it is ' + styles.join(' and ') + ' in approach');
  if (palette.length) bits.push('with a ' + palette.length + '-color palette');
  if (categories.length) bits.push('fitting the ' + categories[0] + ' category');
  if (!bits.length) return name + ' is part of a curated reference library of real app icon designs.';
  return name + ' — ' + bits.join(', ') + '. Designers can use this as a reference when exploring icon directions.';
}

function historySection(entry) {
  const icons = (entry.icons || []).filter(ic => ic && ic.date);
  if (icons.length < 2) return '';
  const sorted = icons.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const items = sorted.map(ic => '<li>' + htmlEscape(ic.date) + (ic.variantName ? ' — ' + htmlEscape(ic.variantName) : (ic.isHistorical ? ' — historical version' : ' — default version')) + '</li>').join('');
  return '<p><strong>Icon version history</strong>: ' + icons.length + ' recorded versions, from ' + htmlEscape(sorted[0].date) + ' to ' + htmlEscape(sorted[sorted.length - 1].date) + '.</p><ul>' + items + '</ul>';
}

function similarSection(db, entry, canonical) {
  if (!db || !db.apps) return '';
  const app = entry.app || {};
  const cats = new Set((app.categories || []).map(c => c && c.slug).filter(Boolean));
  const slugs = new Set((entry.icons || []).flatMap(ic => Array.isArray(ic.styles) ? ic.styles : (ic.style ? [ic.style] : [])));
  const scored = [];
  for (const other of db.apps) {
    const o = other && other.app;
    if (!o || !o.slug || o.slug === app.slug) continue;
    let score = 0;
    if ((o.categories || []).some(c => cats.has(c.slug))) score += 2;
    const os = (other.icons || []).flatMap(ic => Array.isArray(ic.styles) ? ic.styles : (ic.style ? [ic.style] : []));
    if (os.some(s => slugs.has(s))) score += 1;
    if (score > 0) scored.push({ name: o.name, slug: o.slug, score });
  }
  if (!scored.length) return '';
  scored.sort((a, b) => b.score - a.score);
  const items = scored.slice(0, 8).map(x => '<li><a href="' + htmlEscape(ORIGIN + '/apps/' + x.slug) + '">' + htmlEscape(x.name) + ' icon</a></li>').join('');
  return '<p><strong>Related app icons</strong> in the museum:</p><ul>' + items + '</ul>';
}

function appMeta(entry, canonicalPath, db) {
  const app = entry.app || {};
  const name = clean(app.name) || 'App';
  const developer = clean(app.developer && app.developer.name);
  const categories = unique((app.categories || []).map(c => c && (c.name || c.slug))).slice(0, 2);
  const styles = unique((entry.icons || []).flatMap(ic => (Array.isArray(ic.styles) ? ic.styles : (ic.style ? [ic.style] : []))))
    .map(styleName).slice(0, 3);
  const palette = paletteOf(entry);
  const iconCount = (entry.icons || []).length;
  const platform = platformOf(entry);
  const canonical = ORIGIN + canonicalPath;
  const image = iconImage(entry);

  const title = name + ' Icon — Logo, Colors & HD Download | ' + SITE_NAME;
  let description = name + ' app icon' + (developer ? ' by ' + developer : '') + '.';
  description += ' ' + iconCount + ' icon variant' + (iconCount === 1 ? '' : 's');
  if (styles.length) description += ' in ' + styles.join(', ') + ' style';
  if (categories.length) description += ' for ' + categories.join(', ');
  description += '.';
  if (palette.length) description += ' Colors: ' + palette.join(', ') + '.';
  description += ' View HD PNG, palette and icon history.';
  description = description.slice(0, 300);

  const graph = [
    {
      '@type': 'SoftwareApplication',
      '@id': canonical + '#app',
      name,
      url: canonical,
      description: clean(description),
      applicationCategory: (categories[0] || 'Utilities') + 'Application',
      operatingSystem: platform,
      image,
      developer: developer ? { '@type': 'Organization', name: developer } : undefined,
    },
    {
      '@type': 'ImageObject',
      '@id': canonical + '#icon',
      contentUrl: image,
      name: name + ' app icon',
      caption: clean(description),
    },
  ];

  const metaTags = [
    ['og:type', 'website'],
    ['og:site_name', SITE_NAME],
    ['og:title', title],
    ['og:description', description],
    ['og:url', canonical],
    ['og:image', image],
    ['og:image:secure_url', image],
    ['og:image:alt', name + ' app icon'],
    ['twitter:card', 'summary_large_image'],
    ['twitter:title', title],
    ['twitter:description', description],
    ['twitter:image', image],
    ['twitter:image:alt', name + ' app icon'],
  ];

  const analysis = paletteAnalysis(palette);
  const designComment = commentary(name, styles, palette, categories);
  const facts = [
    developer ? '<p><strong>Developer</strong>: ' + htmlEscape(developer) + '</p>' : '',
    categories.length ? '<p><strong>Category</strong>: ' + htmlEscape(categories.join(', ')) + '</p>' : '',
    '<p><strong>Platform</strong>: ' + htmlEscape(platform) + '</p>',
    styles.length ? '<p><strong>Style</strong>: ' + htmlEscape(styles.join(', ')) + '</p>' : '',
    palette.length ? '<p><strong>Color palette</strong>: ' + palette.map(c => '<code>' + htmlEscape(c) + '</code>').join(' ') + '</p>' : '',
    '<p><strong>Icon variants</strong>: ' + iconCount + '</p>',
    analysis ? '<p>' + htmlEscape(analysis) + '</p>' : '',
    '<p>' + htmlEscape(designComment) + '</p>',
    historySection(entry),
    similarSection(db, entry, canonical),
  ].filter(Boolean).join('\n    ');

  const links = [
    app.storeUrl ? '<a href="' + htmlEscape(app.storeUrl) + '" rel="nofollow">App Store</a>' : '',
    app.website ? '<a href="' + htmlEscape(app.website) + '" rel="nofollow">Official website</a>' : '',
  ].filter(Boolean).join(' · ');

  /* sr-only：内容对搜索引擎与屏幕阅读器完整可读，但不重复渲染用户已看到的
     详情信息。与页面主题完全一致，不是隐藏关键词。 */
  const sr = 'style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0"';
  const body = [
    '<section class="seo-index-card" aria-label="Icon details" ' + sr + '>',
    '<h2>' + htmlEscape(name) + ' app icon</h2>',
    '<p>' + htmlEscape(description) + '</p>',
    '    ' + facts,
    (links ? '<p>' + links + '</p>' : ''),
    '<p><a href="' + htmlEscape(canonical) + '">Browse all ' + htmlEscape(name) + ' icon variants</a></p>',
    '</section>',
  ].filter(Boolean).join('\n');

  return {
    title,
    description,
    canonical,
    metaTags,
    ldJson: jsonLd(graph),
    bodyHtml: body,
  };
}

/* 配色的稳定 key → 中英名称。与前台 COLOR_GROUPS 的 key 一致，无需依赖 DB。 */
const COLOR_LABELS = {
  white: ['白色', 'White'], gray: ['灰色', 'Gray'], black: ['黑色', 'Black'],
  red: ['红色', 'Red'], orange: ['橙色', 'Orange'], yellow: ['黄色', 'Yellow'],
  green: ['绿色', 'Green'], teal: ['青色', 'Teal'], blue: ['蓝色', 'Blue'],
  purple: ['紫色', 'Purple'], pink: ['粉色', 'Pink'],
};
function findDesigner(db, slug) {
  const key = clean(slug).toLowerCase();
  for (const d of (db && db.designers) || []) {
    const s = clean(d && (d.slug || d.name)).toLowerCase();
    if (s === key) return d;
  }
  return null;
}
function listMeta(db, kind, value, canonicalPath) {
  let item = null, label = '', english = '';
  if (kind === 'category') {
    item = findCategory(db, value); if (!item) return null;
    label = clean(item.name) || clean(value); english = clean(item.slug);
  } else if (kind === 'style') {
    item = findStyle(db, value); if (!item) return null;
    label = clean(item.name) || clean(value); english = styleName(item.slug);
  } else if (kind === 'color') {
    const pair = COLOR_LABELS[clean(value).toLowerCase()];
    if (!pair) return null;
    label = pair[0]; english = pair[1];
  } else if (kind === 'designer') {
    item = findDesigner(db, value); if (!item) return null;
    label = clean(item.name) || clean(value);
    /* 只有 slug 像真实英文名时才作为副标题；自动生成的 designer-xxx 省略 */
    const s = clean(item.slug || '');
    english = s && !/^designer-[0-9a-f]+$/i.test(s) && s.toLowerCase() !== label.toLowerCase() ? s : '';
  } else return null;
  if (!label) return null;
  const canonical = ORIGIN + canonicalPath;
  const title = label + (english && english !== label ? ' (' + english + ')' : '') + ' App Icons — Logo Gallery | ' + SITE_NAME;
  const description = 'Browse app icons in ' + label + (english && english !== label ? ' / ' + english : '') + ', with color palettes, styles and HD downloads. A curated reference for app icon design.';
  const graph = [{
    '@type': 'CollectionPage',
    '@id': canonical + '#page',
    name: title,
    description,
    url: canonical,
  }];
  const metaTags = [
    ['og:type', 'website'], ['og:site_name', SITE_NAME],
    ['og:title', title], ['og:description', description], ['og:url', canonical],
    ['og:image', ORIGIN + '/og-v6.png'],
  ];
  const body = '<section class="seo-index-card" aria-label="Icon collection" style="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0"><h2>' + htmlEscape(label) + ' app icons</h2><p>' + htmlEscape(description) + '</p></section>';
  return { title, description, canonical, metaTags, ldJson: jsonLd(graph), bodyHtml: body };
}

/* 返回 null 表示该路径不做注入（首页、404、后台等）。 */
export function resolveSeoMeta(db, pathname) {
  const parts = splitPath(pathname);
  if (!parts || !db) return null;
  let idx = 0;
  if (parts[idx] === 'zh' || (LANGS.includes(parts[idx]) && !RESERVED.has(parts[idx]))) idx++;
  const rest = parts.slice(idx);
  if (!rest.length) return null;
  const head = rest[0];
  if (head === 'apps' && rest[1]) {
    const entry = findApp(db, rest[1]);
    if (!entry) return null;
    const canonicalPath = '/apps/' + entry.app.slug + (rest[2] && /^[1-9]\d*$/.test(rest[2]) && rest[2] !== '1' ? '/' + rest[2] : '');
    return appMeta(entry, canonicalPath, db);
  }
  if ((head === 'app' || head === 'web') && rest[1] === 'category' && rest[2]) {
    return listMeta(db, 'category', rest[2], '/' + parts.join('/'));
  }
  if ((head === 'app' || head === 'web') && rest[1] === 'style' && rest[2]) {
    return listMeta(db, 'style', rest[2], '/' + parts.join('/'));
  }
  if ((head === 'app' || head === 'web') && rest[1] === 'color' && rest[2]) {
    return listMeta(db, 'color', rest[2], '/' + parts.join('/'));
  }
  if ((head === 'app' || head === 'web') && rest[1] === 'designer' && rest[2]) {
    return listMeta(db, 'designer', rest[2], '/' + parts.join('/'));
  }
  return null;
}

/* 把 meta 注入到 shell 里。锚点缺失时跳过对应替换，保证不会把页面弄坏。 */
export function injectSeoMeta(shell, meta) {
  if (!shell || !meta) return shell;
  let out = shell;
  const replaceOnce = (from, to) => {
    if (out.includes(from)) out = out.replace(from, to);
  };
  replaceOnce('<title>' + SITE_NAME + '</title>', '<title>' + htmlEscape(meta.title) + '</title>');
  replaceOnce('<meta name="description" content="' + BASE_DESC + '">', '<meta name="description" content="' + htmlEscape(meta.description) + '">');
  replaceOnce('<link rel="canonical" href="' + ORIGIN + '/">', '<link rel="canonical" href="' + htmlEscape(meta.canonical) + '">');
  for (const [key, content] of meta.metaTags || []) {
    let at = out.indexOf('<meta property="' + key + '"');
    if (at < 0) at = out.indexOf('<meta name="' + key + '"');
    if (at < 0) continue;
    const end = out.indexOf('>', at);
    if (end < 0) continue;
    const tag = out.slice(at, end + 1);
    if (!tag.includes('content=')) continue;
    const next = tag.replace(/content="[^"]*"/, 'content="' + htmlEscape(content) + '"');
    out = out.slice(0, at) + next + out.slice(end + 1);
  }
  if (meta.ldJson && out.includes('</head>')) out = out.replace('</head>', meta.ldJson + '\n</head>');
  if (meta.bodyHtml && out.includes('</body>')) out = out.replace('</body>', meta.bodyHtml + '\n</body>');
  return out;
}
