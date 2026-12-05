/* 保守安全头：只补 HSTS 与防嵌入，不给内联脚本加 script-src。
   站点脚本几乎都写在 index.html 里，严格 CSP 会把页面打空白。
   HSTS 不含 preload、不含 includeSubDomains：www 目前没有 DNS，
   等 Always Use HTTPS 确认无误后再考虑收紧。 */
export const SECURITY_HEADERS = {
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "frame-ancestors 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export const HTML_CACHE = 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600';
export const HTML_404_CACHE = 'public, max-age=0, s-maxage=60';

/* JSON 不在 Cloudflare 默认可缓存扩展名里，只写 s-maxage 仍会是 DYNAMIC。
   这些路径改由 Pages Function 用 Cache API 放进 colo 缓存，头与 _headers 保持一致。 */
export const CATALOG_FILES = {
  '/site-db.json': {
    type: 'application/json; charset=utf-8',
    cache: 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400',
    cdn: 'public, s-maxage=600, stale-while-revalidate=86400',
    cors: true,
  },
  '/manifest.json': {
    type: 'application/json; charset=utf-8',
    cache: 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400',
    cdn: 'public, s-maxage=600, stale-while-revalidate=86400',
    cors: false,
  },
  '/icons.json': {
    type: 'application/json; charset=utf-8',
    cache: 'public, max-age=3600, s-maxage=600, stale-while-revalidate=86400',
    cdn: 'public, s-maxage=600, stale-while-revalidate=86400',
    cors: true,
  },
  '/openapi.json': {
    type: 'application/json; charset=utf-8',
    cache: 'public, max-age=3600, s-maxage=600',
    cdn: 'public, s-maxage=600',
    cors: true,
  },
  '/route-index.json': {
    type: 'application/json; charset=utf-8',
    cache: 'public, max-age=300, s-maxage=600',
    cdn: 'public, s-maxage=600',
    cors: false,
  },
};
