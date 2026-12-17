'use strict';
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  info: null,
  cfg: null,
  masterPath: '',
  masterExists: false,
  masterSize: 0,
  status: [],
  wiz: {
    step: 1, provider: 'deepseek', apiKey: '', localOnly: false, memoryDir: '',
    scan: null, preview: null, busy: false, runId: 0, committed: false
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
  if (!S.wiz.localOnly && !S.wiz.apiKey) m.push('第 1 步 · 填写 API Key（或选择本地拼接）');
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
  $('#dash').classList.add('hidden');
  $('#wizard').classList.remove('hidden');
  S.wiz.step = 1;
  S.wiz.provider = 'deepseek';
  S.wiz.apiKey = '';
  S.wiz.localOnly = false;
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
    $('#sourceBody').textContent = r.content || '（空文件）';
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
  const localOnly = S.wiz.localOnly;
  const modelName = localOnly ? '本地拼接' : (readModel('#inModel', '#inModelCustom') || S.cfg.model);
  $('#progAIText').textContent = localOnly ? '本地拼接（不使用 AI）' : `AI 合并与精简（${modelName}）`;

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
    await runPreview(localOnly, run);
  } catch (e) {
    if (run !== S.wiz.runId) return;
    $('#step3Title').textContent = '扫描失败';
    $('#s3ErrText').textContent = (e && e.message) || String(e);
    $('#btnStep3Local').classList.add('hidden');
    $('#s3Error').classList.remove('hidden');
    $('#btnStep3Redo').disabled = false;
  }
}

async function runPreview(localOnly, runArg) {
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
      memoryDir: S.wiz.memoryDir,
      localOnly: !!localOnly,
      allowFallback: false
    });
    if (run !== S.wiz.runId) return;
    S.wiz.busy = false;
    if (!res.ok) {
      setProg('progAI', res.aiFailed ? 'error' : '', '');
      $('#step3Title').textContent = res.aiFailed ? 'AI 整理失败' : '整理失败';
      $('#step3Lead').textContent = '别担心，你的原文件没有任何改动，也没有写入任何文件。';
      $('#s3ErrText').textContent = res.error || '未知错误';
      $('#btnStep3Local').classList.toggle('hidden', !res.aiFailed);
      $('#btnStep3Retry').classList.toggle('hidden', !res.aiFailed);
      $('#s3Error').classList.remove('hidden');
      $('#btnStep3Redo').disabled = false;
      return;
    }
    S.wiz.preview = res;
    setProg('progAI', 'done', res.usedAI ? `完成 · ${res.model || 'AI'}` : '完成 · 本地拼接');
    $('#step3Title').textContent = '整理完成，等待你确认';
    $('#step3Lead').textContent = res.usedAI
      ? '已用 AI 合并去重并精简为一份通用全局记忆（目前仅预览，尚未写入文件）。'
      : '已用本地拼接生成通用全局记忆（目前仅预览，尚未写入文件）。';
    $('#s3Ok').textContent = `预览已生成：${res.agentCount} 个 Agent · ${res.fileCount} 个记忆文件 · ${(res.content.length / 1000).toFixed(1)}k 字符 · ${res.usedAI ? '模型 ' + (res.model || 'AI') : '本地拼接'}`;
    $('#s3Preview').textContent = res.content.slice(0, 3000) + (res.content.length > 3000 ? '\n\n…（已截断，完整内容在写入文件后可查看）' : '');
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
    $('#btnStep3Local').classList.add('hidden');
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
    if (S.wiz.apiKey) S.wiz.localOnly = false;
    renderPills();
  });

  $('#btnStep1Next').addEventListener('click', () => {
    const key = $('#inApiKey').value.trim();
    const base = $('#inBaseUrl').value.trim();
    const model = readModel('#inModel', '#inModelCustom');
    if (!key) { toast('请填写 API Key，或点击左下角「先用本地拼接」', true); return; }
    if (!base || !model) { toast('请填写 Base URL 并选择模型', true); return; }
    S.wiz.apiKey = key;
    S.wiz.localOnly = false;
    renderPills();
    goStep(2);
  });
  $('#btnSkipKey').addEventListener('click', () => {
    S.wiz.apiKey = '';
    S.wiz.localOnly = true;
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
  $('#btnStep3Retry').addEventListener('click', () => runPreview(S.wiz.localOnly));
  $('#btnStep3Local').addEventListener('click', () => runPreview(true));
  $('#btnStep3Redo').addEventListener('click', () => runPreview(S.wiz.localOnly));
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
  $('#dash').classList.remove('hidden');
  await refreshConfig();
  await refreshStatus();
  renderDash();
}

function renderDash() {
  $('#dashMasterPath').textContent = S.masterPath;
  const badge = $('#dashStateBadge');
  if (S.masterExists) {
    badge.textContent = '已就绪';
    badge.className = 'badge green';
    $('#dashMeta').textContent =
      `已整理于 ${fmtTime(S.cfg.lastConsolidatedAt)} · 来源 ${S.cfg.lastAgentCount || '—'} 个 Agent / ${S.cfg.lastFileCount || '—'} 个文件 · ` +
      `${S.cfg.lastUsedAI ? 'AI 整理' : '本地拼接'} · ${(S.masterSize / 1024).toFixed(1)} KB`;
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
    return `<div class="agent">
      <div class="row1">
        <div class="name"><span class="dot" style="background:${esc(a.color)}"></span>${esc(a.name)}</div>
        <span class="badge ${isG ? 'green' : 'gray'}">${isG ? '通用版' : '自带'}</span>
      </div>
      <div class="target">${esc(a.target)}</div>
      <div class="row2">
        <span class="note">${esc(note)}</span>
        <button class="btn sm ${isG ? '' : 'primary'}" data-agent="${esc(a.id)}" data-mode="${isG ? 'native' : 'global'}">${isG ? '切回自带' : '切为通用版'}</button>
      </div>
    </div>`;
  }).join('');
}

async function openPreview() {
  const r = await window.api.readMaster();
  if (!r.ok) { toast(r.error || '读取失败', true); return; }
  $('#previewPath').textContent = r.path;
  $('#previewBody').textContent = r.content;
  $('#modalPreview').classList.remove('hidden');
}

async function reconsolidate() {
  $('#modalBusy').classList.remove('hidden');
  try {
    const res = await window.api.consolidate({ localOnly: false, allowFallback: true });
    if (!res.ok) { toast(res.error || '整理失败', true); return; }
    await refreshConfig();
    await refreshStatus();
    renderDash();
    if (res.aiError) toast('AI 调用失败，已改用本地拼接：' + res.aiError, true);
    else toast(res.usedAI ? `整理完成，共 ${res.agentCount} 个 Agent / ${res.fileCount} 个文件` : '已用本地拼接完成整理');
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

function openSettings() {
  const provider = S.cfg.provider || 'deepseek';
  // 安全起见每次打开都清空 Key 输入框，不回显已保存的 Key；留空保存则保持原 Key 不变
  $('#setApiKey').value = '';
  $('#setApiKey').placeholder = S.cfg.hasApiKey ? ('已保存 Key' + (S.cfg.apiKeyMasked ? ' ' + S.cfg.apiKeyMasked : '') + '（留空保持不变，输入新 Key 可替换）') : 'sk-...';
  $('#setBaseUrl').value = S.cfg.baseUrl || '';
  fillModelControl('#setModel', '#setModelCustom', provider, S.cfg.model || '');
  $$('#setProviderSeg button').forEach((b) => b.classList.toggle('active', b.dataset.provider === provider));
  $('#setDirPath').textContent = S.cfg.memoryDir || S.masterPath;
  $('#modalSettings').classList.remove('hidden');
}

function bindDash() {
  $('#agentGrid').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-agent]');
    if (!btn) return;
    const id = btn.dataset.agent, mode = btn.dataset.mode;
    const r = await window.api.switchSet(id, mode);
    if (!r.ok) { toast(r.error || '切换失败', true); return; }
    await refreshStatus();
    renderDash();
    toast(mode === 'global' ? '已切换为通用记忆' : '已切回自带记忆');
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
    await refreshConfig();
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

/* ===================== 启动 ===================== */
window.addEventListener('DOMContentLoaded', async () => {
  bindWizard();
  bindDash();
  try { await init(); }
  catch (e) { toast('初始化失败：' + ((e && e.message) || e), true); }
});
