'use strict';
// 职责：MCP 管理：列表、详情预览编辑、启停、新增、同步、按位置删除、左滑删除与恢复、废纸篓回收
/* ===================== MCP 管理（FR-56 ~ FR-62：扫描 / 预览编辑 / 启停 / 新增 / 同步 / 删除 / 废纸篓还原） ===================== */
function mcpTransportLabel(t) { return t === 'sse' ? 'sse' : (t === 'http' ? 'http' : 'stdio'); }

// MCP 详情头部精简：只显示「传输方式 · 命令名 / 主机 · 环境变量 N 项 · 请求头 N 项」，完整命令与变量名放 title
function mcpLeadBrief(s) {
  const parts = [mcpTransportLabel(s.transport)];
  const summary = String(s.summary || '').trim();
  if (s.transport === 'stdio') {
    const cmd = summary.split(/\s+/)[0] || '';
    const base = cmd.split(/[\\/]/).filter(Boolean).pop() || cmd;
    if (base) parts.push('命令 ' + base);
  } else if (summary) {
    let host = summary;
    try { host = new URL(summary).host; } catch (e) { host = summary.length > 40 ? summary.slice(0, 40) + '…' : summary; }
    parts.push(host);
  }
  if ((s.envKeys || []).length) parts.push('环境变量 ' + s.envKeys.length + ' 项');
  if ((s.headerKeys || []).length) parts.push('请求头 ' + s.headerKeys.length + ' 项');
  return parts.join(' · ');
}
function mcpLeadFull(s) {
  const parts = [mcpTransportLabel(s.transport), s.summary];
  if ((s.envKeys || []).length) parts.push('环境变量：' + s.envKeys.join(', '));
  if ((s.headerKeys || []).length) parts.push('请求头：' + s.headerKeys.join(', '));
  return parts.filter(Boolean).join(' · ');
}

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

function syncMcpTrashUi(n) {
  const btn = $('#btnMcpTrash');
  if (btn) btn.textContent = n ? `废纸篓回收（${n}）` : '废纸篓回收';
}

async function refreshMcpTrashCount() {
  try {
    const r = await window.api.mcpTrashList();
    const n = (r && r.ok && r.items) ? r.items.length : 0;
    S.mcp.trashCount = n;
    syncMcpTrashUi(n);
  } catch (e) { /* ignore */ }
}

// MCP 删除结果 / 恢复（FR-66 / FR-67）：按每个回收文件的实际存在状态渲染，不靠废纸篓总数猜
function setMcpLastDeleted(name, key, res) {
  S.mcp.lastDel = {
    name: name || key || '', key: key || '',
    items: ((res && res.deleted) || []).map((x) => ({
      agentId: x.agentId, agentName: x.agentName || x.agentId,
      trashPath: x.trashedTo || '', state: x.trashedTo ? 'pending' : 'gone'
    })),
    failed: ((res && res.failed) || []).slice()
  };
}

function renderMcpDeleteResult() {
  const d = S.mcp.lastDel;
  const box = $('#mcpResult');
  if (!d || !box) return;
  const pending = d.items.filter((i) => i.state === 'pending');
  const restored = d.items.filter((i) => i.state === 'restored');
  const gone = d.items.filter((i) => i.state === 'gone');
  const row = (i, suffix) => `<div class="mono">${esc(i.agentName || i.agentId || '')} · ${esc(shortPath(i.trashPath || ''))}${suffix || ''}</div>`;
  let html = '';
  if (pending.length) html += `已将「${esc(d.name)}」移入${trashWord()} <b>${pending.length}</b> 处（可恢复）：` + pending.map((i) => row(i, '')).join('');
  if (restored.length) html += (pending.length ? '<div style="margin-top:4px"></div>' : '') + `已恢复「${esc(d.name)}」到原位置：` + restored.map((i) => row(i, '')).join('');
  if (gone.length) {
    if (!pending.length && !restored.length) html += `${trashWord()}已清空：已删除的 MCP 回收文件已被清除，「${esc(d.name)}」已彻底删除（不可再恢复）。`;
    else html += gone.map((i) => row(i, `（已从${trashWord()}清除，不可恢复）`)).join('');
  }
  if (d.failed && d.failed.length) html += `<ul>${d.failed.map((f) => `<li>${esc(f.agentName || f.agentId)}：${esc(f.error)}</li>`).join('')}</ul>`;
  if (pending.length) html += `<div class="result-actions"><button class="btn sm primary" data-restore-mcp type="button">恢复</button><button class="btn sm" data-open-trash type="button">打开${trashWord()}</button></div>`;
  box.className = 'swipe-content skill-result';
  box.innerHTML = `<button class="result-close" data-close-result="mcp" type="button" title="关闭提示" aria-label="关闭提示">×</button>` + html;
  showNoticeBox('mcpResult');
}

async function restoreMcpDeletion() {
  const d = S.mcp.lastDel;
  if (!d) return;
  const pending = d.items.filter((i) => i.state === 'pending');
  if (!pending.length) return;
  const btn = $('#mcpResult [data-restore-mcp]');
  if (btn) { btn.disabled = true; btn.textContent = '正在恢复…'; }
  try {
    const errors = [];
    for (const it of pending) {
      const r = await window.api.mcpRestore(it.trashPath, false);
      if (r && r.ok) it.state = 'restored';
      else {
        const msg = (r && r.error) || '恢复失败';
        if (/已不存在|不存在/.test(msg)) it.state = 'gone';
        else { it.lastError = msg; errors.push(it.agentName + '：' + msg); }
      }
    }
    renderMcpDeleteResult();
    if (errors.length) toast(errors[0], true);
    else {
      const restoredCount = d.items.filter((i) => i.state === 'restored').length;
      const goneCount = d.items.filter((i) => i.state === 'gone').length;
      toast(goneCount ? `已恢复 ${restoredCount} 处，另有 ${goneCount} 处已不在${trashWord()}` : `已恢复 ${restoredCount} 处到原位置`);
    }
    await loadMcp();
    if (!$('#modalMcpTrash').classList.contains('hidden')) await renderMcpTrashList();
  } catch (e) {
    toast((e && e.message) || String(e), true);
    renderMcpDeleteResult();
  }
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
        <span class="skill-top-right">
          <span class="small mono">${esc(s.installCount)} 个来源 · 已启用 ${esc(s.enabledCount)}</span>
          <button class="icon-del" data-del-mcp="${esc(s.key)}" type="button" title="移入废纸篓（可恢复）" aria-label="移入废纸篓">${ICON_TRASH}</button>
        </span>
      </div>
      <div class="skill-desc mono mcp-summary">${esc(s.summary || '')}</div>
      <div class="skill-agents"><span class="skill-agents-label">安装的 Agent：</span><span class="skill-agent-icons">${icons}</span></div>
    </div>`;
  }).join('');
}

// 列表卡片图标删除（FR-84）：统一确认弹窗后把该服务器全部安装来源的回收文件移入系统废纸篓（可在「废纸篓回收」还原）
async function deleteMcpAll(key) {
  const s = (S.mcp.list || []).find((x) => x.key === key);
  if (!s) return;
  const targets = (s.installs || []).map((i) => i.agentId);
  if (!targets.length) { toast('没有可删除的安装位置', true); return; }
  const yes = await confirmTrash({
    title: '移入废纸篓？',
    desc: `MCP 服务器「${esc(s.name)}」的全部 ${esc(targets.length)} 处安装位置将移入${trashWord()}，可在「废纸篓回收」中还原。`
  });
  if (!yes) return;
  const r = await window.api.mcpDelete(key, targets);
  if (!r || (!r.ok && !(r.deleted && r.deleted.length))) {
    toast((r && r.error) || '删除 MCP 失败', true);
    return;
  }
  if (S.mcp.currentKey === key) { S.mcp.detail = null; $('#modalMcp').classList.add('hidden'); }
  setMcpLastDeleted(s.name, key, r);
  renderMcpDeleteResult();
  await loadMcp();
  refreshMcpTrashCount();
  toast(`已移入${trashWord()} ${(r.deleted || []).length} 处，可点击「恢复」还原`);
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
  $('#mcpDetailLead').textContent = mcpLeadBrief(s);
  $('#mcpDetailLead').title = mcpLeadFull(s);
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
  // FR-87：写入目标网格同样按流行度顺序排列（与 MCP 图标墙一致）
  const byId = new Map((S.mcp.registry || []).map((a) => [a.id, a]));
  const list = orderedAgentWallIds((S.mcp.registry || []).map((a) => a.id)).map((id) => byId.get(id)).filter(Boolean);
  box.innerHTML = list.map((a) => {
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
  $('#mcpDeleteTitle').textContent = '移入废纸篓？';
  $('#mcpDeleteLead').textContent = `选择要移入${trashWord()}的位置（MCP「${S.mcp.del.name}」）：可只选某些 Agent，或全选所有位置，移入后可在「废纸篓回收」中还原。`;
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
    setMcpLastDeleted(del.name, del.key, r);
    renderMcpDeleteResult();
    $('#modalMcpDelete').classList.add('hidden');
    await loadMcp();
    if (r.remaining) await openMcpDetail(del.key);
    else { S.mcp.detail = null; $('#modalMcp').classList.add('hidden'); }
    toast(`已移入${trashWord()} ${(r.deleted || []).length} 处，可点击「恢复」还原`);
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
    S.mcp.trashSig = items.map((i) => i.trashPath).join('|');
    syncMcpTrashUi(items.length);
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
  box.innerHTML = `已恢复「${esc(r.restored.name)}」到 ${esc(r.restored.agentName)}：<div class="mono">${esc(shortPath(r.restored.path))}</div>`;
  box.classList.remove('hidden');
  toast('已恢复到原配置文件');
  if (S.mcp.lastDel) {
    const it = S.mcp.lastDel.items.find((x) => x.trashPath === trashPath);
    if (it && it.state === 'pending') { it.state = 'restored'; renderMcpDeleteResult(); }
  }
  await renderMcpTrashList();
  await loadMcp();
  if (S.mcp.currentKey && !$('#modalMcp').classList.contains('hidden')) {
    if ((S.mcp.list || []).some((x) => x.key === S.mcp.currentKey)) await openMcpDetail(S.mcp.currentKey);
    else $('#modalMcp').classList.add('hidden');
  }
}
