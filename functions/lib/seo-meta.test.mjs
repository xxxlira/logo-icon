import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { htmlEscape, resolveSeoMeta, injectSeoMeta } from './seo-meta.js';

const db = JSON.parse(fs.readFileSync(new URL('../../site-db.json', import.meta.url), 'utf8'));
const shell = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const slug = db.apps[0].app.slug;
const name = db.apps[0].app.name;

test('App 详情页拿到独立 title / description / canonical', () => {
  const meta = resolveSeoMeta(db, '/apps/' + slug);
  assert.ok(meta, '应返回 meta');
  assert.ok(meta.title.startsWith(name + ' Icon'));
  assert.equal(meta.canonical, 'https://logoicon.cn/apps/' + slug);
  assert.ok(meta.description.includes(name));
  assert.ok(meta.description.length > 80);
  assert.ok(meta.description.length <= 300);
});

test('带语言前缀的详情路径 canonical 归一到稳定地址', () => {
  const meta = resolveSeoMeta(db, '/zh/apps/' + slug);
  assert.ok(meta);
  assert.equal(meta.canonical, 'https://logoicon.cn/apps/' + slug);
});

test('变体页保留变体号，首页与未知 slug 不注入', () => {
  const variant = resolveSeoMeta(db, '/apps/' + slug + '/2');
  assert.equal(variant.canonical, 'https://logoicon.cn/apps/' + slug + '/2');
  assert.equal(resolveSeoMeta(db, '/'), null);
  assert.equal(resolveSeoMeta(db, '/apps/does-not-exist-xyz'), null);
  assert.equal(resolveSeoMeta(db, '/admin'), null);
});

test('分类页与风格页拿到聚合页 meta', () => {
  const category = resolveSeoMeta(db, '/app/category/' + db.categories[0].slug);
  assert.ok(category);
  assert.ok(category.title.includes('App Icons'));
  const style = resolveSeoMeta(db, '/app/style/' + db.styles[0].slug);
  assert.ok(style);
  assert.ok(style.ldJson.includes('CollectionPage'));
});

test('JSON-LD 含 SoftwareApplication 与 ImageObject，正文含色板', () => {
  const meta = resolveSeoMeta(db, '/apps/' + slug);
  assert.ok(meta.ldJson.includes('SoftwareApplication'));
  assert.ok(meta.ldJson.includes('ImageObject'));
  assert.ok(meta.ldJson.includes('https://logoicon.cn/'));
  assert.ok(meta.bodyHtml.includes('<h2>'));
  assert.ok(meta.bodyHtml.includes('Color palette') || meta.bodyHtml.includes('Icon variants'));
});

test('详情页正文含色板分析、设计点评、版本历史与相似图标内链', () => {
  const meta = resolveSeoMeta(db, '/apps/' + slug);
  assert.ok(meta.bodyHtml.includes('Color palette'));
  assert.ok(meta.bodyHtml.includes('palette combines') || meta.bodyHtml.includes('monochrome palette'));
  assert.ok(meta.bodyHtml.includes('Designers can use this'));
  assert.ok(meta.bodyHtml.includes('Related app icons') || meta.bodyHtml.includes('Icon version history'));
});

test('注入后 head 与 body 的锚点都被替换', () => {
  const meta = resolveSeoMeta(db, '/apps/' + slug);
  const out = injectSeoMeta(shell, meta);
  assert.ok(out.includes('<title>' + htmlEscape(meta.title) + '</title>'));
  assert.ok(!out.includes('<title>logo icon</title>'));
  assert.ok(out.includes('<link rel="canonical" href="' + meta.canonical + '">'));
  assert.ok(!out.includes('<link rel="canonical" href="https://logoicon.cn/">'));
  assert.ok(out.includes('<meta name="description" content="' + htmlEscape(meta.description) + '">'));
  assert.ok(out.includes('og:title" content="' + htmlEscape(meta.title) + '"'));
  assert.ok(out.includes('twitter:title" content="' + htmlEscape(meta.title) + '"'));
  assert.ok(out.indexOf('application/ld+json') < out.indexOf('</head>'));
  assert.ok(out.indexOf('seo-index-card') > out.indexOf('<body'));
  assert.ok(out.indexOf('seo-index-card') < out.indexOf('</body>'));
  assert.ok(out.includes('</html>'));
});

test('关闭标签顺序正确，不破坏文档结构', () => {
  const meta = resolveSeoMeta(db, '/apps/' + slug);
  const out = injectSeoMeta(shell, meta);
  assert.equal((out.match(/<body[\s>]/g) || []).length, (out.match(/<\/body>/g) || []).length);
  assert.equal((out.match(/<head>/g) || []).length, (out.match(/<\/head>/g) || []).length);
  assert.equal((out.match(/<script[\s>]/g) || []).length, (out.match(/<\/script>/g) || []).length);
});

test('HTML 转义处理馆藏数据中的引号与尖括号', () => {
  assert.equal(htmlEscape('A "quoted" <b> & \'x\''), 'A &quot;quoted&quot; &lt;b&gt; &amp; &#39;x&#39;');
  const evil = {
    apps: [{
      app: { name: 'X" onload="alert(1)', slug: 'x', categories: [], developer: { name: '<script>' } },
      icons: [{ platform: 'ios', palette: ['#fff'], hdUrl: 'icons/x.webp', styles: ['flat'] }],
    }],
    categories: [], styles: [],
  };
  const meta = resolveSeoMeta(evil, '/apps/x');
  const out = injectSeoMeta(shell, meta);
  assert.ok(!out.includes('onload="alert(1)"'));
  assert.ok(!meta.bodyHtml.includes('<script>'));
  assert.ok(out.includes('&lt;script&gt;'));
});

test('缺少 title/canonical 锚点时不抛错，仅注入可用部分', () => {
  const meta = resolveSeoMeta(db, '/apps/' + slug);
  const tiny = '<html><head></head><body></body></html>';
  const out = injectSeoMeta(tiny, meta);
  assert.ok(out.includes('<head>'));
  assert.ok(out.includes('application/ld+json'));
  assert.ok(out.includes('seo-index-card'));
  assert.ok(!out.includes('<title>'));
});

test('SEO 图片取默认版本而非变体或历史版本', () => {
  const withExtra = db.apps.find(a => (a.icons || []).some(i => i.type === 'historical' || i.type === 'variant')
    && (a.icons || []).some(i => i.type === 'default' && !i.archivedAt));
  assert.ok(withExtra, '应有同时包含默认版本与变体/历史版本的应用');
  const def = withExtra.icons.find(i => i.type === 'default' && !i.archivedAt);
  const meta = resolveSeoMeta(db, '/apps/' + withExtra.app.slug);
  const ogImage = meta.metaTags.find(t => t[0] === 'og:image')?.[1] || '';
  assert.ok(ogImage.endsWith(def.hdUrl || def.url), 'OG 图片应为默认版本，实际为 ' + ogImage);
});
