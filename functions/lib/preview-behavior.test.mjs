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

test('all-icons list sorts by main-icon collection date, newest first', () => {
  const { entryTime } = loadFns(pub, ['entryTime']);
  const later = { uploadedAt: '2026-12-07', enteredAt: '2026-12-07T13:55:02.000Z', name: 'later' };
  const earlier = { uploadedAt: '2026-12-07', enteredAt: '2026-12-07T13:54:30.000Z', name: 'earlier' };
  const editedOld = { uploadedAt: '2026-12-01', enteredAt: '2026-12-07T18:00:00.000Z', name: 'edited' };
  const dateOnly = { uploadedAt: '2026-12-07', enteredAt: '2026-12-07', name: 'date-only' };
  const missing = { uploadedAt: '', enteredAt: '2026-12-08T00:00:00.000Z', name: 'missing' };
  assert.ok(entryTime(later) > entryTime(earlier));
  assert.equal(entryTime(later) - entryTime(earlier), 32000);
  assert.equal(entryTime(editedOld), Date.parse('2026-12-01'));
  assert.ok(entryTime(earlier) > entryTime(editedOld));
  assert.ok(entryTime(earlier) > entryTime(dateOnly));
  assert.equal(entryTime(missing), 0);
  const ordered = [editedOld, missing, dateOnly, earlier, later].slice().sort((a, b) => entryTime(b) - entryTime(a));
  assert.deepEqual(ordered.map(x => x.name), ['later', 'earlier', 'date-only', 'edited', 'missing']);
  assert.match(pub, /return list\.slice\(\)\.sort\(\(x,y\)=>entryTime\(y\)-entryTime\(x\)\)/);
  assert.match(pub, /uploadedAt:\(main&&main\.date\)\|\|''/);

  const DB = {
    apps: [
      { app: { slug: 'variant-newer', name: '变体更新', categories: [] }, updatedAt: '2026-12-03T01:17:02.467Z', icons: [
        { id: 'main', type: 'default', date: '2026-09-03', updatedAt: '2026-09-03T02:00:00.000Z', platform: 'ios', styles: [] },
        { id: 'dark', type: 'variant', date: '2026-12-03', updatedAt: '2026-12-03T01:16:57.429Z', platform: 'ios', styles: [] },
      ] },
      { app: { slug: 'collected-dec', name: '十二月收录', categories: [] }, updatedAt: '2026-12-01T04:00:00.000Z', icons: [
        { id: 'only', type: 'default', date: '2026-12-01', updatedAt: '2026-12-01T04:00:00.000Z', platform: 'ios', styles: [] },
      ] },
    ],
  };
  const api = new Function('DB', extractFunction(pub, 'iconTime') + '\n' +
    ['defaultIcon', 'latestIcon', 'iconStyles', 'appEditTime', 'browseIcons', 'entryTime'].map(n => extractFunction(pub, n)).join('\n') +
    '\nreturn {browseIcons, entryTime, defaultIcon, latestIcon};')(DB);
  assert.notEqual(api.latestIcon(DB.apps[0]).id, api.defaultIcon(DB.apps[0]).id);
  const rows = api.browseIcons().slice().sort((a, b) => api.entryTime(b) - api.entryTime(a));
  assert.equal(rows.find(r => r.app.slug === 'variant-newer').uploadedAt, '2026-09-03');
  assert.deepEqual(rows.map(r => r.app.slug), ['collected-dec', 'variant-newer']);

  const catalog = JSON.parse(fs.readFileSync(new URL('../../site-db.json', import.meta.url), 'utf8'));
  const live = new Function('DB', extractFunction(pub, 'iconTime') + '\n' +
    ['defaultIcon', 'latestIcon', 'iconStyles', 'appEditTime', 'browseIcons', 'entryTime', 'editTime'].map(n => extractFunction(pub, n)).join('\n') +
    '\nreturn {browseIcons, entryTime, editTime, defaultIcon, latestIcon};')(catalog);
  const liveRows = live.browseIcons();
  let mismatched = 0;
  for (const app of catalog.apps) {
    const main = live.defaultIcon(app);
    const latest = live.latestIcon(app);
    if (!main || !latest || main.id === latest.id) continue;
    if (String(main.date || '') === String(latest.date || '')) continue;
    mismatched++;
    const row = liveRows.find(r => r.app.slug === app.app.slug);
    assert.equal(row.uploadedAt, main.date, app.app.name);
  }
  assert.ok(mismatched > 0);
  const byEntry = liveRows.slice().sort((a, b) => live.entryTime(b) - live.entryTime(a));
  const byEdit = liveRows.slice().sort((a, b) => live.editTime(b) - live.editTime(a));
  for (let i = 1; i < byEntry.length; i++) assert.ok(live.entryTime(byEntry[i - 1]) >= live.entryTime(byEntry[i]));
  for (let i = 1; i < byEdit.length; i++) assert.ok(live.editTime(byEdit[i - 1]) >= live.editTime(byEdit[i]));
  assert.notEqual(byEntry.map(r => r.app.slug).join('\n'), byEdit.map(r => r.app.slug).join('\n'));
});

test('update records sort by edit time, newest first', () => {
  const { editTime, updMonthKey } = loadFns(pub, ['editTime', 'upTime', 'updMonthKey']);
  const collectedLater = { uploadedAt: '2026-12-10', updatedAt: '2026-12-10T02:00:00.000Z', name: 'collected' };
  const editedLater = { uploadedAt: '2026-11-01', updatedAt: '2026-12-10T18:00:00.000Z', name: 'edited' };
  const olderEdit = { uploadedAt: '2026-12-09', updatedAt: '2026-12-09T12:00:00.000Z', name: 'older' };
  const missing = { uploadedAt: '2026-12-08', updatedAt: '', name: 'missing' };
  assert.ok(editTime(editedLater) > editTime(collectedLater));
  assert.ok(editTime(collectedLater) > editTime(olderEdit));
  assert.equal(editTime(missing), 0);
  const ordered = [olderEdit, missing, collectedLater, editedLater].slice().sort((a, b) => editTime(b) - editTime(a));
  assert.deepEqual(ordered.map(x => x.name), ['edited', 'collected', 'older', 'missing']);
  assert.equal(updMonthKey(editTime(editedLater)), '2026-12');
  assert.match(pub, /_edit:editTime\(x\)/);
  assert.match(pub, /\.sort\(\(a,b\)=>b\._edit-a\._edit\)/);
  assert.match(pub, /updMonthKey\(x\._edit\)/);
  assert.match(pub, /if\(p\.get\('sort'\)==='updated'\)return list\.slice\(\)\.sort\(\(x,y\)=>editTime\(y\)-editTime\(x\)\)/);
});

test('admin app list defaults to newest edit time and keeps manual directions', () => {
  const code = extractFunction(admin, 'adminUpdateStamp') + '\n' + extractFunction(admin, 'sortAdminApps');
  const { sortAdminApps, adminUpdateStamp } = new Function(code + '\nreturn {adminUpdateStamp, sortAdminApps};')();
  const apps = [
    { app: { name: '早', slug: 'early' }, updatedAt: '2026-12-07', icons: [{ updatedAt: '2026-12-07T13:54:30.000Z', date: '2026-12-07' }] },
    { app: { name: '晚', slug: 'late' }, updatedAt: '2026-12-07', icons: [{ updatedAt: '2026-12-07T13:55:02.000Z', date: '2026-12-07' }] },
    { app: { name: '无', slug: 'none' }, updatedAt: '', icons: [{ date: '2026-12-09' }] },
    { app: { name: '改过图标', slug: 'icon-edit' }, updatedAt: '2026-11-01T00:00:00.000Z', icons: [{ updatedAt: '2026-12-11T03:00:00.000Z', date: '2026-11-01' }] },
  ];
  assert.ok(adminUpdateStamp(apps[1]) > adminUpdateStamp(apps[0]));
  assert.equal(adminUpdateStamp(apps[2]), 0);
  assert.equal(adminUpdateStamp(apps[3]), Date.parse('2026-12-11T03:00:00.000Z'));
  assert.deepEqual(sortAdminApps(apps, 'desc').map(a => a.app.slug), ['icon-edit', 'late', 'early', 'none']);
  assert.deepEqual(sortAdminApps(apps, 'asc').map(a => a.app.slug), ['early', 'late', 'icon-edit', 'none']);
  assert.equal(sortAdminApps(apps, ''), apps);
  assert.match(admin, /appSort:'desc'/);
  assert.match(admin, /更新时间 · 从上到下/);
  assert.match(admin, /更新时间 · 从下到上/);
  assert.match(admin, /默认顺序/);
  assert.match(admin, /id="app-sort"/);
  assert.match(admin, /stampAppEdited\(a\)/);
  const { stampAppEdited } = loadFns(admin, ['stampAppEdited'], "const nowISO=()=>'2026-12-11T08:00:00.000Z';");
  const saved = { updatedAt: '2026-12-02T13:20:31.303Z' };
  stampAppEdited(saved);
  assert.equal(saved.updatedAt, '2026-12-11T08:00:00.000Z');
  const newer = { updatedAt: '2026-12-12T00:00:00.000Z' };
  stampAppEdited(newer);
  assert.equal(newer.updatedAt, '2026-12-12T00:00:00.000Z');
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

const FILTER_FNS = [
  'iconTime', 'defaultIcon', 'latestIcon', 'iconStyles', 'appEditTime', 'browseIcons',
  'ensureTypes', 'isWebPlatform', 'sectionIcons',
  'categoryCount', 'designerCount', 'styleCount', 'noStyleCount',
  'colorGroupKey', 'colorFamily', 'activeColorGroups',
  'ensureCategories', 'ensureStyles', 'catName', 'homeTab', 'filterNav',
];

function loadScope(names, scope) {
  const code = names.map(name => extractFunction(pub, name)).join('\n');
  const keys = Object.keys(scope);
  return new Function(...keys, code + '\nreturn {' + names.join(',') + '};')(...keys.map(k => scope[k]));
}

function filterScope(DB) {
  const groupsStart = pub.indexOf('const COLOR_GROUPS=[');
  const groupsEnd = pub.indexOf('];', groupsStart);
  const COLOR_GROUPS = new Function(pub.slice(groupsStart, groupsEnd + 2) + '\nreturn COLOR_GROUPS;')();
  return loadScope(FILTER_FNS, {
    DB,
    COLOR_GROUPS,
    COLOR_MAX: 18,
    CAT_ZH: {},
    esc: s => String(s == null ? '' : s),
  });
}

function pillsOf(html) {
  const row = html.split('class="f-row sub"')[1] || '';
  const pills = [];
  const re = /<button class="f-pill(?: [^"]*)?"([^>]*)>([\s\S]*?)<\/button>/g;
  let m;
  while ((m = re.exec(row))) {
    const attrs = m[1];
    const body = m[2].replace(/<[^>]+>/g, '');
    const sup = (m[2].match(/<sup>([^<]*)<\/sup>/) || [])[1] || '';
    pills.push({
      act: (attrs.match(/data-act="([^"]*)"/) || [])[1] || '',
      v: (attrs.match(/data-v="([^"]*)"/) || [])[1] || '',
      label: body.replace(sup, '').trim(),
      count: sup,
    });
  }
  return pills;
}

function expectSectionPills(api, platform, tab, entries) {
  const p = new URLSearchParams();
  p.set('platform', platform);
  p.set('tab', tab);
  p.set('more', '1');
  const icons = api.sectionIcons(p);
  const pills = pillsOf(api.filterNav(p));
  const all = pills.find(x => x.act === 'fclear');
  assert.equal(all && all.count, String(icons.length), platform + ' ' + tab + ' total');
  const shown = pills.filter(x => x.act === 'fpick');
  assert.equal(shown.length, entries.length, platform + ' ' + tab + ' options');
  entries.forEach((entry, i) => {
    assert.equal(shown[i].v, entry.v);
    assert.equal(shown[i].count, String(entry.count));
  });
  assert.equal(shown.some(x => x.count === '0'), false);
}

test('web filter counts stay on the web catalog and zero options stay hidden', () => {
  assert.match(pub, /function sectionIcons\(p\)/);
  assert.match(pub, /activeColorGroups\(icons\)/);
  assert.doesNotMatch(pub, /全部<sup>\$\{browseIcons\(\)\.length\}<\/sup>/);
  assert.match(admin, /function categoryCount\(slug\)\{return browseIcons\(\)\.filter\(i=>i\.categorySlugs\.includes\(slug\)\)\.length\}/);
  assert.match(admin, /function designerCount\(slug\)\{return browseIcons\(\)\.filter\(i=>i\.designerSlug===slug\)\.length\}/);

  const DB = {
    settings: { homeCategoryCount: 1 },
    types: [
      { slug: 'ios', name: 'iOS', zh: 'iOS', visible: true, order: 0 },
      { slug: 'web', name: '网站', zh: 'Web网站', visible: true, order: 1 },
    ],
    designers: [
      { slug: 'moon', name: 'Moon' },
      { slug: 'katya', name: 'Katya N.' },
    ],
    categories: [
      { slug: 'empty', zh: '空', name: 'Empty', visible: true, order: 0, count: 0 },
      { slug: 'tools', zh: '工具', name: 'Tools', visible: true, order: 1, count: 99 },
      { slug: 'music', zh: '音乐', name: 'Music', visible: true, order: 2, count: 40 },
    ],
    styles: [
      { slug: 'flat', zh: '扁平', name: 'Flat', visible: true, order: 0, count: 0 },
      { slug: 'line', zh: '线性', name: 'Line', visible: true, order: 1, count: 7 },
    ],
    apps: [
      { app: { slug: 'web-1', name: 'Web', categories: [{ slug: 'tools', zh: '工具' }] },
        icons: [{ id: 'w', type: 'default', platform: 'web', designer: { slug: 'katya', name: 'Katya N.' }, styles: ['flat'], palette: ['#000000'], date: '2026-01-02' }] },
      { app: { slug: 'ios-1', name: 'Moon App', categories: [{ slug: 'music', zh: '音乐' }] },
        icons: [{ id: 'a', type: 'default', platform: 'ios', designer: { slug: 'moon', name: 'Moon' }, styles: ['line'], palette: ['#ff0000'], date: '2026-01-03' }] },
      { app: { slug: 'ios-2', name: 'Plain', categories: [{ slug: 'tools', zh: '工具' }] },
        icons: [{ id: 'b', type: 'default', platform: 'ios', designer: null, styles: [], palette: ['#ffffff'], date: '2026-01-01' }] },
    ],
  };
  const api = filterScope(DB);
  const web = new URLSearchParams('platform=web&tab=designer&more=1');
  const app = new URLSearchParams('platform=app&tab=designer&more=1');
  assert.equal(api.sectionIcons(web).length, 1);
  assert.equal(api.sectionIcons(app).length, 2);
  assert.equal(api.sectionIcons(new URLSearchParams()).length, 2);

  expectSectionPills(api, 'web', 'designer', [{ v: 'katya', count: 1 }]);
  expectSectionPills(api, 'app', 'designer', [{ v: 'moon', count: 1 }]);
  assert.doesNotMatch(api.filterNav(web), /Moon/);
  assert.match(api.filterNav(app), /data-v="moon"/);

  const webCats = pillsOf(api.filterNav(new URLSearchParams('platform=web&tab=category')));
  assert.deepEqual(webCats.filter(x => x.act === 'fpick').map(x => x.v + ':' + x.count), ['tools:99']);
  assert.equal(webCats.some(x => x.label === '更多' || x.act === 'fmore'), false);
  const appCats = pillsOf(api.filterNav(new URLSearchParams('platform=app&tab=category&more=1')));
  assert.deepEqual(appCats.filter(x => x.act === 'fpick').map(x => x.v + ':' + x.count), ['tools:99', 'music:40']);

  expectSectionPills(api, 'web', 'style', [{ v: 'flat', count: 1 }]);
  const appStyles = pillsOf(api.filterNav(new URLSearchParams('platform=app&tab=style&more=1')));
  assert.deepEqual(appStyles.filter(x => x.act === 'fpick').map(x => x.v + ':' + x.count), ['__none__:1', 'line:7']);

  const webColors = pillsOf(api.filterNav(new URLSearchParams('platform=web&tab=color'))).filter(x => x.act === 'fpick');
  const appColors = pillsOf(api.filterNav(new URLSearchParams('platform=app&tab=color'))).filter(x => x.act === 'fpick');
  assert.deepEqual(webColors.map(x => x.v), ['black']);
  assert.ok(appColors.some(x => x.v === 'red'));
  assert.ok(appColors.some(x => x.v === 'white'));
  assert.equal(webColors.some(x => x.v === 'red'), false);
});

test('published catalog badges follow the open section', () => {
  const DB = JSON.parse(fs.readFileSync(new URL('../../site-db.json', import.meta.url), 'utf8'));
  const api = filterScope(DB);
  const webP = new URLSearchParams('platform=web');
  const appP = new URLSearchParams('platform=app');
  const web = api.sectionIcons(webP);
  const app = api.sectionIcons(appP);
  assert.ok(web.length > 0 && app.length > web.length);
  assert.equal(web.length + app.length, api.browseIcons().length);

  for (const tab of ['designer', 'category', 'style', 'color']) {
    for (const [platform, icons] of [['web', web], ['app', app]]) {
      const p = new URLSearchParams('platform=' + platform + '&tab=' + tab + '&more=1');
      const pills = pillsOf(api.filterNav(p));
      const all = pills.find(x => x.act === 'fclear');
      assert.equal(all.count, String(icons.length), platform + ' ' + tab);
      const options = pills.filter(x => x.act === 'fpick');
      assert.ok(options.length > 0, platform + ' ' + tab);
      assert.equal(options.some(x => Number(x.count) <= 0), false, platform + ' ' + tab);
    }
  }

  const webDesigners = pillsOf(api.filterNav(new URLSearchParams('platform=web&tab=designer&more=1')));
  const appDesigners = pillsOf(api.filterNav(new URLSearchParams('platform=app&tab=designer&more=1')));
  const moon = DB.designers.find(d => d.name === 'Moon');
  assert.ok(moon);
  assert.equal(api.designerCount(moon.slug, web), 0);
  assert.ok(api.designerCount(moon.slug, app) > 0);
  assert.equal(webDesigners.some(x => x.v === moon.slug), false);
  assert.equal(appDesigners.some(x => x.v === moon.slug), true);
  for (const d of DB.designers) {
    const n = api.designerCount(d.slug, web);
    const pill = webDesigners.find(x => x.v === d.slug);
    if (n === 0) assert.equal(pill, undefined, d.name);
    else assert.equal(pill && pill.count, String(n), d.name);
  }

  const webCats = pillsOf(api.filterNav(new URLSearchParams('platform=web&tab=category&more=1')));
  for (const c of DB.categories.filter(c => c.visible !== false)) {
    const n = api.categoryCount(c.slug, web);
    const pill = webCats.find(x => x.v === c.slug);
    if (n === 0) assert.equal(pill, undefined, c.zh || c.slug);
    else assert.equal(pill && pill.count, String((+c.count > 0) ? +c.count : n), c.zh || c.slug);
  }
  const webStyles = pillsOf(api.filterNav(new URLSearchParams('platform=web&tab=style&more=1')));
  for (const s of DB.styles.filter(s => s.visible !== false)) {
    const n = api.styleCount(s.slug, web);
    const pill = webStyles.find(x => x.v === s.slug);
    if (n === 0) assert.equal(pill, undefined, s.zh || s.slug);
    else assert.equal(pill && pill.count, String((+s.count > 0) ? +s.count : n), s.zh || s.slug);
  }
  const appStyles = pillsOf(api.filterNav(new URLSearchParams('platform=app&tab=style&more=1')));
  for (const s of DB.styles.filter(s => s.visible !== false)) {
    const n = api.styleCount(s.slug, app);
    const pill = appStyles.find(x => x.v === s.slug);
    if (n === 0) assert.equal(pill, undefined, 'app ' + (s.zh || s.slug));
    else assert.equal(pill && pill.count, String((+s.count > 0) ? +s.count : n), 'app ' + (s.zh || s.slug));
  }
  assert.ok(api.activeColorGroups().length >= api.activeColorGroups(web).length);
  assert.ok(api.activeColorGroups(web).every(c => c.count > 0));
  assert.ok(api.activeColorGroups(app).every(c => c.count > 0));
});
