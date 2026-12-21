'use strict';
// 职责：记忆管理主视图：状态刷新、导航切换、通用记忆预览 / 编辑 / 保存、重新整理与更换目录
/* ===================== 主面板 ===================== */
async function refreshConfig() {
  const c = await window.api.getConfig();
  S.cfg = c.cfg; S.masterPath = c.masterPath; S.masterExists = c.masterExists; S.masterSize = c.masterSize;
  S.keyDecryptError = c.keyDecryptError || null;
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
  await refreshStatus();
  renderDash();
}

function switchView(view) {
  const v = VIEW_META[view] ? view : 'memory';
  $$('.sidebar .side-item').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('#dash').classList.toggle('hidden', v !== 'memory');
  $('#viewSkills').classList.toggle('hidden', v !== 'skills');
  $('#viewMcp').classList.toggle('hidden', v !== 'mcp');
  $('#viewHistory').classList.toggle('hidden', v !== 'history');
  $('#viewSettings').classList.toggle('hidden', v !== 'settings');
  const meta = VIEW_META[v];
  if ($('#pageTitle')) $('#pageTitle').textContent = meta.title;
  if ($('#pageSub')) $('#pageSub').textContent = meta.sub;
  if (v === 'skills') loadSkills();
  if (v === 'mcp') loadMcp();
  if (v === 'history') loadHistory();
  if (v === 'settings') openSettings();
}

function renderDash() {
  $('#dashMasterPath').textContent = S.masterPath;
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
    const editedAt = S.cfg.lastEditAt && (!S.cfg.lastConsolidatedAt || S.cfg.lastEditAt > S.cfg.lastConsolidatedAt) ? S.cfg.lastEditAt : null;
    $('#dashMeta').textContent = editedAt
      ? `已手动编辑于 ${fmtTime(editedAt)} · 来源 ${S.cfg.lastAgentCount || '—'} 个 Agent / ${S.cfg.lastFileCount || '—'} 个文件 · 手动编辑 · ${(S.masterSize / 1024).toFixed(1)} KB`
      : `已整理于 ${fmtTime(S.cfg.lastConsolidatedAt)} · 来源 ${S.cfg.lastAgentCount || '—'} 个 Agent / ${S.cfg.lastFileCount || '—'} 个文件 · ` +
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
        <div class="name">${agentIconImg(a.id, a.name)}${esc(a.name)}${a.surface && a.surface.label ? ` <span class="badge gray surface-badge" title="本机检测到的安装形态：${esc(a.surface.label)}（CLI 与桌面版共用 ~/.codex，合并为一个条目）">${esc(a.surface.label)}</span>` : ''}${dirtySet.has(a.id) ? ' <span class="badge amber" title="该 Agent 的自带记忆已编辑，尚未整理进通用版">待整理</span>' : ''}</div>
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

/* ===================== 通用全局记忆：应用内预览 / 实时编辑 / 保存即生效（FR-64） ===================== */
function updateMasterMissing() {
  const el = $('#masterMissing');
  if (!el) return;
  let msg = '';
  if (!S.master.exists) msg = '还没有生成通用全局记忆（AGENTS.md 不存在）。可以先点「重新整理记忆」生成，或切到「编辑」直接创建。';
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

function resetMasterConfirm() {
  S.master.confirm = false;
  const box = $('#masterRedact');
  if (box) { box.innerHTML = ''; box.classList.add('hidden'); }
  const btn = $('#btnMasterSave');
  if (btn) btn.textContent = '保存并立即生效';
}

function setMasterTab(tab) {
  const isEdit = tab === 'edit';
  S.master.tab = isEdit ? 'edit' : 'preview';
  $$('#masterTabs button').forEach((b) => b.classList.toggle('active', b.dataset.masterTab === S.master.tab));
  $('#previewBody').classList.toggle('hidden', isEdit);
  $('#masterEditWrap').classList.toggle('hidden', !isEdit);
  $('#btnMasterSave').classList.toggle('hidden', !isEdit);
  const hint = $('#masterModeHint');
  if (hint) hint.textContent = isEdit ? '正在编辑 AGENTS.md 原文 · 保存后立即生效并生成新版本' : 'Markdown 排版预览 · 点「编辑」直接修改，无需离开软件';
  if (isEdit) {
    const ta = $('#masterEditBody');
    setTimeout(() => { if (ta) { ta.focus(); ta.setSelectionRange(0, 0); ta.scrollTop = 0; } }, 20);
  } else {
    renderDocInto($('#previewBody'), $('#masterEditBody').value, S.master.path || $('#previewPath').textContent);
  }
  updateMasterMissing();
}

async function openPreview() {
  const r = await window.api.readMaster();
  if (!r || !r.ok) { toast((r && r.error) || '读取失败', true); return; }
  S.master = { tab: 'preview', confirm: false, exists: r.exists !== false, path: r.path };
  $('#previewPath').textContent = r.path;
  $('#masterEditBody').value = r.content || '';
  resetMasterConfirm();
  setMasterTab('preview');
  $('#modalPreview').classList.remove('hidden');
}

async function saveMasterEdit() {
  const btn = $('#btnMasterSave');
  const content = $('#masterEditBody').value;
  if (!content.trim()) { toast('内容不能为空', true); return; }
  if (btn.disabled) return;
  if (!S.master.confirm) {
    const dry = await window.api.saveMaster({ content, dryRun: true });
    if (!dry || !dry.ok) { toast((dry && dry.error) || '脱敏检查失败', true); return; }
    const total = (dry.redactions && dry.redactions.total) || 0;
    if (total > 0) {
      const box = $('#masterRedact');
      box.innerHTML = redactBoxHtml(dry.redactions, dry.redactionPreview);
      box.classList.remove('hidden');
      S.master.confirm = true;
      btn.textContent = `确认保存（将脱敏 ${total} 处）`;
      return;
    }
  }
  btn.disabled = true;
  btn.textContent = '正在保存…';
  try {
    const r = await window.api.saveMaster({ content });
    if (!r || !r.ok) { toast((r && r.error) || '保存失败', true); return; }
    S.master.exists = true;
    $('#masterEditBody').value = r.content;
    resetMasterConfirm();
    await refreshConfig();
    await refreshStatus();
    renderDash();
    setMasterTab('preview');
    toast('已保存并生效，已生成新版本（可在版本历史中对比或回滚）');
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = S.master.confirm ? btn.textContent : '保存并立即生效';
  }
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
