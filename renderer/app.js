'use strict';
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
function agentIconSrc(id) { return '../assets/agents/' + (AGENT_ICON_FILES[id] || (id + '.svg')); }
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

const S = {
  info: null,
  cfg: null,
  masterPath: '',
  masterExists: false,
  masterSize: 0,
  status: [],
  wiz: {
    step: 1, provider: 'deepseek', apiKey: '', memoryDir: '',
    scan: null, preview: null, busy: false, runId: 0, committed: false
  },
  plan: { plan: 'free' },
  schedule: null,
  native: { id: null, name: '', path: '', mode: '', confirm: false, tab: 'preview', files: [], currentPath: '', entryPath: '', entryExists: true },
  history: { versions: [], fromId: null, toId: null },
  sessions: { agentId: null, agentName: '', supported: true, list: [], filter: '', note: '', detailId: null },
  skills: {
    list: [], agents: [], total: 0, sourceTotal: 0, filter: '', agentFilter: '', loading: false,
    tab: 'installed', currentKey: '', detail: null, del: null,
    market: { query: '', results: [], loading: false, current: null, detail: null, targets: ['shared'] }
  },
  mcp: {
    list: [], agents: [], registry: [], total: 0, sourceTotal: 0, enabledCount: 0, errors: [],
    filter: '', agentFilter: '', loading: false, detail: null, currentKey: '', sourceId: '',
    tab: 'preview', reveal: false, addTransport: 'stdio', del: null, syncKey: '', trashCount: 0
  }
};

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

/* ===================== Markdown 渲染（预览弹窗 / 来源文件 / 引导页预览共用） ===================== */
// 用 marked 解析 + DOMPurify 净化：记忆文件里的原始 HTML、事件属性、脚本都会被过滤，
// 只保留安全的排版标签；依赖未加载时退回纯文本，保证内容始终可读。
const MD_FORBID_TAGS = ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'video', 'audio', 'svg', 'math'];
const MD_FORBID_ATTR = ['style', 'srcset', 'action', 'formaction'];

function mdToHtml(text) {
  const src = String(text == null ? '' : text);
  if (!window.marked || !window.DOMPurify) {
    return '<div class="md-fallback">' + esc(src) + '</div>';
  }
  const raw = window.marked.parse(src, { gfm: true, breaks: false });
  return window.DOMPurify.sanitize(raw, {
    FORBID_TAGS: MD_FORBID_TAGS,
    FORBID_ATTR: MD_FORBID_ATTR,
    ALLOW_DATA_ATTR: false
  });
}

function isMarkdownPath(p) {
  return !p || /\.(md|markdown|mdown|mkd|txt)$/i.test(String(p));
}

// 把内容渲染进容器：Markdown 按排版视图展示，非 Markdown 文件（如 json/ini）按等宽纯文本展示
function renderDocInto(el, text, filePath) {
  if (!el) return;
  const content = String(text == null ? '' : text);
  if (!content.trim()) {
    el.innerHTML = '<p class="md-empty">（空文件）</p>';
    return;
  }
  if (!isMarkdownPath(filePath)) {
    el.innerHTML = '<pre class="md-pre"><code>' + esc(content) + '</code></pre>';
    return;
  }
  el.innerHTML = mdToHtml(content);
  hardenMdLinks(el);
}

// 外链交给系统浏览器（避免 Electron 窗口被导航走）；相对路径 / 锚点在本地只读预览里没有意义，降级为纯文本
function hardenMdLinks(el) {
  el.querySelectorAll('a[href]').forEach((a) => {
    const href = (a.getAttribute('href') || '').trim();
    if (/^https?:\/\//i.test(href)) {
      a.setAttribute('href', href);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      a.setAttribute('title', href);
    } else {
      a.replaceWith(document.createTextNode(a.textContent || ''));
    }
  });
}

// 统一拦截渲染后 Markdown 里的链接：http(s) 用系统浏览器打开，其余不跳转
function bindMdLinkClicks() {
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest ? e.target.closest('.md-body a[href]') : null;
    if (!a) return;
    e.preventDefault();
    const href = (a.getAttribute('href') || '').trim();
    if (/^https?:\/\//i.test(href)) window.api.openExternal(href);
  });
}

// 按 app:info 返回的 PROVIDERS 动态生成服务商按钮（含国产模型预设）
function renderProviderButtons() {
  const provs = (S.info && S.info.providers) || {};
  const order = ['deepseek', 'qwen', 'moonshot', 'zhipu', 'doubao', 'minimax', 'siliconflow', 'openai', 'custom'];
  const ids = order.filter((id) => provs[id]).concat(Object.keys(provs).filter((id) => !order.includes(id)));
  const shortNames = {
    deepseek: 'DeepSeek', qwen: '通义千问', moonshot: 'Kimi', zhipu: '智谱 GLM',
    doubao: '豆包', minimax: 'MiniMax', siliconflow: '硅基流动', openai: 'OpenAI', custom: '自定义'
  };
  const label = (id) => shortNames[id] || (provs[id] && provs[id].name) || id;
  const seg = $('#providerSeg');
  if (seg) {
    seg.innerHTML = ids.map((id) => `<button type="button" data-provider="${esc(id)}">${esc(label(id))}</button>`).join('');
    $$('#providerSeg button').forEach((b) => b.addEventListener('click', () => applyProvider(b.dataset.provider, true)));
  }
  const sseg = $('#setProviderSeg');
  if (sseg) {
    sseg.innerHTML = ids.map((id) => `<button type="button" data-provider="${esc(id)}">${esc(label(id))}</button>`).join('');
    $$('#setProviderSeg button').forEach((b) => b.addEventListener('click', () => {
      $$('#setProviderSeg button').forEach((x) => x.classList.toggle('active', x === b));
      const prov = providerOf(b.dataset.provider);
      if (prov.baseUrl) $('#setBaseUrl').value = prov.baseUrl;
      fillModelControl('#setModel', '#setModelCustom', b.dataset.provider, prov.model || '');
    }));
  }
}

/* ===================== 启动 ===================== */
async function init() {
  S.info = await window.api.info();
  document.body.classList.add('platform-' + S.info.platform);
  renderProviderButtons();
  renderMcpAgentIcons();
  const c = await window.api.getConfig();
  S.cfg = c.cfg; S.masterPath = c.masterPath; S.masterExists = c.masterExists; S.masterSize = c.masterSize;
  if (!S.cfg.initialized) startWizard();
  else showDash();
}

/* ===================== 向导 ===================== */
function providerOf(id) {
  return (S.info && S.info.providers && S.info.providers[id]) || {};
}

// 填充模型控件：有官方模型列表用下拉框；自定义服务商用文本输入
function fillModelControl(selId, customId, providerId, selected) {
  const prov = providerOf(providerId);
  const models = prov.models || [];
  const sel = $(selId), custom = $(customId);
  if (!models.length) {
    sel.classList.add('hidden');
    sel.innerHTML = '';
    custom.classList.remove('hidden');
    custom.value = selected || '';
    return;
  }
  custom.classList.add('hidden');
  custom.value = '';
  sel.classList.remove('hidden');
  sel.innerHTML = models.map((m) => `<option value="${esc(m.id)}">${esc(m.label)}</option>`).join('');
  const want = models.some((m) => m.id === selected) ? selected : (prov.model || models[0].id);
  sel.value = want;
}

function readModel(selId, customId) {
  const sel = $(selId), custom = $(customId);
  return sel.classList.contains('hidden') ? custom.value.trim() : sel.value.trim();
}

function applyProvider(p, fillInputs) {
  S.wiz.provider = p;
  $$('#providerSeg button').forEach((b) => b.classList.toggle('active', b.dataset.provider === p));
  const prov = providerOf(p);
  const link = $('#keyLink');
  if (prov.keyUrl) {
    link.classList.remove('hidden');
    link.onclick = (e) => { e.preventDefault(); window.api.openExternal(prov.keyUrl); };
  } else {
    link.classList.add('hidden');
  }
  if (fillInputs) {
    $('#inBaseUrl').value = prov.baseUrl || '';
    fillModelControl('#inModel', '#inModelCustom', p, prov.model || '');
  }
}

// 第 4 步「切换启用」的前置条件：前 3 步必须全部完成
function missingForStep4() {
  const m = [];
  if (!S.wiz.apiKey) m.push('第 1 步 · 填写 API Key');
  if (!S.wiz.memoryDir) m.push('第 2 步 · 选择存放位置');
  if (!S.wiz.committed) m.push('第 3 步 · 整理记忆并点击「下一步：生成文件」');
  return m;
}

function renderPills() {
  const missing = missingForStep4();
  $$('#stepPills .step-pill').forEach((el) => {
    const i = Number(el.dataset.pill);
    const active = i === S.wiz.step;
    el.classList.toggle('active', active);
    el.classList.toggle('done', i < S.wiz.step || (i === 3 && S.wiz.committed));
    el.classList.toggle('locked', i === 4 && !active && missing.length > 0);
    el.setAttribute('role', 'button');
    el.tabIndex = 0;
    if (active) el.title = '当前步骤';
    else if (i === 4 && missing.length) el.title = '需先完成：' + missing.join('；');
    else el.title = '点击前往这一步';
  });
}

function handlePillClick(pill) {
  const i = Number(pill.dataset.pill);
  if (i === S.wiz.step) return;
  if (i === 4) {
    const missing = missingForStep4();
    if (missing.length) {
      toast('还不能进入「切换启用」，请先完成：' + missing.join('；'), true);
      pill.classList.remove('shake');
      void pill.offsetWidth;
      pill.classList.add('shake');
      return;
    }
  }
  goStep(i);
}

function startWizard() {
  $('#appShell').classList.add('hidden');
  $('#wizard').classList.remove('hidden');
  S.wiz.step = 1;
  S.wiz.provider = 'deepseek';
  S.wiz.apiKey = '';
  S.wiz.memoryDir = S.info.defaultMemoryDir;
  S.wiz.scan = null; S.wiz.preview = null; S.wiz.busy = false; S.wiz.runId++; S.wiz.committed = false;
  applyProvider('deepseek', true);
  $('#inApiKey').value = '';
  $('#inApiKey').type = 'password';
  $('#inModelCustom').value = '';
  $('#defaultDirHint').textContent =
    '默认存放在系统「文档」目录下的 AgentMemoryHub 文件夹（' +
    (S.info.platform === 'win32' ? '%USERPROFILE%\\Documents\\AgentMemoryHub' : '~/Documents/AgentMemoryHub') +
    '）：在访达 / 资源管理器里直接可见，方便随时打开和编辑，也会被系统备份。也可以点「更改位置…」改成任意文件夹。';
  $('#dirPath').textContent = S.wiz.memoryDir;
  $('#step4Path').textContent = S.wiz.memoryDir;
  $('#cfgPathHint').textContent = '经系统安全存储加密（Keychain / DPAPI），不写明文';
  $$('.wiz-step').forEach((el) => el.classList.toggle('hidden', Number(el.dataset.step) !== 1));
  renderPills();
}

// 步骤切换（支持任意回退）
function goStep(n) {
  const prev = S.wiz.step;
  // 从第 3 步往回退：丢弃尚未确认的预览，不写任何文件
  if (prev === 3 && n < 3) {
    S.wiz.runId++;
    S.wiz.preview = null; S.wiz.scan = null; S.wiz.busy = false;
    $('#s3Result').classList.add('hidden');
    $('#s3Error').classList.add('hidden');
    $('#s3Stats').classList.add('hidden');
    $('#s3Sources').classList.add('hidden');
    $('#btnStep3Next').disabled = true;
    $('#btnStep3Redo').disabled = true;
  }
  S.wiz.step = n;
  $$('.wiz-step').forEach((el) => el.classList.toggle('hidden', Number(el.dataset.step) !== n));
  renderPills();
  if (n === 3 && !S.wiz.preview) enterStep3();
  if (n === 4) $('#step4Path').textContent = (S.wiz.preview && S.wiz.preview.masterPath) || (S.wiz.memoryDir + '/AGENTS.md');
  renderPills();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function setProg(id, cls, info) {
  const el = $('#' + id);
  el.classList.remove('active', 'done', 'error');
  if (cls) el.classList.add(cls);
  if (info !== undefined) {
    const span = el.querySelector('.small');
    if (span) span.textContent = info;
  }
}

function renderScan(scan) {
  $('#s3Agents').textContent = scan.agents.length;
  $('#s3Files').textContent = scan.totalFiles;
  $('#s3Chars').textContent = scan.totalChars >= 1000 ? (scan.totalChars / 1000).toFixed(1) + 'k' : String(scan.totalChars);
  $('#s3SourcesHint').textContent = `${scan.agents.length} 个 Agent · ${scan.totalFiles} 个文件`;
  $('#s3SourcesList').innerHTML = scan.agents.map((a) => `
    <details class="src-agent" open>
      <summary>
        <span class="caret">▶</span>
        <span class="dot" style="background:${esc(a.color)}"></span>
        <span>${esc(a.name)}</span>
        <span class="cnt">${a.files.length} 个文件</span>
      </summary>
      <ul class="src-files">
        ${a.files.map((f) => `<li class="src-file" role="button" tabindex="0" title="点击查看文件内容" data-path="${esc(f.path)}" data-agent="${esc(a.name)}" data-label="${esc(f.label)}"><span class="lab">${esc(f.label)}</span>${esc(shortPath(f.path))} <span class="sz">· ${fmtSize(f.size)}</span></li>`).join('')}
      </ul>
    </details>`).join('');
}

// 点击来源文件：在弹窗中查看内容（只读）
async function openSource(path, agent, label) {
  if (!path) return;
  try {
    const r = await window.api.readSource(path);
    if (!r.ok) { toast(r.error || '读取失败', true); return; }
    $('#sourceTitle').textContent = `${agent || '记忆文件'} · ${label || ''}`.trim();
    $('#sourcePath').textContent = r.path + ' · ' + fmtSize(r.size) + (r.truncated ? ' · 文件较大，仅显示前 300 KB' : '');
    renderDocInto($('#sourceBody'), r.content, r.path);
    $('#modalSource').dataset.path = r.path;
    $('#modalSource').classList.remove('hidden');
  } catch (e) {
    toast((e && e.message) || String(e), true);
  }
}

async function enterStep3() {
  S.wiz.scan = null; S.wiz.preview = null; S.wiz.busy = false; S.wiz.committed = false;
  renderPills();
  const run = ++S.wiz.runId;
  $('#s3Result').classList.add('hidden');
  $('#s3Error').classList.add('hidden');
  $('#s3Stats').classList.add('hidden');
  $('#s3Sources').classList.add('hidden');
  $('#s3Progress').classList.remove('hidden');
  $('#step3Title').textContent = '正在扫描各 Agent 的全局记忆…';
  $('#step3Lead').textContent = '扫描阶段只读，不会改动任何文件。';
  $('#btnStep3Next').disabled = true;
  $('#btnStep3Redo').disabled = true;
  $('#progScanInfo').textContent = '';
  $('#progAIInfo').textContent = '';
  setProg('progScan', 'active', '');
  setProg('progAI', '');
  const modelName = readModel('#inModel', '#inModelCustom') || S.cfg.model;
  $('#progAIText').textContent = `AI 合并与精简（${modelName}）`;

  try {
    const scan = await window.api.scan({ memoryDir: S.wiz.memoryDir });
    if (run !== S.wiz.runId) return;
    S.wiz.scan = scan;
    renderScan(scan);
    setProg('progScan', 'done', `找到 ${scan.agents.length} 个 Agent · ${scan.totalFiles} 个文件`);
    $('#s3Stats').classList.remove('hidden');
    $('#s3Sources').classList.remove('hidden');
    if (!scan.agents.length) {
      $('#step3Title').textContent = '没有扫描到任何记忆文件';
      $('#step3Lead').textContent = '请先确认至少安装并使用过一个 Agent，或返回上一步检查。';
      setProg('progAI', '');
      $('#btnStep3Redo').disabled = false;
      return;
    }
    await runPreview(run);
  } catch (e) {
    if (run !== S.wiz.runId) return;
    $('#step3Title').textContent = '扫描失败';
    $('#s3ErrText').textContent = (e && e.message) || String(e);
    $('#s3Error').classList.remove('hidden');
    $('#btnStep3Redo').disabled = false;
  }
}

async function runPreview(runArg) {
  const run = runArg || S.wiz.runId;
  S.wiz.busy = true; S.wiz.preview = null; S.wiz.committed = false;
  renderPills();
  $('#s3Error').classList.add('hidden');
  $('#s3Result').classList.add('hidden');
  $('#btnStep3Next').disabled = true;
  $('#btnStep3Redo').disabled = true;
  $('#progAIInfo').textContent = '';
  setProg('progAI', 'active');
  $('#step3Title').textContent = '正在整理记忆…';
  $('#step3Lead').textContent = '正在调用模型合并去重（仅生成预览，不会写入文件）。';
  try {
    const res = await window.api.previewMemory({
      provider: S.wiz.provider,
      apiKey: S.wiz.apiKey,
      baseUrl: $('#inBaseUrl').value.trim(),
      model: readModel('#inModel', '#inModelCustom'),
      memoryDir: S.wiz.memoryDir
    });
    if (run !== S.wiz.runId) return;
    S.wiz.busy = false;
    if (!res.ok) {
      setProg('progAI', res.aiFailed ? 'error' : '', '');
      $('#step3Title').textContent = res.aiFailed ? 'AI 整理失败' : '整理失败';
      $('#step3Lead').textContent = '别担心，你的原文件没有任何改动，也没有写入任何文件。';
      $('#s3ErrText').textContent = res.error || '未知错误';
      $('#btnStep3Retry').classList.toggle('hidden', !res.aiFailed);
      $('#s3Error').classList.remove('hidden');
      $('#btnStep3Redo').disabled = false;
      return;
    }
    S.wiz.preview = res;
    setProg('progAI', 'done', `完成 · ${res.model || 'AI'}`);
    $('#step3Title').textContent = '整理完成，等待你确认';
    $('#step3Lead').textContent = '已用 AI 合并去重并精简为一份通用全局记忆（目前仅预览，尚未写入文件）。';
    $('#s3Ok').textContent = `预览已生成：${res.agentCount} 个 Agent · ${res.fileCount} 个记忆文件 · ${(res.content.length / 1000).toFixed(1)}k 字符 · 模型 ${res.model || 'AI'}`;
    const s3Box = $('#s3Preview');
    renderDocInto(s3Box, res.content.slice(0, 3000));
    if (res.content.length > 3000) {
      const truncNote = document.createElement('div');
      truncNote.className = 'md-trunc';
      truncNote.textContent = '…（已截断，完整内容在写入文件后可查看）';
      s3Box.appendChild(truncNote);
    }
    const rbox = $('#s3Redact');
    const rhtml = redactBoxHtml(res.redactions, res.redactionPreview);
    if (rbox) {
      rbox.innerHTML = rhtml ? ('<div class="rt-head">整理前脱敏预览（原文不会发往模型，也不会写入通用版）</div>' + rhtml.replace(/^<div class="rt-head">.*?<\/div>/, '')) : '';
      rbox.classList.toggle('hidden', !rhtml);
    }
    $('#s3TargetPath').textContent = res.masterPath;
    $('#s3Result').classList.remove('hidden');
    $('#btnStep3Next').disabled = false;
    $('#btnStep3Redo').disabled = false;
  } catch (e) {
    if (run !== S.wiz.runId) return;
    S.wiz.busy = false;
    setProg('progAI', 'error');
    $('#step3Title').textContent = '整理失败';
    $('#s3ErrText').textContent = (e && e.message) || String(e);
    $('#btnStep3Retry').classList.remove('hidden');
    $('#s3Error').classList.remove('hidden');
    $('#btnStep3Redo').disabled = false;
  }
}

// 点击「下一步：生成文件」时才真正写入 AGENTS.md
async function commitAndNext() {
  const p = S.wiz.preview;
  if (!p) { toast('请先等待整理完成', true); return; }
  const btn = $('#btnStep3Next');
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span> 正在写入…';
  try {
    const r = await window.api.commitMaster({
      content: p.content, usedAI: p.usedAI, model: p.model,
      agentCount: p.agentCount, fileCount: p.fileCount,
      redactions: p.redactions, redactionPreview: p.redactionPreview,
      memoryDir: S.wiz.memoryDir
    });
    btn.textContent = oldText;
    if (!r.ok) { toast(r.error || '写入失败', true); btn.disabled = false; return; }
    S.wiz.committed = true;
    $('#step4Path').textContent = r.masterPath;
    toast('通用记忆已写入文件');
    goStep(4);
  } catch (e) {
    btn.textContent = oldText;
    btn.disabled = false;
    toast((e && e.message) || String(e), true);
  }
}

async function finishSwitch(toGlobal) {
  try {
    await window.api.finishOnboarding({
      provider: S.wiz.provider,
      apiKey: S.wiz.apiKey,
      baseUrl: $('#inBaseUrl').value.trim(),
      model: readModel('#inModel', '#inModelCustom'),
      memoryDir: S.wiz.memoryDir
    });
    if (toGlobal) {
      const r = await window.api.switchAll('global');
      if (!r.ok) { toast(r.error || '切换失败', true); return; }
      if (r.failed && r.failed.length) toast('部分切换失败：' + r.failed.map((f) => f.name || f.id).join('、'), true);
      else toast('已全部切换为通用记忆');
    } else {
      await window.api.switchAll('native');
      toast('已保持各自全局记忆，可随时在主界面切换');
    }
    await showDash();
  } catch (e) {
    toast((e && e.message) || String(e), true);
  }
}

function bindWizard() {
  $('#stepPills').addEventListener('click', (e) => {
    const pill = e.target.closest('.step-pill');
    if (pill) handlePillClick(pill);
  });
  $('#stepPills').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const pill = e.target.closest('.step-pill');
    if (!pill) return;
    e.preventDefault();
    handlePillClick(pill);
  });
  $$('#providerSeg button').forEach((b) => b.addEventListener('click', () => applyProvider(b.dataset.provider, true)));

  $('#inApiKey').addEventListener('input', () => {
    S.wiz.apiKey = $('#inApiKey').value.trim();
    renderPills();
  });

  $('#btnStep1Next').addEventListener('click', () => {
    const key = $('#inApiKey').value.trim();
    const base = $('#inBaseUrl').value.trim();
    const model = readModel('#inModel', '#inModelCustom');
    if (!key) { toast('请填写 API Key（整理仅支持 API Key 调用 AI）', true); return; }
    if (!base || !model) { toast('请填写 Base URL 并选择模型', true); return; }
    S.wiz.apiKey = key;
    renderPills();
    goStep(2);
  });
  $('#btnStep2Back').addEventListener('click', () => goStep(1));
  $('#btnChooseDir').addEventListener('click', async () => {
    const r = await window.api.chooseDir();
    if (r.ok) {
      S.wiz.memoryDir = r.dir;
      $('#dirPath').textContent = r.dir;
      $('#step4Path').textContent = r.dir;
    }
  });
  $('#btnStep2Next').addEventListener('click', () => goStep(3));
  $('#btnStep3Back').addEventListener('click', () => goStep(2));
  $('#btnStep3Retry').addEventListener('click', () => runPreview());
  $('#btnStep3Redo').addEventListener('click', () => runPreview());
  $('#btnStep3Next').addEventListener('click', commitAndNext);
  $('#btnStep4Back').addEventListener('click', () => goStep(3));
  $('#btnSwitchYes').addEventListener('click', () => finishSwitch(true));
  $('#btnSwitchNo').addEventListener('click', () => finishSwitch(false));

  // 第 3 步来源列表：点击文件查看内容 / 全部展开 / 全部折叠
  $('#s3SourcesList').addEventListener('click', (e) => {
    const li = e.target.closest('.src-file');
    if (!li) return;
    openSource(li.dataset.path, li.dataset.agent, li.dataset.label);
  });
  $('#s3SourcesList').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const li = e.target.closest('.src-file');
    if (!li) return;
    e.preventDefault();
    openSource(li.dataset.path, li.dataset.agent, li.dataset.label);
  });
  $('#btnExpandAll').addEventListener('click', () => {
    $$('#s3SourcesList details').forEach((d) => { d.open = true; });
  });
  $('#btnCollapseAll').addEventListener('click', () => {
    $$('#s3SourcesList details').forEach((d) => { d.open = false; });
  });

  // 来源文件内容弹窗
  $('#btnSourceClose').addEventListener('click', () => $('#modalSource').classList.add('hidden'));
  $('#modalSource').addEventListener('click', (e) => { if (e.target.id === 'modalSource') $('#modalSource').classList.add('hidden'); });
  $('#btnSourceOpenExternal').addEventListener('click', async () => {
    const p = $('#modalSource').dataset.path;
    if (!p) return;
    const r = await window.api.openSource(p);
    if (!r.ok) toast(r.error || '打开失败', true);
  });
}

/* ===================== 主面板 ===================== */
async function refreshConfig() {
  const c = await window.api.getConfig();
  S.cfg = c.cfg; S.masterPath = c.masterPath; S.masterExists = c.masterExists; S.masterSize = c.masterSize;
}
async function refreshStatus() {
  const r = await window.api.switchStatus();
  S.status = r.agents || [];
}

async function showDash() {
  $('#wizard').classList.add('hidden');
  $('#appShell').classList.remove('hidden');
  switchView('memory');
  await refreshConfig();
  await refreshPlan();
  await refreshStatus();
  renderDash();
}

/* ===================== 左侧导航：记忆管理 / Skill 管理 / MCP 管理（FR-40） ===================== */
const VIEW_META = {
  memory: { title: '记忆管理', sub: '全局记忆扫描、整理与一键切换' },
  skills: { title: 'Skill 管理', sub: '统一管理各 Agent 安装的 Skill' },
  mcp: { title: 'MCP 管理', sub: '统一管理各 Agent 的 MCP 服务器配置' }
};

function switchView(view) {
  const v = VIEW_META[view] ? view : 'memory';
  $$('.sidebar .side-item').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('#dash').classList.toggle('hidden', v !== 'memory');
  $('#viewSkills').classList.toggle('hidden', v !== 'skills');
  $('#viewMcp').classList.toggle('hidden', v !== 'mcp');
  const meta = VIEW_META[v];
  if ($('#pageTitle')) $('#pageTitle').textContent = meta.title;
  if ($('#pageSub')) $('#pageSub').textContent = meta.sub;
  if (v === 'skills') loadSkills();
  if (v === 'mcp') loadMcp();
}

function renderDash() {
  $('#dashMasterPath').textContent = S.masterPath;
  // 许可徽标
  const pb = $('#planBadge');
  if (pb) {
    const isPro = S.plan && S.plan.plan === 'pro';
    pb.textContent = isPro ? ('Pro' + (S.plan.expiresAt ? ' · 至 ' + S.plan.expiresAt.slice(0, 10) : '')) : 'Free';
    pb.className = 'badge plan-btn ' + (isPro ? 'green' : 'gray');
    pb.title = isPro ? 'Pro 已激活（点击查看方案）' : '当前为免费版（点击查看免费版 / Pro 版方案）';
  }
  // 待整理横幅（FR-31）
  const dirty = Array.isArray(S.cfg.dirtyAgents) ? S.cfg.dirtyAgents : [];
  const dirtySet = new Set(dirty.map((d) => (d && d.id) || d));
  const banner = $('#dirtyBanner');
  if (banner) {
    if (dirty.length) {
      const names = dirty.map((d) => {
        const id = (d && d.id) || d;
        const a = S.status.find((x) => x.id === id);
        return (a && a.name) || id;
      });
      $('#dirtyBannerText').textContent = `有 ${dirty.length} 个 Agent 记忆已更新，尚未整理进通用版：${names.join('、')}`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }
  const badge = $('#dashStateBadge');
  if (S.masterExists) {
    badge.textContent = '已就绪';
    badge.className = 'badge green';
    $('#dashMeta').textContent =
      `已整理于 ${fmtTime(S.cfg.lastConsolidatedAt)} · 来源 ${S.cfg.lastAgentCount || '—'} 个 Agent / ${S.cfg.lastFileCount || '—'} 个文件 · ` +
      `${S.cfg.lastUsedAI ? 'AI 整理' : '旧版整理'} · ${(S.masterSize / 1024).toFixed(1)} KB`;
  } else {
    badge.textContent = '未生成';
    badge.className = 'badge amber';
    $('#dashMeta').textContent = '还没有生成通用全局记忆，点「重新整理记忆」开始（需要先在设置里配置 API Key）。';
  }

  const g = S.status.filter((a) => a.mode === 'global').length;
  const n = S.status.length - g;
  $('#dashSummary').textContent = `· 通用版 ${g} · 自带 ${n}`;

  const grid = $('#agentGrid');
  if (!S.status.length) {
    grid.innerHTML = '<div class="card" style="grid-column:1/-1;color:var(--muted)">没有检测到任何已安装的 Agent。</div>';
    return;
  }
  grid.innerHTML = S.status.map((a) => {
    const isG = a.mode === 'global';
    let note;
    if (a.channel === 'aux') note = isG ? '原文件原位不动 · 通过官方覆盖/附加规则入口生效' : '原文件原位不动（使用自带记忆）';
    else if (isG) note = a.original === 'own' ? '原文件就地保留为 .own，可随时切回' : '原本无自带文件，直接使用通用版';
    else note = a.original === 'present' ? '正在使用自带全局记忆' : a.original === 'own' ? '原文件待还原' : '原本没有自带全局记忆';
    return `<div class="agent" data-agent-card="${esc(a.id)}" title="点击查看该 Agent 的本地会话记录">
      <div class="row1">
        <div class="name">${agentIconImg(a.id, a.name)}${esc(a.name)}${dirtySet.has(a.id) ? ' <span class="badge amber" title="该 Agent 的自带记忆已编辑，尚未整理进通用版">待整理</span>' : ''}</div>
        <span class="badge ${isG ? 'green' : 'gray'}">${isG ? '通用版' : '自带'}</span>
      </div>
      <div class="target">${esc(a.target)}</div>
      <div class="row2">
        <span class="note">${esc(note)}</span>
        <span class="agent-actions">
          <button class="btn sm" data-native="${esc(a.id)}" type="button" title="只改该 Agent 自己的记忆文件，不改通用版">编辑自带记忆</button>
          <button class="btn sm ${isG ? '' : 'primary'}" data-agent="${esc(a.id)}" data-mode="${isG ? 'native' : 'global'}" type="button">${isG ? '切回自带' : '切为通用版'}</button>
        </span>
      </div>
    </div>`;
  }).join('');
}

async function openPreview() {
  const r = await window.api.readMaster();
  if (!r.ok) { toast(r.error || '读取失败', true); return; }
  $('#previewPath').textContent = r.path;
  renderDocInto($('#previewBody'), r.content, r.path);
  $('#modalPreview').classList.remove('hidden');
}

async function reconsolidate() {
  $('#modalBusy').classList.remove('hidden');
  try {
    const res = await window.api.consolidate({});
    if (!res.ok) { toast(res.error || '整理失败', true); return; }
    await refreshConfig();
    await refreshStatus();
    renderDash();
    if (res.redactions && res.redactions.total > 0) {
      showRedactReport('已脱敏', `已脱敏 ${res.redactions.total} 处敏感信息，原文未发往模型、也未写入通用版。`, res.redactions, res.redactionPreview);
    }
    toast(`整理完成，共 ${res.agentCount} 个 Agent / ${res.fileCount} 个文件`);
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    $('#modalBusy').classList.add('hidden');
  }
}

async function changeDirFlow(onDone) {
  const r = await window.api.chooseDir();
  if (!r.ok) return;
  const cr = await window.api.changeDir(r.dir);
  if (!cr.ok) { toast(cr.error || '更改位置失败', true); return; }
  await refreshConfig();
  await refreshStatus();
  renderDash();
  if (onDone) onDone(cr);
  toast('存放位置已更换' + (cr.repointed && cr.repointed.length ? '，各 Agent 入口已重新指向新位置' : ''));
}

async function openSettings() {
  const provider = S.cfg.provider || 'deepseek';
  // 安全起见每次打开都清空 Key 输入框，不回显已保存的 Key；留空保存则保持原 Key 不变
  $('#setApiKey').value = '';
  $('#setApiKey').placeholder = S.cfg.hasApiKey ? ('已保存 Key' + (S.cfg.apiKeyMasked ? ' ' + S.cfg.apiKeyMasked : '') + '（留空保持不变，输入新 Key 可替换）') : 'sk-...';
  $('#setBaseUrl').value = S.cfg.baseUrl || '';
  fillModelControl('#setModel', '#setModelCustom', provider, S.cfg.model || '');
  $$('#setProviderSeg button').forEach((b) => b.classList.toggle('active', b.dataset.provider === provider));
  $('#setDirPath').textContent = S.cfg.memoryDir || S.masterPath;
  // 定时 / 自动整理 / 许可
  try {
    S.schedule = await window.api.scheduleGet();
    await refreshPlan();
  } catch (e) { /* ignore */ }
  const sg = S.schedule || {};
  const sch = sg.schedule || S.cfg.schedule || { enabled: false, time: null, freq: 'daily' };
  $('#setSchedTime').value = sch.time || sg.defaultTime || '05:00';
  setSchedFreq(sch.freq === 'weekly' ? 'weekly' : 'daily');
  $('#setSchedEnabled').checked = !!sch.enabled;
  $('#setAutoEnabled').checked = !!(sg.autoConsolidate && sg.autoConsolidate.enabled);
  $('#setLicenseKey').value = '';
  updateSchedUi();
  updatePlanUi();
  $('#modalSettings').classList.remove('hidden');
}

function schedFreqOf() {
  const b = $('#setSchedFreqSeg button.active');
  return b && b.dataset.freq === 'weekly' ? 'weekly' : 'daily';
}

function setSchedFreq(freq) {
  $$('#setSchedFreqSeg button').forEach((b) => b.classList.toggle('active', b.dataset.freq === (freq === 'weekly' ? 'weekly' : 'daily')));
}

// 定时整理控件状态（时间合法即可直接勾选启用；默认 05:00 即有效，FR-17 / FR-37）
function updateSchedUi() {
  const time = $('#setSchedTime').value || '';
  const valid = /^\d{2}:\d{2}$/.test(time);
  const cb = $('#setSchedEnabled');
  cb.disabled = !valid;
  if (!valid) cb.checked = false;
  const freqLabel = schedFreqOf() === 'weekly' ? '每周' : '每天';
  $('#schedHint').textContent = valid
    ? (cb.checked ? `已启用：${freqLabel} ${time} 自动整理（免费版可用；应用需保持后台常驻）。` : '默认每天早上 05:00，可直接勾选启用，也可修改时间与频率。')
    : '请先选择时间，再启用定时整理。';
}

// 许可与自动整理控件状态（free 下自动整理禁用并提示升级，FR-21）
function updatePlanUi() {
  const isPro = S.plan && S.plan.plan === 'pro';
  const auto = $('#setAutoEnabled');
  auto.disabled = !isPro;
  if (!isPro) auto.checked = false;
  $('#autoHint').textContent = isPro
    ? 'Pro 已激活：每 60 秒检查各 Agent 记忆文件变化，去抖 60 秒后自动整理。'
    : '自动整理为 Pro 功能（免费版仅提供定时整理），请先在下方激活 Pro。';
  let txt = isPro
    ? `当前版本：Pro（到期：${(S.plan.expiresAt || '').slice(0, 10) || '长期'}${S.plan.email ? ' · ' + S.plan.email : ''}）`
    : '当前版本：Free（定时整理免费可用；自动整理需 Pro）';
  const info = S.schedule && S.schedule.planInfo;
  if (!isPro && info && info.reason && info.reason !== '未激活') txt += ` · 许可状态：${info.reason}`;
  $('#licenseStatus').textContent = txt;
}

/* ===================== v2：方案选择（免费版 / Pro，FR-38） ===================== */
function openPlans() {
  $('#planLicenseKey').value = '';
  renderPlans();
  $('#modalPlans').classList.remove('hidden');
}

function renderPlans() {
  const isPro = S.plan && S.plan.plan === 'pro';
  const fb = $('#planFreeBadge'), pb = $('#planProBadge');
  const bf = $('#btnPlanFree'), bp = $('#btnPlanActivate');
  if (!fb || !pb || !bf || !bp) return;
  if (isPro) {
    fb.textContent = '免费版'; fb.className = 'badge gray';
    pb.textContent = '当前方案'; pb.className = 'badge green';
    bf.textContent = '继续使用 Pro'; bf.disabled = false;
    bp.textContent = '更新激活码'; bp.disabled = false;
    $('#planHint').textContent = '当前已激活 Pro' + (S.plan.expiresAt ? '（到期：' + S.plan.expiresAt.slice(0, 10) + '）' : '') + '；自动整理已可用。';
  } else {
    fb.textContent = '当前方案'; fb.className = 'badge gray';
    pb.textContent = '升级'; pb.className = 'badge amber';
    bf.textContent = '当前方案'; bf.disabled = true;
    bp.textContent = '激活 Pro'; bp.disabled = false;
    const reason = S.plan && S.plan.reason && S.plan.reason !== '未激活' ? '（许可状态：' + S.plan.reason + '）' : '';
    $('#planHint').textContent = '当前为免费版' + reason + '；粘贴激活码后点击「激活 Pro」。';
  }
}

async function activateLicenseKey(key) {
  const raw = String(key || '').trim();
  if (!raw) { toast('请粘贴激活码', true); return { ok: false }; }
  const r = await window.api.licenseActivate(raw);
  if (!r || !r.ok) { toast('激活失败：' + ((r && r.reason) || '无效激活码'), true); return r || { ok: false }; }
  toast('Pro 已激活' + (r.expiresAt ? '，到期 ' + r.expiresAt.slice(0, 10) : ''));
  try { S.schedule = await window.api.scheduleGet(); } catch (e) { /* ignore */ }
  await refreshPlan();
  updatePlanUi();
  renderPlans();
  renderDash();
  return r;
}

function bindDash() {
  // 左侧导航：记忆管理 / Skill 管理 / MCP 管理（Skill 与 MCP 当前为占位界面）
  $$('.sidebar [data-view]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.view === 'skills') switchView('skills');
    else if (b.dataset.view === 'mcp') switchView('mcp');
    else switchView('memory');
  }));
  $('#agentGrid').addEventListener('click', async (e) => {
    const nb = e.target.closest('button[data-native]');
    if (nb) { await openNativeEditor(nb.dataset.native); return; }
    const btn = e.target.closest('button[data-agent]');
    if (btn) {
      const id = btn.dataset.agent, mode = btn.dataset.mode;
      const r = await window.api.switchSet(id, mode);
      if (!r.ok) { toast(r.error || '切换失败', true); return; }
      await refreshStatus();
      renderDash();
      toast(mode === 'global' ? '已切换为通用记忆' : '已切回自带记忆');
      return;
    }
    const card = e.target.closest('[data-agent-card]');
    if (card) { await openSessions(card.dataset.agentCard); }
  });
  $('#btnAllGlobal').addEventListener('click', async () => {
    const r = await window.api.switchAll('global');
    if (!r.ok) { toast(r.error || '切换失败', true); return; }
    await refreshStatus();
    renderDash();
    if (r.failed && r.failed.length) toast('部分失败：' + r.failed.map((f) => f.name || f.id).join('、'), true);
    else toast('已全部切换为通用记忆');
  });
  $('#btnAllNative').addEventListener('click', async () => {
    const r = await window.api.switchAll('native');
    if (!r.ok) { toast(r.error || '切换失败', true); return; }
    await refreshStatus();
    renderDash();
    if (r.failed && r.failed.length) toast('部分失败：' + r.failed.map((f) => f.name || f.id).join('、'), true);
    else toast('已全部切回各自记忆');
  });
  $('#btnOpenFile').addEventListener('click', async () => { const r = await window.api.openFile(); if (!r.ok) toast(r.error || '打开失败', true); });
  $('#btnOpenDir').addEventListener('click', async () => { const r = await window.api.openDir(); if (!r.ok) toast(r.error || '打开失败', true); });
  $('#btnViewContent').addEventListener('click', openPreview);
  $('#btnReconsolidate').addEventListener('click', reconsolidate);
  $('#btnChangeDir').addEventListener('click', () => changeDirFlow());

  // 设置弹窗
  $('#btnOpenSettings').addEventListener('click', openSettings);
  $('#planBadge').addEventListener('click', openPlans);
  $('#btnSettingsCancel').addEventListener('click', () => $('#modalSettings').classList.add('hidden'));
  $('#modalSettings').addEventListener('click', (e) => { if (e.target.id === 'modalSettings') $('#modalSettings').classList.add('hidden'); });
  $$('#setProviderSeg button').forEach((b) => b.addEventListener('click', () => {
    $$('#setProviderSeg button').forEach((x) => x.classList.toggle('active', x === b));
    const prov = providerOf(b.dataset.provider);
    if (prov.baseUrl) $('#setBaseUrl').value = prov.baseUrl;
    fillModelControl('#setModel', '#setModelCustom', b.dataset.provider, prov.model || '');
  }));
  $('#btnSettingsSave').addEventListener('click', async () => {
    const active = $('#setProviderSeg button.active');
    const newKey = $('#setApiKey').value.trim();
    const sr = await window.api.saveSettings({
      provider: active ? active.dataset.provider : S.cfg.provider,
      apiKey: newKey, // 留空表示保持原 Key 不变
      baseUrl: $('#setBaseUrl').value.trim(),
      model: readModel('#setModel', '#setModelCustom')
    });
    // 定时整理 / 自动整理（主进程校验：未选时间不可启用、自动整理需 Pro）
    const timeVal = $('#setSchedTime').value || '';
    const valid = /^\d{2}:\d{2}$/.test(timeVal);
    const schedPatch = {
      schedule: {
        enabled: !!$('#setSchedEnabled').checked && valid,
        time: valid ? timeVal : null,
        freq: schedFreqOf()
      },
      autoConsolidate: { enabled: !!$('#setAutoEnabled').checked }
    };
    const sres = await window.api.scheduleSave(schedPatch);
    if (!sres || !sres.ok) {
      toast((sres && sres.error) || '定时设置保存失败', true);
      return;
    }
    await refreshConfig();
    await refreshPlan();
    $('#modalSettings').classList.add('hidden');
    renderDash();
    if (sr && sr.keyNote) toast(sr.keyNote, true);
    else toast('设置已保存');
  });
  $('#btnSetChangeDir').addEventListener('click', () => changeDirFlow((cr) => { $('#setDirPath').textContent = cr.memoryDir; }));

  // 预览弹窗
  $('#btnPreviewClose').addEventListener('click', () => $('#modalPreview').classList.add('hidden'));
  $('#modalPreview').addEventListener('click', (e) => { if (e.target.id === 'modalPreview') $('#modalPreview').classList.add('hidden'); });
  $('#btnPreviewOpenFile').addEventListener('click', async () => { await window.api.openFile(); });
}

/* ===================== v2：版本历史 / 两屏 diff / 回滚（FR-3 ~ FR-5） ===================== */
const TRIGGER_LABEL = { first: '首次整理', manual: '手动整理', schedule: '定时整理', watch: '自动整理', rollback: '回滚', snapshot: '快照' };

async function openHistory() {
  $('#modalHistory').classList.remove('hidden');
  await loadHistory();
}

async function loadHistory() {
  const r = await window.api.historyList();
  if (!r.ok) { toast(r.error || '读取历史失败', true); return; }
  S.history.versions = r.versions || [];
  renderHistory();
  await computeDiff();
}

function renderHistory() {
  const list = S.history.versions || [];
  $('#historyCount').textContent = `${list.length} 个版本`;
  const selFrom = $('#diffFrom'), selTo = $('#diffTo');
  if (!list.length) {
    selFrom.innerHTML = ''; selTo.innerHTML = '';
    $('#historyList').innerHTML = '<div class="small" style="color:var(--muted)">还没有版本记录，先整理一次记忆吧。</div>';
    $('#diffPane').innerHTML = '<div class="diff-empty">暂无历史版本</div>';
    $('#diffStats').textContent = '';
    return;
  }
  const optHtml = (selected) => list.map((v) => `<option value="${esc(v.id)}" ${v.id === selected ? 'selected' : ''}>${esc(fmtTime(v.createdAt))} · ${esc(TRIGGER_LABEL[v.trigger] || v.trigger)}</option>`).join('');
  // 默认：旧版 = 第二新，新版 = 最新
  if (!S.history.fromId || !list.some((v) => v.id === S.history.fromId)) S.history.fromId = (list[1] || list[0]).id;
  if (!S.history.toId || !list.some((v) => v.id === S.history.toId)) S.history.toId = list[0].id;
  selFrom.innerHTML = optHtml(S.history.fromId);
  selTo.innerHTML = optHtml(S.history.toId);

  $('#historyList').innerHTML = list.map((v, i) => {
    const active = v.id === S.history.fromId || v.id === S.history.toId;
    const red = v.redactions && v.redactions.total ? ` · 脱敏 ${v.redactions.total} 处` : '';
    const meta = `${v.usedAI ? 'AI 整理 · ' + (v.model || '模型') : '旧版整理'} · ${v.agentCount || 0} Agent / ${v.fileCount || 0} 文件${red}`;
    return `<div class="tl-item ${active ? 'active' : ''}" data-id="${esc(v.id)}">
      <div class="tl-top"><span>${i === 0 ? '最新 · ' : ''}${esc(TRIGGER_LABEL[v.trigger] || v.trigger)}</span>${v.pinned ? '<span class="badge amber">置顶</span>' : ''}</div>
      <div class="tl-time">${esc(fmtTime(v.createdAt))}</div>
      <div class="tl-meta">${esc(meta)}</div>
      ${v.note ? `<div class="tl-note">${esc(v.note)}</div>` : ''}
      <div class="tl-actions">
        <button class="btn sm" data-set-from="${esc(v.id)}" type="button">设为旧版</button>
        <button class="btn sm" data-set-to="${esc(v.id)}" type="button">设为新版</button>
        <button class="btn sm" data-rollback="${esc(v.id)}" type="button">回滚到此版本</button>
      </div>
    </div>`;
  }).join('');
}

async function computeDiff() {
  if (!S.history.fromId || !S.history.toId) return;
  const r = await window.api.historyDiff(S.history.fromId, S.history.toId);
  if (!r.ok) { $('#diffPane').innerHTML = `<div class="diff-empty">${esc(r.error || '对比失败')}</div>`; return; }
  const rows = r.rows || [];
  const shown = rows.slice(0, 3000);
  $('#diffStats').textContent = `新增 ${r.stats.add} · 删除 ${r.stats.del} · 修改 ${r.stats.mod} · 相同 ${r.stats.equal}${rows.length > 3000 ? ' · 仅显示前 3000 行' : ''}`;
  if (!shown.length) { $('#diffPane').innerHTML = '<div class="diff-empty">两个版本内容相同</div>'; return; }
  const cell = (t) => (t == null ? '' : (esc(t) || '&nbsp;'));
  $('#diffPane').innerHTML = `<table class="diff-table"><tbody>${shown.map((row) => {
    const oldCls = row.oldText == null ? 'empty' : '';
    const newCls = row.newText == null ? 'empty' : '';
    return `<tr class="row-${row.type}"><td class="ln old">${row.oldNo == null ? '' : row.oldNo}</td><td class="txt old ${oldCls}">${cell(row.oldText)}</td><td class="spacer"></td><td class="ln new">${row.newNo == null ? '' : row.newNo}</td><td class="txt new ${newCls}">${cell(row.newText)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

async function rollbackToVersion(id) {
  const v = (S.history.versions || []).find((x) => x.id === id);
  const label = v ? `${fmtTime(v.createdAt)} · ${TRIGGER_LABEL[v.trigger] || v.trigger}` : id;
  const ok = window.confirm(`确定回滚到「${label}」吗？\n回滚会生成一个新版本，不会删除任何历史版本；处于通用模式的 Agent 入口会重新指向回滚后的内容。`);
  if (!ok) return;
  const r = await window.api.historyRollback(id);
  if (!r.ok) { toast(r.error || '回滚失败', true); return; }
  toast('已回滚，并生成新版本');
  await refreshConfig();
  await refreshStatus();
  renderDash();
  await loadHistory();
}

/* ===================== v2：单 Agent 自带记忆编辑（FR-30 / FR-31） ===================== */
function redactBoxHtml(red, preview) {
  const counts = (red && red.counts) || {};
  const types = Object.keys(counts);
  const total = (red && red.total) || 0;
  if (!total) return '';
  const head = `将自动脱敏 ${total} 处（${types.map((t) => `${t}×${counts[t]}`).join('，')}）：`;
  const items = (preview || []).slice(0, 30).map((f) => `<li>第 ${f.line} 行 · ${esc(f.type)} · ${esc(f.masked)} → ${esc(f.placeholder)}</li>`).join('');
  return `<div class="rt-head">${esc(head)}</div><ul>${items}</ul>`;
}

// 切换编辑弹窗的「预览 / 编辑」视图：默认预览按 Markdown 排版渲染，切回预览时用当前文本重新渲染
function setNativeTab(tab) {
  const isEdit = tab === 'edit';
  if (S.native) S.native.tab = isEdit ? 'edit' : 'preview';
  $$('#nativeTabs button').forEach((b) => b.classList.toggle('active', b.dataset.nativeTab === (isEdit ? 'edit' : 'preview')));
  $('#nativePreview').classList.toggle('hidden', isEdit);
  $('#nativeEditWrap').classList.toggle('hidden', !isEdit);
  const hint = $('#nativeModeHint');
  if (hint) hint.textContent = isEdit ? '正在编辑 Markdown 原文 · 保存前会自动脱敏' : 'Markdown 排版预览 · 点「编辑」修改内容';
  if (isEdit) {
    const ta = $('#nativeBody');
    ta.focus();
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
  } else if (S.native) {
    renderDocInto($('#nativePreview'), $('#nativeBody').value, S.native.path);
  }
  updateNativeMissingNote();
}

// FR-47：当前选中的原始记忆文件角色说明
function nativeFileRole(f) {
  if (!f) return '';
  if (f.isEntry) {
    if (S.native.mode === 'global') {
      return f.exists
        ? '（当前为通用模式：这是该 Agent 切换为通用版前的原始全局记忆，编辑后切回自带版生效）'
        : '（当前为通用模式：该 Agent 切换前没有自己的全局记忆文件，可在此创建，切回自带版后生效）';
    }
    return '（当前为自带模式：直接编辑该 Agent 的原生全局记忆文件）';
  }
  return `（${f.label || '原始记忆文件'} · 该 Agent 自己的原始记忆文件，不属于通用版）`;
}

function currentNativeFile() {
  const files = (S.native && S.native.files) || [];
  return files.find((x) => x.path === S.native.currentPath) || files[0] || null;
}

function updateNativeMissingNote() {
  const el = $('#nativeMissing');
  if (!el || !S.native) return;
  const f = currentNativeFile();
  let msg = '';
  if (f && f.isEntry && S.native.mode === 'global' && !f.exists) {
    msg = '该 Agent 切换为通用版前没有自己的全局记忆文件（.own 不存在）；可点「编辑」直接创建它的自带记忆，或切换到下方其他原始记忆文件。';
  } else if (f && f.exists && !f.size) {
    msg = '该文件当前为空（0 字节），可点「编辑」写入内容。';
  }
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function renderNativeFiles() {
  const box = $('#nativeFiles');
  if (!box) return;
  const files = (S.native && S.native.files) || [];
  if (files.length <= 1) {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  box.classList.remove('hidden');
  box.innerHTML = '<span class="native-files-label">原始记忆文件</span>' + files.map((f) => {
    const active = f.path === S.native.currentPath ? ' active' : '';
    const base = String(f.path).split('/').pop();
    const missing = f.exists ? '' : '（尚未创建）';
    const icon = f.isEntry ? '' : '';
    return `<button class="native-file-btn${active}" type="button" data-native-file="${esc(f.path)}" title="${esc(f.path)}">${icon}${esc(f.label)}${missing}<span class="native-file-name">${esc(base)}</span></button>`;
  }).join('');
}

function renderNativePathInfo() {
  const f = currentNativeFile() || { path: S.native.path, isEntry: true, exists: S.native.entryExists, label: '自带全局记忆' };
  S.native.path = f.path;
  $('#nativePath').textContent = f.path + nativeFileRole(f);
  updateNativeMissingNote();
}

function resetNativeConfirm() {
  S.native.confirm = false;
  const box = $('#nativeRedact');
  if (box) { box.innerHTML = ''; box.classList.add('hidden'); }
  const btn = $('#btnNativeSave');
  if (btn) { btn.textContent = '保存'; btn.dataset.confirm = ''; }
}

async function switchNativeFile(filePath) {
  if (!S.native || !S.native.id || !filePath) return;
  if (S.native.currentPath === filePath) return;
  const r = await window.api.nativeRead(S.native.id, filePath);
  if (!r || !r.ok) { toast((r && r.error) || '读取失败', true); return; }
  S.native.currentPath = r.selectedPath || filePath;
  S.native.path = r.path;
  if (Array.isArray(r.files)) S.native.files = r.files;
  $('#nativeBody').value = r.content || '';
  resetNativeConfirm();
  renderNativeFiles();
  renderNativePathInfo();
  setNativeTab('preview');
}

async function openNativeEditor(id) {
  const a = S.status.find((x) => x.id === id) || { id, name: id };
  const r = await window.api.nativeRead(id);
  if (!r.ok) { toast(r.error || '读取失败', true); return; }
  S.native = {
    id, name: a.name, path: r.path, mode: r.mode, confirm: false, tab: 'preview',
    files: r.files || [], currentPath: r.selectedPath || r.path,
    entryPath: r.entryPath || r.path, entryExists: r.entryExists !== false
  };
  $('#nativeTitle').textContent = `编辑「${a.name}」自带记忆`;
  $('#nativeBody').value = r.content || '';
  resetNativeConfirm();
  renderNativeFiles();
  renderNativePathInfo();
  setNativeTab('preview');
  $('#modalNative').classList.remove('hidden');
}

async function saveNativeEditor() {
  const btn = $('#btnNativeSave');
  const content = $('#nativeBody').value;
  if (!content.trim()) { toast('内容不能为空', true); return; }
  const filePath = S.native.currentPath;
  if (!S.native.confirm) {
    const dry = await window.api.nativeSave(S.native.id, content, { dryRun: true, filePath });
    if (!dry.ok) { toast(dry.error || '脱敏检查失败', true); return; }
    const total = (dry.redactions && dry.redactions.total) || 0;
    if (total > 0) {
      const box = $('#nativeRedact');
      box.innerHTML = redactBoxHtml(dry.redactions, dry.redactionPreview);
      box.classList.remove('hidden');
      S.native.confirm = true;
      btn.textContent = `确认保存（将脱敏 ${total} 处）`;
      return;
    }
  }
  const r = await window.api.nativeSave(S.native.id, content, { filePath });
  if (!r.ok) { toast(r.error || '保存失败', true); return; }
  $('#modalNative').classList.add('hidden');
  await refreshConfig();
  await refreshStatus();
  renderDash();
  toast(`已保存到「${S.native.name}」的原始记忆，通用版未改动；该 Agent 已标记为待整理`);
}

/* ===================== v2：Agent 本地会话记录（FR-39 查看 / FR-52 删除到废纸篓） ===================== */
function showSessionsView(rerender) {
  $('#sessionsDetailView').classList.add('hidden');
  $('#sessionsListView').classList.remove('hidden');
  $('#btnSessionsBack').classList.add('hidden');
  $('#btnSessionDeleteDetail').classList.add('hidden');
  S.sessions.detailId = null;
  if (rerender === true) renderSessionList();
}

async function loadSessionList(id) {
  const st = S.sessions;
  const r = await window.api.sessionsList(id);
  if (S.sessions !== st) return;
  if (!r || !r.ok) {
    $('#sessionsLead').textContent = (r && r.error) || '读取会话列表失败';
    $('#sessionsList').innerHTML = `<div class="sess-empty">${esc((r && r.error) || '读取失败')}</div>`;
    return;
  }
  st.supported = !!r.supported;
  st.list = r.sessions || [];
  st.note = r.note || '';
  st.truncated = !!r.truncated;
  const total = r.total != null ? r.total : st.list.length;
  $('#sessionsLead').textContent = r.supported
    ? `共 ${total} 条本地会话${st.truncated ? '（仅显示前 ' + st.list.length + ' 条）' : ''} · 点击任意会话查看完整消息`
    : (r.note || '未发现该 Agent 的本地会话记录目录');
  renderSessionList();
}

async function openSessions(id) {
  const a = S.status.find((x) => x.id === id) || { id, name: id };
  S.sessions = { agentId: id, agentName: a.name, supported: true, list: [], filter: '', note: '', truncated: false, detailId: null };
  $('#sessionsTitle').textContent = `「${a.name}」会话记录`;
  $('#sessionsLead').textContent = '正在读取本地会话记录…';
  $('#sessionsSearch').value = '';
  $('#sessionsCount').textContent = '';
  $('#sessionsList').innerHTML = '<div class="sess-empty">读取中…</div>';
  $('#sessionsNotice').classList.add('hidden');
  showSessionsView(false);
  $('#modalSessions').classList.remove('hidden');
  await loadSessionList(id);
}

function renderSessionList() {
  const st = S.sessions;
  const q = (st.filter || '').trim().toLowerCase();
  const list = q ? st.list.filter((s) => (String(s.title || '') + ' ' + String(s.project || '')).toLowerCase().includes(q)) : st.list;
  $('#sessionsCount').textContent = q ? `匹配 ${list.length} / ${st.list.length}` : `共 ${st.list.length} 条`;
  if (!list.length) {
    $('#sessionsList').innerHTML = `<div class="sess-empty">${st.list.length ? '没有匹配的会话' : esc(st.note || '未找到本地会话记录')}</div>`;
    return;
  }
  $('#sessionsList').innerHTML = list.map((s) => `
    <div class="sess-item" data-sess-id="${esc(s.id)}" role="button" tabindex="0">
      <div class="sess-main">
        <div class="sess-title">${esc(s.title)}</div>
        <div class="sess-sub">
          ${s.project ? `<span class="mono">${esc(s.project)}</span>` : ''}
          <span>${esc(fmtTime(s.updatedAt))}</span>
          ${s.messageCount != null ? `<span>${esc(s.messageCount)} 条消息</span>` : ''}
        </div>
      </div>
      <button class="btn sm danger sess-del" data-sess-del="${esc(s.id)}" type="button" title="删除该会话记录（移入废纸篓，可还原）">删除</button>
    </div>`).join('');
}

async function openSessionDetail(sessionId) {
  const st = S.sessions;
  const item = st.list.find((s) => s.id === sessionId);
  if (!item) return;
  st.detailId = sessionId;
  $('#sessionsDetailView').classList.remove('hidden');
  $('#sessionsListView').classList.add('hidden');
  $('#btnSessionsBack').classList.remove('hidden');
  $('#btnSessionDeleteDetail').classList.remove('hidden');
  $('#sessionsDetailMeta').textContent = '读取消息中…';
  $('#sessionsMessages').innerHTML = '';
  const r = await window.api.sessionsRead(st.agentId, sessionId);
  if (S.sessions !== st) return;
  if (!r || !r.ok) { $('#sessionsDetailMeta').textContent = (r && r.error) || '读取会话失败'; return; }
  const s = r.session || item;
  const msgs = r.messages || [];
  $('#sessionsDetailMeta').textContent = [s.project, fmtTime(s.updatedAt), `${msgs.length} 条消息`].filter(Boolean).join(' · ');
  if (!msgs.length) { $('#sessionsMessages').innerHTML = '<div class="sess-empty">该会话没有可显示的用户 / 助手文本消息</div>'; return; }
  $('#sessionsMessages').innerHTML = msgs.map((m) => {
    const isA = m.role === 'assistant';
    return `<div class="sess-msg ${isA ? 'assistant' : 'user'}">
      <div class="sess-role"><span>${isA ? '助手' : '用户'}</span><span>${esc(m.ts ? fmtTime(m.ts) : '')}</span></div>
      <div class="md-body sess-md">${mdToHtml(m.text)}</div>
    </div>`;
  }).join('');
  $$('#sessionsMessages .sess-md').forEach((el) => hardenMdLinks(el));
}

// 通用确认弹窗（Promise 化）：返回 true / false
let confirmResolver = null;
function confirmDialog(opts) {
  const o = opts || {};
  $('#confirmTitle').textContent = o.title || '确认操作';
  $('#confirmMessage').textContent = o.message || '';
  $('#btnConfirmOk').textContent = o.confirmText || '确认';
  $('#modalConfirm').classList.remove('hidden');
  return new Promise((resolve) => { confirmResolver = resolve; });
}
function closeConfirm(result) {
  $('#modalConfirm').classList.add('hidden');
  const r = confirmResolver;
  confirmResolver = null;
  if (r) r(!!result);
}

// 删除后提示：会话记录被移到了哪里（废纸篓路径 / 回收站）
function showSessionsNotice(title, res) {
  const isWin = !!(S.info && S.info.platform === 'win32');
  const trashDir = (res && res.trashDir) || '';
  const items = (res && res.trashed) || [];
  const failed = (res && res.failed) || [];
  const rows = items.map((t) => `<div class="mono sess-notice-path">${esc(t.from)} → ${esc(t.to || (isWin ? '系统回收站' : trashDir))}</div>`).join('');
  const failRows = failed.length ? `<div class="sess-notice-fail">另有 ${failed.length} 项未能移入：${failed.map((f) => esc(f.error || f.from)).join('；')}</div>` : '';
  $('#sessionsNoticeText').innerHTML =
    `已移入${isWin ? '回收站' : '废纸篓'}（可还原）：` + rows + failRows;
  $('#btnOpenTrash').textContent = isWin ? '打开回收站' : '打开废纸篓';
  $('#sessionsNotice').classList.remove('hidden');
}

async function deleteSessionFlow(sessionId, titleHint) {
  const st = S.sessions;
  if (!st.agentId || !sessionId) return;
  const item = st.list.find((s) => s.id === sessionId) || {};
  const title = titleHint || item.title || sessionId;
  const okGo = await confirmDialog({
    title: '删除会话记录',
    message: `确定删除会话「${title}」吗？\n文件会移入废纸篓，可还原。`,
    confirmText: '移入废纸篓'
  });
  if (!okGo) return;
  try {
    const r = await window.api.sessionsDelete(st.agentId, sessionId);
    if (!r || !r.ok) { toast((r && r.error) || '删除会话失败', true); return; }
    showSessionsNotice(title, r);
    showSessionsView(false);
    await loadSessionList(st.agentId);
    toast('已移入废纸篓');
  } catch (e) {
    toast((e && e.message) || String(e), true);
  }
}

/* ===================== v2：Skill 管理（FR-42~44） ===================== */
async function loadSkills() {
  if (S.skills.loading) return;
  S.skills.loading = true;
  const listEl = $('#skillsList');
  if (listEl && !S.skills.list.length) listEl.innerHTML = '<div class="skill-empty">正在扫描各 Agent 的 Skill 目录…</div>';
  try {
    const r = await window.api.skillsList();
    if (!r || !r.ok) {
      if (listEl) listEl.innerHTML = `<div class="skill-empty">${esc((r && r.error) || '扫描 Skill 失败')}</div>`;
      return;
    }
    S.skills.list = r.skills || [];
    S.skills.agents = r.agents || [];
    S.skills.total = r.total || 0;
    S.skills.sourceTotal = r.sourceTotal != null ? r.sourceTotal : (r.skills || []).reduce((n, x) => n + (x.installPaths || x.installs || 0), 0);
    renderSkills();
  } catch (e) {
    if (listEl) listEl.innerHTML = `<div class="skill-empty">${esc((e && e.message) || String(e))}</div>`;
  } finally {
    S.skills.loading = false;
  }
}

function renderSkills() {
  $('#skillsStatTotal').textContent = String(S.skills.total || 0);
  $('#skillsStatSources').textContent = String(S.skills.sourceTotal || 0);
  const sel = $('#skillsAgentFilter');
  if (sel) {
    const opts = '<option value="">全部 Agent</option>' + (S.skills.agents || []).map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
    if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
    sel.value = (S.skills.agents || []).some((a) => a.id === S.skills.agentFilter) ? S.skills.agentFilter : '';
    S.skills.agentFilter = sel.value;
  }
  const q = (S.skills.filter || '').trim().toLowerCase();
  const af = S.skills.agentFilter || '';
  const list = (S.skills.list || []).filter((s) => {
    if (af && !(s.agentIds || []).includes(af)) return false;
    if (!q) return true;
    return (String(s.name || '') + ' ' + String(s.descriptionText || '') + ' ' + (s.agents || []).map((a) => a.name).join(' ')).toLowerCase().includes(q);
  });
  const box = $('#skillsList');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = `<div class="skill-empty">${S.skills.list.length ? '没有匹配的 Skill' : '未发现任何 Skill：请确认各 Agent 的 Skill 目录（如 ~/.claude/skills、~/.codex/skills、~/.agents/skills）中是否存在含 SKILL.md 的目录'}</div>`;
    return;
  }
  box.innerHTML = list.map((s) => {
    const agents = s.agents || [];
    const shared = agents.some((a) => a.id === 'shared');
    const others = agents.filter((a) => a.id !== 'shared');
    const sharedHtml = shared ? '<span class="skill-shared-tag">共享目录</span>' : '';
    const sep = (shared && others.length) ? '<span class="skill-agents-sep" aria-hidden="true"></span>' : '';
    const icons = others.map((a) => agentIconImg(a.id, a.name, 'skill-agent-ico')).join('');
    const parts = sharedHtml + sep + icons;
    return `<div class="skill-item" data-skill-key="${esc(s.key)}" role="button" tabindex="0">
      <div class="skill-top">
        <div class="skill-name">${esc(s.name)}</div>
        <span class="small mono">${esc(s.hash8)} · ${esc(s.installs)} 个来源</span>
      </div>
      ${s.descriptionText ? `<div class="skill-desc">${esc(s.descriptionText)}</div>` : ''}
      <div class="skill-agents"><span class="skill-agents-label">安装的 Agent：</span><span class="skill-agent-icons">${parts}</span></div>
    </div>`;
  }).join('');
}

/* ---------- Skill 详情：预览 / 实时编辑 / 保存即生效 / 删除（FR-49 / FR-51） ---------- */
function switchSkillTab(tab) {
  const t = tab === 'market' ? 'market' : 'installed';
  S.skills.tab = t;
  $$('#skillViewTabs button').forEach((b) => b.classList.toggle('active', b.dataset.skillTab === t));
  $('#skillPaneInstalled').classList.toggle('hidden', t !== 'installed');
  $('#skillPaneMarket').classList.toggle('hidden', t !== 'market');
  if (t === 'market') setTimeout(() => { const el = $('#marketSearch'); if (el && !el.value) el.focus(); }, 30);
}

async function openSkillDetail(key, opts) {
  const o = opts || {};
  const r = await window.api.skillsRead(key);
  if (!r || !r.ok) { toast((r && r.error) || '读取 Skill 失败', true); return; }
  S.skills.currentKey = key;
  S.skills.detail = r;
  const s = r.skill;
  const latest = r.latest || s.latest || {};
  $('#skillDetailTitle').textContent = s.name;
  const desc = String(s.descriptionText || '');
  const descShort = desc.length > 72 ? desc.slice(0, 72) + '…' : desc;
  $('#skillDetailLead').textContent = [descShort, '最新：' + (latest.agentName || '—'), (r.installs || []).length + ' 个来源'].filter(Boolean).join(' · ');
  const rows = [];
  for (const i of (r.installs || [])) {
    const paths = i.paths && i.paths.length ? i.paths : [i.path];
    const isLatest = latest.agentId === i.agentId && paths.includes(latest.path || i.path);
    paths.forEach((p, idx) => {
      const tag = isLatest && (latest.path || i.path) === p ? ' <span class="skill-latest">最新</span>' : '';
      const ico = i.agentId === 'shared' ? '' : agentIconImg(i.agentId, i.agentName);
      rows.push(`<div class="si-row"><span class="si-agent">${ico}${esc(i.agentName)}${tag}</span><span class="si-path">${esc(p)}${idx === 0 && paths.length > 1 ? '（等 ' + paths.length + ' 处）' : ''}</span><span class="si-type">${i.linkType === 'symlink' ? '软链' : '目录'}</span></div>`);
    });
  }
  $('#skillInstalls').innerHTML = rows.join('') || '<div class="small">没有安装来源记录</div>';
  $('#skillEditBody').value = String(r.content || '');
  $('#skillEditAll').checked = false;
  $('#skillEditResult').classList.add('hidden');
  updateSkillEditTarget();
  setSkillTab(o.tab === 'edit' ? 'edit' : 'preview');
  $('#modalSkill').classList.remove('hidden');
}

function setSkillTab(mode) {
  const m = mode === 'edit' ? 'edit' : 'preview';
  if (!S.skills.detail) return;
  $$('#skillTabs button').forEach((b) => b.classList.toggle('active', b.dataset.skillTabMode === m));
  const editing = m === 'edit';
  $('#modalSkill').classList.toggle('skill-editing', editing);
  $('#skillDetailBody').classList.toggle('hidden', editing);
  $('#skillEditWrap').classList.toggle('hidden', !editing);
  $('#btnSkillSave').classList.toggle('hidden', !editing);
  $('#skillModeHint').textContent = editing ? '保存后立即写入文件' : 'Markdown 预览 · 点「编辑」修改原文';
  if (editing) {
    setTimeout(() => { const el = $('#skillEditBody'); if (el) el.focus({ preventScroll: true }); }, 20);
  } else {
    // 切回预览：按当前文本实时重新渲染（未保存的修改也能先预览）
    const raw = $('#skillEditBody').value;
    const mdBody = String(raw || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    renderDocInto($('#skillDetailBody'), mdBody, 'SKILL.md');
  }
}

function updateSkillEditTarget() {
  const d = S.skills.detail;
  const el = $('#skillEditTarget');
  if (!d || !el) return;
  const all = !!($('#skillEditAll') && $('#skillEditAll').checked);
  const inst = d.installs || [];
  const latest = d.latest || (d.skill && d.skill.latest) || {};
  if (all) {
    const count = inst.reduce((n, i) => n + ((i.paths && i.paths.length) ? i.paths.length : 1), 0);
    el.textContent = `写入全部 ${count} 处`;
  } else {
    el.textContent = `写入：${shortPath(latest.path || '')}/SKILL.md`;
  }
}

async function saveSkillEdit() {
  const d = S.skills.detail;
  const key = S.skills.currentKey;
  if (!d || !key) return;
  const content = $('#skillEditBody').value;
  if (!content.trim()) { toast('Skill 内容不能为空', true); return; }
  const btn = $('#btnSkillSave');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在保存…';
  try {
    const scope = $('#skillEditAll').checked ? 'all' : 'latest';
    const r = await window.api.skillsWrite(key, content, { scope });
    if (!r || !r.ok) { toast((r && r.error) || '保存失败', true); return; }
    await loadSkills();
    await openSkillDetail(key, { tab: 'edit' });
    const box = $('#skillEditResult');
    box.className = 'skill-result';
    box.innerHTML = '已保存并生效：' +
      (r.written || []).map((w) => `<div class="mono">${esc(w.agentName || '')} → ${esc(w.path)}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.path)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    toast('已保存并生效');
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

function openSkillDelete() {
  const d = S.skills.detail;
  if (!d) return;
  S.skills.del = { key: S.skills.currentKey, name: d.skill.name, installs: d.installs || [], latest: d.latest || {} };
  $('#skillDeleteTitle').textContent = `删除 Skill「${d.skill.name}」`;
  $('#skillDeleteLead').textContent = '选择要删除的位置：可只删共享目录或部分 Agent。';
  $('#skillDeleteResult').classList.add('hidden');
  renderSkillDeleteOptions();
  $('#modalSkillDelete').classList.remove('hidden');
}

function renderSkillDeleteOptions() {
  const del = S.skills.del;
  if (!del) return;
  const box = $('#skillDeleteList');
  const rows = [];
  for (const i of del.installs) {
    const paths = i.paths && i.paths.length ? i.paths : [i.path];
    const ico = i.agentId === 'shared' ? '' : agentIconImg(i.agentId, i.agentName);
    const typeLabel = i.linkType === 'symlink' ? '软链' : '目录';
    const checked = i.agentId === 'shared' ? ' checked' : '';
    rows.push(`<label class="skill-delete-row">
      <input type="checkbox" data-skill-del-target="${esc(i.agentId)}" value="${esc(i.agentId)}"${checked}>
      <span class="si-agent">${ico}${esc(i.agentName)}</span>
      <span class="si-path">${esc(paths.map(shortPath).join('、'))} · ${esc(typeLabel)}</span>
    </label>`);
  }
  box.innerHTML = rows.join('') || '<div class="small">没有安装来源记录</div>';
  updateSkillDeleteState();
}

function updateSkillDeleteState() {
  const boxes = $$('#skillDeleteList input[data-skill-del-target]');
  const checked = boxes.filter((b) => b.checked);
  $('#skillDeleteHint').textContent = `已选 ${checked.length} / ${boxes.length}`;
  const btn = $('#btnSkillDeleteConfirm');
  btn.disabled = checked.length === 0;
  btn.textContent = checked.length ? `移入废纸篓（${checked.length} 处）` : '移入废纸篓';
  const sharedBtn = $('#btnSkillDelShared');
  if (sharedBtn) sharedBtn.disabled = !boxes.some((b) => b.value === 'shared');
}

function setSkillDeleteTargets(mode) {
  const boxes = $$('#skillDeleteList input[data-skill-del-target]');
  if (mode === 'shared') boxes.forEach((b) => { b.checked = b.value === 'shared'; });
  else if (mode === 'all') boxes.forEach((b) => { b.checked = true; });
  else boxes.forEach((b) => { b.checked = false; });
  updateSkillDeleteState();
}

async function confirmSkillDelete() {
  const del = S.skills.del;
  if (!del) return;
  const targets = $$('#skillDeleteList input[data-skill-del-target]').filter((b) => b.checked).map((b) => b.value);
  if (!targets.length) { toast('请至少选择一个要删除的位置', true); return; }
  const btn = $('#btnSkillDeleteConfirm');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在移入废纸篓…';
  try {
    const r = await window.api.skillsDelete(del.key, targets);
    if (!r || (!r.ok && !(r.deleted && r.deleted.length))) {
      const errBox = $('#skillDeleteResult');
      errBox.className = 'skill-result err';
      errBox.textContent = (r && r.error) || '删除失败';
      errBox.classList.remove('hidden');
      return;
    }
    // 在 Skill 管理界面顶部持久提示去向
    const box = $('#skillsResult');
    box.className = 'skill-result';
    box.innerHTML = `已移入废纸篓 <b>${esc((r.deleted || []).length)}</b> 处（可还原）：` +
      (r.deleted || []).map((x) => `<div class="mono">${esc(x.agentName)} · ${esc(shortPath(x.path))} → ${esc(shortPath(x.trashedTo || r.trashDir || '废纸篓'))}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.agentName)} · ${esc(f.path)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    $('#modalSkillDelete').classList.add('hidden');
    await loadSkills();
    if (r.remaining) {
      await openSkillDetail(del.key);
    } else {
      S.skills.detail = null;
      $('#modalSkill').classList.add('hidden');
    }
    toast(`已移入废纸篓 ${(r.deleted || []).length} 处`);
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

async function registerSkills() {
  const btn = $('#btnSkillsRegister');
  const box = $('#skillsResult');
  if (!btn || btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在注册所有 Skill…';
  try {
    const r = await window.api.skillsRegister();
    if (!r || !r.ok) {
      box.className = 'skill-result err';
      box.textContent = (r && r.error) || '注册失败';
      box.classList.remove('hidden');
      return;
    }
    const already = (r.entries || []).filter((e) => e.globalAction === 'already-registered').length;
    box.className = 'skill-result';
    box.innerHTML = `已注册所有 Skill（同名取最新版本）：Skills 总文件夹 新增 <b>${esc(r.addedHub)}</b> 个 / 更新 <b>${esc(r.updatedHub || 0)}</b> 个 · 全局共享文件夹（~/.agents/skills）新增 <b>${esc(r.addedGlobal)}</b> 个 / 更新 <b>${esc(r.updatedGlobal || 0)}</b> 个 · 已存在/已注册 ${esc(already)} 个${r.skipped ? ' · 跳过 ' + esc(r.skipped) + ' 个' : ''}` +
      `<div class="mono">总文件夹：${esc(r.hubDir)}<br>全局 Skill：${esc(r.globalDir)}</div>` +
      ((r.errors && r.errors.length) ? `<ul>${r.errors.slice(0, 6).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    await loadSkills();
  } catch (e) {
    box.className = 'skill-result err';
    box.textContent = (e && e.message) || String(e);
    box.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

/* ---------- Skill 市场：在线搜索 skills.sh + 预览 + 安装到指定 Agent / 共享目录（FR-50） ---------- */
function fmtInstalls(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(v);
}

async function marketSearch() {
  const q = ($('#marketSearch').value || '').trim();
  const box = $('#marketResult');
  const listEl = $('#marketList');
  if (!q) { toast('请输入要搜索的 Skill 关键词', true); return; }
  const m = S.skills.market;
  if (m.loading) return;
  m.query = q;
  m.loading = true;
  box.classList.add('hidden');
  listEl.innerHTML = '<div class="skill-empty">正在搜索…</div>';
  $('#btnMarketSearch').disabled = true;
  try {
    const r = await window.api.marketSearch(q, { limit: 30 });
    if (!r || !r.ok) {
      m.results = [];
      listEl.innerHTML = `<div class="skill-empty">${esc((r && r.error) || '搜索失败')}</div>`;
      return;
    }
    m.results = r.skills || [];
    renderMarketList();
  } catch (e) {
    listEl.innerHTML = `<div class="skill-empty">${esc((e && e.message) || String(e))}</div>`;
  } finally {
    m.loading = false;
    $('#btnMarketSearch').disabled = false;
  }
}

function renderMarketList() {
  const box = $('#marketList');
  const list = S.skills.market.results || [];
  const q = S.skills.market.query || '';
  if (!list.length) {
    box.innerHTML = `<div class="skill-empty">没有找到「${esc(q)}」，换个关键词试试。</div>`;
    return;
  }
  box.innerHTML = list.map((s) => `<div class="skill-item market-item" data-market-id="${esc(s.id)}" role="button" tabindex="0">
      <div class="skill-top">
        <div class="skill-name">${esc(s.name)}</div>
        <span class="small mono">${esc(fmtInstalls(s.installs))} 次安装</span>
      </div>
      <div class="skill-agents"><span class="skill-agents-label">来源：</span><span class="mono market-source">${esc(s.source)}</span><span class="skill-agents-sep" aria-hidden="true"></span><span class="small">${esc(s.skillId)}</span></div>
    </div>`).join('');
}

async function openMarketSkill(id) {
  const m = S.skills.market;
  const item = (m.results || []).find((s) => s.id === id);
  if (!item) return;
  m.current = item;
  m.detail = null;
  m.targets = ['shared'];
  $('#marketDetailTitle').textContent = item.name;
  $('#marketDetailLead').textContent = `${item.source} · ${fmtInstalls(item.installs)} 次安装 · 读取中…`;
  $('#marketDetailLink').onclick = (e) => { e.preventDefault(); if (item.url) window.api.openExternal(item.url); };
  $('#marketDetailBody').innerHTML = '<p class="md-empty">正在从 skills.sh 读取 Skill 详情…</p>';
  $('#marketInstallResult').classList.add('hidden');
  $('#marketInstallHint').textContent = '';
  $('#btnMarketInstall').disabled = true;
  renderMarketTargets();
  $('#modalMarketSkill').classList.remove('hidden');
  try {
    const r = await window.api.marketDetail(item);
    if (m.current !== item) return;
    if (!r || !r.ok) {
      $('#marketDetailLead').textContent = (r && r.error) || '读取 Skill 详情失败';
      $('#marketDetailBody').innerHTML = `<p class="md-empty">${esc((r && r.error) || '读取失败')}</p>`;
      return;
    }
    m.detail = r;
    const mdesc = String(r.description || '');
    $('#marketDetailLead').textContent = [mdesc.length > 72 ? mdesc.slice(0, 72) + '…' : mdesc, item.source, fmtInstalls(item.installs) + ' 次安装'].filter(Boolean).join(' · ');
    const mdBody = String(r.skillMd || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    renderDocInto($('#marketDetailBody'), mdBody, 'SKILL.md');
    updateMarketTargetHint();
  } catch (e) {
    $('#marketDetailLead').textContent = (e && e.message) || String(e);
  }
}

function renderMarketTargets() {
  const box = $('#marketTargets');
  if (!box) return;
  const selected = new Set(S.skills.market.targets || ['shared']);
  const localAgents = new Set((S.skills.agents || []).map((a) => a.id));
  const opts = [{ id: 'shared', name: '共享目录', shared: true }].concat(
    Object.keys(AGENT_ICON_FILES).map((id) => ({ id, name: AGENT_ICON_NAMES[id] || id }))
  );
  box.innerHTML = opts.map((o) => {
    const ico = o.id === 'shared' ? '' : agentIconImg(o.id, o.name);
    const detected = !o.shared && localAgents.has(o.id);
    const tip = o.shared ? '全局共享目录 ~/.agents/skills（全部 Agent 可识别）' : (o.name + (detected ? '（本机已检测到 Skill 目录）' : ''));
    return `<label class="market-target${detected ? ' detected' : ''}" title="${esc(tip)}">
      <input type="checkbox" data-market-target="${esc(o.id)}" value="${esc(o.id)}"${selected.has(o.id) ? ' checked' : ''}>
      <span class="mt-name">${ico}${esc(o.name)}${o.shared ? '（全局）' : ''}</span>
    </label>`;
  }).join('');
  updateMarketTargetHint();
}

function updateMarketTargetHint() {
  const boxes = $$('#marketTargets input[data-market-target]');
  const checked = boxes.filter((b) => b.checked);
  S.skills.market.targets = checked.map((b) => b.value);
  $('#marketInstallHint').textContent = checked.length ? `已选 ${checked.length} 个位置` : '请选择安装位置';
  const btn = $('#btnMarketInstall');
  if (btn) btn.disabled = !(S.skills.market.detail && checked.length > 0);
}

async function installFromMarket() {
  const m = S.skills.market;
  if (!m.current || !m.detail) { toast('Skill 详情尚未加载完成', true); return; }
  const targets = $$('#marketTargets input[data-market-target]').filter((b) => b.checked).map((b) => b.value);
  if (!targets.length) { toast('请至少选择一个安装位置', true); return; }
  const btn = $('#btnMarketInstall');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在下载并安装…';
  try {
    const r = await window.api.marketInstall(m.current, targets);
    const box = $('#marketInstallResult');
    if (!r || (!r.ok && !(r.installed && r.installed.length))) {
      box.className = 'skill-result err';
      box.textContent = (r && r.error) || '安装失败';
      box.classList.remove('hidden');
      return;
    }
    const label = { installed: '已安装', updated: '已更新（旧版已备份）', skipped: '已存在，跳过' };
    box.className = 'skill-result';
    box.innerHTML = `已安装到 ${esc((r.installed || []).length)} 个位置：` +
      (r.installed || []).map((x) => `<div class="mono">${esc(x.targetName)} · ${esc(label[x.action] || x.action)} → ${esc(x.path)}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.targetName || f.targetId)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    toast(`已安装到 ${(r.installed || []).length} 个位置`);
    await loadSkills();
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

/* ===================== MCP 管理（FR-56 ~ FR-62：扫描 / 预览编辑 / 启停 / 新增 / 同步 / 删除 / 废纸篓还原） ===================== */
function mcpTransportLabel(t) { return t === 'sse' ? 'sse' : (t === 'http' ? 'http' : 'stdio'); }

async function loadMcp() {
  if (S.mcp.loading) return;
  S.mcp.loading = true;
  const listEl = $('#mcpList');
  if (listEl && !S.mcp.list.length) listEl.innerHTML = '<div class="skill-empty">正在扫描各 Agent 的 MCP 配置…</div>';
  try {
    const r = await window.api.mcpList();
    if (!r || !r.ok) {
      if (listEl) listEl.innerHTML = `<div class="skill-empty">${esc((r && r.error) || '扫描 MCP 配置失败')}</div>`;
      return;
    }
    S.mcp.list = r.servers || [];
    S.mcp.agents = r.agents || [];
    S.mcp.registry = r.registry || [];
    S.mcp.total = r.total || 0;
    S.mcp.sourceTotal = r.sourceTotal || 0;
    S.mcp.enabledCount = r.enabledCount || 0;
    S.mcp.errors = r.errors || [];
    renderMcpList();
    refreshMcpTrashCount();
  } catch (e) {
    if (listEl) listEl.innerHTML = `<div class="skill-empty">${esc((e && e.message) || String(e))}</div>`;
  } finally {
    S.mcp.loading = false;
  }
}

async function refreshMcpTrashCount() {
  try {
    const r = await window.api.mcpTrashList();
    const n = (r && r.ok && r.items) ? r.items.length : 0;
    S.mcp.trashCount = n;
    const btn = $('#btnMcpTrash');
    if (btn) btn.textContent = n ? `废纸篓回收（${n}）` : '废纸篓回收';
  } catch (e) { /* ignore */ }
}

function renderMcpList() {
  $('#mcpStatServers').textContent = String(S.mcp.total || 0);
  $('#mcpStatSources').textContent = String(S.mcp.sourceTotal || 0);
  $('#mcpStatEnabled').textContent = String(S.mcp.enabledCount || 0);
  const sel = $('#mcpAgentFilter');
  if (sel) {
    const opts = '<option value="">全部 Agent</option>' + (S.mcp.agents || []).map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
    if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
    sel.value = (S.mcp.agents || []).some((a) => a.id === S.mcp.agentFilter) ? S.mcp.agentFilter : '';
    S.mcp.agentFilter = sel.value;
  }
  const q = (S.mcp.filter || '').trim().toLowerCase();
  const af = S.mcp.agentFilter || '';
  const list = (S.mcp.list || []).filter((s) => {
    if (af && !(s.installs || []).some((i) => i.agentId === af)) return false;
    if (!q) return true;
    return (String(s.name || '') + ' ' + String(s.summary || '') + ' ' + (s.agents || []).map((a) => a.name).join(' ')).toLowerCase().includes(q);
  });
  const box = $('#mcpList');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = `<div class="skill-empty">${S.mcp.list.length ? '没有匹配的 MCP 服务器' : '未发现任何 MCP 配置：各 Agent 的 MCP 配置文件（如 ~/.claude.json、~/.codex/config.toml、~/.workbuddy-ai/mcp.json）中还没有服务器条目，可点「新增 MCP 服务器」添加'}</div>`;
    return;
  }
  box.innerHTML = list.map((s) => {
    const icons = (s.agents || []).map((a) => agentIconImg(a.id, a.name, 'skill-agent-ico')).join('');
    const badges = [];
    if (s.builtin) badges.push('<span class="mcp-badge builtin">内置</span>');
    if (s.conflict) badges.push('<span class="mcp-badge warn">配置不一致</span>');
    if (s.enabledCount === 0) badges.push('<span class="mcp-badge off">已停用</span>');
    return `<div class="skill-item mcp-item" data-mcp-key="${esc(s.key)}" role="button" tabindex="0">
      <div class="skill-top">
        <div class="skill-name">${esc(s.name)} <span class="mcp-badge t-${esc(s.transport)}">${esc(mcpTransportLabel(s.transport))}</span>${badges.join('')}</div>
        <span class="small mono">${esc(s.installCount)} 个来源 · 已启用 ${esc(s.enabledCount)}</span>
      </div>
      <div class="skill-desc mono mcp-summary">${esc(s.summary || '')}</div>
      <div class="skill-agents"><span class="skill-agents-label">安装的 Agent：</span><span class="skill-agent-icons">${icons}</span></div>
    </div>`;
  }).join('');
}

function currentMcpInstall() {
  const d = S.mcp.detail;
  if (!d) return null;
  return (d.installs || []).find((i) => i.agentId === S.mcp.sourceId) || (d.installs || [])[0] || null;
}

async function openMcpDetail(key, opts) {
  const o = opts || {};
  const r = await window.api.mcpRead(key);
  if (!r || !r.ok) { toast((r && r.error) || '读取 MCP 详情失败', true); return; }
  S.mcp.currentKey = key;
  S.mcp.detail = r;
  const s = r.server || {};
  S.mcp.sourceId = o.agentId || r.latestAgentId || (r.installs[0] && r.installs[0].agentId) || '';
  S.mcp.reveal = false;
  $('#mcpDetailTitle').textContent = s.name || key;
  const parts = [mcpTransportLabel(s.transport), s.summary, (s.envKeys || []).length ? 'env: ' + s.envKeys.join(', ') : '', (s.headerKeys || []).length ? 'headers: ' + s.headerKeys.join(', ') : ''].filter(Boolean);
  $('#mcpDetailLead').textContent = parts.join(' · ');
  $('#mcpEditResult').classList.add('hidden');
  $('#mcpEditAll').checked = false;
  renderMcpSources();
  setMcpSource(S.mcp.sourceId);
  setMcpTab(o.tab === 'edit' ? 'edit' : 'preview');
  $('#modalMcp').classList.remove('hidden');
}

function renderMcpSources() {
  const d = S.mcp.detail;
  const box = $('#mcpSources');
  if (!d || !box) return;
  box.innerHTML = (d.installs || []).map((i) => {
    const ico = agentIconImg(i.agentId, i.agentName);
    const active = i.agentId === S.mcp.sourceId ? ' active' : '';
    const tags = [];
    if (i.builtin) tags.push('<span class="mcp-badge builtin">内置</span>');
    if (i.agentId === d.latestAgentId) tags.push('<span class="skill-latest">最新</span>');
    tags.push(`<span class="mcp-badge ${i.enabled ? 'on' : 'off'}">${i.enabled ? '已启用' : '已停用'}</span>`);
    const toggle = i.canToggle
      ? `<button class="btn sm${i.enabled ? '' : ' primary'} mcp-toggle" data-mcp-toggle="${esc(i.agentId)}" data-mcp-enabled="${i.enabled ? '1' : '0'}" type="button">${i.enabled ? '停用' : '启用'}</button>`
      : '<span class="mcp-noswitch" title="该 Agent 的配置格式没有原生启停字段，无法在文件层面启停；可删除（移入废纸篓）或使用 Agent 自带命令">不可启停</span>';
    return `<div class="mcp-source-row${active}" data-mcp-source="${esc(i.agentId)}" role="button" tabindex="0">
      <span class="si-agent">${ico}${esc(i.agentName)}${tags.join('')}</span>
      <span class="si-path">${esc(shortPath(i.path))}</span>
      <span class="si-type">${esc(String(i.format || '').toUpperCase())}</span>
      <span class="mcp-source-act">${toggle}</span>
    </div>`;
  }).join('');
}

function setMcpSource(agentId) {
  S.mcp.sourceId = agentId;
  renderMcpSources();
  const inst = currentMcpInstall();
  if (!inst) return;
  $('#mcpEditBody').value = inst.text || '';
  updateMcpEditTarget();
  setMcpTab(S.mcp.tab || 'preview');
}

function setMcpTab(mode) {
  const m = mode === 'edit' ? 'edit' : 'preview';
  if (!S.mcp.detail) return;
  S.mcp.tab = m;
  const editing = m === 'edit';
  $$('#mcpTabs button').forEach((b) => b.classList.toggle('active', b.dataset.mcpTab === m));
  $('#mcpPreview').classList.toggle('hidden', editing);
  $('#mcpEditWrap').classList.toggle('hidden', !editing);
  $('#btnMcpSave').classList.toggle('hidden', !editing);
  const inst = currentMcpInstall();
  if (!inst) return;
  if (editing) {
    $('#mcpEditBody').value = inst.text || '';
    $('#mcpEditResult').classList.add('hidden');
    setTimeout(() => { const el = $('#mcpEditBody'); if (el) el.focus({ preventScroll: true }); }, 20);
  } else {
    const raw = $('#mcpEditBody').value;
    let text = raw;
    if (!S.mcp.reveal) text = raw === (inst.text || '') ? (inst.maskedText || raw) : maskMcpTextLocal(raw, inst.format);
    $('#mcpPreview').textContent = text || '';
  }
  updateMcpRevealUi();
}

// 本地打码（与 lib/mcp.js 规则一致）：编辑中的内容切回预览时也能隐藏密钥
function maskMcpTextLocal(text, format) {
  if (format === 'toml') {
    let inSecret = false;
    return String(text || '').split('\n').map((line) => {
      const t = line.trim();
      if (/^\[.+\]$/.test(t)) { inSecret = /\.(env|http_headers|env_http_headers)\]$/i.test(t); return line; }
      if (!inSecret) return line;
      const eq = line.indexOf('=');
      if (eq < 0) return line;
      return line.slice(0, eq) + '= "••••••"';
    }).join('\n');
  }
  try {
    const obj = JSON.parse(text);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const k of Object.keys(obj)) {
        if (/^(env|environment|headers|http_headers|env_http_headers)$/i.test(k) && obj[k] && typeof obj[k] === 'object' && !Array.isArray(obj[k])) {
          for (const kk of Object.keys(obj[k])) obj[k][kk] = '••••••';
        }
      }
    }
    return JSON.stringify(obj, null, 2);
  } catch (e) { return text; }
}

function updateMcpRevealUi() {
  const btn = $('#btnMcpReveal');
  if (btn) btn.textContent = S.mcp.reveal ? '隐藏密钥' : '显示密钥';
  const hint = $('#mcpModeHint');
  if (hint) hint.textContent = S.mcp.tab === 'edit' ? '保存后立即写入文件' : (S.mcp.reveal ? '配置原文预览 · 密钥已显示' : '配置原文预览 · 密钥已打码');
}

function toggleMcpReveal() {
  S.mcp.reveal = !S.mcp.reveal;
  setMcpTab(S.mcp.tab || 'preview');
}

function updateMcpEditTarget() {
  const d = S.mcp.detail;
  const inst = currentMcpInstall();
  const el = $('#mcpEditTarget');
  if (!d || !inst || !el) return;
  if ($('#mcpEditAll').checked) el.textContent = `写入全部 ${(d.installs || []).length} 处（按各 Agent 格式转换）`;
  else el.textContent = `写入：${shortPath(inst.path)}`;
}

async function toggleMcpSource(agentId) {
  const d = S.mcp.detail;
  const inst = ((d && d.installs) || []).find((i) => i.agentId === agentId);
  if (!inst) return;
  const r = await window.api.mcpToggle(S.mcp.currentKey, agentId, !inst.enabled);
  if (!r || !r.ok) { toast((r && r.error) || '启停失败', true); return; }
  toast(r.enabled ? '已启用' : '已停用');
  await openMcpDetail(S.mcp.currentKey, { agentId: S.mcp.sourceId, tab: S.mcp.tab });
  loadMcp();
}

async function saveMcpEdit() {
  const d = S.mcp.detail;
  const inst = currentMcpInstall();
  if (!d || !inst) return;
  const rawText = $('#mcpEditBody').value;
  if (!rawText.trim()) { toast('内容不能为空', true); return; }
  const btn = $('#btnMcpSave');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在保存…';
  try {
    const scope = $('#mcpEditAll').checked ? 'all' : 'one';
    const r = await window.api.mcpWrite(S.mcp.currentKey, inst.agentId, rawText, { scope });
    if (!r || !r.ok) { toast((r && r.error) || '保存失败', true); return; }
    await loadMcp();
    await openMcpDetail(S.mcp.currentKey, { agentId: S.mcp.sourceId, tab: 'edit' });
    const box = $('#mcpEditResult');
    box.className = 'skill-result';
    box.innerHTML = '已保存并生效：' + (r.written || []).map((w) => `<div class="mono">${esc(w.agentName || '')} → ${esc(shortPath(w.path))}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.agentName || f.agentId)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    toast('已保存并生效');
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

/* ---------- MCP 新增 / 同步 / 删除 / 废纸篓还原 ---------- */
function renderMcpTargets(boxId, selected) {
  const box = $('#' + boxId);
  if (!box) return;
  const sel = new Set(selected || []);
  box.innerHTML = (S.mcp.registry || []).map((a) => {
    const ico = agentIconImg(a.id, a.name);
    return `<label class="market-target" title="${esc(a.name + ' · ' + a.file + (a.verified ? '' : '（候选路径）'))}">
      <input type="checkbox" data-mcp-target="${esc(a.id)}" value="${esc(a.id)}"${sel.has(a.id) ? ' checked' : ''}>
      <span class="mt-name">${ico}${esc(a.name)}</span>
    </label>`;
  }).join('');
}

function mcpTargetsOf(boxId) {
  return $$('#' + boxId + ' input[data-mcp-target]').filter((b) => b.checked).map((b) => b.value);
}

function setMcpAddTransport(t) {
  S.mcp.addTransport = t === 'http' || t === 'sse' ? t : 'stdio';
  $$('#mcpAddTransport button').forEach((b) => b.classList.toggle('active', b.dataset.transport === S.mcp.addTransport));
  $('#mcpAddStdio').classList.toggle('hidden', S.mcp.addTransport !== 'stdio');
  $('#mcpAddRemote').classList.toggle('hidden', S.mcp.addTransport === 'stdio');
}

function openMcpAdd() {
  $('#mcpAddName').value = '';
  $('#mcpAddCommand').value = '';
  $('#mcpAddArgs').value = '';
  $('#mcpAddEnv').value = '';
  $('#mcpAddUrl').value = '';
  $('#mcpAddHeaders').value = '';
  $('#mcpAddResult').classList.add('hidden');
  setMcpAddTransport('stdio');
  renderMcpTargets('mcpAddTargets', []);
  $('#modalMcpAdd').classList.remove('hidden');
}

function parseLines(text) { return String(text || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean); }
function parseKeyValues(text, sep) {
  const out = {};
  for (const line of parseLines(text)) {
    const i = line.indexOf(sep);
    if (i <= 0) continue;
    const k = line.slice(0, i).trim();
    const v = line.slice(i + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

async function submitMcpAdd() {
  const name = ($('#mcpAddName').value || '').trim();
  const transport = S.mcp.addTransport || 'stdio';
  const definition = transport === 'stdio'
    ? { transport, command: ($('#mcpAddCommand').value || '').trim(), args: parseLines($('#mcpAddArgs').value), env: parseKeyValues($('#mcpAddEnv').value, '=') }
    : { transport, url: ($('#mcpAddUrl').value || '').trim(), headers: parseKeyValues($('#mcpAddHeaders').value, ':') };
  const targets = mcpTargetsOf('mcpAddTargets');
  const btn = $('#btnMcpAddSave');
  if (btn.disabled) return;
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = '正在保存…';
  try {
    const r = await window.api.mcpSave(name, definition, targets);
    const box = $('#mcpAddResult');
    if (!r || !r.ok) {
      box.className = 'skill-result err';
      box.textContent = (r && r.error) || '保存失败';
      box.classList.remove('hidden');
      return;
    }
    const label = { installed: '已写入', updated: '已更新（旧版已备份）', skipped: '已存在，跳过' };
    const lines = (r.installed || []).map((x) => `<div class="mono">${esc(x.agentName)} · ${esc(label[x.action] || x.action)} → ${esc(shortPath(x.path))}</div>`).join('');
    const fails = (r.failed || []).map((f) => `<li>${esc(f.targetName || f.targetId)}：${esc(f.error)}</li>`).join('');
    const html = `已保存到 MCP 总库${(r.installed || []).length ? '，写入 ' + (r.installed || []).length + ' 个 Agent' : ''}：` + lines + (fails ? `<ul>${fails}</ul>` : '');
    if (fails) {
      box.className = 'skill-result err';
      box.innerHTML = html;
      box.classList.remove('hidden');
    } else {
      box.classList.add('hidden');
      $('#modalMcpAdd').classList.add('hidden');
      const res = $('#mcpResult');
      res.className = 'skill-result';
      res.innerHTML = html;
      res.classList.remove('hidden');
    }
    toast('已保存到 MCP 总库');
    await loadMcp();
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

function openMcpSync() {
  const d = S.mcp.detail;
  if (!d) return;
  const s = d.server || {};
  S.mcp.syncKey = S.mcp.currentKey;
  $('#mcpSyncTitle').textContent = `同步「${s.name || S.mcp.currentKey}」到其他 Agent`;
  $('#mcpSyncLead').textContent = s.builtin
    ? '这是内置 MCP（定义绑定了本机路径），通常只对当前 Agent 有效；如确需同步请手动勾选。'
    : '把这条定义按各 Agent 的原生格式写入所选 Agent（相同跳过、不同先备份再更新）。';
  const installed = new Set((d.installs || []).map((i) => i.agentId));
  const preselect = s.builtin ? [] : (S.mcp.registry || []).filter((a) => !installed.has(a.id)).map((a) => a.id);
  renderMcpTargets('mcpSyncTargets', preselect);
  $('#mcpSyncResult').classList.add('hidden');
  $('#modalMcpSync').classList.remove('hidden');
}

async function confirmMcpSync() {
  const key = S.mcp.syncKey || S.mcp.currentKey;
  const targets = mcpTargetsOf('mcpSyncTargets');
  if (!targets.length) { toast('请至少选择一个 Agent', true); return; }
  const btn = $('#btnMcpSyncConfirm');
  if (btn.disabled) return;
  btn.disabled = true;
  const oldText = btn.textContent;
  btn.textContent = '正在同步…';
  try {
    const r = await window.api.mcpSync(key, targets);
    const box = $('#mcpSyncResult');
    if (!r || !r.ok) {
      box.className = 'skill-result err';
      box.textContent = (r && r.error) || '同步失败';
      box.classList.remove('hidden');
      return;
    }
    const label = { installed: '已写入', updated: '已更新（旧版已备份）', skipped: '已存在，跳过' };
    box.className = 'skill-result';
    box.innerHTML = `已同步到 ${(r.installed || []).length} 个位置：` +
      (r.installed || []).map((x) => `<div class="mono">${esc(x.agentName)} · ${esc(label[x.action] || x.action)} → ${esc(shortPath(x.path))}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.targetName || f.targetId)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    toast(`已同步到 ${(r.installed || []).length} 个位置`);
    await loadMcp();
    await openMcpDetail(key, { agentId: S.mcp.sourceId, tab: 'preview' });
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

function openMcpDelete() {
  const d = S.mcp.detail;
  if (!d) return;
  S.mcp.del = { key: S.mcp.currentKey, name: (d.server && d.server.name) || S.mcp.currentKey, installs: d.installs || [] };
  $('#mcpDeleteTitle').textContent = `删除 MCP「${S.mcp.del.name}」`;
  $('#mcpDeleteLead').textContent = '选择要删除的位置：可只删某些 Agent，或全选删除所有位置。';
  $('#mcpDeleteResult').classList.add('hidden');
  renderMcpDeleteOptions();
  $('#modalMcpDelete').classList.remove('hidden');
}

function renderMcpDeleteOptions() {
  const del = S.mcp.del;
  if (!del) return;
  $('#mcpDeleteList').innerHTML = del.installs.map((i) => {
    const ico = agentIconImg(i.agentId, i.agentName);
    const tags = (i.builtin ? ' <span class="mcp-badge builtin">内置</span>' : '') + (i.enabled ? '' : ' <span class="mcp-badge off">已停用</span>');
    return `<label class="skill-delete-row">
      <input type="checkbox" data-mcp-del-target="${esc(i.agentId)}" value="${esc(i.agentId)}">
      <span class="si-agent">${ico}${esc(i.agentName)}${tags}</span>
      <span class="si-path">${esc(shortPath(i.path))} · ${esc(String(i.format || '').toUpperCase())}</span>
    </label>`;
  }).join('') || '<div class="small">没有安装来源记录</div>';
  updateMcpDeleteState();
}

function updateMcpDeleteState() {
  const boxes = $$('#mcpDeleteList input[data-mcp-del-target]');
  const checked = boxes.filter((b) => b.checked);
  $('#mcpDeleteHint').textContent = `已选 ${checked.length} / ${boxes.length}`;
  const btn = $('#btnMcpDeleteConfirm');
  btn.disabled = checked.length === 0;
  btn.textContent = checked.length ? `移入废纸篓（${checked.length} 处）` : '移入废纸篓';
}

function setMcpDeleteTargets(mode) {
  $$('#mcpDeleteList input[data-mcp-del-target]').forEach((b) => { b.checked = mode === 'all'; });
  updateMcpDeleteState();
}

async function confirmMcpDelete() {
  const del = S.mcp.del;
  if (!del) return;
  const targets = $$('#mcpDeleteList input[data-mcp-del-target]').filter((b) => b.checked).map((b) => b.value);
  if (!targets.length) { toast('请至少选择一个要删除的位置', true); return; }
  const btn = $('#btnMcpDeleteConfirm');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在移入废纸篓…';
  try {
    const r = await window.api.mcpDelete(del.key, targets);
    if (!r || (!r.ok && !(r.deleted && r.deleted.length))) {
      const errBox = $('#mcpDeleteResult');
      errBox.className = 'skill-result err';
      errBox.textContent = (r && r.error) || '删除失败';
      errBox.classList.remove('hidden');
      return;
    }
    const box = $('#mcpResult');
    box.className = 'skill-result';
    box.innerHTML = `已移入废纸篓 <b>${esc((r.deleted || []).length)}</b> 处（可还原）：` +
      (r.deleted || []).map((x) => `<div class="mono">${esc(x.agentName)} · ${esc(shortPath(x.trashedTo || r.trashDir || '废纸篓'))}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.agentName || f.agentId)}：${esc(f.error)}</li>`).join('')}</ul>` : '') +
      '<div style="margin-top:6px"><button class="btn sm" data-open-trash type="button">打开废纸篓</button></div>';
    box.classList.remove('hidden');
    $('#modalMcpDelete').classList.add('hidden');
    await loadMcp();
    if (r.remaining) await openMcpDetail(del.key);
    else { S.mcp.detail = null; $('#modalMcp').classList.add('hidden'); }
    toast(`已移入废纸篓 ${(r.deleted || []).length} 处`);
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

async function openMcpTrash() {
  $('#mcpTrashResult').classList.add('hidden');
  $('#mcpTrashOverwrite').checked = false;
  $('#mcpTrashList').innerHTML = '<div class="skill-empty">正在读取废纸篓…</div>';
  $('#modalMcpTrash').classList.remove('hidden');
  await renderMcpTrashList();
}

async function renderMcpTrashList() {
  const box = $('#mcpTrashList');
  try {
    const r = await window.api.mcpTrashList();
    const items = (r && r.ok && r.items) || [];
    S.mcp.trashCount = items.length;
    const btn = $('#btnMcpTrash');
    if (btn) btn.textContent = items.length ? `废纸篓回收（${items.length}）` : '废纸篓回收';
    if (!items.length) {
      box.innerHTML = `<div class="skill-empty">${r && r.supported === false ? 'Windows 回收站不支持读取，请手动从回收站还原回收文件。' : '废纸篓里没有 MCP 回收文件。'}</div>`;
      return;
    }
    box.innerHTML = items.map((it) => {
      const ico = agentIconImg(it.agentId, it.agentName);
      return `<div class="mcp-trash-item">
        <div class="mcp-trash-main">
          <div class="mcp-trash-name">${esc(it.name)} <span class="small mono">${esc(it.fileName || '')}</span></div>
          <div class="mcp-trash-sub"><span class="si-agent">${ico}${esc(it.agentName || it.agentId)}</span><span class="mono">${esc(shortPath(it.configPath || ''))}</span><span>${esc(fmtTime(it.deletedAt))}</span></div>
        </div>
        <button class="btn sm primary" data-mcp-restore="${esc(it.trashPath)}" type="button">还原</button>
      </div>`;
    }).join('');
  } catch (e) {
    box.innerHTML = `<div class="skill-empty">${esc((e && e.message) || String(e))}</div>`;
  }
}

async function restoreMcpFromTrash(trashPath) {
  const overwrite = !!$('#mcpTrashOverwrite').checked;
  const r = await window.api.mcpRestore(trashPath, overwrite);
  const box = $('#mcpTrashResult');
  if (!r || !r.ok) {
    box.className = 'skill-result err';
    box.textContent = (r && r.error) || '还原失败';
    box.classList.remove('hidden');
    return;
  }
  box.className = 'skill-result';
  box.innerHTML = `已还原「${esc(r.restored.name)}」到 ${esc(r.restored.agentName)}：<div class="mono">${esc(shortPath(r.restored.path))}</div>`;
  box.classList.remove('hidden');
  toast('已还原到原配置文件');
  await renderMcpTrashList();
  await loadMcp();
  if (S.mcp.currentKey && !$('#modalMcp').classList.contains('hidden')) {
    if ((S.mcp.list || []).some((x) => x.key === S.mcp.currentKey)) await openMcpDetail(S.mcp.currentKey);
    else $('#modalMcp').classList.add('hidden');
  }
}

/* ===================== v2：脱敏报告 / 许可与定时辅助 ===================== */
function showRedactReport(title, lead, redactions, preview) {
  $('#redactTitle').textContent = title || '脱敏报告';
  const counts = (redactions && redactions.counts) || {};
  const total = (redactions && redactions.total) || 0;
  $('#redactLead').textContent = total
    ? (lead || `已脱敏 ${total} 处敏感信息，原文未发往模型、也未写入通用版。`)
    : '本次未检测到需要脱敏的敏感信息。';
  const typeRows = Object.keys(counts).map((k) => `<tr><td style="width:160px"><b>${esc(k)}</b></td><td>${counts[k]}</td></tr>`).join('');
  const items = (preview || []).map((f) => `<li>第 ${f.line} 行 · ${esc(f.type)} · ${esc(f.masked)} → ${esc(f.placeholder)}</li>`).join('');
  $('#redactBody').innerHTML = (typeRows ? `<table class="diff-table" style="table-layout:auto"><tbody>${typeRows}</tbody></table>` : '')
    + (items ? `<div class="redact-box"><div class="rt-head">明细（打码预览，不含原文）</div><ul>${items}</ul></div>` : '');
  $('#modalRedact').classList.remove('hidden');
}

async function refreshPlan() {
  try { S.plan = await window.api.planGet(); } catch (e) { S.plan = { plan: 'free' }; }
}

function bindV2() {
  // 版本历史
  $('#btnHistory').addEventListener('click', openHistory);
  $('#btnHistoryClose').addEventListener('click', () => $('#modalHistory').classList.add('hidden'));
  $('#modalHistory').addEventListener('click', (e) => { if (e.target.id === 'modalHistory') $('#modalHistory').classList.add('hidden'); });
  $('#btnHistoryRefresh').addEventListener('click', loadHistory);
  $('#historyList').addEventListener('click', async (e) => {
    const rb = e.target.closest('[data-rollback]');
    if (rb) { await rollbackToVersion(rb.dataset.rollback); return; }
    const sf = e.target.closest('[data-set-from]');
    if (sf) { S.history.fromId = sf.dataset.setFrom; renderHistory(); await computeDiff(); return; }
    const st = e.target.closest('[data-set-to]');
    if (st) { S.history.toId = st.dataset.setTo; renderHistory(); await computeDiff(); return; }
  });
  $('#diffFrom').addEventListener('change', async () => { S.history.fromId = $('#diffFrom').value; renderHistory(); await computeDiff(); });
  $('#diffTo').addEventListener('change', async () => { S.history.toId = $('#diffTo').value; renderHistory(); await computeDiff(); });

  // 单 Agent 自带记忆编辑
  $('#btnNativeCancel').addEventListener('click', () => $('#modalNative').classList.add('hidden'));
  $('#modalNative').addEventListener('click', (e) => { if (e.target.id === 'modalNative') $('#modalNative').classList.add('hidden'); });
  $('#btnNativeSave').addEventListener('click', saveNativeEditor);
  $('#nativeFiles').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-native-file]');
    if (b) await switchNativeFile(b.dataset.nativeFile);
  });
  $('#nativeTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-native-tab]');
    if (b) setNativeTab(b.dataset.nativeTab);
  });
  $('#nativeBody').addEventListener('input', () => {
    // 内容改动后需要重新确认脱敏
    if (S.native.confirm) {
      S.native.confirm = false;
      $('#btnNativeSave').textContent = '保存';
      $('#nativeRedact').classList.add('hidden');
    }
  });

  // 方案选择弹窗（免费版 / Pro）
  $('#btnPlansClose').addEventListener('click', () => $('#modalPlans').classList.add('hidden'));
  $('#modalPlans').addEventListener('click', (e) => { if (e.target.id === 'modalPlans') $('#modalPlans').classList.add('hidden'); });
  $('#btnPlanFree').addEventListener('click', () => $('#modalPlans').classList.add('hidden'));
  $('#btnPlanActivate').addEventListener('click', async () => {
    const key = $('#planLicenseKey').value.trim();
    if (!key) { toast('请粘贴激活码', true); return; }
    const r = await activateLicenseKey(key);
    if (r && r.ok) $('#planLicenseKey').value = '';
  });

  // 脱敏报告
  $('#btnRedactClose').addEventListener('click', () => $('#modalRedact').classList.add('hidden'));
  $('#modalRedact').addEventListener('click', (e) => { if (e.target.id === 'modalRedact') $('#modalRedact').classList.add('hidden'); });

  // 待整理横幅：立即整理
  $('#btnDirtyConsolidate').addEventListener('click', reconsolidate);

  // Agent 会话记录弹窗（查看 + 删除到废纸篓）
  $('#sessionsSearch').addEventListener('input', () => { S.sessions.filter = $('#sessionsSearch').value || ''; renderSessionList(); });
  $('#sessionsList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-sess-del]');
    if (del) { e.stopPropagation(); await deleteSessionFlow(del.dataset.sessDel); return; }
    const item = e.target.closest('[data-sess-id]');
    if (item) await openSessionDetail(item.dataset.sessId);
  });
  $('#sessionsList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('[data-sess-del]')) return;
    const item = e.target.closest('[data-sess-id]');
    if (item) { e.preventDefault(); await openSessionDetail(item.dataset.sessId); }
  });
  $('#btnSessionsBack').addEventListener('click', () => showSessionsView(true));
  $('#btnSessionDeleteDetail').addEventListener('click', () => deleteSessionFlow(S.sessions.detailId));
  $('#btnOpenTrash').addEventListener('click', async () => {
    const r = await window.api.openTrash();
    if (r && !r.ok) toast(r.error || '打开废纸篓失败', true);
  });
  $('#btnSessionsClose').addEventListener('click', () => $('#modalSessions').classList.add('hidden'));
  $('#modalSessions').addEventListener('click', (e) => { if (e.target.id === 'modalSessions') $('#modalSessions').classList.add('hidden'); });

  // 通用确认弹窗
  $('#btnConfirmCancel').addEventListener('click', () => closeConfirm(false));
  $('#btnConfirmOk').addEventListener('click', () => closeConfirm(true));
  $('#modalConfirm').addEventListener('click', (e) => { if (e.target.id === 'modalConfirm') closeConfirm(false); });

  // Skill 管理（已安装 / Skill 市场 分段页 + 详情预览 / 实时编辑 / 删除）
  $('#skillViewTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-skill-tab]');
    if (b) switchSkillTab(b.dataset.skillTab);
  });
  $('#skillsSearch').addEventListener('input', () => { S.skills.filter = $('#skillsSearch').value || ''; renderSkills(); });
  $('#skillsAgentFilter').addEventListener('change', () => { S.skills.agentFilter = $('#skillsAgentFilter').value || ''; renderSkills(); });
  $('#btnSkillsRefresh').addEventListener('click', loadSkills);
  $('#btnSkillsRegister').addEventListener('click', registerSkills);
  $('#skillsList').addEventListener('click', async (e) => {
    const it = e.target.closest('[data-skill-key]');
    if (it) await openSkillDetail(it.dataset.skillKey);
  });
  $('#skillsList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const it = e.target.closest('[data-skill-key]');
    if (it) { e.preventDefault(); await openSkillDetail(it.dataset.skillKey); }
  });
  $('#btnSkillClose').addEventListener('click', () => $('#modalSkill').classList.add('hidden'));
  $('#modalSkill').addEventListener('click', (e) => { if (e.target.id === 'modalSkill') $('#modalSkill').classList.add('hidden'); });
  $('#skillTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-skill-tab-mode]');
    if (b) setSkillTab(b.dataset.skillTabMode);
  });
  $('#skillEditAll').addEventListener('change', updateSkillEditTarget);
  $('#btnSkillSave').addEventListener('click', saveSkillEdit);
  $('#btnSkillDelete').addEventListener('click', openSkillDelete);
  $('#skillDeleteList').addEventListener('change', updateSkillDeleteState);
  $('#btnSkillDelShared').addEventListener('click', () => setSkillDeleteTargets('shared'));
  $('#btnSkillDelAll').addEventListener('click', () => setSkillDeleteTargets('all'));
  $('#btnSkillDelNone').addEventListener('click', () => setSkillDeleteTargets('none'));
  $('#btnSkillDeleteCancel').addEventListener('click', () => $('#modalSkillDelete').classList.add('hidden'));
  $('#modalSkillDelete').addEventListener('click', (e) => { if (e.target.id === 'modalSkillDelete') $('#modalSkillDelete').classList.add('hidden'); });
  $('#btnSkillDeleteConfirm').addEventListener('click', confirmSkillDelete);

  // Skill 市场
  $('#btnMarketSearch').addEventListener('click', marketSearch);
  $('#marketSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); marketSearch(); } });
  $('#marketList').addEventListener('click', async (e) => {
    const it = e.target.closest('[data-market-id]');
    if (it) await openMarketSkill(it.dataset.marketId);
  });
  $('#marketList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const it = e.target.closest('[data-market-id]');
    if (it) { e.preventDefault(); await openMarketSkill(it.dataset.marketId); }
  });
  $('#marketTargets').addEventListener('change', updateMarketTargetHint);
  $('#btnMarketInstall').addEventListener('click', installFromMarket);
  $('#btnMarketClose').addEventListener('click', () => $('#modalMarketSkill').classList.add('hidden'));
  $('#modalMarketSkill').addEventListener('click', (e) => { if (e.target.id === 'modalMarketSkill') $('#modalMarketSkill').classList.add('hidden'); });

  // MCP 管理（扫描总览 / 详情预览编辑 / 启停 / 新增 / 同步 / 删除 / 废纸篓还原）
  $('#mcpSearch').addEventListener('input', () => { S.mcp.filter = $('#mcpSearch').value || ''; renderMcpList(); });
  $('#mcpAgentFilter').addEventListener('change', () => { S.mcp.agentFilter = $('#mcpAgentFilter').value || ''; renderMcpList(); });
  $('#btnMcpRefresh').addEventListener('click', loadMcp);
  $('#btnMcpAdd').addEventListener('click', openMcpAdd);
  $('#btnMcpTrash').addEventListener('click', openMcpTrash);
  $('#mcpList').addEventListener('click', async (e) => {
    const it = e.target.closest('[data-mcp-key]');
    if (it) await openMcpDetail(it.dataset.mcpKey);
  });
  $('#mcpList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const it = e.target.closest('[data-mcp-key]');
    if (it) { e.preventDefault(); await openMcpDetail(it.dataset.mcpKey); }
  });
  $('#mcpResult').addEventListener('click', async (e) => {
    if (e.target.closest('[data-open-trash]')) { const r = await window.api.openTrash(); if (r && !r.ok) toast(r.error || '打开废纸篓失败', true); }
  });
  $('#btnMcpClose').addEventListener('click', () => $('#modalMcp').classList.add('hidden'));
  $('#modalMcp').addEventListener('click', (e) => { if (e.target.id === 'modalMcp') $('#modalMcp').classList.add('hidden'); });
  $('#mcpTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mcp-tab]');
    if (b) setMcpTab(b.dataset.mcpTab);
  });
  $('#btnMcpReveal').addEventListener('click', toggleMcpReveal);
  $('#mcpEditAll').addEventListener('change', updateMcpEditTarget);
  $('#btnMcpSave').addEventListener('click', saveMcpEdit);
  $('#btnMcpDelete').addEventListener('click', openMcpDelete);
  $('#btnMcpSync').addEventListener('click', openMcpSync);
  $('#mcpSources').addEventListener('click', async (e) => {
    const tg = e.target.closest('[data-mcp-toggle]');
    if (tg) { e.stopPropagation(); await toggleMcpSource(tg.dataset.mcpToggle); return; }
    const row = e.target.closest('[data-mcp-source]');
    if (row) setMcpSource(row.dataset.mcpSource);
  });
  $('#mcpSources').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('[data-mcp-toggle]')) return;
    const row = e.target.closest('[data-mcp-source]');
    if (row) { e.preventDefault(); setMcpSource(row.dataset.mcpSource); }
  });
  $('#mcpAddTransport').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-transport]');
    if (b) setMcpAddTransport(b.dataset.transport);
  });
  $('#btnMcpAddSave').addEventListener('click', submitMcpAdd);
  $('#btnMcpAddCancel').addEventListener('click', () => $('#modalMcpAdd').classList.add('hidden'));
  $('#modalMcpAdd').addEventListener('click', (e) => { if (e.target.id === 'modalMcpAdd') $('#modalMcpAdd').classList.add('hidden'); });
  $('#btnMcpSyncConfirm').addEventListener('click', confirmMcpSync);
  $('#btnMcpSyncCancel').addEventListener('click', () => $('#modalMcpSync').classList.add('hidden'));
  $('#modalMcpSync').addEventListener('click', (e) => { if (e.target.id === 'modalMcpSync') $('#modalMcpSync').classList.add('hidden'); });
  $('#mcpDeleteList').addEventListener('change', updateMcpDeleteState);
  $('#btnMcpDelAll').addEventListener('click', () => setMcpDeleteTargets('all'));
  $('#btnMcpDelNone').addEventListener('click', () => setMcpDeleteTargets('none'));
  $('#btnMcpDeleteConfirm').addEventListener('click', confirmMcpDelete);
  $('#btnMcpDeleteCancel').addEventListener('click', () => $('#modalMcpDelete').classList.add('hidden'));
  $('#modalMcpDelete').addEventListener('click', (e) => { if (e.target.id === 'modalMcpDelete') $('#modalMcpDelete').classList.add('hidden'); });
  $('#mcpTrashList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-mcp-restore]');
    if (b) await restoreMcpFromTrash(b.dataset.mcpRestore);
  });
  $('#btnMcpTrashClose').addEventListener('click', () => $('#modalMcpTrash').classList.add('hidden'));
  $('#modalMcpTrash').addEventListener('click', (e) => { if (e.target.id === 'modalMcpTrash') $('#modalMcpTrash').classList.add('hidden'); });

  // 设置：定时整理 / 自动整理 / 激活 Pro
  $('#setSchedTime').addEventListener('change', updateSchedUi);
  $('#setSchedTime').addEventListener('input', updateSchedUi);
  $('#setSchedFreqSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-freq]');
    if (!b) return;
    setSchedFreq(b.dataset.freq);
    updateSchedUi();
  });
  $('#setSchedEnabled').addEventListener('change', updateSchedUi);
  $('#setAutoEnabled').addEventListener('change', () => {
    if (!(S.plan && S.plan.plan === 'pro')) {
      $('#setAutoEnabled').checked = false;
      toast('自动整理为 Pro 功能，请先激活 Pro', true);
    }
  });
  $('#btnActivateLicense').addEventListener('click', async () => {
    const key = $('#setLicenseKey').value.trim();
    if (!key) { toast('请粘贴激活码', true); return; }
    const r = await window.api.licenseActivate(key);
    if (!r.ok) { toast('激活失败：' + (r.reason || '无效激活码'), true); return; }
    toast('Pro 已激活' + (r.expiresAt ? '，到期 ' + r.expiresAt.slice(0, 10) : ''));
    $('#setLicenseKey').value = '';
    try { S.schedule = await window.api.scheduleGet(); } catch (e) { /* ignore */ }
    await refreshPlan();
    updatePlanUi();
    renderDash();
  });
}

/* ===================== 全界面弹窗：滚动锁定 + 可拖拽调整大小（FR-53） ===================== */
const MODAL_SIZE_PREFIX = 'amh.modalSize.';
const MODAL_MIN_W = 360;
const MODAL_MIN_H = 220;
const RESIZE_DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

// 任意弹窗打开时锁定背景页面滚动（body.modal-open → overflow: hidden）
function syncModalOpenState() {
  const anyOpen = $$('.overlay').some((o) => !o.classList.contains('hidden'));
  // 只切换 body：body 的 overflow: hidden 会传播到视口锁定滚动，同时保留原滚动位置（同时改 html 会把滚动位置重置为 0）
  document.body.classList.toggle('modal-open', anyOpen);
}

// 滚轮兜底：弹窗打开时滚轮只在当前弹窗内可滚动的内容里移动；滚到边界后不再带动外部页面
function onOverlayWheel(e) {
  const ov = e.currentTarget;
  const dir = e.deltaY > 0 ? 1 : -1;
  let el = e.target;
  let canScroll = false;
  while (el && el !== ov) {
    if (el.nodeType === 1) {
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) {
        const atTop = el.scrollTop <= 0;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
        if (dir > 0 ? !atBottom : !atTop) { canScroll = true; break; }
      }
    }
    el = el.parentElement;
  }
  if (!canScroll) e.preventDefault();
}

function modalStorageKey(modal) {
  const ov = modal.closest('.overlay');
  return MODAL_SIZE_PREFIX + ((ov && ov.id) || 'modal');
}

// 应用用户保存过的弹窗尺寸 / 位置（收敛到当前视口内）
function applySavedModalGeometry(modal) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(modalStorageKey(modal)) || 'null'); } catch (e) { saved = null; }
  if (!saved || typeof saved.width !== 'number' || typeof saved.height !== 'number') return;
  const vw = window.innerWidth, vh = window.innerHeight;
  const maxW = Math.max(MODAL_MIN_W, vw - 16);
  const maxH = Math.max(MODAL_MIN_H, vh - 16);
  const w = Math.min(Math.max(saved.width, MODAL_MIN_W), maxW);
  const h = Math.min(Math.max(saved.height, MODAL_MIN_H), maxH);
  let left = typeof saved.left === 'number' ? saved.left : (vw - w) / 2;
  let top = typeof saved.top === 'number' ? saved.top : (vh - h) / 2;
  left = Math.min(Math.max(left, 8), Math.max(8, vw - w - 8));
  top = Math.min(Math.max(top, 8), Math.max(8, vh - h - 8));
  Object.assign(modal.style, {
    position: 'fixed', margin: '0', left: Math.round(left) + 'px', top: Math.round(top) + 'px',
    width: Math.round(w) + 'px', height: Math.round(h) + 'px', maxWidth: 'none', maxHeight: 'none'
  });
  modal.classList.add('resized');
}

// 恢复默认尺寸（清除持久化 + 还原初始内联样式）
function resetModalGeometry(modal) {
  try { localStorage.removeItem(modalStorageKey(modal)); } catch (e) { /* ignore */ }
  const orig = modal.dataset.origStyle || '';
  if (orig.trim()) modal.setAttribute('style', orig); else modal.removeAttribute('style');
  modal.classList.remove('resized');
}

// 拖动判定：按住弹窗标题 / 头部区域（h2、.sess-head）且不是按钮、链接、输入框时拖动整个弹窗
function isModalDragTarget(e) {
  const t = e.target;
  if (!t || !t.closest) return false;
  if (t.closest('button, a, input, textarea, select, label, .modal-resize-handle')) return false;
  return !!t.closest('h2, .sess-head');
}

// 拖动整个弹窗（位置自由移动，限制在视口内）；松手后把位置与尺寸一并持久化，双击标题恢复默认
function startModalDrag(e, modal) {
  if (e.button != null && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = modal.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const start = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
  let started = false;
  const onMove = (ev) => {
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    if (!started) {
      if (Math.abs(dx) + Math.abs(dy) < 3) return; // 只是点击标题，不转换成自由定位
      started = true;
      Object.assign(modal.style, {
        position: 'fixed', margin: '0', left: start.left + 'px', top: start.top + 'px',
        width: start.w + 'px', height: start.h + 'px', maxWidth: 'none', maxHeight: 'none'
      });
      modal.classList.add('resized', 'dragging');
      document.body.classList.add('modal-dragging');
    }
    if (ev.cancelable) ev.preventDefault();
    const maxL = Math.max(4, vw - start.w - 4), maxT = Math.max(4, vh - start.h - 4);
    const left = Math.min(Math.max(start.left + dx, 4), maxL);
    const top = Math.min(Math.max(start.top + dy, 4), maxT);
    modal.style.left = Math.round(left) + 'px';
    modal.style.top = Math.round(top) + 'px';
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (!started) return;
    modal.classList.remove('dragging');
    document.body.classList.remove('modal-dragging');
    try {
      localStorage.setItem(modalStorageKey(modal), JSON.stringify({
        left: parseFloat(modal.style.left), top: parseFloat(modal.style.top),
        width: parseFloat(modal.style.width), height: parseFloat(modal.style.height)
      }));
    } catch (err) { /* ignore */ }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// 拖拽 8 个方向的把手调整弹窗大小：按方向调整 left / top / width / height，限制在视口内，松手后持久化
function startModalResize(e, modal, dir) {
  if (e.button != null && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = modal.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const start = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
  Object.assign(modal.style, {
    position: 'fixed', margin: '0', left: start.left + 'px', top: start.top + 'px',
    width: start.w + 'px', height: start.h + 'px', maxWidth: 'none', maxHeight: 'none'
  });
  modal.classList.add('resized', 'resizing');
  document.body.classList.add('modal-resizing');
  const handle = e.currentTarget;
  const pid = e.pointerId;
  try { if (handle && handle.setPointerCapture && pid != null) handle.setPointerCapture(pid); } catch (err) { /* ignore */ }
  const onMove = (ev) => {
    if (ev.cancelable) ev.preventDefault();
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    let left = start.left, top = start.top, w = start.w, h = start.h;
    if (dir.includes('e')) w = start.w + dx;
    if (dir.includes('w')) { w = start.w - dx; left = start.left + dx; }
    if (dir.includes('s')) h = start.h + dy;
    if (dir.includes('n')) { h = start.h - dy; top = start.top + dy; }
    const minL = 4, minT = 4, maxW = Math.max(MODAL_MIN_W, vw - 8), maxH = Math.max(MODAL_MIN_H, vh - 8);
    if (left < minL) { if (dir.includes('w')) w -= (minL - left); left = minL; }
    if (top < minT) { if (dir.includes('n')) h -= (minT - top); top = minT; }
    w = Math.min(Math.max(w, MODAL_MIN_W), maxW);
    h = Math.min(Math.max(h, MODAL_MIN_H), maxH);
    if (left + w > vw - minL) {
      if (dir.includes('e')) w = Math.max(MODAL_MIN_W, vw - minL - left);
      else left = Math.max(minL, vw - minL - w);
    }
    if (top + h > vh - minT) {
      if (dir.includes('s')) h = Math.max(MODAL_MIN_H, vh - minT - top);
      else top = Math.max(minT, vh - minT - h);
    }
    Object.assign(modal.style, { left: Math.round(left) + 'px', top: Math.round(top) + 'px', width: Math.round(w) + 'px', height: Math.round(h) + 'px' });
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    try { if (handle && handle.releasePointerCapture && pid != null && handle.hasPointerCapture && handle.hasPointerCapture(pid)) handle.releasePointerCapture(pid); } catch (err) { /* ignore */ }
    modal.classList.remove('resizing');
    document.body.classList.remove('modal-resizing');
    try {
      localStorage.setItem(modalStorageKey(modal), JSON.stringify({
        left: parseFloat(modal.style.left), top: parseFloat(modal.style.top),
        width: parseFloat(modal.style.width), height: parseFloat(modal.style.height)
      }));
    } catch (err) { /* ignore */ }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// 初始化单个弹窗：内容包进 .modal-body（滚动容器），边缘挂 8 个方向把手（不随内容滚动），应用已保存尺寸
function decorateModal(modal) {
  if (modal.dataset.resizable === '1') return;
  modal.dataset.resizable = '1';
  modal.dataset.origStyle = modal.getAttribute('style') || '';
  const body = document.createElement('div');
  body.className = 'modal-body';
  while (modal.firstChild) body.appendChild(modal.firstChild);
  modal.appendChild(body);
  for (const dir of RESIZE_DIRS) {
    const h = document.createElement('div');
    h.className = 'modal-resize-handle dir-' + dir;
    h.dataset.dir = dir;
    h.title = '拖动调整弹窗大小 · 双击恢复默认';
    h.addEventListener('pointerdown', (e) => startModalResize(e, modal, dir));
    h.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); resetModalGeometry(modal); });
    modal.appendChild(h);
  }
  // 按住标题 / 头部区域拖动整个弹窗；双击标题恢复默认位置与大小
  modal.addEventListener('pointerdown', (e) => { if (isModalDragTarget(e)) startModalDrag(e, modal); });
  modal.addEventListener('dblclick', (e) => {
    if (!isModalDragTarget(e)) return;
    e.preventDefault();
    e.stopPropagation();
    resetModalGeometry(modal);
  });
  applySavedModalGeometry(modal);
}

function initModalBehavior() {
  $$('.overlay').forEach((ov) => {
    new MutationObserver(syncModalOpenState).observe(ov, { attributes: true, attributeFilter: ['class'] });
    ov.addEventListener('wheel', onOverlayWheel, { passive: false });
  });
  $$('.modal').forEach(decorateModal);
  window.addEventListener('resize', () => {
    $$('.modal').forEach((m) => {
      let has = false;
      try { has = !!localStorage.getItem(modalStorageKey(m)); } catch (e) { has = false; }
      if (has) applySavedModalGeometry(m);
    });
  });
  syncModalOpenState();
}

/* ===================== 启动 ===================== */
window.addEventListener('DOMContentLoaded', async () => {
  initModalBehavior();
  bindWizard();
  bindDash();
  bindV2();
  bindMdLinkClicks();
  try { await init(); }
  catch (e) { toast('初始化失败：' + ((e && e.message) || e), true); }
});
