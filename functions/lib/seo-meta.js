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
  const first = (entry.icons || [])[0] || {};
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

function appMeta(entry, canonicalPath) {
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

  const facts = [
    developer ? '<p><strong>Developer</strong>: ' + htmlEscape(developer) + '</p>' : '',
    categories.length ? '<p><strong>Category</strong>: ' + htmlEscape(categories.join(', ')) + '</p>' : '',
    '<p><strong>Platform</strong>: ' + htmlEscape(platform) + '</p>',
    styles.length ? '<p><strong>Style</strong>: ' + htmlEscape(styles.join(', ')) + '</p>' : '',
    palette.length ? '<p><strong>Color palette</strong>: ' + palette.map(c => '<code>' + htmlEscape(c) + '</code>').join(' ') + '</p>' : '',
    '<p><strong>Icon variants</strong>: ' + iconCount + '</p>',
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

function listMeta(db, kind, value, canonicalPath) {
  const item = kind === 'category' ? findCategory(db, value) : findStyle(db, value);
  if (!item) return null;
  const label = clean(item.name) || clean(value);
  const english = kind === 'style' ? styleName(item.slug) : clean(item.slug);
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
    return appMeta(entry, canonicalPath);
  }
  if ((head === 'app' || head === 'web') && rest[1] === 'category' && rest[2]) {
    return listMeta(db, 'category', rest[2], '/' + parts.join('/'));
  }
  if ((head === 'app' || head === 'web') && rest[1] === 'style' && rest[2]) {
    return listMeta(db, 'style', rest[2], '/' + parts.join('/'));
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
