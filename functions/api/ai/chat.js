/* ============================================================================
 * logo icon · 站内 AI 搜索（本地语义解析为主，Cloudflare Workers AI 为增强，Gemini 可选）
 * 路由：POST /api/ai/chat
 *
 * 思路：把用户的自然语言描述解析成结构化检索条件
 *       (风格 / 黑白 / 颜色 / 语义关键词组 / 气质词)，再对 /icons.json 做打分排序。
 *
 * 引擎优先级：
 *   1. 本地语义解析 localQuery：颜色词、风格词、行业/主体词表、气质词（极简/小清新/科技感…），
 *      命中即直接检索，0 延迟、结果稳定可复现。
 *   2. Workers AI（绑定名 AI，首选 @cf/qwen/qwen3.8-27b，可用 AI_MODEL 覆盖，免费额度内）：
 *      仅当本地词表完全没看懂这句话时才调用，带 8 秒超时，失败/超时自动退回本地。
 *   3. Gemini Flash（仅当 GEMINI_ENABLE=1 且配置 GEMINI_API_KEY 时，作为可选兜底）
 *
 * 排序：硬条件只有「黑白单色 / 风格」，其余（颜色、关键词、气质）按得分加权；
 *       文案匹配不到时退回颜色/风格/气质排序，避免「全站前 8 个随机图标」。
 * ========================================================================== */

import { SECURITY_HEADERS } from '../../lib/http-headers.js';
import { STYLE_MERGE, STYLE_ALIASES } from '../../lib/publish-meta.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};
const MODEL = 'gemini-2.5-flash';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent';
const DEFAULT_WORKERS_MODEL = '@cf/qwen/qwen3.8-27b';
const WORKERS_FALLBACK_MODEL = '@cf/zai-org/glm-4.7-flash';
const AI_TIMEOUT_MS = 8000;
const RESULT_LIMIT = 48;

const COLOR_ZH = {
  red: '红色', orange: '橙色', yellow: '黄色', green: '绿色', teal: '青色',
  blue: '蓝色', purple: '紫色', pink: '粉色', white: '白色', gray: '灰色', black: '黑色',
};

/* 颜色词表：命中某个色系后，该色系下所有词都从原句剔除（避免「红色喜庆」里「喜庆」被当成关键词） */
const COLOR_WORDS = [
  ['red', ['红色', '喜庆', '中国红', '新年红', '春节', '朱红', '正红', '红']],
  ['orange', ['橙色系', '橙色', '橘色', '暖橙', '橙', '橘']],
  ['yellow', ['柠檬黄', '金黄色', '黄色', '金黄', '金色', '金', '黄']],
  ['green', ['牛油果绿', '清新绿', '草绿', '绿色', '森系', '绿']],
  ['teal', ['蒂芙尼蓝', '绿松石', '蓝绿', '青色', '青']],
  ['blue', ['克莱因蓝', '雾霾蓝', '冰川蓝', '海蓝', '天蓝', '深蓝', '藏蓝', '蓝色', '蓝调', '蓝']],
  ['purple', ['薰衣草紫', '香芋紫', '紫色', '紫']],
  ['pink', ['樱花粉', '少女粉', '粉红', '粉色', '粉']],
  ['black', ['暗黑', '暗色', '深色', '暗夜', '黑色', 'night', 'dark', '黑']],
  ['white', ['纯白', '雪白', '白色', '白']],
  ['gray', ['高级灰', '银色', '灰色', '银', '灰']],
];
const EN_COLORS = { red: ['red'], orange: ['orange'], yellow: ['yellow'], green: ['green'], teal: ['cyan', 'teal'], blue: ['blue'], purple: ['purple', 'violet'], pink: ['pink'], black: ['black'], white: ['white'], gray: ['grey', 'gray'] };

/* 风格词表：[词, 数据里的风格 slug 数组]；极简/简约走气质词（站点数据里的 minimal 实际是「渐变」，不能拿来当极简） */
const STYLE_WORDS = [
  ['毛玻璃质感', ['gradient']], ['毛玻璃', ['gradient']], ['玻璃质感', ['gradient']], ['玻璃感', ['gradient']], ['玻璃风格', ['gradient']], ['玻璃', ['gradient']],
  ['glassmorphism', ['gradient']], ['frosted glass', ['gradient']], ['半透明', ['gradient']], ['透明感', ['gradient']], ['果冻', ['gradient']],
  ['扁平化', ['flat']], ['扁平', ['flat']], ['flat', ['flat']],
  ['线性', ['line']], ['线条', ['line']], ['线框', ['line']], ['描边', ['line']], ['线稿', ['line']], ['line', ['line']],
  ['文字', ['text']], ['字标', ['text']], ['字体', ['text']], ['wordmark', ['text']],
  ['3d', ['3d']], ['立体', ['3d']], ['黏土', ['3d']], ['粘土', ['3d']], ['clay', ['3d']],
  ['拟物', ['glass']], ['写实', ['glass']], ['skeuomorphic', ['glass']],
  ['拟人化', ['skeuomorphic']], ['拟人', ['skeuomorphic']], ['卡通角色', ['skeuomorphic']], ['卡通', ['skeuomorphic']], ['吉祥物', ['skeuomorphic']], ['mascot', ['skeuomorphic']], ['可爱风', ['skeuomorphic']], ['可爱', ['skeuomorphic']],
  ['手绘插画', ['style-mwa1j4ggya0']], ['手绘', ['style-mwa1j4ggya0']], ['插画', ['style-mwa1j4ggya0']], ['水彩', ['style-mwa1j4ggya0']], ['illustration', ['style-mwa1j4ggya0']],
  ['像素', ['pixel']], ['pixel', ['pixel']], ['8-bit', ['pixel']],
  ['渐变', ['minimal']], ['gradient', ['minimal']],
];

/* 气质词（不落到具体风格 slug，只参与打分加分） */
const TONE_WORDS = [
  ['minimalist', ['极简主义', '性冷淡', '极简', '简约', '简洁', 'minimalist', 'minimal']],
  ['fresh', ['小清新', '清新', '治愈', '日系', '自然', '小资']],
  ['tech', ['赛博朋克', '未来感', '科技感', '科技', '未来', '赛博', '数码', '智能', '机甲']],
  ['girly', ['少女心', '少女', '梦幻', '唯美', '浪漫']],
  ['premium', ['高级感', '高级', '大气', '商务', '专业', 'ins风', '质感']],
  ['retro', ['复古', '怀旧', '国潮', '国风', '中国风', '水墨', '港风']],
];
const TONE_LABEL = { minimalist: '极简', fresh: '小清新', tech: '科技感', girly: '少女心', premium: '高级感', retro: '复古' };

/* 行业 / 主体词表：[触发词, 扩展检索词]；扩展词会在应用名、简介、分类、slug 里做匹配 */
const DOMAIN_WORDS = [
  [['记账', '财务', '理财', '账本', '账单', '记账本', '资产管理'], ['记账', '账', '财务', '理财', '预算', '账单', '资产', 'finance', 'money', 'budget', 'bookkeeping']],
  [['阅读器', '阅读', '读书', '看书', '电子书', '小说', '漫画', '书'], ['阅读', '读书', '小说', '书', '阅读器', '漫画', 'read', 'reader', 'ebook']],
  [['番茄钟', '计时器', '计时', '时钟', '时间管理', '闹钟', '番茄', '专注', '定时'], ['计时', '时钟', '闹钟', '番茄', '专注', '时间', '定时', 'clock', 'timer', 'focus', 'pomodoro']],
  [['猫头鹰', '猫咪', '猫', '狗狗', '狗', '动物', '宠物', '鸟'], ['猫', '猫头鹰', '狗', '宠物', '动物', '喵', '汪', '鸟', 'cat', 'dog', 'pet', 'owl']],
  [['购物', '电商', '商城', '买东西', '网购', '促销', '特卖'], ['购物', '商城', '电商', '购', '买', 'shop', 'shopping', 'mall', 'sale', 'store']],
  [['音乐', '听歌', '歌曲', '音频', '播客', '歌'], ['音乐', '歌', '听', '音频', '播客', 'music', 'song', 'audio', 'podcast']],
  [['相机', '拍照', '摄影', '修图', '滤镜', '相册'], ['相机', '拍照', '摄影', '修图', '滤镜', '相册', 'camera', 'photo', 'selfie']],
  [['天气', '气温', '预报'], ['天气', '气温', 'weather', 'forecast']],
  [['游戏', '手游', '电竞'], ['游戏', '手游', 'game', 'play', '电竞']],
  [['社交', '聊天', '交友', '社区', '论坛'], ['社交', '聊天', '交友', '社区', '论坛', 'chat', 'social', 'friend', 'dating']],
  [['待办', '清单', '日程', '笔记', '备忘录', '记事本', '便签', '任务'], ['待办', '清单', '日程', '笔记', '备忘', '便签', 'todo', 'note', 'task', 'list']],
  [['健身', '运动', '跑步', '健康', '减肥', '瑜伽'], ['健身', '运动', '跑步', '健康', '减肥', '瑜伽', 'fitness', 'run', 'gym', 'health']],
  [['旅行', '出行', '地图', '导航', '机票', '酒店'], ['旅行', '出行', '地图', '导航', '机票', '酒店', 'travel', 'map', 'trip', 'hotel']],
  [['美食', '外卖', '菜谱', '做饭', '餐饮', '点餐'], ['美食', '外卖', '菜谱', '做饭', '餐饮', '点餐', 'food', 'recipe', 'cook', 'eat']],
  [['学习', '教育', '背单词', '课程', '单词', '英语', '考试', '题库'], ['学习', '教育', '单词', '课程', '英语', '考试', '题库', 'learn', 'study', 'word', 'course', 'edu']],
  [['支付', '银行', '钱包', '信用卡', '转账'], ['支付', '银行', '钱包', '信用卡', '转账', 'pay', 'bank', 'wallet', 'card']],
  [['视频', '短视频', '追剧', '电影', '影视', '直播'], ['视频', '短剧', '追剧', '电影', '影视', '直播', 'video', 'movie', 'tv', 'live']],
  [['设计', '绘画', '画画', '画板', '涂鸦', '创作'], ['设计', '绘画', '画画', '画板', '涂鸦', '创作', 'design', 'draw', 'paint', 'art']],
  [['翻译', '词典', '字典'], ['翻译', '词典', '字典', 'translate', 'dictionary']],
  [['办公', '文档', '表格', '会议', '协作', '邮箱', '邮件'], ['办公', '文档', '表格', '会议', '协作', '邮箱', '邮件', 'doc', 'sheet', 'mail', 'office']],
  [['壁纸', '主题', '美化', '小组件', '桌面'], ['壁纸', '主题', '美化', '小组件', '桌面', 'widget', 'wallpaper', 'theme']],
  [['打车', '租车', '汽车', '驾驶'], ['打车', '租车', '汽车', '驾驶', 'car', 'taxi', 'drive']],
  [['租房', '买房', '房产', '家居'], ['租房', '买房', '房产', '家居', 'home', 'house', 'rent']],
  [['母婴', '育儿', '宝宝', '儿童'], ['母婴', '育儿', '宝宝', '儿童', 'baby', 'kid']],
];
/* 触发词按长度降序，避免「猫头鹰」被较短的「猫」抢先匹配 */
const DOMAIN_FLAT = [];
for (const [triggers, expansions] of DOMAIN_WORDS) for (const t of triggers) DOMAIN_FLAT.push([t, expansions]);
DOMAIN_FLAT.sort((a, b) => b[0].length - a[0].length);

const STOP_RE = /有没有|有哪些|有什么|推荐的|推荐|想要|想找|找一些|找一个|找|一些|一款|一个|图标|图片|logo|app|应用|软件|产品|风格|配色|质感|感觉|氛围|氛围感|主题|元素|带有|带点|带我|带|类似|像|那种|这种|类|的|和|与|或|及|感|风|中|里|有|哪些|吗|呢|请|帮我|给我|看看|一下|界面|好看|比较|非常|很|超|偏|系|款|版|型|设计/g;

function reply(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...CORS },
  });
}
function norm(v) { return String(v == null ? '' : v).trim().toLowerCase(); }
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const STYLE_SLUGS = Object.keys(STYLE_MERGE || {}).concat(
  Object.keys(STYLE_ALIASES || {}).reduce((a, k) => a.concat((STYLE_ALIASES[k] || [])), [])
).filter(x => x && !x.startsWith('@'));
const STYLE_LIST = Array.from(new Set(STYLE_SLUGS)).slice(0, 40).join(', ');

function validStyle(rawStyle) {
  let st = norm(rawStyle);
  if (!st) return '';
  if (STYLE_ALIASES[st]) st = norm((STYLE_ALIASES[st] || []).find(x => !x.startsWith('@')) || '');
  if (st === '@monochrome') return '';
  if (!STYLE_SLUGS.includes(st)) return '';
  return STYLE_MERGE[st] || st;
}

/* 把模型输出（旧版扁平结构）校验成统一字段，脏数据一律丢弃 */
function normalizeModelQuery(raw) {
  const q = { style: '', monochrome: false, colors: [], keywords: [], limit: 8 };
  if (!raw || typeof raw !== 'object') return q;
  q.style = validStyle(raw.style);
  q.monochrome = raw.monochrome === true || norm(raw.style) === '@monochrome' || norm(raw.style) === 'monochrome';
  q.colors = Array.isArray(raw.colors)
    ? Array.from(new Set(raw.colors.map(x => norm(x)).filter(x => COLOR_ZH[x]))).slice(0, 3)
    : [];
  const kwList = [];
  if (Array.isArray(raw.keywords)) kwList.push(...raw.keywords);
  if (raw.q) kwList.push(raw.q);
  q.keywords = Array.from(new Set(kwList.map(x => String(x || '').trim().slice(0, 30)).filter(Boolean))).slice(0, 6);
  return q;
}

/* ============================ 本地语义解析 ============================ */
function localQuery(question) {
  const original = String(question || '').trim();
  let s = ' ' + original + ' ';
  const q = {
    q: '', style: '', styles: [], category: '', monochrome: false, colors: [],
    keywords: [], terms: [], groups: [], tones: [], labels: [], limit: RESULT_LIMIT,
    confidence: 'weak',
  };

  /* 1. 黑白 / 单色 */
  if (/黑白|单色|无彩色|灰度|monochrome|black\s*(and|&)\s*white/i.test(s)) {
    q.monochrome = true;
    s = s.replace(/黑白配色|黑白风格|黑白|单色|无彩色|灰度|monochrome|black\s*(and|&)\s*white/gi, ' ');
    q.labels.push('黑白');
  }
  /* 2. 颜色：每个色系取最长命中的词，命中后把同色系其它词一并剔除（「蓝色玻璃质感」只剩玻璃质感） */
  const low = s.toLowerCase();
  for (const [key, words] of COLOR_WORDS) {
    const sorted = words.slice().sort((a, b) => b.length - a.length);
    const hit = sorted.find(w => low.includes(w.toLowerCase()));
    if (!hit) continue;
    q.colors.push(key);
    q.labels.push(COLOR_ZH[key]);
    for (const w of sorted) s = s.replace(new RegExp(escapeRe(w), 'gi'), ' ');
  }
  /* 3. 英文颜色词（整词匹配） */
  for (const [key, words] of Object.entries(EN_COLORS)) {
    for (const w of words) {
      const re = new RegExp('\\b' + w + '\\b', 'i');
      if (re.test(s)) {
        if (!q.colors.includes(key)) { q.colors.push(key); q.labels.push(COLOR_ZH[key]); }
        s = s.replace(new RegExp('\\b' + w + '\\b', 'gi'), ' ');
      }
    }
  }
  /* 4. 风格词（长词优先） */
  const styleSorted = STYLE_WORDS.slice().sort((a, b) => b[0].length - a[0].length);
  let low2 = s.toLowerCase();
  for (const [w, targets] of styleSorted) {
    if (!low2.includes(w)) continue;
    for (const t of targets) if (!q.styles.includes(t)) q.styles.push(t);
    s = s.replace(new RegExp(escapeRe(w), 'gi'), ' ');
    low2 = s.toLowerCase();
  }
  /* 5. 气质词（长词优先） */
  const toneSorted = TONE_WORDS.slice().sort((a, b) => Math.max(...b[1].map(x => x.length)) - Math.max(...a[1].map(x => x.length)));
  for (const [tone, words] of toneSorted) {
    const sorted = words.slice().sort((a, b) => b.length - a.length);
    const hit = sorted.find(w => s.toLowerCase().includes(w.toLowerCase()));
    if (!hit) continue;
    if (!q.tones.includes(tone)) { q.tones.push(tone); q.labels.push(TONE_LABEL[tone] || tone); }
    for (const w of sorted) s = s.replace(new RegExp(escapeRe(w), 'gi'), ' ');
  }
  /* 6. 行业 / 主体词（长触发词优先；单字触发词要求前后是边界，避免「小红书」误伤） */
  let sd = s;
  let domainHits = 0;
  for (const [tr, expansions] of DOMAIN_FLAT) {
    let matched = false;
    if (tr.length === 1) {
      const re = new RegExp('(^|[\\s,，。、的])' + escapeRe(tr) + '($|[\\s,，。、的])', 'i');
      matched = re.test(sd);
    } else matched = sd.toLowerCase().includes(tr.toLowerCase());
    if (!matched) continue;
    domainHits++;
    q.groups.push(expansions.map(norm));
    if (!q.labels.includes(tr)) q.labels.push(tr);
    sd = sd.replace(new RegExp(escapeRe(tr), 'gi'), ' ');
  }
  /* 7. 剩余词：至少两个字才当关键词（「阅读器」扣掉「阅读」剩下的「器」直接丢掉） */
  const rest = sd.replace(new RegExp(STOP_RE.source, 'gi'), ' ')
    .split(/[\s,，。、;；!！?？\/|]+/).map(x => x.trim().toLowerCase())
    .filter(x => x.length >= 2 && !/^(app|logo|图标)$/.test(x));
  if (rest.length) {
    const toks = Array.from(new Set(rest));
    q.groups.push(toks);
    for (const t of toks) if (!q.labels.includes(t)) q.labels.push(t);
  }
  /* 8. 合并关键词展示文案：气质词与识别出的主体词/颜色 */
  q.style = q.styles[0] || '';
  q.terms = q.groups.flat();
  q.keywords = Array.from(new Set(q.tones.map(t => TONE_LABEL[t] || t).concat(q.labels))).slice(0, 6);
  q.q = rest.join(' ') || q.tones.map(t => TONE_LABEL[t] || t).join(' ') || q.labels.filter(l => !Object.values(COLOR_ZH).includes(l)).join(' ');
  q.confidence = (q.styles.length || q.monochrome || q.colors.length || q.tones.length || domainHits) ? 'strong' : 'weak';
  return q;
}

/* 模型解析结果与本地解析合并：本地认出的硬条件（黑白/极简/颜色/关键词）不被模型覆盖掉 */
function mergeQuery(local, ai) {
  const out = { ...local, styles: local.styles.slice(), colors: local.colors.slice(), groups: local.groups.map(g => g.slice()), terms: local.terms.slice(), tones: local.tones.slice(), labels: local.labels.slice() };
  if (!ai) return out;
  if (ai.monochrome) { out.monochrome = true; if (!out.labels.includes('黑白')) out.labels.unshift('黑白'); }
  for (const c of ai.colors) if (!out.colors.includes(c)) { out.colors.push(c); if (!out.labels.includes(COLOR_ZH[c])) out.labels.push(COLOR_ZH[c]); }
  out.colors = out.colors.slice(0, 3);
  if (ai.style) {
    let st = ai.style;
    /* 站点数据里的 minimal 是「渐变」，用户说极简/简约时不能错落到渐变风格 */
    if (st === 'minimal' && out.tones.includes('minimalist')) st = '';
    if (st && !out.styles.includes(st)) { out.styles.unshift(st); out.styles = out.styles.slice(0, 2); }
  }
  out.style = out.styles[0] || '';
  if (ai.keywords.length) {
    if (!out.groups.length || local.confidence === 'weak') {
      /* 本地没看懂时剩下的整句（如「今天心情不错」）不是有效关键词，直接用模型给的关键词替换 */
      out.groups = [ai.keywords.map(norm)];
      out.labels = out.labels.filter(l => Object.values(COLOR_ZH).includes(l) || l === '黑白').concat(ai.keywords.filter(k => !out.labels.includes(k)));
    } else {
      const extra = ai.keywords.map(norm).filter(k => !out.terms.includes(k));
      if (extra.length) { out.groups.push(extra); }
      out.labels = out.labels.concat(ai.keywords.filter(k => !out.labels.includes(k)));
    }
  }
  out.terms = out.groups.flat();
  out.q = out.q || ai.keywords.join(' ');
  out.keywords = Array.from(new Set(out.tones.map(t => TONE_LABEL[t] || t).concat(out.labels))).slice(0, 6);
  out.confidence = 'strong';
  return out;
}

/* ============================ 模型调用（可选增强） ============================ */
function parseModelJson(text) {
  const s = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('模型未返回 JSON');
  return JSON.parse(s.slice(a, b + 1));
}
function withTimeout(promise, ms) {
  let timer;
  const t = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('模型超时')), ms); });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}
async function toWorkersAI(question, env) {
  const model = env.AI_MODEL || DEFAULT_WORKERS_MODEL;
  const messages = [
    {
      role: 'system',
      content: '你是图标库检索解析器。把用户的中文或英文描述转成结构化检索参数，只输出一个 JSON 对象，不要解释、不要 Markdown。\n'
        + '字段：q(具体app名或核心检索词，不要把颜色/风格/分类词放进q)、style(单个风格slug或空字符串)、'
        + 'monochrome(是否黑白单色布尔)、colors(颜色数组，从 red,orange,yellow,green,teal,blue,purple,pink,white,gray,black 选最多3个)、'
        + 'keywords(主体/行业/场景关键词数组，最多6个，如 记账、猫咪、阅读)、category(分类名或空字符串)。\n'
        + '风格映射：扁平=flat；玻璃/玻璃质感/glassmorphism=gradient；渐变=minimal；拟物=glass；拟人/吉祥物/卡通角色=skeuomorphic；手绘/插画=style-mwa1j4ggya0；线性/线框=line；文字/字标=text；3D/黏土/立体=3d；像素=pixel；极简/简约不属于上面的风格，style 留空。\n'
        + '示例：「蓝色玻璃质感的记账类app」→ {"q":"","style":"gradient","monochrome":false,"colors":["blue"],"keywords":["记账"],"category":""}\n'
        + '示例：「找一些黑白极简的阅读器」→ {"q":"","style":"","monochrome":true,"colors":[],"keywords":["阅读"],"category":""}',
    },
    { role: 'user', content: question },
  ];
  const timeout = env.AI_TIMEOUT_MS || AI_TIMEOUT_MS;
  let out;
  try {
    out = await withTimeout(Promise.resolve(env.AI.run(model, { messages, max_tokens: 400, temperature: 0.1, response_format: { type: 'json_object' } })), timeout);
  } catch (e) {
    if (/超时/.test(String(e && e.message))) throw e;
    out = await withTimeout(Promise.resolve(env.AI.run(model, { messages, max_tokens: 400, temperature: 0.1 })), timeout);
  }
  const text = typeof out === 'string' ? out
    : (out && (out.response || (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content))) || '';
  return normalizeModelQuery(parseModelJson(text));
}

/* 让 Gemini 输出结构化查询参数（可选增强） */
async function toQuery(question, key) {
  const prompt = `你是图标检索助手。把用户的中文需求转成 JSON 检索参数，只输出 JSON，不要解释。
可选字段：q(应用名/关键词字符串), style(风格slug，从这些里选：${STYLE_LIST}), category(分类名), monochrome(布尔，黑白单色), limit(1-12整数)。
用户问题：${question}
只输出如下格式的 JSON：{"q":"","style":"","category":"","monochrome":false,"limit":8}`;
  const body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.1 } };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
  let r;
  try {
    r = await fetch(GEMINI_URL + '?key=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal,
    });
  } finally { clearTimeout(timer); }
  if (!r.ok) throw new Error('Gemini HTTP ' + r.status);
  const j = await r.json();
  const text = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts
    && j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text) || '';
  return normalizeModelQuery(parseModelJson(text));
}

/* ============================ 检索与排序 ============================ */
function colorFamily(hex) {
  const h = String(hex || '');
  if (!/^#[0-9a-f]{6}$/i.test(h)) return '';
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2 / 255;
  if (d < 18) return l < .18 ? 'black' : l < .35 ? 'dark gray' : l < .55 ? 'gray' : l < .8 ? 'light gray' : 'white';
  let hue = 0;
  if (mx === r) hue = ((g - b) / d) % 6;
  else if (mx === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  hue *= 60; if (hue < 0) hue += 360;
  if (hue < 15 || hue >= 345) return 'red';
  if (hue < 45) return 'orange';
  if (hue < 70) return 'yellow';
  if (hue < 160) return 'green';
  if (hue < 200) return 'teal';
  if (hue < 255) return 'blue';
  if (hue < 290) return 'purple';
  return 'pink';
}
function matchesColor(icon, key) {
  return (icon.palette || []).some(p => {
    const f = colorFamily(p);
    return f === key || (key === 'gray' && f.includes('gray'));
  });
}
function iconFamilies(icon) {
  return new Set((icon.palette || []).map(colorFamily).filter(Boolean).map(f => f.includes('gray') ? 'gray' : f));
}

function scoreIcon(i, q) {
  let s = 0;
  const name = norm(i.app), sum = norm(i.summary), slug = norm(i.slug);
  const cats = (i.categories || []).join(' ').toLowerCase();
  const sty = (i.styleLabels || []).join(' ').toLowerCase();
  const styles = i.styles || [];
  /* 文本：每组关键词取最高命中（应用名 > 简介/分类 > slug/风格标签） */
  let textScore = 0, textHit = false;
  for (let gi = 0; gi < q.groups.length; gi++) {
    const group = q.groups[gi], primary = gi === 0 ? 1 : 0.85;
    let best = 0;
    for (const kw of group) {
      if (!kw) continue;
      let sc = 0;
      if (name.includes(kw)) sc = 12;
      else if (sum.includes(kw)) sc = 5;
      else if (cats.includes(kw)) sc = 5;
      else if (slug.includes(kw)) sc = 4;
      else if (sty.includes(kw)) sc = 4;
      if (sc * primary > best) best = sc * primary;
    }
    if (best > 0) textHit = true;
    textScore += best;
  }
  s += textScore;
  /* 应用名里直接出现用户原话中的词（如「极简」「时钟」「猫头鹰」）额外加分 */
  for (const lb of (q.labels || [])) {
    const l = norm(lb);
    if (l.length >= 2 && !Object.values(COLOR_ZH).includes(lb) && name.includes(l)) s += 5;
  }
  /* 风格 */
  const styleOk = !q.styles.length || styles.some(x => q.styles.includes(x));
  if (q.styles.length) s += styleOk ? 9 : -6;
  /* 黑白单色 */
  const monoOk = !q.monochrome || i.monochrome === true;
  if (q.monochrome) s += monoOk ? 7 : -8;
  /* 颜色 */
  const fams = iconFamilies(i);
  const ch = q.colors.filter(k => matchesColor(i, k));
  if (q.colors.length) s += ch.length ? 6 + (ch.length - 1) * 2 : -3;
  if (q.colors.includes('black') && /^#(0|1|2)/i.test(i.dominant || '')) s += 2;
  if (q.colors.includes('white') && Number(i.neutral_ratio) >= 0.8) s += 1;
  /* 气质 */
  const nr = Number(i.neutral_ratio) || 0;
  for (const tone of q.tones) {
    if (tone === 'minimalist') {
      s += nr >= 0.8 ? 4 : nr >= 0.6 ? 2.5 : nr >= 0.4 ? 1 : 0;
      if (styles.some(x => x === 'flat' || x === 'line' || x === 'text')) s += 2;
      if (i.monochrome) s += 2;
    } else if (tone === 'fresh') {
      if (['green', 'teal', 'yellow', 'blue'].some(k => fams.has(k))) s += 3;
      if (styles.some(x => x === 'style-mwa1j4ggya0' || x === 'flat')) s += 2;
    } else if (tone === 'tech') {
      if (['blue', 'purple', 'teal', 'black'].some(k => fams.has(k))) s += 3;
      if (styles.some(x => x === 'gradient' || x === '3d' || x === 'glass')) s += 1;
    } else if (tone === 'girly') {
      if (['pink', 'purple', 'white'].some(k => fams.has(k))) s += 3;
      if (styles.some(x => x === 'gradient' || x === 'skeuomorphic')) s += 1;
    } else if (tone === 'premium') {
      if (nr >= 0.6) s += 2;
      if (['black', 'gray', 'white'].some(k => fams.has(k))) s += 1;
      if (styles.some(x => x === 'text' || x === 'line')) s += 1;
    } else if (tone === 'retro') {
      if (['yellow', 'orange', 'red'].some(k => fams.has(k))) s += 2;
      if (styles.some(x => x === 'text' || x === 'style-mwa1j4ggya0')) s += 2;
    }
  }
  s += (Date.parse(i.updatedAt || '') || 0) / 1e14; /* 极小的更新时间平局权重 */
  return { s, textScore, textHit };
}

/* 复用 icons.json 做本地检索；返回按相关度排序、按 slug 去重后的图标 */
function searchIcons(q, idx) {
  const all = Array.isArray(idx && idx.icons) ? idx.icons : [];
  const hasText = q.groups && q.groups.length > 0;
  const hasHard = q.styles.length > 0 || q.monochrome || q.colors.length > 0 || (q.tones && q.tones.length > 0);
  /* 先按应用 slug 去重（同一应用多个变体只留得分最高的那枚），再做集合收紧，避免「交集够不够」被变体数量骗到 */
  const bestBySlug = new Map();
  for (const i of all) {
    const r = scoreIcon(i, q);
    const cur = bestBySlug.get(i.slug);
    if (!cur || r.s > cur.r.s) bestBySlug.set(i.slug, { i, r });
  }
  const scored = Array.from(bestBySlug.values());

  /* 1. 决定候选池：文案有命中时用文案命中集（再尽量叠加黑白/颜色/风格）；否则按硬条件收紧 */
  let pool = scored;
  const hits = hasText ? scored.filter(x => x.r.textHit) : [];
  if (hasText && hits.length >= 2) {
    /* 文案命中足够多时，颜色/风格/气质只参与打分，不再硬性收窄（否则「蓝色玻璃记账」只剩 2 个）；
       只有「黑白单色」这种明确要求才做硬过滤，且仅在确实有单色命中时生效。 */
    pool = hits;
    if (q.monochrome) { const m = pool.filter(x => x.i.monochrome === true); if (m.length >= 1) pool = m; }
  } else if (hasHard) {
    let cur = scored;
    for (const cond of [
      x => !q.monochrome || x.i.monochrome === true,
      x => !q.styles.length || (x.i.styles || []).some(y => q.styles.includes(y)),
      x => !q.colors.length || q.colors.some(k => matchesColor(x.i, k)),
    ]) {
      const nx = cur.filter(cond);
      if (nx.length >= 4) cur = nx;
    }
    pool = cur;
  } else if (hasText) {
    /* 文案只有 0~1 个命中：保留候选集，靠颜色/风格/气质打分把它排到前面 */
    pool = scored;
  }
  /* 文案关键词在全库里一个都匹配不到，且没有颜色/风格/单色等条件：宁可返回空，也不拿随机图标凑数 */
  if (hasText && hits.length === 0 && !hasHard) return [];
  /* 2. 过滤 + 排序 */
  const list = pool.filter(x => {
    if (hasText && hits.length >= 2) return x.r.textHit;
    if (hasText && hits.length > 0) return true;
    if (!hasText && !hasHard) return false;
    return true;
  });
  list.sort((a, b) => b.r.s - a.r.s);
  const out = [];
  for (const x of list) {
    const i = x.i;
    out.push({
      app: i.app, slug: i.slug, url: i.url, thumb: i.thumb, hd: i.hd,
      palette: i.palette, styles: i.styleLabels || i.styles, categories: i.categories,
      monochrome: i.monochrome === true, score: Math.round(x.r.s * 10) / 10,
    });
    if (out.length >= (q.limit || RESULT_LIMIT)) break;
  }
  return out;
}

/* 让模型写一句简短中文说明（可选，仅 Gemini 开启时） */
async function summarize(question, count, key) {
  try {
    const prompt = `用户问：「${question}」。你在图标库里找到了 ${count} 个匹配结果。用一句简短中文（不超过30字）说明找到了什么，不要列表、不要 Markdown。`;
    const r = await fetch(GEMINI_URL + '?key=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 60 } }),
    });
    if (!r.ok) return '';
    const j = await r.json();
    return ((j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts
      && j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text) || '').trim();
  } catch (e) { return ''; }
}

export async function onRequest(ctx) {
  const req = ctx.request;
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'Method Not Allowed' }, 405);
  const env = ctx.env || {};
  let body;
  try { body = await req.json(); } catch (e) { return reply({ error: '请求格式错误' }, 400); }
  const question = String(body.question || '').trim().slice(0, 200);
  if (!question) return reply({ error: '请输入问题' }, 400);

  const local = localQuery(question);
  let query = local, engine = 'local', model = '', aiError = '';
  const aiBound = !!(env.AI && typeof env.AI.run === 'function');
  const localStrong = local.confidence === 'strong';
  /* 本地词表已经看懂时直接用本地结果（0 延迟、稳定）；只有本地没把握时才问模型 */
  if (!localStrong && aiBound && env.AI_ENABLE !== '0') {
    const candidates = env.AI_MODEL ? [env.AI_MODEL] : [DEFAULT_WORKERS_MODEL, WORKERS_FALLBACK_MODEL];
    for (const m of candidates) {
      try {
        const aiQ = await toWorkersAI(question, { ...env, AI_MODEL: m });
        query = mergeQuery(local, aiQ);
        engine = 'workers-ai';
        model = m;
        aiError = '';
        break;
      } catch (e) { aiError = String(e && e.message || e).slice(0, 200); }
    }
  }
  /* Gemini 为可选增强，默认关闭（Workers 出站到 Google 在部分环境 502） */
  if (engine === 'local' && !localStrong && env.GEMINI_API_KEY && env.GEMINI_ENABLE === '1') {
    try {
      const aiQ = await toQuery(question, env.GEMINI_API_KEY);
      query = mergeQuery(local, aiQ);
      engine = 'gemini';
      model = MODEL;
    } catch (e) { aiError = (aiError ? aiError + '; ' : '') + String(e && e.message || e).slice(0, 120); }
  }
  const usedAI = engine !== 'local';
  try {
    const res = await fetch(new URL('/icons.json', 'https://logoicon.cn'));
    if (!res.ok) throw new Error('索引读取失败 HTTP ' + res.status);
    const idx = await res.json();
    const items = searchIcons(query, idx);
    const summary = items.length ? ('找到 ' + items.length + ' 个匹配图标') : '没找到匹配的图标，换个说法试试';
    return reply({ query, items, summary, count: items.length, ai: usedAI, engine, model, aiBound, ...(aiError ? { aiError } : {}) });
  } catch (e) {
    return reply({ error: '检索暂时不可用：' + (e && e.message ? e.message : '未知错误') }, 502);
  }
}

export { localQuery, mergeQuery, searchIcons, normalizeModelQuery };
