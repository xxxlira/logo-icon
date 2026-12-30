/* ============================================================================
 * logo icon · 在线 CMS 后端（Cloudflare Pages Functions）
 * 路由：/api/cms
 *
 * 让纯静态站点拥有「登录后在线编辑并保存」的能力，不额外购买数据库：
 *   - 管理员登录 → HttpOnly 签名 Cookie（HMAC-SHA256，密钥由 ADMIN_PASSWORD 派生）
 *   - 保存     → 把整份馆藏拆成 manifest.json / site-db.json / 图标文件
 *               → 用 GitHub Git Data API 一次原子提交到 main
 *               → 第 57 轮起每次保存都触发一次 Pages 构建（中间图片批次除外），
 *                 保证线上页面 / 清单 / AI 索引三者永远同版
 *   - 暂存发布 → 前端后台改动只写本机草稿，点「发布到线上」才调用一次保存，
 *               避免每改一处就消耗一次构建额度
 *   - 后台即时生效 → 后台仍从 /api/cms?action=manifest 读 GitHub 上最新清单；
 *                   访客改为读可缓存的 site-db.json，发布后随 Pages 构建更新
 *
 * ---- Cloudflare 控制台需要做的两件事（Settings → Environment variables）----
 *   ADMIN_PASSWORD   管理员密码，至少 8 位；不要在前端代码或仓库里出现
 *   GITHUB_TOKEN     Fine-grained PAT，只授权 xxxlira/logo-icon 一个仓库，
 *                   权限 Contents: Read & Write；不要用 classic PAT
 * 两个变量都设置后才会启用在线 CMS；没设置时 /api/cms 返回 cms:false，
 * 前端完全回退到原来的只读静态行为，站点不会受任何影响。
 *
 * ---- 安全边界 ----
 *   - 密码、令牌只在服务端环境变量里，永远不会下发到浏览器
 *   - 写接口校验 Cookie 签名 + 同源 Origin/Referer，Cookie 为 HttpOnly/Secure/SameSite=Strict
 *   - manifest / verify 只对已登录会话开放；访客读静态 site-db.json，不打 GitHub
 *   - 请求体上限 20 MB；文件名严格白名单 [a-z0-9-] + .webp/.png/.jpg，防路径穿越
 *   - 只写 manifest.json / site-db.json / index.html / admin.html / icons.json / sitemap.xml /
 *     llms.txt / route-index.json / icons/* / thumbs/* / related/*，不碰仓库其他文件
 *   - 私有字段 activity / suggestions / subscribers 一律不写入公开清单
 *   - security 只有 7 个布尔开关会被白名单过滤后公开，管理员本机状态不外泄
 *   - 不做自动删除旧图片（避免误删）；跑本地 update_site.sh 批量重建时会清理
 *   - 建议另外在 Cloudflare Access 里给 /api/* 加一层访问策略，防密码爆破
 *
 * 任何异常都返回 JSON 而不是抛出，保证即使未配置也不会让站点报错。
 * ========================================================================== */

import { SECURITY_HEADERS } from '../lib/http-headers.js';
import {
  STYLE_FIX, STYLE_MERGE, STYLE_ALIASES,
  buildSitemapFiles, buildLlmsTxt, buildRouteIndex,
} from '../lib/publish-meta.js';

const REPO = 'xxxlira/logo-icon';
const BRANCH = 'main';
const COOKIE = 'im_cms';
const MAX_BODY = 20 * 1024 * 1024;
/* Cloudflare Workers 免费版每次调用最多 50 个子请求。每写一个图片 blob 就要
   一次 GitHub API；GET 还会因 5xx/超时最多重试一次，加上读取清单/页面、ref、
   commit、tree、patch 以及最后一批额外写 site-db.json，30 张图会贴近上限并触发
   "Too many subrequests"。降到 20 后每批约 30 次子请求，留出安全余量。
   图片更多时拆成多次调用，中间批次用 [CI Skip] 跳过 Pages 构建，最后一批写清单。 */
const BATCH_SIZE = 16;  /* 并发创建 blob；每批 16 blob + 6 元数据（含 GET 重试 ≈ 14） < 50 */
/* 最终提交除了图片，还要写 manifest/site-db/shell(index+admin)/icons/llms/route/sitemap 等 ~13 个文件，
   buildShellFiles 还会额外读 2 个 HTML；含 GET 重试最坏约 14 次读取。
   限制最终批最多带 10 张图：24 blob + 14 读取 ≈ 38 次子请求，留出 12 次余量。 */
const FINAL_IMAGE_CAP = 10;
/* 一次「发布到线上」生成唯一 pubId，随每个批次一起提交。
   跨境链路下响应可能在回程丢失，前端重试同一个 pubId：
   - 清单已是本次发布的结果 → 直接返回成功，绝不重复写入、不重复触发构建；
   - 只有图片批已提交 → 重传同名文件是幂等的（内容相同的 blob）。 */
function safePubId(v) {
  const t = String(v == null ? '' : v);
  return /^[A-Za-z0-9_-]{6,80}$/.test(t) ? t : '';
}
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const GH = 'https://api.github.com/repos/' + REPO;
const SNAP_RE = /(<script id="site-db"[^>]*>)[\s\S]*?(<\/script>)/;
const SAFE_NAME = /^[a-z0-9][a-z0-9-]{0,80}\.(webp|png|jpg|jpeg)$/i;

function json(obj, status = 200, extra = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      ...extra,
    },
  });
}

function configured(env) {
  return typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length >= 8
      && typeof env.GITHUB_TOKEN === 'string' && env.GITHUB_TOKEN.length > 10;
}

/* ---------------------------------------------------------------- 编码工具 */

function utf8ToB64(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

function b64ToUtf8(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(u);
}

function b64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function mac(payload, env) {
  const k = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode('im-cms|' + env.ADMIN_PASSWORD),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(payload));
  return b64url(new Uint8Array(sig));
}

/* ---------------------------------------------------------------- 会话 */

async function issueCookie(env) {
  const exp = Date.now() + SESSION_MS;
  const body = b64url(new TextEncoder().encode(JSON.stringify({ exp })));
  return COOKIE + '=' + body + '.' + (await mac(body, env))
    + '; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=' + Math.round(SESSION_MS / 1000);
}

async function authed(request, env) {
  const raw = (request.headers.get('Cookie') || '');
  const hit = raw.split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='));
  if (!hit) return false;
  const token = hit.slice(COOKIE.length + 1);
  const dot = token.lastIndexOf('.');
  if (dot < 1) return false;
  const body = token.slice(0, dot), sig = token.slice(dot + 1);
  let expected;
  try { expected = await mac(body, env); } catch (e) { return false; }
  // 长度固定，逐字符比较，避免短路带来的时序差
  if (sig.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff) return false;
  try {
    const p = JSON.parse(b64ToUtf8(body.replace(/-/g, '+').replace(/_/g, '/')));
    return !!(p && typeof p.exp === 'number' && p.exp > Date.now());
  } catch (e) { return false; }
}

function sameOrigin(request, url) {
  const o = request.headers.get('Origin') || request.headers.get('Referer') || '';
  if (!o) return false;                       // 同源 fetch 一定会带 Origin/Referer
  try { return new URL(o).host === url.host; } catch (e) { return false; }
}

function logout() {
  return json({ ok: true }, 200, {
    'Set-Cookie': COOKIE + '=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0',
  });
}

/* ---------------------------------------------------------------- GitHub */

const GH_TIMEOUT = 25000;
/* 写操作绝不自动重试（会重复 blob / 重复 commit）；只读失败可重试一次。
   加显式超时，避免 GitHub 挂起时 Worker 一直挂着、前端只能干等到 abort。 */
async function gh(path, env, opt = {}) {
  const headers = {
    'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
    'Accept': 'application/vnd.github+json',
    'User-Agent': 'icon-museum-cms',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (opt.body) headers['Content-Type'] = 'application/json';
  const method = opt.method || 'GET';
  const tries = method === 'GET' ? 2 : 1;
  let last = null;
  for (let i = 0; i < tries; i++) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), GH_TIMEOUT);
    try {
      const r = await fetch('https://api.github.com' + path, {
        method, headers, body: opt.body || undefined, signal: ctl.signal,
      });
      if (!r.ok) {
        const t = (await r.text()).slice(0, 300);
        last = new Error('GitHub ' + r.status + '：' + t);
      } else {
        return await r.json();
      }
    } catch (e) {
      last = e;
    } finally { clearTimeout(timer); }
    /* 明确的 4xx（权限/参数/冲突）重试没有意义，直接抛出；5xx/限流/超时才重试 */
    if (last && /GitHub 4\d\d/.test(String(last.message)) &&
        !/GitHub 403|GitHub 429/.test(String(last.message))) break;
    if (i < tries - 1) await new Promise(r => setTimeout(r, 500 * (i + 1)));
  }
  throw last || new Error('GitHub API 连接超时');
}

async function readRepoFile(path, env) {
  const d = await gh('/repos/' + REPO + '/contents/' + path + '?ref=' + BRANCH, env);
  if (!d) throw new Error('读取 ' + path + ' 失败');
  /* GitHub Contents API 对 >1MB 文件返回 content 为空字符串（如内嵌快照后的
     index.html 约 1.25MB），此时必须用 Git Blobs API 按 sha 取完整内容。 */
  if (d.content) return b64ToUtf8(d.content);
  if (d.sha) {
    const blob = await gh('/repos/' + REPO + '/git/blobs/' + d.sha, env);
    if (blob && blob.content) return b64ToUtf8(blob.content);
  }
  throw new Error('读取 ' + path + ' 失败');
}

/* 边缘缓存：让公开读取不把 GitHub API 额度耗尽；保存时会主动清除 */
function cacheObj() {
  try { return (typeof caches !== 'undefined' && caches.default) ? caches.default : null; }
  catch (e) { return null; }
}
function cacheKey(url) {
  return new Request(new URL('/__cms_manifest__', url.origin).toString());
}
async function cachedManifest(env, url) {
  const c = cacheObj(), k = cacheKey(url);
  if (c) {
    try {
      const hit = await c.match(k);
      if (hit) return { manifest: await hit.json(), cached: true };
    } catch (e) { /* 缓存不可用则直接读源 */ }
  }
  const text = await readRepoFile('manifest.json', env);
  const manifest = JSON.parse(text);
  if (c) {
    try {
      await c.put(k, new Response(JSON.stringify(manifest), {
        headers: { 'Cache-Control': 'public, max-age=15' },
      }));
    } catch (e) { /* 缓存写入失败不影响主流程 */ }
  }
  return { manifest, cached: false };
}

/* ---------------------------------------------------------------- 保存 */

function parseDataURL(v) {
  const m = /^data:([^;,]+)?;base64,([A-Za-z0-9+/=\s]+)$/.exec(String(v));
  if (!m) return null;
  const mime = (m[1] || 'image/webp').toLowerCase();
  const ext = mime.includes('png') ? 'png'
            : (mime.includes('jpeg') || mime.includes('jpg')) ? 'jpg' : 'webp';
  return { ext, b64: m[2].replace(/\s/g, '') };
}
/* 用 Git blob SHA 精确判断 dataURL 是否已经在仓库里：
   同样字节在 Git 里必然同样 SHA，避免靠时间戳猜「是不是新图」。 */
async function gitBlobSha(b64) {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const head = new TextEncoder().encode('blob ' + bytes.length + '\0');
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head); all.set(bytes, head.length);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', all));
  return Array.from(digest, x => x.toString(16).padStart(2, '0')).join('');
}
/* 发布前调用：把内容已在仓库中的 dataURL 改回对应的站内路径。
   只有仓库里找不到相同字节的才是真正新图，交给 extractImages 上传。 */
const TREE_CACHE_KEY = new Request('https://cms.local/__git_tree__');
async function repoTree(env) {
  const c = cacheObj();
  if (c) {
    try { const hit = await c.match(TREE_CACHE_KEY); if (hit) return await hit.json(); } catch (e) {}
  }
  const tree = await gh('/repos/' + REPO + '/git/trees/' + BRANCH + '?recursive=1', env);
  if (c) {
    try { await c.put(TREE_CACHE_KEY, new Response(JSON.stringify(tree),
      { headers: { 'Cache-Control': 'public, max-age=20' } })); } catch (e) {}
  }
  return tree;
}
async function dedupeExistingImages(p, env) {
  try {
    const tree = await repoTree(env);
    const bySha = new Map();
    for (const it of (tree && tree.tree) || []) {
      if (it && it.type === 'blob' && /^(icons|thumbs|related|promo)\//.test(it.path || '') && !bySha.has(it.sha)) {
        bySha.set(it.sha, it.path);
      }
    }
    if (!bySha.size) return 0;
    let reused = 0;
    const tryReuse = async (obj, field) => {
      const v = obj && obj[field];
      if (typeof v !== 'string' || !v.startsWith('data:image/')) return;
      const d = parseDataURL(v);
      if (!d || !d.b64) return;
      const path = bySha.get(await gitBlobSha(d.b64));
      if (!path) return;
      obj[field] = path; reused++;
    };
    for (const a of (p && p.apps) || []) {
      for (const ic of (a && a.icons) || []) {
        await tryReuse(ic, 'url'); await tryReuse(ic, 'hdUrl');
      }
      await tryReuse(a, 'defaultIconUrl');
      for (const r of ((a && a.app && a.app.relatedImages) || [])) await tryReuse(r, 'url');
      /* 宣传图：内容已在 promo/ 的 dataURL 必须复用路径，否则每批都当新图重传，
         生成一堆「树没变化」的空提交，发布卡在分批循环里永远走不完。 */
      for (const pm of ((a && a.app && a.app.promoImages) || [])) {
        await tryReuse(pm, 'url'); await tryReuse(pm, 'thumbUrl');
      }
    }
    return reused;
  } catch (e) { return 0 }   /* 去重失败不阻断发布，退回原有增量逻辑 */
}
/* 前端用 canvas 从 brandLogo 生成的 180×180 PNG，只在最后一批随发布写入 */
function appleTouchIconItem(v) {
  const s = String(v || '');
  if (!/^data:image\/png;base64,/i.test(s)) return null;
  const d = parseDataURL(s);
  if (!d || !d.b64 || d.b64.length > 200000) return null;
  return { path: 'apple-touch-icon.png', base64: d.b64 };
}

const SEC_DEFAULT = { contextMenu: false, devKeys: true, dragSelect: true,
  consoleBanner: true, devtoolsNotice: true, autoNotice: false, iframeNotice: false };
/* 只公开固定的布尔开关；管理员传什么其它字段都会被丢弃 */
function publicSecurity(src) {
  const s = (src && typeof src === 'object') ? src : {}, o = {};
  for (const k of Object.keys(SEC_DEFAULT)) o[k] = s[k] === undefined ? SEC_DEFAULT[k] : !!s[k];
  return o;
}

function publicPayload(db) {
  const p = Object.assign({}, db, {
    version: 5, generatedAt: new Date().toISOString(),
  });
  ['activity', 'suggestions', 'subscribers', 'colors', 'homeIconPng', 'deletedApps',
    'deletedDesigners', 'deletedCategories', 'deletedStyles', 'deletedTypes'].forEach(k => delete p[k]);
  p.security = publicSecurity(db.security);
  if (!Array.isArray(p.apps)) throw new Error('数据格式不正确：缺少 apps');
  if (!Array.isArray(p.designers)) p.designers = [];
  if (!Array.isArray(p.categories)) p.categories = [];
  if (!Array.isArray(p.types)) p.types = [];
  return p;
}

/* 第 66 轮 · 显式删除标记的只增不删合并 -------------------------------------
   线上清单是唯一底稿，本机草稿默认只新增/更新；只有删除动作写入的显式标记
   （deletedApps / deletedDesigners / ...）才会移除对应条目。这样旧草稿多设备
   发布不会让馆藏数量意外回退，同时后台删除仍然可用。
   - 应用 / 设计师 / 分类 / 风格 / 类型都按 slug 合并，线上独有条目全部保留
   - 标记带时间戳：条目在删除时间之后又有更新（同 slug 重新新增）则保留
   - 图标按 id 合并，较新的变体不会被旧草稿覆盖
   - kept = 本次被保护的线上变体数，随响应回传，便于核对
   ------------------------------------------------------------------------ */
const slugKeyOf = x => (x && x.slug ? String(x.slug) : '');
const appKeyOf = a => (a && a.app && a.app.slug ? String(a.app.slug) : (a && a.id ? String(a.id) : ''));
function delMapOf(list, minTs) {
  const m = new Map();
  for (const d of (Array.isArray(list) ? list : [])) {
    const slug = d && (d.slug || d.appSlug);
    if (!slug) continue;
    const at = d.at ? Date.parse(d.at) : 0;
    /* 只认本次线上清单生成之后创建的删除标记；旧标记一律忽略，
       避免没有时间戳的分类/风格/类型被历史标记误删。 */
    if (!at || isNaN(at) || (minTs && at <= minTs)) continue;
    m.set(String(slug), at);
  }
  return m;
}
function itemTs(o) {
  const v = Date.parse((o && (o.updatedAt || o.createdAt || o.date)) || '');
  return isNaN(v) ? 0 : v;
}
/* 录入时间只写一次。合并时留下更早的那条真实时钟；
   一边已经把「没有录入时钟」记成空字符串时，不要被另一边没有该字段的旧对象抹掉。 */
function enteredClock(v) {
  const s = String(v || '');
  if (s.indexOf('T') < 0) return 0;
  const t = Date.parse(s);
  return isNaN(t) ? 0 : t;
}
function keepEnteredAt(picked, draft, base) {
  if (!picked) return picked;
  const dHas = !!(draft && Object.prototype.hasOwnProperty.call(draft, 'enteredAt'));
  const bHas = !!(base && Object.prototype.hasOwnProperty.call(base, 'enteredAt'));
  const dClock = enteredClock(draft && draft.enteredAt);
  const bClock = enteredClock(base && base.enteredAt);
  if (dClock && bClock) picked.enteredAt = dClock <= bClock ? draft.enteredAt : base.enteredAt;
  else if (bClock) picked.enteredAt = base.enteredAt;
  else if (dClock) picked.enteredAt = draft.enteredAt;
  else if (dHas) picked.enteredAt = draft.enteredAt;
  else if (bHas) picked.enteredAt = base.enteredAt;
  return picked;
}
function mergeNamedList(base, incoming, keyFn, delList) {
  const out = Array.isArray(base) ? base.slice() : [];
  const idx = new Map();
  out.forEach((x, i) => { const k = keyFn(x); if (k && !idx.has(k)) idx.set(k, i) });
  for (const x of (Array.isArray(incoming) ? incoming : [])) {
    const k = keyFn(x);
    if (!k || !idx.has(k)) { out.push(x); if (k) idx.set(k, out.length - 1); continue }
    out[idx.get(k)] = x;
  }
  const del = delList instanceof Map ? delList : delMapOf(delList);
  const kept = del.size ? out.filter(x => {
    const k = keyFn(x);
    if (!k || !del.has(k)) return true;
    const at = del.get(k);
    return !!at && itemTs(x) > at;
  }) : out;
  return { list: kept, deleted: [...del.keys()] };
}
function mergeIncremental(draft, baseline, deletions, draftSince) {
  const emptyDel = { apps: [], designers: [], categories: [], styles: [], types: [] };
  const del = deletions && !Array.isArray(deletions) ? deletions
    : { apps: Array.isArray(deletions) ? deletions : [] };
  const kept0 = { p: draft, kept: 0, deleted: emptyDel, deletedSlugs: [] };
  if (!baseline || !Array.isArray(baseline.apps) || !Array.isArray(draft.apps)) return kept0;
  const ts = o => itemTs(o);
  const baseTs = Date.parse((baseline && baseline.generatedAt) || '') || 0;
  /* 旧草稿里常残留「同一张图的 base64 版本」。这些图在草稿开始前就已发布，
     线上是相对路径；发布时若还当新图上传，会出现「改 20 个应用却传 1000 张图」。
     只复用草稿开始前（或无可信时间时）的旧 dataURL，草稿期间真正改动的新图照常上传。 */
  const draftTs = Date.parse(draftSince || '') || 0;
  const staleCut = draftTs || baseTs;
  const isSitePath = v => /^(\.\/)?(icons|thumbs|related|promo)\//.test(String(v || ''));
  const staleField = (curObj, field, oldV, at) => String((curObj || {})[field] || '').startsWith('data:image/') &&
    isSitePath(oldV) && (!staleCut || ((at === undefined ? ts(curObj) : at) <= staleCut));
  const reuseAppMedia = (d, b) => {
    if (!d || !b) return d;
    const out = Object.assign({}, d);
    if (Array.isArray(out.icons) && Array.isArray(b.icons)) {
      const byId = new Map();
      for (const x of b.icons) if (x && x.id) byId.set(x.id, x);
      out.icons = out.icons.map(ic => {
        const old = ic && ic.id ? byId.get(ic.id) : null;
        if (!old) return ic;
        let next = ic;
        for (const f of ['url', 'hdUrl']) if (staleField(ic, f, old[f])) {
          if (next === ic) next = Object.assign({}, ic);
          next[f] = old[f];
        }
        return next;
      });
    }
    const defTs = Array.isArray(out.icons) && out.icons.length
      ? Math.min.apply(null, out.icons.map(ts)) : ts(out);
    if (staleField(out, 'defaultIconUrl', b.defaultIconUrl, defTs)) out.defaultIconUrl = b.defaultIconUrl;
    const dr = out.app && out.app.relatedImages, br = b.app && b.app.relatedImages;
    if (Array.isArray(dr) && Array.isArray(br)) {
      const byId = new Map();
      for (const x of br) if (x && x.id) byId.set(x.id, x);
      out.app = Object.assign({}, out.app, { relatedImages: dr.map(r => {
        const old = r && r.id ? byId.get(r.id) : null;
        return old && staleField(r, 'url', old.url) ? Object.assign({}, r, { url: old.url }) : r;
      }) });
    }
    return out;
  };
  const apps = baseline.apps.slice();
  const idx = new Map();
  apps.forEach((a, i) => { const k = appKeyOf(a); if (k && !idx.has(k)) idx.set(k, i) });
  let kept = 0;
  for (const d of draft.apps) {
    const key = appKeyOf(d);
    if (!key || !idx.has(key)) { apps.push(d); if (key) idx.set(key, apps.length - 1); continue }
    const i = idx.get(key), b = apps[i];
    if (!b || !Array.isArray(b.icons)) { apps[i] = d; continue }
    const baseIcons = b.icons, draftIcons = Array.isArray(d.icons) ? d.icons : [];
    const byId = new Map();
    for (const ic of baseIcons) if (ic && ic.id) byId.set(ic.id, ic);
    const out = [], used = new Set();
    for (const ic of draftIcons) {
      const id = ic && ic.id, old = id ? byId.get(id) : null;
      if (!old) { out.push(ic); if (id) used.add(id); continue }
      const pick = ts(ic) > ts(old) ? ic : old;
      if (pick === old) kept++;
      out.push(pick); used.add(id);
    }
    for (const ic of baseIcons) if (ic && ic.id && !used.has(ic.id)) out.push(ic);
    const picked = ts(d) >= ts(b) ? { ...d, icons: out } : { ...b, icons: out };
    apps[i] = reuseAppMedia(keepEnteredAt(picked, d, b), b);
  }
  const delApps = delMapOf(del.apps, baseTs);
  const deletedSlugs = [...delApps.keys()];
  const keptApps = delApps.size ? apps.filter(a => {
    const k = appKeyOf(a);
    if (!k || !delApps.has(k)) return true;
    const at = delApps.get(k);
    return !!at && ts(a) > at;
  }) : apps;
  const designers = mergeNamedList(baseline.designers, draft.designers, slugKeyOf, delMapOf(del.designers, baseTs));
  const categories = mergeNamedList(baseline.categories, draft.categories, slugKeyOf, delMapOf(del.categories, baseTs));
  const styles = mergeNamedList(baseline.styles, draft.styles, slugKeyOf, delMapOf(del.styles, baseTs));
  const types = mergeNamedList(baseline.types, draft.types, slugKeyOf, delMapOf(del.types, baseTs));
  return {
    p: Object.assign({}, draft, {
      apps: keptApps, designers: designers.list, categories: categories.list,
      styles: styles.list, types: types.list,
    }),
    kept,
    deleted: { apps: deletedSlugs, designers: designers.deleted, categories: categories.deleted,
      styles: styles.deleted, types: types.deleted },
    deletedSlugs,
  };
}

/* 第 59 轮 · 内容短哈希：只采样少量字符做 FNV，避免遍历几十万字符的 base64。
   仅用于「同一路径却装了不同图片」时另起唯一文件名。 */
function shortImageHash(s) {
  const n = s.length;
  const sample = String(n) + '|' + s.slice(0, 48) + '|' +
    s.slice(Math.floor(n / 2), Math.floor(n / 2) + 48) + '|' + s.slice(-48);
  let h = 0x811c9dc5;
  for (let i = 0; i < sample.length; i++) {
    h ^= sample.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, '0');
}

/* 把 DB 里的 dataURL 图片拆成独立文件，并把字段改成站内相对路径 */
function extractImages(p) {
  const files = [], seen = new Map(), mapped = [], dupes = [];
  /* 第 59 轮：seen 记录 path → base64。旧版是 Set，同名直接丢弃第二张，
     导致「上传变体图标后显示成第一张」。现在同名不同图必须换名另存。 */
  const push = (path, b64, ref) => {
    const r = Object.assign({}, ref);
    let use = path;
    if (seen.has(use) && seen.get(use) !== b64) {
      const m = use.match(/\.(webp|png|jpe?g)$/i);
      const ext = m ? m[0] : '.webp';
      use = use.slice(0, use.length - ext.length) + '-' + shortImageHash(b64 + use) + ext;
    }
    r.path = use;
    if (!seen.has(use)) { files.push({ path: use, base64: b64, ref: r }); seen.set(use, b64); }
    else mapped.push(r);
    return use;
  };
  for (let ai = 0; ai < p.apps.length; ai++) {
    const a = p.apps[ai];
    /* 本应用内 dataURL 内容 → 已拆出的文件路径，用于复用同一张图 */
    const own = new Map();
    const remember = (b64, path) => { if (!own.has(b64)) own.set(b64, path); };
    const slug = a && a.app && a.app.slug;
    if (!slug || !/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) {
      throw new Error('应用 slug 不合法：' + String(slug).slice(0, 60));
    }
    const icons = a.icons || [];
    for (let ii = 0; ii < icons.length; ii++) {
      const ic = icons[ii];
      for (const field of ['url', 'hdUrl']) {
        const v = ic[field];
        if (typeof v !== 'string' || !v.startsWith('data:')) continue;
        const d = parseDataURL(v);
        if (!d) continue;                       // 非图片 dataURL（如内联 SVG）保留原样
        /* 第 59 轮：文件名与 type 无关 —— 首枚非变体保留历史名 <slug>.<ext>，
           其余一律带稳定后缀（图标 id 优先，缺失时用序号），
           两枚 type='default' 也不会再共用同一文件。 */
        const idPart = String(ic.id || '').replace(/[^a-z0-9-]/gi, '').slice(-24);
        const suffix = (ii === 0 && ic.type !== 'variant') ? '' : '-' + (idPart || ('i' + ii));
        const dir = field === 'hdUrl' ? 'icons' : 'thumbs';
        const name = slug + suffix + '.' + d.ext;
        if (!SAFE_NAME.test(name)) throw new Error('图片文件名不合法：' + name);
        const path = push(dir + '/' + name, d.b64, { ai, ii, field });
        remember(d.b64, path);
        ic[field] = path;
      }
    }
    /* 详情页「相关图片」：同样拆成独立文件，避免 dataURL 撑爆 manifest.json */
    const rels = a.app && Array.isArray(a.app.relatedImages) ? a.app.relatedImages : [];
    for (let ri = 0; ri < rels.length; ri++) {
      const r = rels[ri];
      const v = r && r.url;
      if (typeof v !== 'string' || !v.startsWith('data:')) continue;
      const d = parseDataURL(v);
      if (!d) continue;
      const rid = String(r.id || '').replace(/[^a-z0-9-]/gi, '').slice(-24) || 'img';
      const name = slug + '-' + rid + '.' + d.ext;
      if (!SAFE_NAME.test(name)) throw new Error('相关图片文件名不合法：' + name);
      const path = push('related/' + name, d.b64, { ai, ri, field: 'related' });
      remember(d.b64, path);
      r.url = path;
    }
    /* 详情页「应用市场宣传图」：与相关图片独立的字段，同样拆成独立文件 */
    const pms = a.app && Array.isArray(a.app.promoImages) ? a.app.promoImages : [];
    for (let pi = 0; pi < pms.length; pi++) {
      const p = pms[pi];
      const pid = String(p.id || '').replace(/[^a-z0-9-]/gi, '').slice(-24) || 'img';
      /* 高清主图 */
      const v = p && p.url;
      if (typeof v === 'string' && v.startsWith('data:')) {
        const d = parseDataURL(v);
        if (d) {
          const name = slug + '-' + pid + '.' + d.ext;
          if (!SAFE_NAME.test(name)) throw new Error('宣传图文件名不合法：' + name);
          const path = push('promo/' + name, d.b64, { ai, ri: pi, field: 'promo' });
          remember(d.b64, path);
          p.url = path;
        }
      }
      /* 渐进加载缩略图：400px 低清，先出图再换高清 */
      const tv = p && p.thumbUrl;
      if (typeof tv === 'string' && tv.startsWith('data:')) {
        const td = parseDataURL(tv);
        if (td) {
          const tname = slug + '-' + pid + '-thumb.' + td.ext;
          if (!SAFE_NAME.test(tname)) throw new Error('宣传图缩略图文件名不合法：' + tname);
          const tpath = push('promo/' + tname, td.b64, { ai, ri: pi, field: 'promothumb' });
          remember(td.b64, tpath);
          p.thumbUrl = tpath;
        }
      }
    }
    /* defaultIconUrl 常是图标 url 的同一张 dataURL（旧版本 / App Store 导入），
       过去会整段留在清单与内嵌快照里（60+ 应用约 300KB 冗余），并且每次保存都重传。
       内容相同的直接复用已拆出的文件；内容不同的另存一份，绝不丢图。 */
    const dv = a && a.defaultIconUrl;
    if (typeof dv === 'string' && dv.startsWith('data:image/')) {
      const dd = parseDataURL(dv);
      if (dd) {
        let path = own.get(dd.b64);
        if (!path) {
          const name = slug + '-default.' + dd.ext;
          if (!SAFE_NAME.test(name)) throw new Error('默认图标文件名不合法：' + name);
          path = push('thumbs/' + name, dd.b64, { ai, field: 'defaultIconUrl' });
          remember(dd.b64, path);
        } else {
          mapped.push({ ai, field: 'defaultIconUrl', path });
        }
        a.defaultIconUrl = path;
      }
    }
  }
  /* 第 63 轮：同一次提交里，同一应用的两枚图标若被写入完全相同的字节，
     记一条告警随响应回传，管理员发布后立刻能看到，而不是等访客发现。 */
  const byApp = new Map();
  for (const f of files) {
    const r = f.ref || {};
    if (r.field !== 'url' || typeof r.ii !== 'number') continue;
    if (!byApp.has(r.ai)) byApp.set(r.ai, new Map());
    const seenBytes = byApp.get(r.ai);
    if (seenBytes.has(f.base64)) {
      const app = p.apps[r.ai];
      dupes.push({ slug: (app && app.app && app.app.slug) || '', a: seenBytes.get(f.base64), b: r.ii });
    } else seenBytes.set(f.base64, r.ii);
  }
  return { files, mapped, dupes };
}


/* ---- 第 57 轮 · 数据规范化 / AI 索引 ----------------------------------
 * 与本地 apply_r57_data.py 完全同一套算法，保证 CMS 发布与手工构建结果一致。
 * - 风格表：以飞书「应用清单 / 风格」10 项多选选项为准，顺序与飞书一致；
 *   three-d 合并进 3d；旧链接 ?style=three-d 由前端 applyFilters 兜底。
 * - 配色：按站点 colorFamily() 的色相族分组，每枚图标压到 3-5 色，
 *   减少颜色筛选的误命中（8 色里常混入无关色相族）。
 * - 每次发布同时写 icons.json，索引 version = publishId。
 * ---------------------------------------------------------------------- */
/* 风格词表、旧 slug 合并与检索别名在 functions/lib/publish-meta.js，
   发布 sitemap / llms.txt 时用同一份，避免前后端各写一套。 */
const PALETTE_CAP = 5;

/* 与前端 colorFamily() 逐字一致 */
function colorFamily(hex) {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2 / 255;
  if (d < 18) return l < .18 ? 'black' : l < .35 ? 'dark gray' : l < .55 ? 'gray' : l < .8 ? 'light gray' : 'white';
  let h = 0;
  if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
  h *= 60; if (h < 0) h += 360;
  if (h < 15 || h >= 345) return 'red';
  if (h < 45) return 'orange';
  if (h < 70) return 'yellow';
  if (h < 160) return 'green';
  if (h < 200) return 'teal';
  if (h < 255) return 'blue';
  if (h < 290) return 'purple';
  return 'pink';
}
function palValue(h) {
  return Math.max(parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)) / 255;
}
function compactPalette(pal, cap = PALETTE_CAP) {
  if (!Array.isArray(pal)) return [];
  const uniq = [], seen = new Set();
  for (const c of pal) {
    if (typeof c !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(c)) continue;
    const x = c.toLowerCase();
    if (!seen.has(x)) { seen.add(x); uniq.push(x); }
  }
  if (uniq.length <= cap) return uniq;
  const groups = new Map();
  for (const c of uniq) {
    const f = colorFamily(c);
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(c);
  }
  const order = new Map(uniq.map((c, i) => [c, i]));
  const ranked = [...groups.entries()].sort((a, b) =>
    (b[1].length - a[1].length) || (order.get(a[1][0]) - order.get(b[1][0])));
  let picked;
  if (groups.size > cap) {
    picked = ranked.slice(0, cap).map(e => e[1][0]);
  } else {
    picked = ranked.map(e => e[1][0]);
    for (const [, cs] of ranked) {
      if (picked.length >= cap) break;
      let reps;
      if (cs.length <= 2) reps = cs;
      else { const byV = [...cs].sort((x, y) => palValue(x) - palValue(y)); reps = [byV[0], byV[byV.length - 1]]; }
      for (const c of reps) if (!picked.includes(c) && picked.length < cap) picked.push(c);
    }
  }
  const keep = new Set(picked);
  return uniq.filter(c => keep.has(c));
}
function paletteFeatures(pal) {
  const vals = (pal || []).filter(c => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)).map(c => {
    const r = parseInt(c.slice(1, 3), 16) / 255, g = parseInt(c.slice(3, 5), 16) / 255, b = parseInt(c.slice(5, 7), 16) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    return { s: mx === 0 ? 0 : d / mx, v: mx };
  });
  if (!vals.length) return { monochrome: false, neutral_ratio: 0, dominant: '' };
  const nr = vals.filter(x => x.s < 0.15).length / vals.length;
  return {
    monochrome: nr >= 0.75 && vals.some(x => x.v > 0.75) && vals.some(x => x.v < 0.30),
    neutral_ratio: Math.round(nr * 100) / 100,
    dominant: (pal && pal[0]) || ''
  };
}
function normalizePayload(p) {
  const styles = Array.isArray(p.styles) ? p.styles
    .filter(s => s && !STYLE_MERGE[s.slug])
    .map(s => {
      const want = STYLE_FIX[s.slug];
      if (!want) return s;
      if (s.name === want.name && s.zh === want.zh) return s;
      return { ...s, name: want.name, zh: want.zh };
    }) : p.styles;
  const apps = (Array.isArray(p.apps) ? p.apps : []).map(a => {
    if (!a || !Array.isArray(a.icons)) return a;
    const icons = a.icons.map(ic => {
      const pal = compactPalette(Array.isArray(ic.palette) ? ic.palette : []);
      const raw = Array.isArray(ic.styles) ? ic.styles : (ic.style ? [ic.style] : []);
      const sl = [...new Set(raw.map(x => STYLE_MERGE[x] || x).filter(x => typeof x === 'string' && x))];
      const style = sl[0] || null;
      return { ...ic, palette: pal, styles: sl, style };
    });
    return { ...a, icons };
  });
  return { ...p, styles, apps };
}
/* 采集型元数据（iTunes 回填）不经过后台编辑器维护，发布时若客户端 DB 是发布前
   加载的旧版本，会被全量覆盖而丢失。这里按 slug 从仓库现有 site-db.json 继承这些
   字段，保证后台发布不会抹掉它们。只补缺失字段，绝不覆盖本次客户端提交的值。 */
const ENRICH_META_KEYS=['globalReleaseDate','lastVersionReleaseDate','latestVersion','latestArtworkUrl','updateCheckedAt'];
async function inheritEnrichmentMeta(appList, env) {
  if (!Array.isArray(appList) || !appList.length) return appList;
  let current = null;
  try { current = JSON.parse(await readRepoFile('site-db.json', env)); } catch (e) { return appList; }
  if (!current || !Array.isArray(current.apps)) return appList;
  const prev = new Map();
  for (const a of current.apps) {
    const slug = a && a.app && a.app.slug;
    if (!slug) continue;
    const meta = {};
    for (const k of ENRICH_META_KEYS) if (a[k] != null) meta[k] = a[k];
    if (Object.keys(meta).length) prev.set(slug, meta);
  }
  if (!prev.size) return appList;
  return appList.map(a => {
    const slug = a && a.app && a.app.slug;
    const meta = slug && prev.get(slug);
    if (!meta) return a;
    const out = { ...a };
    for (const k of ENRICH_META_KEYS) if (out[k] == null && meta[k] != null) out[k] = meta[k];
    return out;
  });
}
function absUrl(rel) {
  if (!rel) return '';
  if (/^https?:\/\//.test(rel)) return rel;
  return 'https://logoicon.cn/' + String(rel).replace(/^\.\//, '');
}
function buildIconsIndex(p) {
  p = normalizePayload(p);
  const labels = {};
  (p.styles || []).forEach(s => { if (s && s.slug) labels[s.slug] = s.zh || s.name || s.slug; });
  const icons = [];
  for (const a of p.apps || []) {
    const app = a.app || {}, slug = app.slug || '';
    const cats = (app.categories || []).map(c => c && (c.name || c.zh)).filter(Boolean);
    for (const ic of a.icons || []) {
      const pal = ic.palette || [], f = paletteFeatures(pal);
      const sl = (ic.styles || []).filter(x => typeof x === 'string');
      icons.push({
        id: ic.id || '', app: app.name || '', slug,
        url: 'https://logoicon.cn/apps/' + slug,
        thumb: absUrl(ic.url), hd: absUrl(ic.hdUrl),
        categories: cats, styles: sl, styleLabels: sl.map(x => labels[x] || x),
        palette: pal, monochrome: f.monochrome, neutral_ratio: f.neutral_ratio,
        dominant: f.dominant, designer: (ic.designer && ic.designer.name) || '',
        platform: ic.platform || '', date: ic.date || '', updatedDate: ic.updatedDate || '', updatedAt: ic.updatedAt || a.updatedAt || '',
        ...(String(app.summary || '').trim() ? { summary: String(app.summary).trim() } : {}),
      });
    }
  }
  return {
    site: 'logoicon.cn', version: p.publishId || '', generatedAt: p.generatedAt || '',
    appCount: (p.apps || []).length, iconCount: icons.length,
    palettePolicy: '3-5 colors per icon, grouped by colorFamily',
    styleAliases: STYLE_ALIASES,
    styles: (p.styles || []).map(s => ({ slug: s.slug, name: s.name, zh: s.zh })),
    icons
  };
}

function buildManifest(p) {
  p = normalizePayload(p);
  const m = {
    generatedAt: p.generatedAt,
    apps: p.apps,
    designers: p.designers,
    categories: p.categories,
  };
  if (p.styles) m.styles = p.styles;
  if (p.types) m.types = p.types;
  if (p.about) m.about = p.about;
  if (p.settings) m.settings = p.settings;
  if (Array.isArray(p.brandDesigns)) m.brandDesigns = p.brandDesigns;
  /* 关键：安全策略必须写进 manifest.json。访客端 loadSiteManifest() 会用清单
     覆盖内嵌快照，若此处漏掉，管理员发布的开关会在刷新后被 publicSecurity(undefined)
     重置为默认值 —— 这正是「后台改了不生效」的根因。 */
  m.security = publicSecurity(p.security);
  if (p.publishId) m.publishId = p.publishId;
  return m;
}

/* script#site-db 内的 JSON 必须转义这些字符，否则 </script>、控制字符会截断节点 */
function safeInlineJSON(obj) {
  return JSON.stringify(obj)
    .replace(/&/g, '\\u0026').replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
    .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
}

function buildDBSnapshot(p) {
  p = normalizePayload(p);
  return safeInlineJSON({
    generatedAt: p.generatedAt, apps: p.apps, designers: p.designers,
    categories: p.categories, styles: p.styles, types: p.types, about: p.about,
    settings: p.settings, security: p.security, brandDesigns: p.brandDesigns || [], version: 5,
    ...(p.publishId ? { publishId: p.publishId } : {}),
  });
}
function patchShellHTML(html, p) {
  if (!SNAP_RE.test(html)) return null;
  /* 纯外链策略：#site-db 保持仓库里的 null（不内嵌数据）。曾短暂内嵌 801 应用快照，
     使 HTML 从 340KB 涨到 1.18MB，慢网络下浏览器标签长时间转圈，已移除。
     发布只更新 site-db.json + 图标；访客由外链 site-db.json（no-store + 随机 cache-bust）
     拉取数据并写回 localStorage，已修复旧缓存卡住问题。brand-logo / 版本号 meta 仍随发布更新。 */
  let out = html;
  const logo = String((p.settings && p.settings.brandLogo) || '');
  if (logo && out.includes('name="brand-logo"')) {
    out = out.replace(/(<meta name="brand-logo" content=")[^"]*(")/,
      (all, open, close) => open + logo.replace(/"/g, '&quot;') + close);
  }
  if (!p.publishId || !out.includes('name="site-db-version"')) return out;
  out = out.replace(/(<meta name="site-db-version" content=")[^"]*(")/,
    (all, open, close) => open + p.publishId + close);
  /* preload 的 href 必须与 version meta 同步，否则浏览器预加载一份、fetch 又请求另一份，
     慢链路上等于下载两次。发布时把 ?v= 换成同款 publishId。 */
  if (out.includes('data-db-preload')) {
    out = out.replace(/(<link rel="preload" href="\/site-db\.json\?v=)[^"]*(" as="fetch")/,
      (all, open, close) => open + p.publishId + close);
  }
  return out;
}

/* 前台和后台是两份入口。发布时两边的版本号和 Logo 一起改，避免后台回退读到旧目录。 */
async function buildShellFiles(p, env) {
  const files = [];
  for (const path of ['index.html', 'admin.html']) {
    let html;
    try { html = await readRepoFile(path, env); }
    catch (e) {
      if (path === 'index.html') throw new Error('读取 index.html 失败');
      continue;
    }
    const patched = patchShellHTML(html, p);
    if (!patched) {
      if (path === 'index.html') throw new Error('index.html 里找不到 #site-db 快照节点');
      continue;
    }
    files.push({ path, base64: utf8ToB64(patched) });
  }
  return files;
}

/* 清单里仍被引用到的站内图片路径（icons / thumbs / related） */
function referencedImagePaths(m) {
  const set = new Set();
  const SITE_IMG = /^(\.\/)?(icons|thumbs|related|promo)\//;
  for (const a of (m && Array.isArray(m.apps) ? m.apps : [])) {
    for (const ic of (a.icons || [])) {
      for (const f of ['url', 'hdUrl']) {
        const v = ic[f];
        if (typeof v === 'string' && SITE_IMG.test(v)) set.add(v.replace(/^\.\//, ''));
      }
    }
    const du = a && a.defaultIconUrl;
    if (typeof du === 'string' && SITE_IMG.test(du)) set.add(du.replace(/^\.\//, ''));
    for (const ri of ((a.app && a.app.relatedImages) || [])) {
      const v = ri && ri.url;
      if (typeof v === 'string' && SITE_IMG.test(v)) set.add(v.replace(/^\.\//, ''));
    }
  }
  return set;
}

/* 批量删除应用后，找出新清单已不再引用、但仓库里还存在的图片文件。
   只做「旧引用 - 新引用」差集，因此不会误删仍被其它应用共用的图片。 */
async function orphanedImagePaths(p, env) {
  let old;
  try { old = JSON.parse(await readRepoFile('manifest.json', env)); }
  catch (e) { return []; }   /* 首次发布 / 旧清单读不到时不做猜测 */
  const before = referencedImagePaths(old), after = referencedImagePaths(p);
  return [...before].filter(x => !after.has(x)).slice(0, 500);
}

/* 用 Git Data API 一次性提交多个文件，避免产生多次无谓的 Pages 构建 */
async function atomicCommit(items, env, message) {
  const ref = await gh('/repos/' + REPO + '/git/ref/heads/' + BRANCH, env);
  const baseSha = ref.object.sha;
  const baseCommit = await gh('/repos/' + REPO + '/git/commits/' + baseSha, env);
  const entries = [];
  /* 有界并发创建 blob：5 路并发把 30 次串行往返压成约 6 波，
     同时避开 GitHub 二级限流（约 80 req/min）。按 items 顺序回填结果。 */
  const rewritten = new Array(items.length);
  const CONC = 5;
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(CONC, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      const it = items[i];
      /* sha:null 是 GitHub Git Trees API 的删除语义，用于回收已删应用的孤儿图片 */
      if (it.remove) { rewritten[i] = { path: it.path, mode: '100644', type: 'blob', sha: null }; continue; }
      const blob = await gh('/repos/' + REPO + '/git/blobs', env, {
        method: 'POST',
        body: JSON.stringify({ content: it.base64, encoding: 'base64' }),
      });
      rewritten[i] = { path: it.path, mode: '100644', type: 'blob', sha: blob.sha };
    }
  }));
  for (const e of rewritten) entries.push(e);
  const tree = await gh('/repos/' + REPO + '/git/trees', env, {
    method: 'POST',
    body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: entries }),
  });
  /* 全是已在仓库里的重复 blob 时，新树与父树完全相同（空提交）。
     不创建这种 commit、不移动分支，直接返回父 sha，
     避免分批发布堆积几十个「树没变化」的空提交。 */
  if (tree && tree.sha === baseCommit.tree.sha) return baseSha;
  const commit = await gh('/repos/' + REPO + '/git/commits', env, {
    method: 'POST',
    body: JSON.stringify({ message, tree: tree.sha, parents: [baseSha] }),
  });
  await gh('/repos/' + REPO + '/git/refs/heads/' + BRANCH, env, {
    method: 'PATCH', body: JSON.stringify({ sha: commit.sha }),
  });
  return commit.sha;
}

/* ---------------------------------------------------------------- 路由 */

/* 从 App Store 页面提取官方宣传图 CDN 地址（高分辨率，非 lookup 的空 screenshotUrls）。
   返回一组 {url, w, h}：按 URL 里的 WxH 命名判断分辨率，无法判断则探测一张。 */
/* ---------------------------------------------------------------- Google Play
 * 从 Play 详情页解析应用元数据（零依赖，原生 fetch + 正则）。
 * Google 没有公开目录 API，只能读公开页面里的 schema.org JSON-LD；
 * 另备 meta 正则兜底，任一路径失效不至于整体不可用。
 * 返回 { package, name, developer, icon, category, score, updated, url } 或 null。
 * -------------------------------------------------------------------------- */
function parseGplayPackage(raw) {
  const s = String(raw || '').trim();
  if (/^[a-z][a-z0-9_.]{3,120}$/i.test(s)) return s;             // 直接是包名
  let u;
  try { u = new URL(s); } catch (e) { return ''; }
  if (!/(^|\.)google\.com$/.test(u.hostname) && !/(^|\.)play\.google\.com$/.test(u.hostname)) return '';
  const id = u.searchParams.get('id');
  return id && /^[a-z][a-z0-9_.]{3,120}$/i.test(id) ? id : '';
}
function parseGplayHtml(html, pkg) {
  const out = { package: pkg, name: '', developer: '', icon: '', category: '', score: '', updated: '', screenshots: [] };
  /* 策略一：schema.org JSON-LD 里的 SoftwareApplication */
  const lds = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const block of lds) {
    const body = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '');
    let data;
    try { data = JSON.parse(body); } catch (e) { continue; }
    const nodes = Array.isArray(data) ? data : (data && data['@graph']) || [data];
    for (const n of nodes) {
      if (!n || !/SoftwareApplication|MobileApplication/i.test(String(n['@type'] || ''))) continue;
      out.name = String(n.name || '').trim();
      const author = n.author && (typeof n.author === 'object' ? n.author.name : n.author);
      out.developer = String(author || '').trim();
      out.icon = String(n.image || '').trim();
      out.category = String(n.applicationCategory || '').trim();
      if (n.aggregateRating && n.aggregateRating.ratingValue) out.score = String(n.aggregateRating.ratingValue);
    }
    if (out.name) break;
  }
  /* 策略二：meta 标签兜底 */
  if (!out.name) {
    const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
            || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i);
    if (og) out.name = og[1].replace(/\s*-\s*Apps on Google Play\s*$/i, '').trim();
  }
  if (!out.icon) {
    const im = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
            || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (im) out.icon = im[1];
  }
  if (!out.icon) {
    const pl = html.match(/https:\/\/play-lh\.googleusercontent\.com\/[^"'\s]+/);
    if (pl) out.icon = pl[0];
  }
  /* 更新日期：Play 页面里的 "Updated on" 附近日期 */
  const ud = html.match(/Updated on[\s\S]{0,120}?([A-Z][a-z]{2}\s+\d{1,2},\s+\d{4})/i);
  if (ud) {
    /* "Dec 15, 2026" → "2026-12-15"，与馆藏日期字段口径一致 */
    const ts = Date.parse(ud[1]);
    out.updated = isNaN(ts) ? ud[1] : new Date(ts).toISOString().slice(0, 10);
  }
  /* 分类：Play 内部 category 链接 */
  if (!out.category) {
    const cg = html.match(/store\/apps\/category\/([A-Z_]+)/);
    if (cg) out.category = cg[1];
  }
  return out.name ? out : null;
}
async function fetchGplayApp(raw) {
  const pkg = parseGplayPackage(raw);
  if (!pkg) return null;
  const url = 'https://play.google.com/store/apps/details?id=' + encodeURIComponent(pkg) + '&hl=en_US&gl=us';
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'Accept-Language': 'en-US,en;q=0.9' },
  });
  if (!res.ok) return null;
  const html = await res.text();
  const parsed = parseGplayHtml(html, pkg);
  if (parsed) parsed.url = 'https://play.google.com/store/apps/details?id=' + encodeURIComponent(pkg);
  return parsed;
}

async function fetchAppPromoUrls(storeUrl) {
  let u;
  try { u = new URL(String(storeUrl || '')); } catch (e) { return null; }
  if (!/^(www\.)?apps\.apple\.com$/.test(u.hostname)) return null;
  const idm = u.pathname.match(/\/id(\d+)/);
  if (!idm) return null;
  const cc = (u.pathname.split('/')[1] || 'us').toLowerCase();
  const country = /^[a-z]{2}$/.test(cc) ? cc : 'us';
  const pageUrl = `https://apps.apple.com/${country}/app/id${idm[1]}`;
  const res = await fetch(pageUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15' } });
  if (!res.ok) return null;
  const html = await res.text();
  const raw = html.match(/https:\/\/is\d+-ssl\.mzstatic\.com\/image\/thumb\/[^"' )\\]+\.(?:png|jpg|jpeg|webp)/g) || [];
  /* 关键：只取 PurpleSource 真实截图（排除 Placeholder / AppIcon / 广告素材），
     同一张图在页面里有十几个尺寸变体，必须按 base 路径去重，否则会拿到小图或重复图。
     Apple CDN 的尺寸后缀必须「宽x高」都给（如 1290x2796bb.webp），写 1290x0 会返回 400。 */
  const seen = new Set(); const out = [];
  for (const src of raw) {
    if (!/PurpleSource/i.test(src)) continue;
    if (/AppIcon|Placeholder|pr_source|profile/i.test(src)) continue;
    const base = src.replace(/\/\d+x\d+[^/]*$/, '');
    if (seen.has(base)) continue; seen.add(base);
    /* 请求 iPhone 竖屏高清版；CDN 不会上采样，超过原生分辨率自动回退 */
    out.push({ url: base + '/1290x2796bb.webp', w: 1290, h: 2796 });
    if (out.length >= 12) break;
  }
  return out;
}

async function handleGet(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  const action = url.searchParams.get('action') || 'session';

  if (!configured(env)) return json({ cms: false, reason: '未配置 ADMIN_PASSWORD / GITHUB_TOKEN' });

  if (action === 'session') {
    return json({ cms: true, configured: true, authed: await authed(request, env) });
  }
  /* 应用市场宣传图：服务端抓 App Store 官方页面提宣传图 CDN 地址（需登录）。
     只返回 URL 列表，图片由后台 canvas 下载压缩后再随发布写入，避免把外链存进馆藏。 */
  if (action === 'promofetch') {
    if (!(await authed(request, env))) return json({ error: '需要登录' }, 401);
    try {
      const urls = await fetchAppPromoUrls(url.searchParams.get('storeUrl') || '');
      if (!urls) return json({ error: '无法解析该 App Store 链接' }, 400);
      return json({ urls }, 200, { 'Cache-Control': 'private, max-age=600' });
    } catch (e) {
      return json({ error: '抓取失败：' + (e && e.message ? e.message : '未知错误') }, 502);
    }
  }
  /* Google Play 图标代理：play-lh.googleusercontent.com 不保证开放 CORS，
     服务端抓图直接回传二进制，前端走同源端点，绕过跨域限制。需登录。 */
  if (action === 'gplayicon') {
    if (!(await authed(request, env))) return json({ error: '需要登录' }, 401);
    const iu = url.searchParams.get('u') || '';
    let parsed;
    try { parsed = new URL(iu); } catch (e) { return json({ error: '图标地址无效' }, 400); }
    if (!/^https:\/\/play-lh\.googleusercontent\.com\//.test(parsed.href)) return json({ error: '图标地址不在白名单' }, 400);
    try {
      const r = await fetch(parsed.href, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!r.ok) return json({ error: '图标下载失败：HTTP ' + r.status }, 502);
      const b = await r.arrayBuffer();
      if (b.byteLength < 100) return json({ error: '图标为空' }, 502);
      return new Response(b, { status: 200, headers: {
        'Content-Type': r.headers.get('content-type') || 'image/png',
        'Cache-Control': 'private, max-age=86400', ...SECURITY_HEADERS,
      } });
    } catch (e) {
      return json({ error: '图标下载失败：' + (e && e.message ? e.message : '未知错误') }, 502);
    }
  }
  /* Google Play 查询：抓公开详情页解析 schema.org。需要登录，避免被当免费代理滥用。 */
  if (action === 'gplay') {
    if (!(await authed(request, env))) return json({ error: '需要登录' }, 401);
    try {
      const app = await fetchGplayApp(url.searchParams.get('pkg') || '');
      if (!app) return json({ error: '未找到该应用或无法解析（请确认包名正确）' }, 400);
      return json({ app }, 200, { 'Cache-Control': 'private, max-age=600' });
    } catch (e) {
      return json({ error: '抓取失败：' + (e && e.message ? e.message : '未知错误') }, 502);
    }
  }
  /* 清单和发布核对会读 GitHub。未登录直接 401，避免匿名流量打满额度。
     前台馆藏只读 site-db.json，不走这里。 */
  if (action === 'manifest' || action === 'verify') {
    if (!(await authed(request, env))) return json({ error: '需要登录' }, 401);
  }
  if (action === 'manifest') {
    const { manifest, cached } = await cachedManifest(env, url);
    return json(manifest, 200, { 'X-CMS-Cache': cached ? 'hit' : 'miss' });
  }
  /* 断连核对：直接读仓库清单（不走 15s 缓存），只回几十字节 */
  if (action === 'verify') {
    const want = safePubId(url.searchParams.get('pubId'));
    if (!want) return json({ published: false, reason: '缺少 pubId' });
    try {
      const m = JSON.parse(await readRepoFile('manifest.json', env));
      return json({ published: m.publishId === want, generatedAt: m.generatedAt || '',
        apps: Array.isArray(m.apps) ? m.apps.length : 0 });
    } catch (e) { return json({ published: false, reason: '线上清单暂不可读' }); }
  }
  return json({ error: '未知操作' }, 400);
}

async function handlePost(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  if (!configured(env)) return json({ error: '在线 CMS 尚未配置' }, 503);
  if (!sameOrigin(request, url)) return json({ error: '请求来源不合法（403）：请始终用 https://logoicon.cn/admin 打开后台，不要混用 www、pages.dev 或镜像域名' }, 403);

  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) return json({ error: '请求体过大' }, 413);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: '请求体过大' }, 413);
  let body;
  try { body = JSON.parse(text); } catch (e) { return json({ error: 'JSON 解析失败' }, 400); }

  if (body.action === 'login') {
    const pass = String(body.password || '');
    // 固定小延迟，降低在线爆破速度
    await new Promise(r => setTimeout(r, 350));
    if (pass !== env.ADMIN_PASSWORD) return json({ error: '密码不正确' }, 401);
    return json({ ok: true, authed: true }, 200, { 'Set-Cookie': await issueCookie(env) });
  }
  if (body.action === 'logout') return logout();

  if (!await authed(request, env)) return json({ error: '登录已失效（401）：请重新打开 https://logoicon.cn/admin 并输入管理员密码。草稿仍在本机，不会丢失。' }, 401);

  if (body.action === 'save') {
    const saveT0 = Date.now();   /* 第 45 轮：把服务端耗时回传，便于区分链路慢 / GitHub 慢 */
    let p = publicPayload(body.db || {});
    const pubId = safePubId(body.pubId);
    p.publishId = pubId;
    /* 新版前端每批只带「还没上传」的 dataURL，offset 表示已累计上传数量。
       老版前端不带 incremental，仍按原来的 offset 切片逻辑工作，完全兼容。 */
    const incremental = body.incremental === true;
    /* 防止另一台设备 / 过期草稿把整馆数据整包覆盖：
       一次发布若把应用数砍掉一半以上且减少 >= 20 个，直接拒绝。
       正常的分批删除不受影响；确需整批清理可分批进行。 */
    let oldM = null, oldCount = 0;
    try {
      oldM = JSON.parse(await readRepoFile('manifest.json', env));
      oldCount = Array.isArray(oldM.apps) ? oldM.apps.length : 0;
    } catch (e) { /* 读不到旧清单时不做猜测，放行 */ }
    const newCount = Array.isArray(p.apps) ? p.apps.length : 0;
    /* 断连后重试：线上清单已是本次发布的结果，直接返回成功。
       必须放在「旧草稿覆盖」护栏之前，否则重试会被误判并拒绝。 */
    if (pubId && oldM && oldM.publishId === pubId) {
      return json({ ok: true, already: true, sha: '', generatedAt: oldM.generatedAt,
        skippedBuild: true, total: 0, chunks: 0, refs: [], mapped: [],
        serverMs: Date.now() - saveT0 });
    }
    if (oldCount >= 20 && newCount < oldCount * 0.5 && oldCount - newCount >= 20) {
      return json({
        error: '已拦截一次疑似旧草稿覆盖（409）：线上现有 ' + oldCount + ' 个应用，'
             + '本机草稿只有 ' + newCount + ' 个。这是本机草稿过旧，不是网络问题，'
             + '反复点发布只会一直失败。请先把云端最新馆藏同步回本机再发布；'
             + '若确实要批量删除，请分批操作。草稿已保留，没有丢失。'
      }, 409);
    }
    /* 第 65 轮 C：以线上清单为基线做增量合并，草稿只带新增与修改，
       线上较新的变体原样保留，避免旧草稿整包覆盖。 */
    const merge = mergeIncremental(p, oldM, {
      apps: body.deletedApps, designers: body.deletedDesigners,
      categories: body.deletedCategories, styles: body.deletedStyles, types: body.deletedTypes,
    }, body.draftSince || '');
    p = merge.p;
    /* 先用 Git blob SHA 去掉「内容已在仓库里」的旧 base64，再做图片提取。
       这一步对旧草稿尤其重要：时间戳不可靠，字节相同才是硬证据。 */
    const deduped = await dedupeExistingImages(p, env);
    /* extractImages 同时把 p 里的 dataURL 改写成站内相对路径 */
    const { files: images, mapped, dupes } = extractImages(p);
    const remaining = images.length;
    const offset = Math.max(0, Number(body.offset) || 0);
    /* 进度条用的总数：增量模式下要加上前面批次已上传的数量 */
    const totalForUI = incremental ? Math.max(remaining + offset, Number(body.total) || 0) : remaining;

    /* 图片超出批次预算，或最后一批会与生成文件叠加触碰 50 子请求上限时，
       先单独以 [CI Skip] 批次写图片；前端带着 next 继续发下一批。 */
    const needChunk = (remaining > BATCH_SIZE || remaining > FINAL_IMAGE_CAP) && (incremental || offset < remaining);
    if (needChunk) {
      const slice = incremental ? images.slice(0, BATCH_SIZE) : images.slice(offset, offset + BATCH_SIZE);
      const next = incremental ? offset + slice.length : Math.min(offset + BATCH_SIZE, remaining);
      const sha = await atomicCommit(slice, env,
        '[CI Skip] 站内编辑：上传图片 ' + next + '/' + totalForUI);
      const paths = new Set(slice.map(f => f.path));
      return json({ ok: true, chunk: true, total: totalForUI, written: slice.length, next,
        sha, skippedBuild: true, generatedAt: p.generatedAt,
        refs: slice.map(f => f.ref).filter(Boolean),
        mapped: mapped.filter(r => paths.has(r.path)), dupes,
        serverMs: Date.now() - saveT0 });
    }

    /* 最后一批（或图片不多时的一次性提交）：写清单、页面，并回收孤儿图片。
       旧清单已在护栏阶段读过，这里直接复用，省一次 GitHub 请求。 */
    let orphans = [];
    if (oldM) {
      try {
        const after = referencedImagePaths(p);
        orphans = [...referencedImagePaths(oldM)].filter(x => !after.has(x)).slice(0, 500);
      } catch (e) { /* 差集失败时不做删除，避免误删 */ }
    }
    const removals = orphans.map(path => ({ path, remove: true }));
    /* 图片未超过一批时，图片文件必须在本批一起写入（否则清单里已是相对路径、
       仓库里却没有对应文件，图标会 404）；超过一批时图片由前面的批次写完，
       这里只负责清单、页面与孤儿删除。 */
    const homeIcon = appleTouchIconItem(body.homeIconPng);
    const norm = normalizePayload(p);
    /* 发布前从仓库现有 site-db.json 继承 iTunes 采集字段，避免旧客户端数据覆盖丢失 */
    norm.apps = await inheritEnrichmentMeta(norm.apps, env);
    const iconsIndex = buildIconsIndex(norm);
    const published = [
      { path: 'manifest.json', base64: utf8ToB64(JSON.stringify(buildManifest(norm))) },
      { path: 'site-db.json', base64: utf8ToB64(buildDBSnapshot(norm)) },
      ...(await buildShellFiles(norm, env)),
      { path: 'icons.json', base64: utf8ToB64(JSON.stringify(iconsIndex)) },
      { path: 'llms.txt', base64: utf8ToB64(buildLlmsTxt(norm, iconsIndex)) },
      { path: 'route-index.json', base64: utf8ToB64(JSON.stringify(buildRouteIndex(norm))) },
    ];
    for (const [path, text] of Object.entries(buildSitemapFiles(norm))) {
      published.push({ path, base64: utf8ToB64(text) });
    }
    const items = (needChunk ? [] : images).concat(removals)
      .concat(homeIcon ? [homeIcon] : []).concat(published);
    /* 第 57 轮 R02：纯文字保存不再加 [CI Skip]。
       Cloudflare Pages 会 omit that deployment，导致线上 HTML 落后仓库一次编辑；
       用户已确认接受因此增加的构建次数。中间图片批次仍用 [CI Skip]。 */
    const skippedBuild = false;
    const message = '站内编辑：' + p.apps.length + ' 个应用 · ' + new Date().toISOString();
    const sha = await atomicCommit(items, env, message);
    const c = cacheObj();
    if (c) { try { await c.delete(cacheKey(url)); } catch (e) { /* ignore */ }
      try { await c.delete(TREE_CACHE_KEY); } catch (e) { /* ignore */ } }
    return json({ ok: true, sha, files: items.length, generatedAt: p.generatedAt,
      skippedBuild, total: totalForUI, deduped, protectedIcons: merge.kept || 0,
      deletedSlugs: merge.deletedSlugs || [], deleted: merge.deleted || {},
      refs: images.map(f => f.ref).filter(Boolean), mapped, dupes,
      chunks: needChunk ? Math.ceil(remaining / BATCH_SIZE) : 0,
      serverMs: Date.now() - saveT0 });
  }
  return json({ error: '未知操作' }, 400);
}

/* 把 GitHub / 网络的英文异常翻成管理员能直接照做的中文结论 */
function friendlyError(e) {
  const s = String((e && e.message) || e);
  if (/GitHub 401/.test(s)) return 'GitHub 令牌无效或已过期（401）：请在 Cloudflare → 项目设置 → 环境变量更新 GITHUB_TOKEN（Fine-grained PAT，Contents: Read & Write），保存后重新部署一次。';
  if (/GitHub 403|GitHub 429/.test(s)) return 'GitHub API 限流或权限不足（403/429）：请等 1 分钟再点「重试发布」，并检查 GITHUB_TOKEN 是否过期。';
  if (/GitHub 404/.test(s)) return 'GitHub 仓库或文件读取失败（404）：请确认令牌已授权 xxxlira/logo-icon，且 main 分支存在。';
  if (/GitHub 409|GitHub 422/.test(s)) return 'GitHub 提交冲突（409/422）：可能有另一个发布正在写入，请等 10 秒后点「重试发布」，系统会自动核对，不会重复提交。';
  if (/GitHub 5\d\d/.test(s)) return 'GitHub 服务暂时不可用（5xx）：请稍后点「重试发布」。';
  if (/too many subrequests/i.test(s)) return 'Cloudflare Worker 单次调用子请求超限：已把每批图片降到 16 张、最终提交最多带 10 张图；请点「重试发布」，系统会自动核对线上状态，草稿不会丢失。';
  if (/fetch failed|failed to fetch|networkerror|network error|load failed|ENOTFOUND|EAI_AGAIN/i.test(s)) return '连接 GitHub 失败（跨境链路抖动）：请直接点「重试发布」，系统会自动核对线上是否其实已写入成功。草稿仍保留在本机。';
  if (/abort|timed out|timeout|连接超时/i.test(s)) return '连接 GitHub 超时：跨境链路抖动，请直接点「重试发布」，系统会自动核对线上是否其实已写入成功。';
  return s;
}

export async function onRequest(ctx) {
  try {
    const m = ctx.request.method;
    if (m === 'GET') return await handleGet(ctx);
    if (m === 'POST') return await handlePost(ctx);
    if (m === 'DELETE') return logout();
    return json({ error: '不支持的请求方法' }, 405);
  } catch (e) {
    return json({ error: friendlyError(e) }, 500);
  }
}
