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
  continue: 'continue.png', amp: 'amp.svg', goose: 'goose.svg', kiro: 'kiro.svg',
  warp: 'warp.svg', crush: 'crush.png', droid: 'droid.png', augment: 'augment.png',
  junie: 'junie.svg', zed: 'zed.svg'
};
const AGENT_ICON_NAMES = {
  claude: 'Claude Code', codex: 'Codex CLI', opencode: 'OpenCode', grok: 'Grok CLI',
  codebuddy: 'CodeBuddy', copilot: 'GitHub Copilot', 'workbuddy-ai': 'WorkBuddy 国际版',
  workbuddy: 'WorkBuddy 国内版', trae: 'Trae / TRAE CN', qoder: 'Qoder', zcode: 'Zcode',
  gemini: 'Gemini CLI', qwen: 'Qwen Code', iflow: 'iFlow CLI', cursor: 'Cursor',
  windsurf: 'Windsurf', cline: 'Cline', roo: 'Roo Code', kilocode: 'Kilo Code',
  continue: 'Continue', amp: 'Amp', goose: 'Goose', kiro: 'Kiro', warp: 'Warp',
  crush: 'Crush', droid: 'Factory Droid', augment: 'Augment Code', junie: 'Junie', zed: 'Zed'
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
  sessions: { agentId: null, agentName: '', supported: true, list: [], filter: '', note: '' },
  skills: { list: [], agents: [], total: 0, sourceTotal: 0, filter: '', agentFilter: '', loading: false }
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
  skills: { title: 'Skill 管理', sub: '统一管理各 Agent 安装的 Skill（规划中）' },
  mcp: { title: 'MCP 管理', sub: '统一管理各 Agent 的 MCP 服务器配置（规划中）' }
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

/* ===================== v2：Agent 本地会话记录（FR-39，只读） ===================== */
async function openSessions(id) {
  const a = S.status.find((x) => x.id === id) || { id, name: id };
  S.sessions = { agentId: id, agentName: a.name, supported: true, list: [], filter: '', note: '', truncated: false };
  $('#sessionsTitle').textContent = `「${a.name}」会话记录`;
  $('#sessionsLead').textContent = '正在读取本地会话记录…';
  $('#sessionsSearch').value = '';
  $('#sessionsCount').textContent = '';
  $('#sessionsList').innerHTML = '<div class="sess-empty">读取中…</div>';
  $('#sessionsDetailView').classList.add('hidden');
  $('#sessionsListView').classList.remove('hidden');
  $('#btnSessionsBack').classList.add('hidden');
  $('#modalSessions').classList.remove('hidden');
  const r = await window.api.sessionsList(id);
  if (S.sessions.agentId !== id) return;
  if (!r || !r.ok) {
    $('#sessionsLead').textContent = (r && r.error) || '读取会话列表失败';
    $('#sessionsList').innerHTML = `<div class="sess-empty">${esc((r && r.error) || '读取失败')}</div>`;
    return;
  }
  S.sessions.supported = !!r.supported;
  S.sessions.list = r.sessions || [];
  S.sessions.note = r.note || '';
  S.sessions.truncated = !!r.truncated;
  const total = r.total != null ? r.total : S.sessions.list.length;
  $('#sessionsLead').textContent = r.supported
    ? `共 ${total} 条本地会话${S.sessions.truncated ? '（仅显示前 ' + S.sessions.list.length + ' 条）' : ''} · 点击任意会话查看完整消息`
    : (r.note || '未发现该 Agent 的本地会话记录目录');
  renderSessionList();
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
      <div class="sess-title">${esc(s.title)}</div>
      <div class="sess-sub">
        ${s.project ? `<span class="mono">${esc(s.project)}</span>` : ''}
        <span>${esc(fmtTime(s.updatedAt))}</span>
        ${s.messageCount != null ? `<span>${esc(s.messageCount)} 条消息</span>` : ''}
      </div>
    </div>`).join('');
}

async function openSessionDetail(sessionId) {
  const st = S.sessions;
  const item = st.list.find((s) => s.id === sessionId);
  if (!item) return;
  $('#sessionsDetailView').classList.remove('hidden');
  $('#sessionsListView').classList.add('hidden');
  $('#btnSessionsBack').classList.remove('hidden');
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

async function openSkillDetail(key) {
  const r = await window.api.skillsRead(key);
  if (!r || !r.ok) { toast((r && r.error) || '读取 Skill 失败', true); return; }
  S.skills.currentKey = key;
  const s = r.skill;
  const latest = r.latest || s.latest || {};
  $('#skillDetailTitle').textContent = s.name;
  $('#skillDetailLead').textContent = [s.descriptionText, 'hash ' + s.hash8, '最新版本来自 ' + (latest.agentName || '—'), (r.installs || []).length + ' 个安装来源'].filter(Boolean).join(' · ');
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
  // 去掉顶部 YAML frontmatter（name/description 已展示在上方），避免被 Markdown 当成标题渲染
  const mdBody = String(r.content || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  renderDocInto($('#skillDetailBody'), mdBody, 'SKILL.md');
  $('#modalSkill').classList.remove('hidden');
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

  // Agent 会话记录弹窗
  $('#sessionsSearch').addEventListener('input', () => { S.sessions.filter = $('#sessionsSearch').value || ''; renderSessionList(); });
  $('#sessionsList').addEventListener('click', async (e) => {
    const item = e.target.closest('[data-sess-id]');
    if (item) await openSessionDetail(item.dataset.sessId);
  });
  $('#sessionsList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const item = e.target.closest('[data-sess-id]');
    if (item) { e.preventDefault(); await openSessionDetail(item.dataset.sessId); }
  });
  $('#btnSessionsBack').addEventListener('click', () => {
    $('#sessionsDetailView').classList.add('hidden');
    $('#sessionsListView').classList.remove('hidden');
    $('#btnSessionsBack').classList.add('hidden');
  });
  $('#btnSessionsClose').addEventListener('click', () => $('#modalSessions').classList.add('hidden'));
  $('#modalSessions').addEventListener('click', (e) => { if (e.target.id === 'modalSessions') $('#modalSessions').classList.add('hidden'); });

  // Skill 管理（扫描去重总览 / 详情 / 一键注册所有 Skill 到全局共享文件夹）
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

/* ===================== 启动 ===================== */
window.addEventListener('DOMContentLoaded', async () => {
  bindWizard();
  bindDash();
  bindV2();
  bindMdLinkClicks();
  try { await init(); }
  catch (e) { toast('初始化失败：' + ((e && e.message) || e), true); }
});
