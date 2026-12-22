'use strict';
// 记忆合并：调用大模型接口（OpenAI 兼容 / Anthropic Messages）把多 Agent 记忆合并精简成一份通用全局记忆
const { MARKER } = require('./agents');

// 模型列表以官方文档为准（2026-12 逐家核对）：
// DeepSeek: https://api-docs.deepseek.com/zh-cn/quick_start/pricing  （deepseek-chat / deepseek-reasoner 已于 2026-07-24 停用）
// OpenAI:   https://developers.openai.com/api/docs/models
// Gemini:   https://ai.google.dev/gemini-api/docs/models 与 /openai（OpenAI 兼容端点）
// Anthropic:https://docs.anthropic.com/en/docs/about-claude/models/overview（原生 Messages API）
// xAI:      https://docs.grok.com/developers/models
// Mistral:  https://docs.mistral.ai/models/
// Groq:     https://console.groq.com/docs/models
// OpenRouter: https://openrouter.ai/api/v1/models
const PROVIDERS = {
  // ---- 按全球流行度排序（PROVIDER_ORDER）：最流行的在最上面最左边 ----
  openai: {
    id: 'openai', name: 'OpenAI', shortName: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.2-sol',
    keyUrl: 'https://platform.openai.com/api-keys',
    models: [
      { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol（推荐）' },
      { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
      { id: 'gpt-6.1-terra', label: 'gpt-6.1-terra' },
      { id: 'gpt-6-luna', label: 'gpt-6-luna' }
    ]
  },
  gemini: {
    id: 'gemini', name: 'Google Gemini', shortName: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-helium',
    keyUrl: 'https://aistudio.google.com/apikey',
    models: [
      { id: 'gemini-helium', label: 'gemini-helium（均衡 · 推荐）' },
      { id: 'gemini-4-carbon', label: 'gemini-4-carbon（最强推理）' },
      { id: 'gemini-4-neon', label: 'gemini-4-neon（快速前沿）' },
      { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash' },
      { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite（轻量快速）' }
    ]
  },
  anthropic: {
    id: 'anthropic', name: 'Anthropic Claude', shortName: 'Claude', api: 'anthropic',
    baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-6',
    keyUrl: 'https://platform.claude.com/settings/keys',
    models: [
      { id: 'claude-sonnet-5-6', label: 'claude-sonnet-5-6（均衡 · 推荐）' },
      { id: 'claude-opus-5-6', label: 'claude-opus-5-6（旗舰）' },
      { id: 'claude-fable-5-2', label: 'claude-fable-5-2（深度推理）' },
      { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5（轻量快速）' }
    ]
  },
  deepseek: {
    id: 'deepseek', name: 'DeepSeek', shortName: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    models: [
      { id: 'deepseek-flash', label: 'deepseek-flash（V4.1 · 推荐）' },
      { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro（V4 Pro）' }
    ]
  },
  xai: {
    id: 'xai', name: 'xAI Grok', shortName: 'Grok', baseUrl: 'https://api.x.ai/v1', model: 'grok-4.7',
    keyUrl: 'https://console.x.ai/',
    models: [
      { id: 'grok-4.7', label: 'grok-4.7（旗舰 · 推荐）' },
      { id: 'grok-4.20', label: 'grok-4.20（高性价比）' }
    ]
  },
  // ---- 国产模型预设（模型名于 2026-12-17 逐家核对官方文档，核对记录见 docs/sdd/implement-v2.0.md） ----
  qwen: {
    id: 'qwen', name: '通义千问（阿里云百炼）', shortName: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus',
    keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1',
    models: [
      { id: 'qwen-plus', label: 'qwen-plus（均衡 · 推荐）' },
      { id: 'qwen3.8-flash', label: 'qwen3.8-flash（轻量快速）' },
      { id: 'qwen4-max', label: 'qwen4-max（旗舰）' },
      { id: 'qwen3.8-max', label: 'qwen3.8-max' },
      { id: 'qwen-flash', label: 'qwen-flash' },
      { id: 'qwen-max', label: 'qwen-max' },
      { id: 'qwen-long', label: 'qwen-long（长文本）' }
    ]
  },
  mistral: {
    id: 'mistral', name: 'Mistral AI', shortName: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', model: 'mistral-large-4-0',
    keyUrl: 'https://console.mistral.ai/api-keys',
    models: [
      { id: 'mistral-large-4-0', label: 'Mistral Large 4（旗舰 · 推荐）' },
      { id: 'mistral-5-flash', label: 'Mistral 5 Flash（均衡）' },
      { id: 'mistral-5-nano', label: 'Mistral 5 Nano（轻量快速）' }
    ]
  },
  groq: {
    id: 'groq', name: 'Groq', shortName: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b',
    keyUrl: 'https://console.groq.com/keys',
    models: [
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B（推荐）' },
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B（轻量快速）' },
      { id: 'qwen/qwen3.8-27b', label: 'Qwen3.8-27B' },
      { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
      { id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B（极速）' }
    ]
  },
  openrouter: {
    id: 'openrouter', name: 'OpenRouter', shortName: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-6.3-astra',
    keyUrl: 'https://openrouter.ai/keys',
    models: [
      { id: 'openai/gpt-6.3-astra', label: 'OpenAI: GPT-6.3 Astra（推荐）' },
      { id: 'anthropic/claude-sonnet-5.6', label: 'Anthropic: Claude Sonnet 5.6' },
      { id: 'anthropic/claude-opus-5.6', label: 'Anthropic: Claude Opus 5.6' },
      { id: 'google/gemini-helium', label: 'Google: Gemini Helium' },
      { id: 'deepseek/deepseek-v4.1-flash-1214', label: 'DeepSeek: V4.1 Flash' },
      { id: 'mistralai/mistral-5-flash', label: 'Mistral: Mistral 5 Flash' },
      { id: 'qwen/qwen4-35b-a3b', label: 'Qwen: Qwen4 35B A3B' }
    ]
  },
  moonshot: {
    id: 'moonshot', name: 'Kimi（Moonshot）', shortName: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k3.1-pro',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    models: [
      { id: 'kimi-k3.1-pro', label: 'kimi-k3.1-pro（旗舰 · 推荐）' },
      { id: 'kimi-k3', label: 'kimi-k3' }
    ]
  },
  zhipu: {
    id: 'zhipu', name: '智谱 GLM', shortName: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-5.4',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    models: [
      { id: 'glm-5.4', label: 'glm-5.4（旗舰 · 推荐）' },
      { id: 'glm-5.3-flash', label: 'glm-5.3-flash（轻量快速）' },
      { id: 'glm-5.2', label: 'glm-5.2' },
      { id: 'glm-5', label: 'glm-5' }
    ]
  },
  doubao: {
    id: 'doubao', name: '豆包（火山方舟）', shortName: '豆包', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-2-1-turbo-260628',
    keyUrl: 'https://ark.volcengine.com/region:cn-beijing/apikey',
    models: [
      { id: 'doubao-seed-2-1-turbo-260628', label: 'Doubao-Seed-2.1-turbo（均衡 · 推荐）' },
      { id: 'doubao-seed-2-1-pro-260915', label: 'Doubao-Seed-2.1-pro（旗舰）' },
      { id: 'doubao-seed-2-1-lite-260915', label: 'Doubao-Seed-2.1-lite（轻量）' },
      { id: 'doubao-seed-evolving', label: 'Doubao-Seed-Evolving（Coding & Agent）' }
    ]
  },
  minimax: {
    id: 'minimax', name: 'MiniMax', shortName: 'MiniMax', baseUrl: 'https://api.minimaxi.com/v1', model: 'MiniMax-M3',
    keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    models: [
      { id: 'MiniMax-M3', label: 'MiniMax-M3（旗舰 · 推荐）' },
      { id: 'MiniMax-M3.1-Flash', label: 'MiniMax-M3.1-Flash（轻量快速）' },
      { id: 'MiniMax-M2.5', label: 'MiniMax-M2.5' }
    ]
  },
  siliconflow: {
    id: 'siliconflow', name: '硅基流动 SiliconFlow', shortName: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V4-Pro-0813',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    models: [
      { id: 'deepseek-ai/DeepSeek-V4-Pro-0813', label: 'DeepSeek-V4-Pro-0813（推荐）' },
      { id: 'deepseek-ai/DeepSeek-V4-Flash', label: 'DeepSeek-V4-Flash（轻量快速）' },
      { id: 'deepseek-ai/DeepSeek-V3.2', label: 'DeepSeek-V3.2' },
      { id: 'Qwen/Qwen3.6-27B', label: 'Qwen3.6-27B（低价）' }
    ]
  },
  custom: {
    id: 'custom', name: '自定义（OpenAI 兼容）', shortName: '自定义', baseUrl: '', model: '', keyUrl: '', models: []
  }
};

// 服务商展示顺序（2026-12-22 按全球流行度排序）：设置 / 向导的服务商按钮按此顺序排列，最流行的在最上面最左边；自定义固定最后
const PROVIDER_ORDER = [
  'openai', 'gemini', 'anthropic', 'deepseek', 'xai',
  'qwen', 'mistral', 'groq', 'openrouter',
  'moonshot', 'zhipu', 'doubao', 'minimax', 'siliconflow', 'custom'
];

// 旧模型名迁移：已停用 / 旧代际的名字自动换成当前可用模型（返回值保证在对应 provider 的 models 列表中）
const LEGACY_MODELS = {
  deepseek: [
    [/^(deepseek-chat|deepseek-v4-flash|deepseek-v4-flash-vision-exp)$/i, 'deepseek-flash'],
    [/^deepseek-reasoner$/i, 'deepseek-v4-pro']
  ],
  openai: [
    [/^(gpt-4o-mini|gpt-5|gpt-5-mini)$/i, 'gpt-6.2-sol']
  ],
  gemini: [
    [/^gemini-2\.5-pro$/i, 'gemini-3.8-flash'],
    [/^gemini-2\.5-flash$/i, 'gemini-3.5-flash-lite'],
    [/^gemini-4-argon$/i, 'gemini-4-carbon']
  ],
  anthropic: [
    [/^claude-3/i, 'claude-sonnet-5-6'],
    [/^claude-sonnet-4/i, 'claude-sonnet-5-6'],
    [/^claude-opus-4/i, 'claude-opus-5-6'],
    [/^claude-haiku-4/i, 'claude-haiku-5-5']
  ],
  xai: [
    [/^grok-3/i, 'grok-4.7']
  ],
  mistral: [
    [/^mistral-large-(1|2|3)/i, 'mistral-large-4-0'],
    [/^mistral-medium/i, 'mistral-large-4-0']
  ],
  qwen: [
    [/^qwen-turbo$/i, 'qwen-flash'],
    [/^qwen3\.5-plus(-.*)?$/i, 'qwen3.8-flash'],
    [/^qwen3\.5-397b-a17b$/i, 'qwen3.8-flash']
  ],
  moonshot: [
    [/^moonshot-v1-/i, 'kimi-k3.1-pro'],
    [/^kimi-k2/i, 'kimi-k3.1-pro']
  ],
  zhipu: [
    [/^glm-4(\.\d+)?-flash/i, 'glm-5.3-flash'],
    [/^glm-4/i, 'glm-5.4']
  ],
  doubao: [
    [/^(doubao-1-5-|doubao-pro-|doubao-lite-|doubao-seed-1-)/i, 'doubao-seed-2-1-turbo-260628']
  ],
  minimax: [
    [/^(abab|MiniMax-Text-01|MiniMax-M1|MiniMax-M2(\.\d+)?$)/i, 'MiniMax-M3']
  ],
  siliconflow: [
    [/^deepseek-ai\/DeepSeek-V4-Pro$/i, 'deepseek-ai/DeepSeek-V4-Pro-0813'],
    [/^deepseek-ai\/DeepSeek-V3$/i, 'deepseek-ai/DeepSeek-V4-Pro-0813'],
    [/^Qwen\/Qwen2\.5-/i, 'Qwen/Qwen3.6-27B']
  ]
};

function migrateModel(provider, model) {
  const p = PROVIDERS[provider];
  if (p && p.models && p.models.length) {
    const m = typeof model === 'string' ? model.trim() : '';
    if (!m) return p.model;
    const rules = LEGACY_MODELS[provider] || [];
    for (const [re, target] of rules) {
      if (re.test(m)) return target;
    }
    if (provider === 'siliconflow') {
      // 硅基流动模型 ID 大小写敏感，但旧写法小写也能容错
      const lower = m.toLowerCase();
      if (lower.startsWith('minimaxai/minimax-m2')) return 'MiniMax-M3';
    }
    return m;
  }
  return model;
}

const KIND_ORDER = { global: 0, identity: 1, auto: 2 };

function buildSourceText(scan, limits) {
  const perFile = (limits && limits.perFile) || 14000;
  const total = (limits && limits.total) || 85000;
  const items = [];
  for (const agent of scan.agents) {
    for (const f of agent.files) items.push({ agent, file: f });
  }
  items.sort((a, b) => (KIND_ORDER[a.file.kind] ?? 9) - (KIND_ORDER[b.file.kind] ?? 9));

  let used = 0, truncated = 0, included = 0;
  const blocks = [];
  for (const it of items) {
    let content = it.file.content;
    if (content.length > perFile) { content = content.slice(0, perFile) + '\n…（已截断）'; truncated++; }
    if (used + content.length > total) { truncated++; continue; }
    used += content.length; included++;
    blocks.push(`### 来源：${it.agent.name} · ${it.file.label}\n路径：${it.file.path}\n\n${content}`);
  }
  return { text: blocks.join('\n\n---\n\n'), included, truncated };
}

function buildMessages(scan) {
  const { text, included, truncated } = buildSourceText(scan);
  const system = [
    '你是一名专业的「个人记忆整理助手」。用户会给你来自多个 AI Agent 的全局记忆文件原文（Markdown）。',
    '请把它们合并、去重、精简为一份通用的全局记忆 Markdown 文档。',
    '',
    '要求：',
    '1. 只保留长期稳定的信息：用户身份与背景、技术栈、项目与学习计划、沟通偏好、协作方式、边界与个人偏好、常用路径。',
    '2. 删除临时状态、一次性任务细节、过期动态（例如"当前正在调试某个 bug"）与重复内容。',
    '3. 不同来源冲突时：更具体或带更新日期的优先；无法判断时保留并简短标注分歧。',
    '4. 绝不编造来源中没有的事实；不遗漏关键偏好与硬性约束（尤其是隐私脱敏要求、文件落点要求、禁止事项）。',
    '5. 输出中文 Markdown：用 ## 分节 + 列表，结构清晰、紧凑，总长度控制在 3000–6000 字。',
    '6. 直接输出 Markdown 正文，不要解释，不要用 ``` 代码块围栏。'
  ].join('\n');

  const user = `以下是从 ${scan.agents.length} 个 Agent 扫描到的 ${included} 个记忆文件${truncated ? `（另有 ${truncated} 个因长度限制被截断或省略）` : ''}，请整理成一份通用全局记忆：\n\n${text}`;
  return { system, user, included, truncated };
}

function stripFences(text) {
  let t = (text || '').trim();
  t = t.replace(/^```(?:markdown|md)?\s*\n/i, '').replace(/\n```\s*$/i, '');
  return t.trim();
}

function friendlyError(status, bodyText) {
  if (status === 401 || status === 403) return 'API Key 无效或无权限（HTTP ' + status + '），请检查 Key 是否正确、是否已开通该模型。';
  if (status === 404) return '接口地址或模型不存在（HTTP 404），请检查 Base URL 与模型名称。';
  if (status === 429) return '请求过于频繁或账户额度不足（HTTP 429），请稍后重试或检查余额。';
  if (status >= 500) return '模型服务暂时不可用（HTTP ' + status + '），请稍后重试。';
  const snippet = (bodyText || '').slice(0, 200);
  return '请求失败（HTTP ' + status + '）：' + snippet;
}

function isAnthropic(opts) {
  const o = opts || {};
  if (o.provider === 'anthropic') return true;
  return /(^|\/\/)api\.anthropic\.com(\/|$)/i.test(String(o.baseUrl || ''));
}

// Anthropic 原生 Messages API（x-api-key + anthropic-version；system 放顶层；解析 content[].text）
async function callAnthropicChat({ apiKey, baseUrl, model, messages, maxTokens = 4096, timeoutMs = 180000 }) {
  if (!apiKey) throw new Error('缺少 API Key');
  if (!baseUrl) throw new Error('缺少 Base URL');
  if (!model) throw new Error('缺少模型名称');
  const root = String(baseUrl).trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
  const url = root + '/v1/messages';
  const list = Array.isArray(messages) ? messages : [];
  const system = list.filter((m) => m && m.role === 'system').map((m) => String(m.content || '')).join('\n\n');
  const rest = list.filter((m) => m && m.role !== 'system').map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content == null ? '' : m.content)
  }));
  const body = { model, max_tokens: maxTokens, messages: rest };
  if (system) body.system = system;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res, text;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    text = await res.text();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('请求超时（' + Math.round(timeoutMs / 1000) + ' 秒），请检查网络或稍后重试。');
    throw new Error('网络请求失败：' + (e && e.message ? e.message : String(e)));
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(friendlyError(res.status, text));
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('接口返回不是合法 JSON：' + text.slice(0, 120)); }
  const content = (Array.isArray(data.content) ? data.content : [])
    .filter((b) => b && b.type === 'text')
    .map((b) => String(b.text || ''))
    .join('');
  if (!content.trim()) throw new Error('模型返回内容为空，请重试或更换模型。');
  return { content, usage: data.usage || null, model: data.model || model };
}

async function callChat(opts) {
  if (isAnthropic(opts)) return callAnthropicChat(opts || {});
  const { apiKey, baseUrl, model, messages, temperature = 0.2, maxTokens = 4096, timeoutMs = 180000 } = opts || {};
  if (!apiKey) throw new Error('缺少 API Key');
  if (!baseUrl) throw new Error('缺少 Base URL');
  if (!model) throw new Error('缺少模型名称');
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res, text;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + apiKey },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens, stream: false }),
      signal: ctrl.signal
    });
    text = await res.text();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('请求超时（' + Math.round(timeoutMs / 1000) + ' 秒），请检查网络或稍后重试。');
    throw new Error('网络请求失败：' + (e && e.message ? e.message : String(e)));
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(friendlyError(res.status, text));
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('接口返回不是合法 JSON：' + text.slice(0, 120)); }
  const msg = data.choices && data.choices[0] && data.choices[0].message;
  let content = msg && msg.content;
  if (Array.isArray(content)) content = content.map((p) => (typeof p === 'string' ? p : p.text || '')).join('');
  if (!content || !String(content).trim()) throw new Error('模型返回内容为空，请重试或更换模型。');
  return { content: String(content), usage: data.usage || null, model: data.model || model };
}

async function consolidateWithAI({ apiKey, baseUrl, model, scan, provider }) {
  const { system, user } = buildMessages(scan);
  const r = await callChat({
    apiKey, baseUrl, model, provider,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
  });
  let body = stripFences(r.content);
  if (body.length < 80) throw new Error('模型返回内容过短，整理失败，请重试。');
  // 去掉模型可能自带的标题，统一由 composeDocument 生成
  body = body.replace(/^#\s+全局记忆[^\n]*\n+/i, '');
  return { body, usage: r.usage, model: r.model };
}

function localMerge(scan) {
  const parts = [];
  for (const agent of scan.agents) {
    const blocks = [];
    for (const f of agent.files) {
      if (f.kind === 'auto') continue; // 本地拼接只用全局记忆，避免过长
      blocks.push(`### ${f.label}\n路径：\`${f.path}\`\n\n${f.content}`);
    }
    if (blocks.length) parts.push(`## ${agent.name}\n\n${blocks.join('\n\n')}`);
  }
  const body = parts.join('\n\n');
  return { body: body || '（未找到可用的全局记忆文件）', usage: null, model: 'local-merge' };
}

function composeDocument(body, meta) {
  const date = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const m = meta || {};
  const lines = [
    MARKER,
    '# 全局记忆（通用版）',
    '',
    `> 由 AgentNexus 于 ${stamp} ${m.usedAI ? 'AI 整理' : '本地拼接'} · 来源：${m.agentCount || 0} 个 Agent / ${m.fileCount || 0} 个记忆文件${m.model ? ' · 模型：' + m.model : ''}`,
    '> 适用于所有 AI Agent：当前对话的明确要求优先于本文件；项目目录内更具体的 `AGENTS.md` / `CLAUDE.md` 优先于本文件。',
    '> 只在与任务相关时引用，不要机械复述；"学习过/接触过"不代表熟练，不要无依据假设掌握程度。',
    ''
  ];
  return lines.join('\n') + body.trim() + '\n';
}

module.exports = { PROVIDERS, PROVIDER_ORDER, migrateModel, buildSourceText, buildMessages, callChat, callAnthropicChat, consolidateWithAI, localMerge, composeDocument, stripFences };
