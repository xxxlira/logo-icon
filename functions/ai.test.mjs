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

test('前台：AI助手UI', () => {
  assert.ok(index.includes('id="ai-fab"'), '悬浮按钮');
  assert.ok(index.includes('id="ai-panel"'), '对话面板');
  assert.ok(index.includes("fetch('/api/ai/chat'"), '调AI API');
  assert.ok(index.includes('.ai-msg.user') && index.includes("addMsg('user'"), '用户消息样式+逻辑');
});
