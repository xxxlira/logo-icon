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
