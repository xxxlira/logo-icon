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
  assert.match(pub, /function updateBadgeHTML\(active\)/);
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

test('all-icons list sorts by entry time, not the store release date', () => {
  const { entryTime, isClock } = loadFns(pub, ['isClock', 'entryTime']);
  assert.equal(isClock('2024-04-19'), 0);
  assert.equal(isClock('2027-01-01'), 0);
  assert.equal(entryTime({ date: '2026-12-10', enteredAt: '2026-12-07T13:55:02.000Z' }) - entryTime({ date: '2024-01-01', enteredAt: '2026-12-07T13:54:30.000Z' }), 32000);
  assert.equal(entryTime({ date: '2026-12-10', enteredAt: '2026-12-10' }), 0);
  assert.match(pub, /return list\.slice\(\)\.sort\(\(x,y\)=>entryTime\(y\)-entryTime\(x\)\)/);
  assert.doesNotMatch(pub, /uploadedAt:\(main&&main\.date\)/);

  const names = ['iconTime', 'defaultIcon', 'latestIcon', 'iconStyles', 'isClock', 'appEntryTime', 'appEditTime', 'iconBrowseRow', 'browseIcons', 'entryTime', 'editTime'];
  const DB = {
    apps: [
      { app: { slug: 'old-release', name: '老上线', categories: [] }, updatedAt: '2024-04-19', enteredAt: '2026-12-11T01:13:05.846Z', icons: [
        { id: 'r', type: 'default', date: '2024-04-19', updatedAt: '2026-12-11T01:13:05.846Z', platform: 'ios', styles: [] },
      ] },
      { app: { slug: 'new-release', name: '新上线', categories: [] }, updatedAt: '2026-12-10', icons: [
        { id: 'n', type: 'default', date: '2026-12-10', updatedAt: '2026-12-10T07:42:36.848Z', platform: 'ios', styles: [] },
      ] },
    ],
  };
  const api = new Function('DB', names.map(n => extractFunction(pub, n)).join('\n') + '\nreturn {browseIcons, entryTime, editTime};')(DB);
  const rows = api.browseIcons().slice().sort((a, b) => api.entryTime(b) - api.entryTime(a));
  assert.deepEqual(rows.map(r => r.app.slug), ['old-release', 'new-release']);
  assert.ok(api.entryTime(rows[0]) > Date.parse('2026-12-10T00:00:00.000Z'));

  const catalog = JSON.parse(fs.readFileSync(new URL('../../site-db.json', import.meta.url), 'utf8'));
  const live = new Function('DB', names.map(n => extractFunction(pub, n)).join('\n') + '\nreturn {browseIcons, entryTime, editTime};')(catalog);
  const liveRows = live.browseIcons();
  const byEntry = liveRows.slice().sort((a, b) => live.entryTime(b) - live.entryTime(a));
  const byEdit = liveRows.slice().sort((a, b) => live.editTime(b) - live.editTime(a));
  const real = byEntry.find(r => r.app.name.includes('Real!'));
  assert.ok(real.enteredAt.startsWith('2026-12-11'));
  assert.ok(String(real.date).startsWith('2024'));
  const byDate = liveRows.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  assert.ok(byEntry.indexOf(real) < byDate.indexOf(real));
  const marcato = byEdit.find(r => r.app.name.startsWith('Marcato'));
  assert.equal(marcato.updatedAt, '2026-12-10T07:42:36.848Z');
  assert.ok(byEdit[0].updatedAt.includes('T'));
  assert.ok(byEdit[0].updatedAt >= real.updatedAt);
  assert.ok(!byEdit[0].app.name.startsWith('Marcato'));
  assert.ok(byEntry.filter(r => r.enteredAt).every(r => r.enteredAt.includes('T')));
  assert.ok(byEdit.filter(r => r.updatedAt).every(r => r.updatedAt.includes('T')));
});

test('update records sort by edit time, newest first', () => {
  const { editTime, updMonthKey, isClock } = loadFns(pub, ['isClock', 'editTime', 'upTime', 'updMonthKey']);
  const editedLater = { date: '2024-04-19', updatedAt: '2026-12-11T01:13:05.846Z', name: 'edited' };
  const olderEdit = { date: '2026-12-10', updatedAt: '2026-12-10T07:42:36.848Z', name: 'older' };
  const futureDate = { date: '2026-12-10', updatedAt: '2027-01-01', name: 'future-date' };
  const missing = { date: '2026-12-11', updatedAt: '', name: 'missing' };
  assert.equal(isClock('2027-01-01'), 0);
  assert.ok(editTime(editedLater) > editTime(olderEdit));
  assert.equal(editTime(futureDate), 0);
  assert.equal(editTime(missing), 0);
  const ordered = [futureDate, missing, olderEdit, editedLater].slice().sort((a, b) => editTime(b) - editTime(a));
  assert.deepEqual(ordered.map(x => x.name), ['edited', 'older', 'future-date', 'missing']);
  assert.equal(updMonthKey(editTime(editedLater)), '2026-12');
  assert.match(pub, /_edit:editTime\(x\)/);
  assert.match(pub, /\.sort\(\(a,b\)=>b\._edit-a\._edit\)/);
});

test('admin app list defaults to newest edit time and keeps manual directions', () => {
  const code = extractFunction(admin, 'clockStamp') + '\n' + extractFunction(admin, 'adminUpdateStamp') + '\n' + extractFunction(admin, 'sortAdminApps');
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
  const future = { updatedAt: '2027-01-01', icons: [{ date: '2026-12-10', updatedAt: '2026-12-10T07:42:36.848Z' }] };
  const release = { updatedAt: '2024-04-19', icons: [{ date: '2024-04-19', updatedAt: '2026-12-11T01:13:05.846Z' }] };
  assert.equal(adminUpdateStamp(future), Date.parse('2026-12-10T07:42:36.848Z'));
  assert.ok(adminUpdateStamp(release) > adminUpdateStamp(future));
  assert.deepEqual(sortAdminApps(apps, 'desc').map(a => a.app.slug), ['icon-edit', 'late', 'early', 'none']);
  assert.deepEqual(sortAdminApps(apps, 'asc').map(a => a.app.slug), ['early', 'late', 'icon-edit', 'none']);
  assert.equal(sortAdminApps(apps, ''), apps);
  assert.match(admin, /appSort:'desc'/);
  assert.match(admin, /更新时间 · 新→旧（默认）/);
  assert.match(admin, /更新时间 · 旧→新/);
  assert.match(admin, /id="app-sort"/);
  assert.match(admin, /stampAppEdited\(a\)/);
  const { stampAppEdited } = loadFns(admin, ['clockStamp', 'preserveEntryTime', 'stampAppEdited'], "const nowISO=()=>'2026-12-11T08:00:00.000Z';");
  const saved = { updatedAt: '2026-12-02T13:20:31.303Z' };
  stampAppEdited(saved);
  assert.equal(saved.updatedAt, '2026-12-11T08:00:00.000Z');
  const futureDate = { updatedAt: '2027-01-01' };
  stampAppEdited(futureDate);
  assert.equal(futureDate.updatedAt, '2026-12-11T08:00:00.000Z');
  assert.match(admin, /enteredAt:now/);
  assert.doesNotMatch(admin, /updatedAt:date\}/);
});

test('adding an icon to an old app does not change its entry time', () => {
  const now = '2026-12-11T09:00:00.000Z';
  const { markIconUpdated, preserveEntryTime, stampAppEdited } = loadFns(
    admin,
    ['clockStamp', 'preserveEntryTime', 'markIconUpdated', 'stampAppEdited'],
    "const nowISO=()=>'" + now + "';"
  );
  const { appEntryTime } = loadFns(pub, ['isClock', 'appEntryTime']);

  const noClock = { updatedAt: '2026-11-16', icons: [{ id: 'old', date: '2026-11-16', updatedAt: '2026-11-16' }] };
  const added = { id: 'new', date: '2026-12-11', updatedAt: now, enteredAt: now };
  preserveEntryTime(noClock);
  noClock.icons.push(added);
  markIconUpdated(noClock, added);
  assert.equal(noClock.enteredAt, '');
  assert.equal(appEntryTime(noClock), 0);
  assert.equal(noClock.updatedAt, now);

  const hadClock = {
    updatedAt: '2026-11-10T02:14:00.000Z',
    icons: [{ id: 'only', date: '2024-04-19', updatedAt: '2026-11-10T02:14:00.000Z' }],
  };
  const before = appEntryTime(hadClock);
  markIconUpdated(hadClock, hadClock.icons[0]);
  assert.equal(hadClock.enteredAt, '2026-11-10T02:14:00.000Z');
  assert.equal(appEntryTime(hadClock), before);
  assert.equal(hadClock.icons[0].updatedAt, now);

  const created = { enteredAt: '2026-12-01T03:00:00.000Z', updatedAt: '2026-12-01T03:00:00.000Z', icons: [{ updatedAt: '2026-12-01T03:00:00.000Z' }] };
  stampAppEdited(created);
  assert.equal(created.enteredAt, '2026-12-01T03:00:00.000Z');
  assert.equal(created.updatedAt, now);
  assert.doesNotMatch(admin, /function stampAppEntered/);
});

test('promo image edits freeze the old entry time before stamping the edit', () => {
  const now = '2026-12-18T02:20:00.000Z';
  const names = ['addPromoImages', 'fetchPromoFromStore', 'removePromoImage', 'deletePromoSelected', 'deletePromoAll', 'movePromoImage'];
  for (const name of names) {
    const src = extractFunction(admin, name);
    assert.match(src, /stampAppEdited\(a\)/, name);
    assert.doesNotMatch(src, /a\.updatedAt=nowISO\(\)/, name);
  }
  const { stampAppEdited } = loadFns(
    admin,
    ['clockStamp', 'preserveEntryTime', 'stampAppEdited'],
    "const nowISO=()=>'" + now + "';"
  );
  const { appEntryTime } = loadFns(pub, ['isClock', 'appEntryTime']);
  const noClock = { updatedAt: '2026-11-16', icons: [{ date: '2026-11-16', updatedAt: '2026-11-16' }], app: { promoImages: [] } };
  noClock.app.promoImages = [{ id: 'p1', url: '/promo/a.webp' }];
  stampAppEdited(noClock);
  assert.equal(noClock.enteredAt, '');
  assert.equal(appEntryTime(noClock), 0);
  assert.equal(noClock.updatedAt, now);
  const hadClock = { updatedAt: '2026-11-10T02:14:00.000Z', icons: [{ updatedAt: '2026-11-10T02:14:00.000Z' }] };
  const before = appEntryTime(hadClock);
  stampAppEdited(hadClock);
  assert.equal(hadClock.enteredAt, '2026-11-10T02:14:00.000Z');
  assert.equal(appEntryTime(hadClock), before);
  assert.equal(hadClock.updatedAt, now);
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
  assert.match(admin, /id="ed-date" value="\$\{esc\(collectedDateOf\(a\)\)\}"/);
  assert.match(admin, /if\(d\)\{a\.collectedAt=d;applyCollectionDate\(a,d\)\}/);
  assert.doesNotMatch(admin, /a\.updatedAt=d;const ic=defaultIcon/);
  const { applyCollectionDate } = loadFns(admin, ['clockStamp', 'preserveEntryTime', 'applyCollectionDate'],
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

  const withEntry = JSON.parse(JSON.stringify(baseline));
  withEntry.apps[0].enteredAt = '2026-11-01T00:00:00.000Z';
  withEntry.apps[0].updatedAt = '2026-11-01T00:00:00.000Z';
  const newerBase = JSON.parse(JSON.stringify(baseline));
  newerBase.apps[0].updatedAt = '2026-12-20T00:00:00.000Z';
  const keptEntry = mergeIncremental(withEntry, newerBase, {}, '2026-12-10T03:00:00.000Z').p.apps[0];
  assert.equal(keptEntry.enteredAt, '2026-11-01T00:00:00.000Z');
  assert.equal(keptEntry.updatedAt, '2026-12-20T00:00:00.000Z');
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

test('a designer stays on the one icon that credits them', () => {
  assert.equal(pub.includes('ic?.designer||a.icons.find'), false);
  assert.match(pub, /const designer=\(ic&&ic\.designer\)\|\|null/);
  assert.match(pub, /p\.get\('designer'\)\?allIconRows\(\):browseIcons\(\)/);
  const names = ['iconTime', 'defaultIcon', 'latestIcon', 'iconStyles', 'isClock', 'appEntryTime', 'appEditTime', 'iconBrowseRow', 'browseIcons', 'allIconRows'];
  const DB = {
    apps: [{
      app: { slug: 'flight', name: 'Flighty', categories: [] },
      updatedAt: '2026-11-19T03:42:36.200Z',
      icons: [
        { id: 'plain', type: 'default', date: '2026-11-12', platform: 'ios', styles: [], designer: null },
        { id: 'dmitri', type: 'default', date: '2026-11-18', platform: 'ios', styles: [], designer: { slug: 'dmitri', name: 'Dmitri' } },
      ],
    }],
  };
  const api = new Function('DB', names.map(n => extractFunction(pub, n)).join('\n') + '\nreturn {browseIcons, allIconRows, latestIcon};')(DB);
  const grid = api.browseIcons();
  assert.equal(grid.length, 1);
  assert.equal(grid[0].designerSlug, 'dmitri');
  const credited = api.allIconRows().filter(i => i.designerSlug === 'dmitri');
  const blank = api.allIconRows().filter(i => i.id === 'plain');
  assert.deepEqual(credited.map(i => i.id), ['dmitri']);
  assert.equal(blank[0].designerSlug, null);
});

test('clicking a related image opens the public lightbox', () => {
  const start = pub.indexOf("const el=e.target.closest('[data-act]')");
  assert.ok(start > 0);
  const end = pub.indexOf('document.addEventListener(\'keydown\'', start);
  const click = pub.slice(start, end);
  assert.match(click, /case 'riview':\{const ap=appBySlug\(el\.dataset\.slug\),list=relatedImagesOf\(ap\),i=list\.findIndex\(x=>x\.id===el\.dataset\.id\);\s*if\(i>=0\)openRelatedLightbox\(list,i,ap\.app\.name\);break\}/);
  assert.match(pub, /data-act="riview"/);
  assert.match(pub, /function openRelatedLightbox\(list,i,name\)/);
  assert.match(admin, /case 'riview':/);
  assert.match(admin, /openRelatedLightbox\(list,i,ap\.app\.name\)/);
});

const FILTER_FNS = [
  'iconTime', 'defaultIcon', 'latestIcon', 'iconStyles', 'isClock', 'appEntryTime', 'appEditTime',
  'iconBrowseRow', 'browseIcons', 'allIconRows',
  'ensureTypes', 'isWebPlatform', 'sectionIcons', 'sectionVariantIcons',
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
  assert.match(admin, /function designerCount\(slug\)/);
  assert.match(admin, /i\.designer&&i\.designer\.slug===slug/);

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

test('public display keeps the default version when variants or historical icons are imported', () => {
  const DB = {
    apps: [
      {
        app: { slug: 'clear', name: 'Clear', categories: [] },
        defaultIconUrl: 'thumbs/clear-historical.webp',
        icons: [
          { id: 'hist', type: 'historical', date: '2026-08-01', url: 'thumbs/clear-historical.webp', platform: 'ios', styles: [] },
          { id: 'def', type: 'default', date: '2026-09-01', url: 'thumbs/clear-default.webp', platform: 'ios', styles: [] },
          { id: 'var', type: 'variant', variantName: 'Dark Mode', date: '2026-12-03', url: 'thumbs/clear-dark.webp', platform: 'ios', styles: [] },
        ],
      },
      {
        app: { slug: 'only-variant', name: 'Only Variant', categories: [] },
        icons: [
          { id: 'v1', type: 'variant', date: '2026-11-01', url: 'thumbs/v1.webp', platform: 'ios', styles: [] },
          { id: 'v2', type: 'variant', date: '2026-12-01', url: 'thumbs/v2.webp', platform: 'ios', styles: [] },
        ],
      },
    ],
  };
  const names = ['iconTime', 'defaultIcon', 'latestIcon', 'iconStyles', 'isClock', 'appEntryTime', 'appEditTime', 'iconBrowseRow', 'browseIcons', 'galleryIcons', 'wallIcons'];
  const api = new Function('DB', names.map(n => extractFunction(pub, n)).join('\n') + '\nreturn {' + names.join(',') + '};')(DB);
  assert.equal(api.latestIcon(DB.apps[0]).id, 'def');
  assert.equal(api.browseIcons().find(x => x.app.slug === 'clear').url, 'thumbs/clear-default.webp');
  assert.equal(api.galleryIcons().find(x => x.appSlug === 'clear').url, 'thumbs/clear-default.webp');
  assert.equal(api.wallIcons().filter(x => x.slug === 'clear').length, 3, '图标墙仍展示全部变体');
  assert.equal(api.latestIcon(DB.apps[1]).id, 'v2', '无默认类型时回退最新变体');
});
