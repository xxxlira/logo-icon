/* 生成型页面：工具页与内容榜单页。

   设计约束：
   - 纯函数，不依赖 Workers API，供 Functions 与本地测试共用。
   - 输出自包含 HTML（CSS/JS 内联、无外部 CDN），完全离线可用。
   - 数据全部来自 site-db.json（现有 793 个精标 App），不引入低质量批量数据。
   - 每页自己的 head（title/description/canonical/JSON-LD），不走 SPA 壳的 SEO 注入。 */

import { ORIGIN } from './publish-meta.js';

const SITE = 'logo icon';

export function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function jsonScript(id, data) {
  return '<script id="' + id + '" type="application/json">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>';
}

/* 与主站一致的设计变量、字体、导航与深色主题。
   这些样式直接取自 index.html，确保生成页看起来就是本站的一部分。 */
const SITE_CSS = `
@font-face{font-family:"Open Runde";src:url("/fonts/open-runde-e71a453036.woff2") format("woff2");font-weight:600 700;font-display:swap}
:root{--bg:#fff;--fg:#333332;--muted:#b4b4b2;--secondary:#f5f5f4;--border:#ececeb;--accent:#2f6df6;--radius:.875rem;--font:"Open Runde",ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font-family:var(--font);font-size:14px;-webkit-font-smoothing:antialiased;line-height:1.5}
a{color:inherit;text-decoration:none}.nav-link,.btn,.pill{display:inline-flex;align-items:center;justify-content:center;gap:6px}
header.nav{position:sticky;top:0;z-index:50;background:#fff;border-bottom:1px solid var(--border)}
.nav-inner{height:64px;padding:0 16px;display:flex;align-items:center;gap:8px}
.brand img{height:40px;width:auto;display:block}.brand{display:flex;align-items:center}
.nav-menu{display:flex;align-items:center;gap:8px}.nav-right{margin-left:auto;display:flex;align-items:center;gap:8px}
.nav-link{height:40px;padding:0 16px;border:1px solid #e6e6e6;border-radius:999px;background:rgba(0,0,0,.05);color:#8a8a8a;font-size:14px;font-weight:500;white-space:nowrap;transition:background .15s,color .15s}
.nav-link:hover{background:rgba(0,0,0,.08);color:#262626}.nav-link.active{border-color:#262626;background:#262626;color:#fff;font-weight:600}
.more-wrap{position:relative;display:inline-flex;align-items:center}
.more-menu{position:absolute;right:0;top:calc(100% + 10px);min-width:172px;background:var(--bg);border:1px solid var(--border);border-radius:12px;box-shadow:0 14px 40px rgba(0,0,0,.14);padding:6px;z-index:90}
.more-menu[hidden]{display:none}
.more-item{display:flex;align-items:center;width:100%;padding:9px 11px;border-radius:8px;font-size:13px;color:var(--fg);white-space:nowrap}
.more-item:hover{background:var(--secondary)}.more-item.on{color:var(--accent);font-weight:600}
html[data-theme="dark"] .more-menu{box-shadow:0 14px 40px rgba(0,0,0,.5)}
.btn{border:1px solid var(--border);background:#fff;border-radius:9px;padding:8px 14px;font-weight:600;font-size:13px;cursor:pointer;color:var(--fg);transition:transform .15s,background .2s,border-color .2s}
.btn:hover{background:var(--secondary);transform:translateY(-1px)}.btn.primary{background:var(--fg);color:#fff;border-color:var(--fg)}.btn.primary:hover{background:#000}
.btn.sm{padding:5px 10px;font-size:12px;border-radius:8px}
.card{border:1px solid var(--border);border-radius:14px;background:#fff;padding:16px}
.muted{color:var(--muted)}.small{font-size:12px}.divider{height:1px;background:var(--border);margin:16px 0}
.input{width:100%;border:1px solid var(--border);border-radius:9px;padding:9px 11px;background:#fff;outline:none}
html[data-theme="dark"]{--bg:#121211;--fg:#f4f4f2;--muted:#8a8a84;--secondary:#1c1c1a;--border:#2a2a27}
html[data-theme="dark"] body{background:#121211;color:#f4f4f2}
html[data-theme="dark"] header.nav{background:#121211;border-bottom-color:#2a2a27}
html[data-theme="dark"] .nav-link{border-color:#3a3a37;background:rgba(255,255,255,.06);color:#bdbdb6}
html[data-theme="dark"] .nav-link:hover{background:rgba(255,255,255,.12);color:#f4f4f2}
html[data-theme="dark"] .nav-link.active{border-color:#f4f4f2;background:#f4f4f2;color:#1a1a19}
html[data-theme="dark"] .card{background:#1c1c1a;border-color:#2a2a27}
html[data-theme="dark"] .btn{background:#1c1c1a;border-color:#3a3a37;color:#f4f4f2}
html[data-theme="dark"] .input{background:#1c1c1a;border-color:#3a3a37;color:#f4f4f2}
@media(max-width:640px){.nav-menu{gap:6px}.nav-link{padding:0 12px;font-size:13px}}
`;

/* 与本站一致的顶部导航；active 指明当前页。 */
function siteHeader(db, active) {
  const brand = (db && db.settings && db.settings.brandLogo) || '';
  const logo = brand
    ? '<img src="' + esc(brand) + '" alt="logo icon">'
    : '<span style="font-weight:800;letter-spacing:-.4px">logo <span style="color:var(--accent)">icon</span></span>';
  const link = (href, label, key) => '<a class="nav-link ' + (active === key ? 'active' : '') + '" href="' + href + '">' + label + '</a>';
  const activeMore = (active === 'tool' || active === 'best') ? ' active' : '';
  return '<header class="nav"><div class="nav-inner">' +
    '<a class="brand" href="/" aria-label="logo icon 首页">' + logo + '</a>' +
    '<nav class="nav-menu">' +
      link('/', 'APP', 'app') +
      link('/web', 'Web', 'web') +
    '</nav>' +
    '<div class="nav-right">' +
      '<div class="more-wrap">' +
        '<button class="nav-link more-btn' + activeMore + '" id="more-btn" aria-haspopup="menu" aria-expanded="false">更多</button>' +
        '<div class="more-menu" id="more-menu" role="menu" hidden>' +
          '<a class="more-item" href="/#/app/updated">更新记录</a>' +
          '<a class="more-item" href="/#/about">关于</a>' +
          '<a class="more-item' + (active === 'tool' ? ' on' : '') + '" href="/tools/icon-palette-extractor">配色工具</a>' +
          '<a class="more-item' + (active === 'best' ? ' on' : '') + '" href="/best/productivity-app-icons">图标榜单</a>' +
        '</div>' +
      '</div>' +
      link('/#/wall', '图标墙', 'wall') +
    '</div>' +
    '</div></header>';
}

/* 生成页的「更多」下拉交互 */
const MORE_SCRIPT = '<script>(function(){var b=document.getElementById("more-btn"),m=document.getElementById("more-menu");if(!b||!m)return;b.addEventListener("click",function(e){e.stopPropagation();m.hidden=!m.hidden;b.setAttribute("aria-expanded",m.hidden?"false":"true")});document.addEventListener("click",function(e){if(!m.hidden&&!(e.target.closest&&e.target.closest(".more-wrap"))){m.hidden=true;b.setAttribute("aria-expanded","false")}})})();</script>';

/* 主题初始化脚本：只认访客手动选择，与主站一致 */
const THEME_SCRIPT = '<script>try{if(localStorage.getItem("logoicon-theme")==="dark")document.documentElement.setAttribute("data-theme","dark")}catch(e){}</script>';

function page(title, description, canonical, body, extraHead, script, db, active) {
  return '<!doctype html>\n<html lang="zh-CN">\n<head>\n' +
    '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n' +
    '<title>' + esc(title) + '</title>\n' +
    '<meta name="description" content="' + esc(description) + '">\n' +
    '<link rel="canonical" href="' + esc(canonical) + '">\n' +
    '<meta property="og:type" content="website">\n' +
    '<meta property="og:site_name" content="' + SITE + '">\n' +
    '<meta property="og:title" content="' + esc(title) + '">\n' +
    '<meta property="og:description" content="' + esc(description) + '">\n' +
    '<meta property="og:url" content="' + esc(canonical) + '">\n' +
    '<meta name="twitter:card" content="summary">\n' +
    '<style>' + SITE_CSS + '</style>\n' +
    THEME_SCRIPT + '\n' +
    (extraHead || '') + '\n</head>\n<body>\n' + siteHeader(db, active) + '\n' + body + '\n' + (script || '') + MORE_SCRIPT + '\n</body>\n</html>\n';
}

function compactApps(db) {
  return (db && db.apps || []).map(a => {
    const ic = (a && a.icons && a.icons[0]) || {};
    const thumb = String(ic.url || (a && a.defaultIconUrl) || '');
    return {
      n: (a && a.app && a.app.name) || '',
      s: (a && a.app && a.app.slug) || '',
      p: (ic.palette || []).slice(0, 5),
      t: thumb.replace(/^https?:\/\/logoicon\.cn\/?/, ''),
    };
  }).filter(x => x.n && x.s && x.t && !(x.t.startsWith('data:')));
}

function ld(graph) {
  return '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c') + '</script>';
}

/* ------------------------------------------------------------------ *
 * 工具页：App 图标配色提取器
 * 真正可用：从站内 793 枚图标里选一枚，用 Canvas 提取真实主色，
 * 复制 HEX、生成 CSS 变量、按色相近找相似图标、导出调色板 SVG。
 * ------------------------------------------------------------------ */
const TOOL_CSS = `
.wrap{max-width:1040px;margin:0 auto;padding:32px 20px 90px}
h1{font-size:29px;margin:0 0 8px;letter-spacing:-.5px}h2{font-size:16px;margin:0 0 12px}
.lead{color:var(--muted);margin:0 0 22px;max-width:760px}
.card{margin-bottom:16px}
.search{margin-top:4px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(74px,1fr));gap:10px;max-height:330px;overflow:auto;margin-top:14px}
.tile{border:1px solid var(--border);border-radius:10px;padding:7px;cursor:pointer;text-align:center;transition:.15s;background:var(--bg)}
.tile:hover,.tile.on{border-color:var(--fg);box-shadow:0 3px 12px rgba(0,0,0,.1)}
.tile img{width:100%;aspect-ratio:1;object-fit:contain;border-radius:7px;background:var(--secondary);display:block}
.tile b{display:block;font-size:10px;font-weight:500;color:var(--muted);margin-top:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.picker{display:flex;gap:22px;flex-wrap:wrap;align-items:flex-start}
.preview{width:200px;flex:0 0 200px}.preview img{width:200px;height:200px;object-fit:contain;border-radius:16px;border:1px solid var(--border);background:var(--secondary)}
.preview .nm{font-weight:700;margin-top:10px;font-size:15px}.preview .sm{color:var(--muted);font-size:12px}
.swatches{flex:1;min-width:280px}
.sw{width:66px;cursor:pointer;border:1px solid var(--border);border-radius:10px;overflow:hidden;text-align:center}
.sw i{display:block;height:52px}.sw span{display:block;font-size:10px;padding:5px 2px;color:var(--muted)}
textarea{width:100%;min-height:96px;border:1px solid var(--border);border-radius:9px;padding:12px;font-family:ui-monospace,Menlo,monospace;font-size:12px;background:var(--bg);color:var(--fg);resize:vertical}
.similar{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}
.similar a{display:block;width:62px;border:1px solid var(--border);border-radius:9px;padding:5px;text-align:center}
.similar img{width:100%;aspect-ratio:1;object-fit:contain;border-radius:6px;background:var(--secondary)}
.similar span{display:block;font-size:9px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:4px}
.toast{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);background:var(--fg);color:var(--bg);padding:10px 18px;border-radius:99px;font-size:13px;opacity:0;transition:.2s;pointer-events:none;z-index:9}
.toast.show{opacity:1}
footer{color:var(--muted);font-size:12px;text-align:center;padding-top:18px;border-top:1px solid var(--border)}
@media(max-width:640px){.preview{width:100%;flex:1 1 100%}.preview img{width:100%;height:auto}}
`;

const TOOL_JS = `
(function(){
  var DATA=JSON.parse(document.getElementById('tool-data').textContent);
  var q=document.getElementById('q'),grid=document.getElementById('grid'),N=60;
  var cur=null,curPalette=[];
  function tileHTML(x,i){
    return '<div class="tile'+(cur&&cur.s===x.s?' on':'')+'" data-i="'+i+'"><img loading="lazy" src="/'+escAttr(x.t)+'" alt="'+escAttr(x.n)+' icon"><b>'+escText(x.n)+'</b></div>';
  }
  function escAttr(s){return String(s).replace(/"/g,'&quot;').replace(/</g,'&lt;')}
  function escText(s){var d=document.createElement('div');d.textContent=s;return d.innerHTML}
  function render(){
    var term=(q.value||'').toLowerCase().trim();
    var list=DATA.map(function(x,i){return {x:x,i:i}}).filter(function(o){return !term||o.x.n.toLowerCase().indexOf(term)>=0||o.x.s.indexOf(term)>=0});
    grid.innerHTML=list.slice(0,N).map(function(o){return tileHTML(o.x,o.i)}).join('')||'<p class="small">没有匹配的图标</p>';
  }
  q.addEventListener('input',render);
  grid.addEventListener('click',function(e){
    var t=e.target.closest('.tile');if(!t)return;
    pick(DATA[+t.dataset.i]);
  });
  function hex(r,g,b){return '#'+[r,g,b].map(function(v){return ('0'+Math.max(0,Math.min(255,v|0)).toString(16)).slice(-2)}).join('')}
  function extract(img){
    try{
      var c=document.createElement('canvas');c.width=c.height=64;
      var cx=c.getContext('2d',{willReadFrequently:true});cx.drawImage(img,0,0,64,64);
      var d=cx.getImageData(0,0,64,64).data,buckets={};
      for(var i=0;i<d.length;i+=16){
        var r=d[i],g=d[i+1],b=d[i+2],a=d[i+3];
        if(a<200)continue;
        var mx=Math.max(r,g,b),mn=Math.min(r,g,b);
        if(mx>248&&mn>248)continue;
        var key=(r>>4)+','+(g>>4)+','+(b>>4);
        if(!buckets[key])buckets[key]={n:0,r:0,g:0,b:0};
        var o=buckets[key];o.n++;o.r+=r;o.g+=g;o.b+=b;
      }
      var arr=Object.keys(buckets).map(function(k){var o=buckets[k];return {n:o.n,c:hex(o.r/o.n,o.g/o.n,o.b/o.n)}});
      arr.sort(function(a,b){return b.n-a.n});
      var out=[];
      for(var j=0;j<arr.length&&out.length<5;j++){
        var ok=true;
        for(var k2=0;k2<out.length;k2++){if(colorDist(arr[j].c,out[k2])<48){ok=false;break}}
        if(ok)out.push(arr[j].c);
      }
      return out.length?out:null;
    }catch(e){return null}
  }
  function colorDist(a,b){
    function rgb(h){return [parseInt(h.slice(1,3),16),parseInt(h.slice(3,5),16),parseInt(h.slice(5,7),16)]}
    var A=rgb(a),B=rgb(b),s=0;for(var i=0;i<3;i++)s+=(A[i]-B[i])*(A[i]-B[i]);return Math.sqrt(s);
  }
  function pick(x){
    cur=x;
    var img=new Image();
    img.onload=function(){
      var real=extract(img);
      curPalette=real&&real.length?real:(x.p||[]);
      document.getElementById('preview').innerHTML='<img src="/'+escAttr(x.t)+'" alt="'+escAttr(x.n)+' icon"><div class="nm">'+escText(x.n)+'</div><div class="sm">'+(real?'Canvas 实时提取':'馆藏标注色板')+' · 共 '+curPalette.length+' 色</div>';
      drawPalette();
      drawSimilar();
    };
    img.onerror=function(){curPalette=x.p||[];drawPalette();drawSimilar()};
    img.src='/'+x.t;
    render();
  }
  function drawPalette(){
    document.getElementById('swatches').innerHTML=curPalette.map(function(c){
      return '<div class="sw"><i style="background:'+escAttr(c)+'"></i><span>'+escText(String(c).toUpperCase())+'</span></div>';
    }).join('');
    var css='/* '+cur.n+' · icon palette */\\n:root {\\n'+curPalette.map(function(c,i){return '  --icon-color-'+(i+1)+': '+c+';'}).join('\\n')+'\\n}';
    document.getElementById('cssout').value=css;
  }
  function drawSimilar(){
    var list=DATA.map(function(x){var s=0;var p=x.p||[];for(var i=0;i<Math.min(3,p.length)&&i<curPalette.length;i++)s+=colorDist(p[i],curPalette[i]);return {x:x,s:s}}).filter(function(o){return o.x.s!==cur.s}).sort(function(a,b){return a.s-b.s}).slice(0,8);
    document.getElementById('similar').innerHTML=list.map(function(o){return '<a href="/apps/'+escAttr(o.x.s)+'" title="'+escAttr(o.x.n)+'"><img loading="lazy" src="/'+escAttr(o.x.t)+'" alt="'+escAttr(o.x.n)+'"><span>'+escText(o.x.n)+'</span></a>'}).join('');
  }
  function toast(msg){var t=document.getElementById('toast');t.textContent=msg;t.className='toast show';setTimeout(function(){t.className='toast'},1600)}
  document.getElementById('copyall').addEventListener('click',function(){
    if(!curPalette.length){toast('先选一枚图标');return}
    navigator.clipboard.writeText(curPalette.join(', ')).then(function(){toast('已复制全部 HEX')},function(){toast('复制失败')});
  });
  document.getElementById('copycss').addEventListener('click',function(){
    navigator.clipboard.writeText(document.getElementById('cssout').value).then(function(){toast('已复制 CSS 变量')},function(){toast('复制失败')});
  });
  document.getElementById('download').addEventListener('click',function(){
    if(!curPalette.length){toast('先选一枚图标');return}
    var w=600,h=140,sv='<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'">';
    curPalette.forEach(function(c,i){var x=i*(w/curPalette.length);sv+='<rect x="'+x+'" y="0" width="'+(w/curPalette.length)+'" height="'+(h-40)+'" fill="'+c+'"/><text x="'+(x+10)+'" y="'+(h-14)+'" font-size="14" font-family="monospace" fill="#333">'+c.toUpperCase()+'</text>'});
    sv+='</svg>';
    var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([sv],{type:'image/svg+xml'}));a.download=(cur?cur.s:'palette')+'-palette.svg';a.click();URL.revokeObjectURL(a.href);toast('已导出调色板 SVG');
  });
  document.getElementById('swatches').addEventListener('click',function(e){
    var sw=e.target.closest('.sw');if(!sw)return;
    var c=sw.querySelector('span').textContent.trim();
    navigator.clipboard.writeText(c).then(function(){toast('已复制 '+c)},function(){});
  });
  render();
})();
`;

export function toolPage(db) {
  const apps = compactApps(db);
  const title = 'App Icon Color Palette Extractor — Extract HEX Colors from 793 App Icons | ' + SITE;
  const description = 'Free online app icon color palette extractor. Pick from 793 real app icons, extract dominant HEX colors with Canvas, copy color codes, generate CSS variables and find similar icons.';
  const canonical = ORIGIN + '/tools/icon-palette-extractor';
  const body = `
<div class="wrap">
  <h1>App Icon Color Palette Extractor</h1>
  <p class="lead">从 ${apps.length} 枚真实 App 图标里挑选一枚，用浏览器本地 Canvas 提取主色——无需上传、不联网、不依赖任何外部服务。可复制 HEX、生成 CSS 变量、按配色找相似图标，并导出调色板 SVG。</p>

  <div class="card">
    <h2>1 · 选择一枚图标</h2>
    <input id="q" class="search" placeholder="搜索应用名，如 FlipaClip、Mastodon、Canva…" autocomplete="off">
    <div id="grid" class="grid"></div>
  </div>

  <div class="card">
    <h2>2 · 提取配色</h2>
    <div class="picker">
      <div class="preview" id="preview"><img src="${esc(apps[0] && apps[0].t ? '/' + apps[0].t : '')}" alt="选择一枚图标开始"><div class="nm">尚未选择</div><div class="sm">点击上方任意图标</div></div>
      <div class="swatches" id="swatches"><p class="small">点击色块可复制 HEX。Canvas 会实时从图片像素提取主色，馆藏标注色板作为兜底。</p></div>
    </div>
    <div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn sm" id="copyall">复制全部 HEX</button>
      <button class="btn sm" id="copycss">复制 CSS 变量</button>
      <button class="btn sm" id="download">导出调色板 SVG</button>
    </div>
    <div style="margin-top:14px"><label class="small">CSS 变量</label><textarea id="cssout" readonly></textarea></div>
  </div>

  <div class="card">
    <h2>3 · 配色相近的图标</h2>
    <p class="small">按主色距离从馆藏中匹配，点击可查看图标详情。</p>
    <div id="similar" class="similar"></div>
  </div>

  <footer>数据来自 logo icon 馆藏（${apps.length} 枚 App 图标）· 全部计算在本地浏览器完成 · © ${SITE}</footer>
</div>
<div class="toast" id="toast"></div>
`;
  const ldJson = ld([{
    '@type': 'WebApplication', '@id': canonical + '#tool', name: 'App Icon Color Palette Extractor',
    url: canonical, applicationCategory: 'DesignApplication', operatingSystem: 'Any',
    description, offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  }]);
  const script = jsonScript('tool-data', apps) + '<style>' + TOOL_CSS + '</style><script>' + TOOL_JS + '</script>';
  return page(title, description, canonical, body, ldJson, script, db, 'tool');
}

/* ------------------------------------------------------------------ *
 * 内容榜单页：/best/{category}-app-icons
 * 用真实馆藏数据生成，含可见正文与 ItemList 结构化数据。
 * ------------------------------------------------------------------ */
function categoryFromPath(pathname) {
  const m = /^\/best\/([a-z0-9-]+)-app-icons\/?$/i.exec(pathname || '');
  return m ? m[1].toLowerCase() : null;
}

export function bestPage(db, pathname) {
  const slug = categoryFromPath(pathname);
  if (!slug) return null;
  const cat = (db && db.categories || []).find(c => c && String(c.slug).toLowerCase() === slug);
  if (!cat) return null;
  const name = cat.name || cat.zh || cat.slug;
  const entries = (db && db.apps || []).filter(a => a && a.app && (a.app.categories || []).some(c => String(c.slug).toLowerCase() === slug));
  if (!entries.length) return null;

  // 榜单数据：每个图标的 slug / 名称 / 图片 / 色板，交给前端按票数排序渲染
  const items = entries.map(e => {
    const a = e.app || {}, ic = (e.icons || [])[0] || {};
    const thumb = String(ic.url || e.defaultIconUrl || '').replace(/^https?:\/\/logoicon\.cn\/?/, '');
    return { s: a.slug, n: a.name, t: thumb, p: (ic.palette || []).slice(0, 4) };
  }).filter(x => x.s && x.t && !x.t.startsWith('data:'));

  const title = 'Best ' + name + ' App Icons — Voted by Designers | ' + SITE;
  const description = 'The most-loved ' + name + ' app icons, ranked by the community. Browse real designs, see vote counts and give your favorite icons a heart.';
  const canonical = ORIGIN + '/best/' + slug + '-app-icons';

  const css = `
.best-wrap{max-width:1120px;margin:0 auto;padding:32px 20px 80px}
.best-wrap h1{font-size:29px;margin:0 0 8px;letter-spacing:-.5px}
.best-wrap h2{font-size:18px;margin:26px 0 6px}
.lead{color:var(--muted);margin:0 0 4px;max-width:760px}
.note{color:var(--muted);font-size:12px;margin:0 0 20px}
.hint{color:var(--muted);font-size:12px;margin:10px 0 18px;min-height:18px}
.icon-row{display:grid;gap:20px 16px;margin:18px 0}
.vcard{min-width:0;text-align:center}
.vlink{display:block;position:relative;aspect-ratio:1;border-radius:22.37%;overflow:hidden;background:var(--secondary);transition:transform .2s ease,box-shadow .2s ease}
.vlink:hover{transform:translateY(-4px) scale(1.04);box-shadow:0 12px 24px rgba(0,0,0,.13)}
.vlink img{width:100%;height:100%;object-fit:cover;display:block}
.rank{position:absolute;top:6px;left:6px;background:rgba(0,0,0,.55);color:#fff;font-size:10px;font-weight:600;padding:2px 7px;border-radius:6px;backdrop-filter:blur(4px)}
.appname{display:block;font-size:12px;font-weight:600;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.heartbtn{display:inline-flex;align-items:center;gap:5px;margin-top:6px;padding:5px 11px;border:1px solid var(--border);border-radius:999px;background:var(--bg);color:var(--muted);font:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.heartbtn:hover{border-color:var(--fg);color:var(--fg)}
.heartbtn.on{border-color:#e0393e;color:#e0393e;background:rgba(224,57,62,.06)}
.heartbtn svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2}
.heartbtn.on svg{fill:currentColor}
.dots{display:flex;gap:3px;justify-content:center;margin-top:7px}
.dots i{width:12px;height:12px;border-radius:3px;border:1px solid rgba(0,0,0,.06)}
.empty{padding:40px 0;text-align:center;color:var(--muted)}
footer{color:var(--muted);font-size:12px;text-align:center;padding-top:22px;border-top:1px solid var(--border);margin-top:30px}
@media(max-width:640px){.icon-row{gap:16px 12px}.appname{font-size:11px}}
`;

  const js = `
(function(){
  var ITEMS=${JSON.stringify(items).replace(/</g, '\\u003c')};
  var CAT=${JSON.stringify(name).replace(/</g, '\\u003c')};
  var COLS=6;
  var uidKey='logoicon_uid';
  var uid;
  try{uid=localStorage.getItem(uidKey)}catch(e){}
  if(!uid||!/^[a-zA-Z0-9_-]{8,64}$/.test(uid)){
    uid='u_'+(Date.now().toString(36))+'_'+(Math.random().toString(36).slice(2,12));
    try{localStorage.setItem(uidKey,uid)}catch(e){}
  }
  var votes={},liked=[];
  function cols(){var w=window.innerWidth;if(w<480)return 3;if(w<760)return 4;if(w<1100)return 5;return 6}
  function heartSvg(){return '<svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>'}
  function esc(s){var d=document.createElement('div');d.textContent=s==null?'':s;return d.innerHTML}
  function render(){
    var list=ITEMS.slice().map(function(x){return {x:x,v:votes[x.s]||0,on:liked.indexOf(x.s)>=0}});
    list.sort(function(a,b){return b.v-a.v});
    var c=cols(),html='';
    for(var i=0;i<list.length;i+=c){
      html+='<div class="icon-row" style="grid-template-columns:repeat('+c+',minmax(0,1fr))">';
      for(var j=i;j<Math.min(i+c,list.length);j++){
        var o=list[j],x=o.x;
        html+='<div class="vcard"><a class="vlink" href="/apps/'+encodeURIComponent(x.s)+'" title="'+esc(x.n)+'">'+
          '<img loading="lazy" src="/'+esc(x.t)+'" alt="'+esc(x.n)+' icon">'+
          (j<3&&o.v>0?'<span class="rank">#'+(j+1)+'</span>':'')+'</a>'+
          '<a class="appname" href="/apps/'+encodeURIComponent(x.s)+'">'+esc(x.n)+'</a>'+
          '<button class="heartbtn'+(o.on?' on':'')+'" data-s="'+esc(x.s)+'" aria-pressed="'+o.on+'">'+heartSvg()+'<span>'+o.v+'</span></button>'+
          '<div class="dots">'+(x.p||[]).map(function(col){return '<i style="background:'+esc(col)+'" title="'+esc(col)+'"></i>'}).join('')+'</div>'+
          '</div>';
      }
      html+='</div>';
    }
    var host=document.getElementById('votewall');
    host.innerHTML=list.length?html:'<div class="empty">暂无图标</div>';
  }
  function load(){
    var slugs=ITEMS.map(function(x){return x.s}).join(',');
    fetch('/api/votes?slugs='+encodeURIComponent(slugs)+'&uid='+encodeURIComponent(uid))
      .then(function(r){return r.json()})
      .then(function(d){
        votes=d.votes||{};liked=d.liked||[];
        var hint=document.getElementById('votehint');
        if(d.configured===false){hint.textContent='提示：排行榜存储尚未配置，爱心暂不累计。';}
        else{hint.textContent='共 '+ITEMS.length+' 枚图标 · 按爱心数排名 · 每枚图标每人只能点一次';}
        render();
      })
      .catch(function(){render()});
  }
  document.getElementById('votewall').addEventListener('click',function(e){
    var btn=e.target.closest('.heartbtn');if(!btn)return;
    e.preventDefault();
    var slug=btn.dataset.s,on=liked.indexOf(slug)>=0,op=on?'unlike':'like';
    if(on){liked.splice(liked.indexOf(slug),1);votes[slug]=Math.max(0,(votes[slug]||1)-1)}
    else{liked.push(slug);votes[slug]=(votes[slug]||0)+1}
    render();
    fetch('/api/votes',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({slug:slug,uid:uid,op:op})})
      .then(function(r){return r.json()})
      .then(function(d){
        if(d&&typeof d.count==='number')votes[slug]=d.count;
        if(d&&d.configured===false){var h=document.getElementById('votehint');h.textContent='提示：排行榜存储尚未配置，爱心暂不累计。'}
        render();
      })
      .catch(function(){});
  });
  window.addEventListener('resize',render);
  load();
})();
`;

  const body = `
<style>${css}</style>
<div class="best-wrap">
  <h1>${esc(name)} 图标人气榜</h1>
  <p class="lead">给喜欢的图标点一颗爱心，榜单按爱心数实时排名。同一个图标你只能点一次，但可以喜欢任意多个图标。</p>
  <p class="hint" id="votehint">正在加载排名…</p>
  <div id="votewall"></div>
  <footer>数据来源：logo icon 馆藏 · ${items.length} 枚${esc(name)}图标 · © ${SITE}</footer>
</div>
`;

  const itemList = entries.slice(0, 100).map((e, i) => ({
    '@type': 'ListItem', position: i + 1,
    name: (e.app && e.app.name) || '', url: ORIGIN + '/apps/' + (e.app && e.app.slug),
  }));
  const ldJson = ld([
    { '@type': 'CollectionPage', '@id': canonical + '#page', name: title, url: canonical, description, mainEntity: { '@type': 'ItemList', numberOfItems: entries.length, itemListElement: itemList } },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: SITE, item: ORIGIN + '/' },
      { '@type': 'ListItem', position: 2, name: name + ' icon ranking', item: canonical },
    ] },
  ]);
  return page(title, description, canonical, body, ldJson, '<script>' + js + '</script>', db, 'best');
}

/* 路由解析：返回 null 表示不是生成型页面。 */
export function resolveGeneratedPage(pathname, db) {
  const p = String(pathname || '').replace(/\/+$/, '') || '/';
  if (p === '/tools/icon-palette-extractor' || p === '/tools/icon-palette-extractor/') {
    return { html: toolPage(db), kind: 'tool', path: p };
  }
  if (p.startsWith('/best/')) {
    const html = bestPage(db, p);
    if (html) return { html, kind: 'best', path: p };
  }
  return null;
}
