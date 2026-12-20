'use strict';
// 职责：单 Agent 自带记忆编辑（预览 / 编辑 / 保存 / 脱敏确认）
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
