'use strict';
// 职责：核心工具：DOM 查询、转义、toast、时间 / 路径 / 大小格式化、Agent 官方图标
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
  claude: 'Claude Code', codex: 'Codex CLI', opencode: 'OpenCode', grok: 'Grok CLI',
  codebuddy: 'CodeBuddy', copilot: 'GitHub Copilot', 'workbuddy-ai': 'WorkBuddy 国际版',
  workbuddy: 'WorkBuddy 国内版', trae: 'Trae / TRAE CN', qoder: 'Qoder', zcode: 'Zcode',
  gemini: 'Gemini CLI', qwen: 'Qwen Code', iflow: 'iFlow CLI', cursor: 'Cursor',
  windsurf: 'Windsurf', cline: 'Cline', roo: 'Roo Code', kilocode: 'Kilo Code',
  continue: 'Continue', amp: 'Amp', kiro: 'Kiro', warp: 'Warp',
  droid: 'Factory Droid', augment: 'Augment Code', junie: 'Junie', zed: 'Zed'
};
function agentIconSrc(id) { return '../../assets/agents/' + (AGENT_ICON_FILES[id] || (id + '.svg')); }
function agentIconImg(id, name, cls) {
  if (!id || id === 'shared') return '';
  const nm = name || AGENT_ICON_NAMES[id] || id;
  return `<img class="agent-ico${cls ? ' ' + cls : ''}" src="${esc(agentIconSrc(id))}" alt="${esc(nm)}" title="${esc(nm)}" draggable="false">`;
}
function renderMcpAgentIcons() {
  const el = $('#mcpAgentIcons');
  if (!el) return;
  el.innerHTML = Object.keys(AGENT_ICON_FILES).map((id) => `<span class="mcp-agent-chip">${agentIconImg(id, AGENT_ICON_NAMES[id])}</span>`).join('');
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
