import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const mcp = fs.readFileSync(new URL('./api/mcp.js', import.meta.url), 'utf8');
const ai = fs.readFileSync(new URL('./api/ai/chat.js', import.meta.url), 'utf8');
const index = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const meta = fs.readFileSync(new URL('./lib/publish-meta.js', import.meta.url), 'utf8');

test('MCP 扩展：4 个工具', () => {
  assert.ok(mcp.includes("name: 'search_icons'"), 'search_icons');
  assert.ok(mcp.includes("name: 'list_styles'"), 'list_styles');
  assert.ok(mcp.includes("name: 'list_categories'"), 'list_categories');
  assert.ok(mcp.includes("name: 'get_app'"), 'get_app');
  assert.ok(mcp.includes('handlers[name]'), '多工具分发');
});

test('llms.txt：去重openapi + 更新MCP工具说明', () => {
  assert.ok(meta.includes('search_icons / list_styles / get_app'), 'MCP工具说明更新');
  assert.ok(meta.includes('REST 接口机器描述（OpenAPI 3.1）'), 'openapi描述保留');
});

test('AI助手：Gemini Flash + 结构化查询 + 本地检索', () => {
  assert.ok(ai.includes('gemini-2.5-flash'), '免费模型');
  assert.ok(ai.includes('GEMINI_API_KEY'), 'API key环境变量');
  assert.ok(ai.includes('responseMimeType'), '结构化输出');
  assert.ok(ai.includes("fetch(new URL('/icons.json'"), '本地检索');
  assert.ok(ai.includes('免费额度'), '注释说明免费额度');
});

test('前台：AI搜索已合并到顶部导航（无悬浮按钮）', () => {
  assert.ok(!index.includes('ai-fab'), '悬浮按钮已移除');
  assert.ok(!index.includes('id="ai-panel"'), '独立面板已移除');
  assert.ok(index.includes('id="sp-type"') && index.includes('EXAMPLES='), '打字机示例文案');
  assert.ok(!index.includes('sp-ai-badge') && index.includes('AI 搜索'), 'AI搜索对话框（无图片徽章）');
  assert.ok(index.includes('nav-search-hint'), '动态提示span');
  assert.ok(index.includes('__SEARCH_EXAMPLES='), '共用示例文案');
  assert.ok(index.includes('nav-cur'), '顶部打字机光标');
  assert.ok(index.includes("fetch('/api/ai/chat'"), '调AI API');
  assert.ok(index.includes('sp-grid'), '结果用首页同款网格');
});

test('AI搜索弹窗：无图片徽章、快捷键12px、显式换行、外阴影流光旋转', () => {
  assert.ok(!index.includes('class="sp-ai-badge"'), '弹窗内无图片徽章');
  assert.ok(index.includes('font-size:12px;color:var(--muted);background:#f5f5f4'), '快捷键字号12px');
  assert.ok(index.includes("e.key==='Enter'&&(e.metaKey||e.ctrlKey)"), '显式支持Command/Ctrl+Enter换行');
  assert.ok(index.includes("e.isComposing||e.keyCode===229"), '保护中文输入法');
  assert.ok(!index.includes('inset:-3px;z-index:-1'), '发光层无-3px硬边外扩');
  assert.ok(index.includes('inset:-1px;z-index:-1') && index.includes('inset:-3px;z-index:-2'), '双层外扩流光光晕');
  assert.ok(index.includes('filter:blur(8px);opacity:.28'), '柔和模糊光晕（减半）');
  assert.ok(index.includes('sp-box:focus-within{') && index.includes('animation-duration:3.4s'), '输入聚焦时流光加速增亮');
});

test('最近搜索按访客IP读取，无固定兜底词', () => {
  assert.ok(!index.includes('RECENT_FALLBACK'), '删除固定最近搜索词');
  assert.ok(index.includes("fetch('/api/recent',{cache:'no-store'})"), '按IP读取服务端历史且不缓存');
  assert.ok(index.includes("fetch('/api/recent',{method:'POST'"), '搜索词写入服务端历史');
  const api = fs.readFileSync(new URL('./api/recent.js', import.meta.url), 'utf8');
  assert.ok(api.includes("request.headers.get('CF-Connecting-IP')"), '读取访客IP');
  assert.ok(api.includes("crypto.subtle.digest('SHA-256'"), 'IP哈希存储');
  assert.ok(api.includes('private, no-store'), '禁止共享缓存串号');
});

test('搜索结果缓存：从详情返回直接复用结果，不退回旧兜底列表', () => {
  assert.ok(index.includes('SEARCH_CACHE[query]={query:aiHint.query'), '按搜索词缓存接口结果');
  assert.ok(index.includes('if(!aiHint&&SEARCH_CACHE[query])aiHint=Object.assign({q:query},SEARCH_CACHE[query])'), '返回/重渲染时从缓存恢复');
  assert.ok(index.includes('SEARCH_CACHE[v]={query:AI_RESULT.query'), '弹窗搜索成功即写入缓存');
  assert.ok(index.includes("$('#view').innerHTML=`<div class=\"page wide sr-page\"><div class=\"sr-top\"><div class=\"sr-kicker\"><span class=\"sr-ai\">AI</span> 搜索结果</div>") || index.includes('正在理解你的描述…</div></div></div>`;'), '缓存缺失时先显示加载态');
  assert.ok(index.includes('SEARCH_FAIL[query]=1'), '接口失败后允许回退旧本地解析，不无限重试');
});

test('结果页与AI检索：风格字段口径修复+颜色识别+逐级放宽，保证有结果', () => {
  assert.ok(index.includes('const rowStyles=i=>i.styleSlugs||i.styles||[]'), 'browseIcons 行用 styleSlugs 匹配风格');
  assert.ok(index.includes('const QUERY_COLORS='), '识别中文/英文颜色词');
  assert.ok(index.includes('matchesColor(i,g.zh)'), '按色系与首页配色同口径过滤');
  assert.ok(index.includes("const levels=["), '逐级放宽约束');
  assert.ok(index.includes('if(list.length>120)list=list.slice(0,120)'), '兜底展示上限');
  assert.ok(index.includes('(icon.styleSlugs||icon.styleLabels||icon.styles||[])'), '文本匹配覆盖风格字段');
  assert.ok(ai.includes('function scoreIcon('), 'AI API 打分排序');
  assert.ok(ai.includes('const bestBySlug = new Map()'), 'AI API 同应用去重后再收紧候选');
  assert.ok(ai.includes('const COLOR_WORDS = ['), 'AI API 颜色词表');
});

test('Workers AI 接入：模型解析结果驱动前台结果页', () => {
  assert.ok(ai.includes("DEFAULT_WORKERS_MODEL = '@cf/qwen/qwen3.8-27b'"), '默认 Workers AI 模型');
  assert.ok(ai.includes('env.AI.run('), '调用 Workers AI 绑定');
  assert.ok(ai.includes("response_format: { type: 'json_object' }"), 'JSON 模式');
  assert.ok(ai.includes("engine = 'workers-ai'"), '标记模型引擎');
  assert.ok(index.includes('AI_RESULT={q:v,query:d&&d.query||null'), '前台保存模型解析条件');
  assert.ok(index.includes('let aiHint=(pending&&pending.q===query)?pending:null'), '结果页消费模型条件');
  assert.ok(index.includes("engine==='workers-ai'?'Workers AI · '"), '展示引擎来源');
});
