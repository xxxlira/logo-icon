/* logo icon · Service Worker
 * 页面：网络优先，4s 超时回退缓存（离线/慢网可用）
 * 静态资源（带版本号/指纹）：缓存优先
 * API / 视频 / 非 GET：不缓存，直接走网络
 * 每次激活清理旧缓存。 */
const CACHE='logoicon-v1';
const SHELL=['/','/index.html','/i18n-data.js','/site-db.json','/manifest.json','/site.webmanifest','/apple-touch-icon.png','/pwa-192.png','/pwa-512.png'];

self.addEventListener('install',e=>{
  e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL).catch(()=>{})).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',e=>{
  e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));
});
function isAPI(u){return /\/api\//.test(u.pathname)||/\.(mp4|webm|m3u8|mp3)$/i.test(u.pathname)}
function isFingerprinted(u){
  /* 带 ?v= 版本号或内容哈希文件名，可长期缓存 */
  return u.searchParams.has('v')||/[.-][a-f0-9]{8,}\.(js|css|webp|png|woff2)$/i.test(u.pathname)||/\.(woff2|svg|ico)$/i.test(u.pathname);
}
self.addEventListener('fetch',e=>{
  const req=e.request;
  if(req.method!=='GET')return;
  const u=new URL(req.url);
  if(u.origin!==location.origin)return;
  if(isAPI(u))return; /* API/视频不缓存 */
  if(isFingerprinted(u)){
    e.respondWith(caches.match(req).then(hit=>hit||fetch(req).then(res=>{
      if(res&&res.ok){const c=res.clone();caches.open(CACHE).then(cc=>cc.put(req,c))}
      return res;
    })));
    return;
  }
  /* 导航/页面：网络优先，4s 回退 */
  e.respondWith(new Promise(resolve=>{
    const timer=setTimeout(()=>{caches.match(req).then(hit=>hit&&resolve(hit))},4000);
    fetch(req).then(res=>{
      clearTimeout(timer);
      if(res&&res.ok){const c=res.clone();caches.open(CACHE).then(cc=>cc.put(req,c))}
      resolve(res);
    }).catch(()=>{clearTimeout(timer);caches.match(req).then(hit=>resolve(hit||Response.error()))});
  }));
});
