/* 从 Apple iTunes Lookup API 为现有 App 回填元数据：
   - globalReleaseDate       全球最早上线时间（releaseDate）
   - lastVersionReleaseDate  当前版本发布时间（currentVersionReleaseDate）
   - latestVersion           当前版本号
   - latestArtworkUrl        最新图标地址（仅记录，不下载、不替换）

   用法：
     node scripts/enrich-itunes.mjs --out /tmp/itunes-enrich.json
     node scripts/enrich-itunes.mjs --out /tmp/itunes-enrich.json --limit 50 --country cn

   参数：
     --out      输出 JSON 路径（默认 /tmp/itunes-enrich.json）
     --db       源 site-db.json（默认仓库内）
     --limit    最多处理多少个（默认全部；调试用小值）
     --country  Lookup 国家码（默认 us；releaseDate 是全球首发的 UTC 时间）

   【重要】本脚本只产出候选数据文件，不写入 site-db.json、不 push、不改线上、不替换图标。
   产出需人工核对后再合并。 */

import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
}
const OUT = arg('out', '/tmp/itunes-enrich.json');
const DB_PATH = arg('db', path.resolve('site-db.json'));
const COUNTRY = arg('country', 'us');
const LIMIT = Math.max(1, parseInt(arg('limit', '100000'), 10));
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 从 App Store URL 提取数字 App ID，兼容 /id123? 与 ?id=123 */
function appIdFromUrl(u) {
  const s = String(u || '');
  let m = /\/id(\d{6,})/.exec(s);
  if (m) return m[1];
  m = /[?&]id=(\d{6,})/.exec(s);
  return m ? m[1] : '';
}

async function lookup(id, country, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(id)}&country=${encodeURIComponent(country)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      return (data.results && data.results[0]) || null;
    } catch (e) {
      lastErr = e;
      await sleep(300 * (i + 1));
    }
  }
  throw lastErr || new Error('lookup failed');
}

async function main() {
  const db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  const entries = (db.apps || []).filter(a => a && a.app && a.app.slug);
  const results = [];
  const errors = [];
  let processed = 0;

  for (const a of entries) {
    if (processed >= LIMIT) break;
    const id = appIdFromUrl(a.app.storeUrl);
    if (!id) continue; // 无 App Store 链接的跳过（非 iOS 应用）
    processed++;
    try {
      const r = await lookup(id, COUNTRY);
      if (!r) { errors.push({ slug: a.app.slug, id, error: 'API 无结果' }); continue; }
      results.push({
        slug: a.app.slug,
        appId: id,
        name: r.trackName || a.app.name,
        globalReleaseDate: r.releaseDate ? String(r.releaseDate).slice(0, 10) : '',
        lastVersionReleaseDate: r.currentVersionReleaseDate ? String(r.currentVersionReleaseDate).slice(0, 10) : '',
        latestVersion: r.version || '',
        latestArtworkUrl: String(r.artworkUrl512 || r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/512x512bb.'),
        /* 与现有记录的差异，供后台「待核查」判断 */
        currentDate: (a.icons && a.icons[0] && a.icons[0].date) || '',
      });
    } catch (e) {
      errors.push({ slug: a.app.slug, id, error: e.message });
    }
    if (results.length % 25 === 0 && results.length) console.log('[progress]', results.length, '条');
    await sleep(60); // 温和限速，避免触发 Apple 限流
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    source: 'Apple iTunes Lookup API',
    country: COUNTRY,
    count: results.length,
    errorCount: errors.length,
    results,
    errors,
  };
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));
  console.log('[done] 写出', OUT, '成功', results.length, '失败', errors.length);
  console.log('[next] 人工核对后，把 globalReleaseDate 等字段合并进 site-db.json，再走发布流程');
}

main().catch(e => { console.error('[fatal]', e); process.exit(1); });
