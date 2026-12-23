import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const admin = fs.readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
const gen = fs.readFileSync(new URL('./lib/generated-pages.js', import.meta.url), 'utf8');

test('CLS① 导航选中不靠加粗标识（已有背景色）', () => {
  assert.ok(index.includes('.nav-link.active{border-color:#262626;background:#262626;color:#fff}'), 'active 无 font-weight');
  assert.ok(!index.includes('background:#262626;color:#fff;font-weight:600'), '不再加粗');
});

test('CLS② 筛选胶囊数字定宽', () => {
  assert.ok(index.includes('.f-pill sup{') && index.includes('min-width:2ch'), '数字 2ch 定宽');
});

test('CLS③ 更新徽标定宽', () => {
  assert.ok(index.includes('.upd-count{display:inline-block;min-width:3ch'), '徽标 3ch 定宽');
  assert.ok(index.includes('<span class="upd-count">+${nav.count}</span>'), '渲染用定宽 span');
});

test('CLS⑤ 保留 Open Runde 但用度量覆盖消除 swap 跳动', () => {
  for (const [name, s] of [['index', index], ['admin', admin], ['generated', gen]]) {
    assert.ok(s.includes('font-family:"Open Runde"'), name + ' 保留 Open Runde');
    assert.ok(s.includes('Open Runde Fallback'), name + ' 有回退字体');
    assert.ok(s.includes('size-adjust:100.9%'), name + ' 有度量覆盖');
  }
  assert.ok(index.includes('as="font"'), '首页保留字体 preload 加速加载');
});

test('入场动效：tokens + 4类动画 + reduced-motion + 调参面板', () => {
  assert.ok(index.includes('--mot-speed:1'), 'speed token');
  assert.ok(index.includes('--menu-squash:.86') && index.includes('--menu-offset:6px'), 'menu tokens');
  assert.ok(index.includes('.mot-in{animation:motIn'), '弹窗入场');
  assert.ok(index.includes('.mot-menu{animation:motMenu'), '菜单入场');
  assert.ok(index.includes('--toast-offset:12px'), 'toast token');
  assert.ok(index.includes('var(--filter-dur)'), '筛选子行动画');
  assert.ok(index.includes('.mot-out{animation:motOut'), '关闭动画');
  assert.ok(index.includes('@media(prefers-reduced-motion:reduce){.mot-in'), 'reduced-motion');
  assert.ok(index.includes('logoicon_motion_tokens'), '前台读取后台保存的token');
  assert.ok(admin.includes('function initMotTune')||admin.includes('window.initMotTune'), '面板在后台');
  assert.ok(!index.includes('tune=1'), '前台无tune参数');
  assert.ok(admin.includes('data-a="copy"'), 'Copy tokens 在后台');
});

test('冲击波光环：纯色环版（无截图/WebGL）+ 双触发 + 降级', () => {
  assert.ok(index.includes("id='halo-layer'"), '光环canvas');
  assert.ok(!index.includes('webgl2') && !index.includes('foreignObject'), '无WebGL/截图');
  assert.ok(index.includes('createRadialGradient'), '径向渐变色环');
  assert.ok(index.includes("darkMode?'screen':'source-over'"), '深浅混合模式');
  assert.ok(index.includes('PAL=') && index.includes('80,140,255'), 'Aurora配色');
  assert.ok(index.includes('__halo.fire(b)'), '切主题触发');
  assert.ok(index.includes('__halo.fire(el)'), '搜索框触发');
  assert.ok(index.includes('function reduced()'), 'reduced-motion动态判断');
  assert.ok(index.includes("classList.remove('on')"), '静止隐藏');
  assert.ok(index.includes('function pushContent()'), '卡片推开函数');
  assert.ok(index.includes('it.n.animate(kf,'), 'WAAPI动画');
  assert.ok(index.includes("pushContent();"), '光环触发时调用');
});

test('移动端适配：PWA + 触屏hover + 底部tabbar + Safari颜色', () => {
  const manifest=fs.readFileSync(new URL('../site.webmanifest',import.meta.url),'utf8');
  const sw=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');
  assert.ok(JSON.parse(manifest).display==='standalone','PWA standalone');
  assert.ok(index.includes('rel="manifest"')&&index.includes('/site.webmanifest'),'manifest link');
  assert.ok(index.includes('apple-mobile-web-app-capable'),'iOS meta');
  assert.ok(index.includes('navigator.serviceWorker.register'),'SW注册');
  assert.ok(sw.includes('4000'),'SW 4s超时');
  assert.ok(index.includes('-webkit-tap-highlight-color:transparent'),'tap高亮关闭');
  assert.ok(index.includes('@media (hover: hover)'),'hover媒体查询');
  assert.ok(index.includes("addEventListener('touchstart',function(){},{passive:true})"),'iOS active监听');
  assert.ok(index.includes('mobile-tabbar'),'底部tabbar');
  assert.ok(index.includes('env(safe-area-inset-bottom'),'安全区');
  assert.ok(index.includes('.wall-hud::before'),'Safari底栏伪元素');
  assert.ok(index.includes('media="(prefers-color-scheme: dark)"'),'theme-color双色');
});

test('调参面板：后台内置效果预览舞台', () => {
  assert.ok(admin.includes('id="mot-stage"'), '预览舞台');
  assert.ok(admin.includes('id="mot-demo"'), '预览元素');
  assert.ok(admin.includes('@keyframes motDemoIn'), '预览keyframes');
  assert.ok(admin.includes('demo.classList.add(\'play-\'+cur.toLowerCase())'), '重播动画');
  assert.ok(admin.includes("addEventListener('change',()=>play())"), '滑块change自动重播');
  assert.ok(admin.includes('--menu-dur:360ms'), '后台有动效token');
});
