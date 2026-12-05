/* 判断一个路径该返回 200、301 还是 404。
   与前台 route() 对齐：语言前缀、/app|/web 筛选、/apps/{slug}。
   /admin 返回 shell:'admin'，由路由改送 admin.html。
   未知路径 404；显示名详情和旧风格 slug 301 到稳定地址。 */

import { LANGS } from './publish-meta.js';

const RESERVED = new Set(['apps', 'about', 'wall', 'press', 'admin', 'app', 'web']);
const STATIC_PAGES = new Set(['about', 'wall', 'press']);
const TABS = new Set(['category', 'color', 'style', 'designer', 'indie']);

export function prepareIndex(index) {
  const src = index || {};
  return {
    degraded: !src.slugs,
    langs: new Set(src.langs && src.langs.length ? src.langs : LANGS),
    categories: new Set(src.categories || []),
    styles: new Set(src.styles || []),
    styleRedirects: src.styleRedirects || {},
    designers: new Set(src.designers || []),
    slugs: new Set((src.slugs || []).map(s => String(s).toLowerCase())),
    alias: src.alias || {},
    ambiguous: new Set((src.ambiguous || []).map(s => String(s).toLowerCase())),
  };
}

function decodeSeg(seg) {
  try { return decodeURIComponent(seg); }
  catch (e) { return null; }
}

export function parsePath(pathname) {
  let raw = pathname == null ? '/' : String(pathname);
  if (!raw.startsWith('/')) raw = '/' + raw;
  const parts = [];
  let fxdev = false;
  for (const seg of raw.split('/')) {
    if (seg === '' || seg === '.') continue;
    const dec = decodeSeg(seg);
    if (dec == null) return null;
    if (dec.includes('\\') || dec.includes('\0') || dec.includes('/')) return null;
    if (dec === '..') return null;
    if (dec === 'fxdev') { fxdev = true; continue; }
    parts.push(dec);
  }
  return { parts, fxdev };
}

function joinPath(lang, segments, fxdev) {
  const parts = [];
  if (lang) parts.push(lang);
  for (const s of segments) if (s) parts.push(s);
  if (fxdev) parts.push('fxdev');
  if (!parts.length) return '/';
  return '/' + parts.map(s => encodeURIComponent(s)).join('/');
}

function normPath(p) {
  const parsed = parsePath(p || '/');
  if (!parsed) return null;
  return joinPath('', parsed.parts, parsed.fxdev);
}

function isLang(seg, idx) {
  if (!seg || RESERVED.has(seg)) return false;
  if (seg === 'zh') return true;
  return idx.langs.has(seg);
}

function finish(status, location, current) {
  if (status === 301 && location && normPath(location) === normPath(current)) {
    return { status: 200 };
  }
  if (status === 301) return { status: 301, location };
  return { status };
}

export function matchRoute(pathname, rawIndex) {
  const parsed = parsePath(pathname);
  if (!parsed) return { status: 404 };
  const idx = rawIndex && rawIndex.slugs instanceof Set ? rawIndex : prepareIndex(rawIndex);
  const parts = parsed.parts.slice();
  const fxdev = parsed.fxdev;
  let lang = '';
  if (parts.length && isLang(parts[0], idx)) {
    lang = parts.shift();
  }
  if (!parts.length) return { status: 200 };
  const head = parts[0];
  if (STATIC_PAGES.has(head)) {
    return parts.length === 1 ? { status: 200 } : { status: 404 };
  }
  if (head === 'admin') return { status: 200, shell: 'admin' };
  if (head === 'apps') return matchApp(parts, lang, fxdev, idx, pathname);
  if (head === 'app' || head === 'web') return matchFilter(parts, lang, fxdev, idx, pathname);
  return { status: 404 };
}

function matchApp(parts, lang, fxdev, idx, current) {
  if (parts.length < 2 || !parts[1]) return { status: 404 };
  if (parts.length > 3) return { status: 404 };
  let variant = '';
  if (parts.length === 3) {
    if (!/^[1-9]\d*$/.test(parts[2])) return { status: 404 };
    variant = parts[2] === '1' ? '' : parts[2];
  }
  const name = parts[1];
  const key = name.toLowerCase();
  const build = (slug, n) => joinPath(lang, n ? ['apps', slug, n] : ['apps', slug], fxdev);
  if (idx.slugs.has(key)) {
    const canonical = build(key, variant);
    const typed = build(name, parts.length === 3 ? parts[2] : '');
    if (normPath(typed) !== normPath(canonical)) return finish(301, canonical, current);
    return { status: 200 };
  }
  if (idx.degraded) return { status: 200 };
  if (idx.ambiguous.has(key)) return { status: 200 };
  const dest = idx.alias[key];
  if (dest) return finish(301, build(dest, variant), current);
  return { status: 404 };
}

function matchFilter(parts, lang, fxdev, idx, current) {
  const platform = parts[0];
  const rest = parts.slice(1).filter(s => s !== 'more');
  const hadMore = rest.length !== parts.length - 1;
  if (!rest.length) return { status: 200 };
  if (rest[0] === 'updated') return rest.length === 1 ? { status: 200 } : { status: 404 };
  const tab = rest[0];
  if (!TABS.has(tab)) return { status: 404 };
  if (tab === 'indie') return rest.length === 1 ? { status: 200 } : { status: 404 };
  if (rest.length === 1) return { status: 200 };
  if (rest.length > 2) return { status: 404 };
  const value = rest[1];
  if (tab === 'style') {
    const redir = idx.styleRedirects[value];
    if (redir) {
      const segs = [platform, 'style', redir];
      if (hadMore) segs.push('more');
      return finish(301, joinPath(lang, segs, fxdev), current);
    }
    if (idx.degraded || idx.styles.has(value)) return { status: 200 };
    return { status: 404 };
  }
  if (tab === 'category') {
    if (idx.degraded || idx.categories.has(value)) return { status: 200 };
    return { status: 404 };
  }
  if (tab === 'designer') {
    if (idx.degraded || idx.designers.has(value)) return { status: 200 };
    return { status: 404 };
  }
  if (tab === 'color') {
    if (!value || value.length > 80) return { status: 404 };
    return { status: 200 };
  }
  return { status: 404 };
}
