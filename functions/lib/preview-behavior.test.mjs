import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../../', import.meta.url);
const pub = fs.readFileSync(new URL('index.html', root), 'utf8');
const admin = fs.readFileSync(new URL('admin.html', root), 'utf8');
const cms = fs.readFileSync(new URL('../api/cms.js', import.meta.url), 'utf8');

function extractFunction(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.notEqual(start, -1, name);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('unclosed ' + name);
}

function loadFns(src, names, prelude) {
  const code = names.map(name => extractFunction(src, name)).join('\n');
  return new Function((prelude || '') + '\n' + code + '\nreturn {' + names.join(',') + '};')();
}

function mainScript(html) {
  const marker = html.indexOf('<script id="site-db"');
  const start = html.indexOf('<script>', marker);
  const end = html.lastIndexOf('</script>');
  assert.ok(start > marker && end > start);
  return html.slice(start + '<script>'.length, end);
}

test('public and admin shells still parse', () => {
  new vm.Script(mainScript(pub), { filename: 'index.html' });
  new vm.Script(mainScript(admin), { filename: 'admin.html' });
});

test('publish still patches index.html and admin.html together', () => {
  assert.match(cms, /\['index\.html', 'admin\.html'\]/);
  assert.match(cms, /name="brand-logo"/);
  assert.match(cms, /name="site-db-version"/);
});

test('app store import queries jp, kr, and gb storefronts', () => {
  for (const [code, label] of [['cn', '中国区'], ['us', '美国区'], ['jp', '日本区'], ['kr', '韩国区'], ['gb', '英国区']]) {
    assert.match(admin, new RegExp("code:'" + code + "',label:'" + label + "'"));
  }
  assert.doesNotMatch(admin, /code:'uk'/);
  assert.doesNotMatch(admin, /country==='cn'\?'中国区':'美国区'/);
  assert.match(admin, /function importCountryLabel/);
  assert.match(admin, /importCountryLabel\(r\.country\)/);
  assert.match(admin, /\{path:'search',term:parsed\.term,entity,country,media:'software',limit:12\}/);
  assert.match(admin, /\{path:'lookup',id:parsed\.id,country,entity,media:'software'\}/);
});

test('import country labels cover every storefront', () => {
  const start = admin.indexOf('const IMPORT_COUNTRIES=');
  const end = admin.indexOf(';', start);
  const fn = new Function(admin.slice(start, end + 1) + '\n' + extractFunction(admin, 'importCountryLabel') + '\nreturn importCountryLabel;');
  const label = fn();
  assert.equal(label('jp'), '日本区');
  assert.equal(label('kr'), '韩国区');
  assert.equal(label('gb'), '英国区');
  assert.equal(label('cn'), '中国区');
  assert.equal(label('us'), '美国区');
});

test('updates nav selection does not treat /app/updated as APP', () => {
  const { appNavActive, updatesNavActive, updatesNavState } = loadFns(pub, ['updatesNavActive', 'appNavActive', 'updatesNavState']);
  assert.equal(updatesNavActive('/updated', 'updated'), true);
  assert.equal(appNavActive('app', '/updated', 'updated'), false);
  assert.equal(appNavActive('app', '/', null), true);
  assert.equal(appNavActive(null, '/', null), true);
  assert.equal(appNavActive('web', '/', null), false);
  assert.deepEqual(updatesNavState(0), { label: '更新记录', count: null });
  assert.equal(updatesNavState(null).label, '更新记录');
  assert.equal(updatesNavState(undefined).count, null);
  assert.equal(updatesNavState(Number.NaN).label, '更新记录');
  assert.deepEqual(updatesNavState(3), { label: '更新', count: 3 });
  assert.match(pub, /data-nav="updates"/);
  assert.match(pub, /updateBadgeHTML\(onUpd\)/);
  assert.match(pub, /appNavActive\(pf,r\.path,p\.get\('sort'\)\)/);
  assert.doesNotMatch(pub, /if\(!list\.length\)return ''/);
  assert.match(pub, /class="nav-link\$\{active\?' active':''\}" data-act="updates"/);
  assert.doesNotMatch(pub, /nav-upd-logos/);
  assert.doesNotMatch(pub, /\.nav-upd\{/);
  assert.match(pub, /\.nav-link\.active\{border-color:#262626/);
  const rowStart = pub.indexOf('["更新记录",');
  const rowEnd = pub.indexOf(']];', rowStart);
  const row = new Function('return ' + pub.slice(rowStart, rowEnd + 1))();
  assert.equal(row.length, 15);
  assert.equal(row[0], '更新记录');
  assert.equal(row[2], 'Update History');
});

test('updates list sorts by upload time with time of day, newest first', () => {
  const { collectionTime } = loadFns(pub, ['collectionTime']);
  const later = { uploadedAt: '2026-12-07', date: '2026-12-07', updatedAt: '2026-12-07T13:55:02.000Z', name: 'later' };
  const earlier = { uploadedAt: '2026-12-07', date: '2026-12-07', updatedAt: '2026-12-07T13:54:30.000Z', name: 'earlier' };
  const editedOld = { uploadedAt: '2026-12-01', date: '2026-12-01', updatedAt: '2026-12-07T18:00:00.000Z', name: 'edited' };
  const dateOnly = { uploadedAt: '2026-12-07', date: '2026-12-07', updatedAt: '2026-12-07', name: 'date-only' };
  assert.ok(collectionTime(later) > collectionTime(earlier));
  assert.equal(collectionTime(later) - collectionTime(earlier), 32000);
  assert.ok(collectionTime(earlier) > collectionTime(editedOld));
  assert.ok(collectionTime(earlier) > collectionTime(dateOnly));
  const ordered = [editedOld, dateOnly, earlier, later].slice().sort((a, b) => collectionTime(b) - collectionTime(a));
  assert.deepEqual(ordered.map(x => x.name), ['later', 'earlier', 'date-only', 'edited']);
  assert.match(pub, /_upload:collectionTime\(x\)/);
  assert.match(pub, /\.sort\(\(a,b\)=>b\._upload-a\._upload\)/);
  assert.match(pub, /updMonthKey\(x\._upload\)/);
  const { updMonthKey, upTime } = loadFns(pub, ['upTime', 'updMonthKey']);
  assert.equal(updMonthKey(Date.parse('2026-12-07T13:55:02.000Z')), '2026-12');
  assert.equal(updMonthKey('2026-12-07T13:55:02.000Z'), '2026-12');
  assert.equal(upTime('2026-12-07T13:55:02.000Z') > 0, true);
  assert.match(pub, /return list\.slice\(\)\.sort\(\(x,y\)=>upTime\(y\.uploadedAt\)-upTime\(x\.uploadedAt\)\)/);
});

test('admin app list sorts by update time in both directions', () => {
  const code = extractFunction(admin, 'adminUpdateStamp') + '\n' + extractFunction(admin, 'sortAdminApps');
  const { sortAdminApps } = new Function('defaultIcon', code + '\nreturn {adminUpdateStamp, sortAdminApps};')(
    a => (a.icons || []).find(i => !i.archivedAt) || (a.icons || [])[0] || {}
  );
  const apps = [
    { app: { name: '早', slug: 'early' }, updatedAt: '2026-12-07', icons: [{ updatedAt: '2026-12-07T13:54:30.000Z', date: '2026-12-07' }] },
    { app: { name: '晚', slug: 'late' }, updatedAt: '2026-12-07', icons: [{ updatedAt: '2026-12-07T13:55:02.000Z', date: '2026-12-07' }] },
    { app: { name: '无', slug: 'none' }, updatedAt: '', icons: [{}] },
  ];
  assert.deepEqual(sortAdminApps(apps, 'desc').map(a => a.app.slug), ['late', 'early', 'none']);
  assert.deepEqual(sortAdminApps(apps, 'asc').map(a => a.app.slug), ['early', 'late', 'none']);
  assert.equal(sortAdminApps(apps, ''), apps);
  assert.match(admin, /更新时间 · 从上到下/);
  assert.match(admin, /更新时间 · 从下到上/);
  assert.match(admin, /id="app-sort"/);
});

test('detail HD logo reserves a box so the grain loading state can paint', () => {
  assert.match(pub, /\.lb-overlay \.lb-stage \.lb-img\.imgfx\{width:min\(86vw,76vh,1100px\);height:min\(86vw,76vh,1100px\)\}/);
  assert.match(pub, /\.lb-overlay \.lb-stage \.lb-img\.imgfx\{width:min\(92vw,66vh\);height:min\(92vw,66vh\)\}/);
  assert.match(pub, /imgTag\(hd\|\|url,'lb-img',name,true\)/);
  assert.match(pub, /observeImages\(\); \/\* 弹窗里的高清图也纳入 Static grain 观察 \*\//);
});

test('retired og.png 404s instead of the html shell', async () => {
  const routes = JSON.parse(fs.readFileSync(new URL('../../_routes.json', import.meta.url), 'utf8'));
  assert.equal(routes.exclude.includes('/og.png'), false);
  assert.equal(routes.exclude.includes('/og-v6.png'), true);
  const { onRequest } = await import('../[[path]].js');
  const res = await onRequest({
    request: new Request('https://logoicon.cn/og.png?v=5'),
    env: { ASSETS: { fetch() { throw new Error('old og.png must not be fetched'); } } },
  });
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(res.headers.get('x-robots-tag'), 'noindex');
  assert.equal(await res.text(), 'Not Found');
});

test('collection date writes the icon date publish keeps', () => {
  assert.match(admin, /id="ed-date" value="\$\{esc\(String\(defaultIcon\(a\)\?\.date\|\|a\.updatedAt\|\|''\)\.slice\(0,10\)\)\}"/);
  assert.match(admin, /if\(d\)applyCollectionDate\(a,d\)/);
  assert.doesNotMatch(admin, /a\.updatedAt=d;const ic=defaultIcon/);
  const { applyCollectionDate } = loadFns(admin, ['applyCollectionDate'],
    "const nowISO=()=>'2026-12-10T03:00:00.000Z';\nfunction defaultIcon(a){return a.icons.find(i=>i.type==='default'&&!i.archivedAt)||a.icons[0]}");
  const app = {
    updatedAt: '2026-12-02T13:20:31.303Z',
    icons: [{ id: 'i1', type: 'default', date: '2026-11-24', updatedAt: '2026-12-02T13:20:31.303Z' }],
  };
  assert.equal(applyCollectionDate(app, '2026-11-24'), false);
  assert.equal(app.icons[0].updatedAt, '2026-12-02T13:20:31.303Z');
  assert.equal(applyCollectionDate(app, '2024-06-15'), true);
  assert.equal(app.icons[0].date, '2024-06-15');
  assert.equal(app.updatedAt, '2026-12-02T13:20:31.303Z');
  assert.equal(app.icons[0].updatedAt, '2026-12-10T03:00:00.000Z');

  const start = cms.indexOf('const slugKeyOf');
  const end = cms.indexOf('/* 第 59 轮');
  const { mergeIncremental } = new Function(cms.slice(start, end) + '\nreturn {mergeIncremental};')();
  const baseApp = {
    app: { slug: 'runna', name: 'Runna' },
    updatedAt: '2026-12-02T13:20:31.303Z',
    icons: [{ id: 'i1', type: 'default', date: '2026-11-24', updatedAt: '2026-12-02T13:20:31.303Z' }],
  };
  const baseline = {
    generatedAt: '2026-12-10T02:25:47.040Z',
    apps: [JSON.parse(JSON.stringify(baseApp))],
    designers: [], categories: [], styles: [], types: [],
  };
  const older = JSON.parse(JSON.stringify(baseline));
  older.apps[0].updatedAt = '2024-06-15';
  older.apps[0].icons[0].date = '2024-06-15';
  const olderOut = mergeIncremental(older, baseline, {}, '2026-12-10T03:00:00.000Z').p.apps[0];
  assert.equal(olderOut.icons[0].date, '2026-11-24');
  assert.equal(olderOut.updatedAt, '2026-12-02T13:20:31.303Z');
  const later = JSON.parse(JSON.stringify(baseline));
  later.apps[0].updatedAt = '2027-06-01';
  later.apps[0].icons[0].date = '2027-06-01';
  const laterOut = mergeIncremental(later, baseline, {}, '2026-12-10T03:00:00.000Z').p.apps[0];
  assert.equal(laterOut.updatedAt, '2027-06-01');
  assert.equal(laterOut.icons[0].date, '2026-11-24');
  const fixed = JSON.parse(JSON.stringify(baseline));
  assert.equal(applyCollectionDate(fixed.apps[0], '2024-06-15'), true);
  const fixedOut = mergeIncremental(fixed, baseline, {}, '2026-12-10T03:00:00.000Z').p.apps[0];
  assert.equal(fixedOut.icons[0].date, '2024-06-15');
  assert.equal(fixedOut.icons[0].updatedAt, '2026-12-10T03:00:00.000Z');
});

test('public theme toggle matches the site logo and stays off admin', () => {
  assert.match(pub, /\.brand\{[^}]*width:40px;height:40px;border-radius:50%;background:rgba\(0,0,0,\.05\)/);
  assert.match(pub, /\.theme-toggle\{[^}]*width:40px;height:40px;border-radius:50%;background:rgba\(0,0,0,\.05\)/);
  assert.match(pub, /width="22" height="22"/);
  assert.match(pub, /localStorage\.getItem\('logoicon-theme'\)/);
  assert.match(pub, /localStorage\.setItem\('logoicon-theme',dark\?'dark':'light'\)/);
  assert.match(pub, /data-act="theme"/);
  assert.doesNotMatch(pub, /prefers-color-scheme/);
  assert.doesNotMatch(admin, /theme-toggle|logoicon-theme|data-theme/);
  const nav = pub.slice(pub.indexOf('function renderNav'), pub.indexOf('function closeNavMenu'));
  const wall = nav.indexOf('href="#/wall"');
  const toggle = nav.indexOf('themeToggleHTML()');
  assert.ok(wall > 0 && toggle > wall);
  const rowStart = pub.indexOf('["切换浅色或暗夜模式",');
  const rowEnd = pub.indexOf('],', rowStart);
  const row = new Function('return ' + pub.slice(rowStart, rowEnd + 1))();
  assert.equal(row.length, 15);
  assert.equal(row[2], 'Switch light or dark mode');
});

test('clicking a related image opens the public lightbox', () => {
  const start = pub.indexOf("const el=e.target.closest('[data-act]')");
  assert.ok(start > 0);
  const end = pub.indexOf('document.addEventListener(\'keydown\'', start);
  const click = pub.slice(start, end);
  assert.match(click, /case 'riview':\{const ap=appBySlug\(el\.dataset\.slug\),im=relatedImagesOf\(ap\)\.find\(x=>x\.id===el\.dataset\.id\);\s*if\(im\)openRelatedLightbox\(im\.url,ap\.app\.name\);break\}/);
  assert.match(pub, /data-act="riview"/);
  assert.match(pub, /function openRelatedLightbox\(url,name\)/);
  assert.match(admin, /case 'riview':/);
  assert.match(admin, /openRelatedLightbox\(im\.url,ap\.app\.name\)/);
});
