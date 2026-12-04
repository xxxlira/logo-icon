/* 用与 CMS 发布相同的函数，把 sitemap、llms.txt、route-index
   和风格显示名写回仓库。线上发布走 functions/api/cms.js，不依赖本脚本。 */
import fs from 'node:fs';
import {
  STYLE_FIX, STYLE_ALIASES, applyStyleFix, buildSitemapFiles, buildLlmsTxt, buildRouteIndex,
} from '../functions/lib/publish-meta.js';

function writeJson(path, data) {
  fs.writeFileSync(path, JSON.stringify(data));
}

const db = JSON.parse(fs.readFileSync('site-db.json', 'utf8'));
db.styles = applyStyleFix(db.styles);
writeJson('site-db.json', db);

const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
manifest.styles = applyStyleFix(manifest.styles);
writeJson('manifest.json', manifest);

const icons = JSON.parse(fs.readFileSync('icons.json', 'utf8'));
icons.styles = (icons.styles || []).map(s => {
  const want = STYLE_FIX[s.slug];
  return want ? { ...s, name: want.name, zh: want.zh } : s;
});
icons.styleAliases = STYLE_ALIASES;
writeJson('icons.json', icons);

const files = buildSitemapFiles(db);
for (const [name, text] of Object.entries(files)) fs.writeFileSync(name, text);
fs.writeFileSync('llms.txt', buildLlmsTxt(db, icons));
writeJson('route-index.json', buildRouteIndex(db));

console.log('refreshed', Object.keys(files).join(', '), 'llms.txt route-index.json');
