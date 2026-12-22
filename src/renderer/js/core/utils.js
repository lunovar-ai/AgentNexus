'use strict';
// 职责：核心工具：DOM 查询、转义、toast、时间 / 路径 / 大小格式化、Agent 官方图标
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// 全局统一的删除图标（FR-84）：垃圾桶线稿，配合 .icon-del 使用
const ICON_TRASH = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>';
/* ===================== Agent 官方图标（本地 assets/agents/，离线可用） ===================== */
const AGENT_ICON_FILES = {
  claude: 'claude.svg', codex: 'codex.svg', opencode: 'opencode.svg', grok: 'grok.svg',
  codebuddy: 'codebuddy.svg', copilot: 'copilot.svg', 'workbuddy-ai': 'workbuddy-ai.svg',
  workbuddy: 'workbuddy.svg', trae: 'trae.svg', qoder: 'qoder.svg', zcode: 'zcode.svg',
  gemini: 'gemini.svg', qwen: 'qwen.svg', iflow: 'iflow.png', cursor: 'cursor.svg',
  windsurf: 'windsurf.svg', cline: 'cline.svg', roo: 'roo.svg', kilocode: 'kilocode.svg',
  continue: 'continue.png', amp: 'amp.svg', kiro: 'kiro.svg',
  warp: 'warp.svg', droid: 'droid.png', augment: 'augment.png',
  junie: 'junie.svg', zed: 'zed.svg'
};
const AGENT_ICON_NAMES = {
  claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', grok: 'Grok Build TUI',
  codebuddy: 'WorkBuddy Code', copilot: 'GitHub Copilot', 'workbuddy-ai': 'WorkBuddy 国际版',
  workbuddy: 'WorkBuddy 国内版', trae: 'TRAE', qoder: 'Qoder IDE', zcode: 'Zcode',
  gemini: 'Antigravity', qwen: 'Qwen Code', iflow: 'iFlow CLI', cursor: 'Grok Build 桌面版',
  windsurf: 'Devin Desktop', cline: 'Cline', roo: 'Roo Code', kilocode: 'Kilo Code',
  continue: 'Continue', amp: 'Amp', kiro: 'Kiro', warp: 'Warp',
  droid: 'Factory Droid', augment: 'Augment Code', junie: 'Junie', zed: 'Zed'
};
// FR-87：MCP 页「支持的 Agent」图标墙按流行度排序（2026-12-22）：最流行的在最上面最左边（9 列网格从左到右、从上到下）
const AGENT_WALL_ORDER = [
  'claude', 'codex', 'copilot', 'gemini', 'cursor', 'opencode', 'qwen', 'cline', 'windsurf',
  'roo', 'kilocode', 'continue', 'workbuddy-ai', 'workbuddy', 'codebuddy', 'trae', 'kiro', 'amp',
  'grok', 'droid', 'junie', 'zed', 'qoder', 'iflow', 'zcode', 'warp', 'augment'
];
// 按流行度顺序排列给定 id 列表；未列出的排在最后并保持原有相对顺序
function orderedAgentWallIds(keys) {
  const rank = new Map(AGENT_WALL_ORDER.map((id, i) => [id, i]));
  const rankOf = (id) => (rank.has(id) ? rank.get(id) : 999);
  return (keys || []).slice().sort((a, b) => rankOf(a) - rankOf(b));
}
function agentIconSrc(id) { return '../../assets/agents/' + (AGENT_ICON_FILES[id] || (id + '.svg')); }
function agentIconImg(id, name, cls) {
  if (!id || id === 'shared') return '';
  const nm = name || AGENT_ICON_NAMES[id] || id;
  return `<img class="agent-ico${cls ? ' ' + cls : ''}" src="${esc(agentIconSrc(id))}" alt="${esc(nm)}" title="${esc(nm)}" draggable="false">`;
}
function renderMcpAgentIcons() {
  const el = $('#mcpAgentIcons');
  if (!el) return;
  el.innerHTML = orderedAgentWallIds(Object.keys(AGENT_ICON_FILES)).map((id) => `<span class="mcp-agent-chip">${agentIconImg(id, AGENT_ICON_NAMES[id])}</span>`).join('');
}

let toastTimer = null;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 3600);
}

function fmtTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function shortPath(p) {
  const home = (S.info && S.info.home) || '';
  if (home && p && p.startsWith(home)) return '~' + p.slice(home.length);
  return p || '';
}

function fmtSize(n) {
  if (n == null) return '';
  if (n < 1024) return n + ' B';
  return (n / 1024).toFixed(1) + ' KB';
}

function trashWord() {
  return S.info && S.info.platform === 'win32' ? '回收站' : '废纸篓';
}

// 通用分页器：渲染「上一页 / 页码 / 下一页」按钮（data-page 为 0 基页码）
function pagerHtml(total, page, pageSize) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const cur = Math.min(Math.max(1, (Number(page) || 0) + 1), pages);
  const nums = [];
  const add = (n) => { if (n >= 1 && n <= pages && !nums.includes(n)) nums.push(n); };
  add(1); add(pages);
  for (let i = cur - 1; i <= cur + 1; i++) add(i);
  nums.sort((a, b) => a - b);
  let btns = '';
  let prev = 0;
  for (const n of nums) {
    if (prev && n - prev > 1) btns += '<span class="pager-gap">…</span>';
    btns += `<button class="pager-btn${n === cur ? ' active' : ''}" data-page="${n - 1}" type="button">${n}</button>`;
    prev = n;
  }
  return `<button class="pager-btn pager-nav" data-page="${cur - 2}" type="button"${cur <= 1 ? ' disabled' : ''}>上一页</button>${btns}<button class="pager-btn pager-nav" data-page="${cur}" type="button"${cur >= pages ? ' disabled' : ''}>下一页</button>`;
}

// 结果提示框显隐：连同外层 .swipe-row 一起显示 / 隐藏，避免隐藏后仍占位或高度不匹配
function showNoticeBox(id) {
  const box = document.getElementById(id);
  if (!box) return;
  box.classList.remove('hidden');
  const row = box.closest('.swipe-row');
  if (row) row.classList.remove('hidden');
}
function hideNoticeBox(id) {
  const box = document.getElementById(id);
  if (!box) return;
  box.classList.add('hidden');
  const row = box.closest('.swipe-row');
  if (row) row.classList.add('hidden');
}
