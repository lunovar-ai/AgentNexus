'use strict';
// 职责：版本历史、时间线点击选中两条版本对比、两屏 diff 与回滚
/* ===================== v2：版本历史 / 两屏 diff / 回滚（FR-3 ~ FR-5） ===================== */
const TRIGGER_LABEL = { first: '首次整理', manual: '手动整理', schedule: '定时整理', watch: '自动整理', rollback: '回滚', snapshot: '整理前版本', legacy: '旧备份导入' };

// FR-85：时间线卡片点击选中逻辑——最多同时选中 2 个版本；再点已选中的取消选中；选满 2 个后点新卡片替换最早选中的那个
function nextHistorySelection(sel, id) {
  const cur = Array.isArray(sel) ? sel.filter(Boolean).slice(0, 2) : [];
  if (!id) return cur;
  if (cur.includes(id)) return cur.filter((x) => x !== id);
  if (cur.length < 2) return cur.concat(id);
  return [cur[1], id];
}

// 把选中的两个版本按时间线顺序排成「旧版 → 新版」（versions 为倒序列表：下标越大越旧；与点击先后无关）
function orderHistoryPair(versions, sel) {
  if (!Array.isArray(sel) || sel.length < 2) return null;
  const list = versions || [];
  const ia = list.findIndex((v) => v.id === sel[0]);
  const ib = list.findIndex((v) => v.id === sel[1]);
  if (ia < 0 || ib < 0 || ia === ib) return null;
  return ia > ib ? { fromId: sel[0], toId: sel[1] } : { fromId: sel[1], toId: sel[0] };
}

function historyVersionIndex(id) {
  return (S.history.versions || []).findIndex((v) => v.id === id);
}

// 根据选中集合同步 fromId / toId（选中两条时自动旧 → 新；不足两条时清空对比，右侧提示再选一个）
function applyHistorySelection() {
  const pair = orderHistoryPair(S.history.versions, S.history.sel);
  S.history.fromId = pair ? pair.fromId : null;
  S.history.toId = pair ? pair.toId : null;
  return pair;
}

async function toggleHistoryVersion(id) {
  if (historyVersionIndex(id) < 0) return;
  S.history.sel = nextHistorySelection(S.history.sel, id);
  applyHistorySelection();
  renderHistory();
  await computeDiff();
}

// 「设为旧版」：把该版本设为左侧旧版，另一侧保留已选中的另一个版本（没有则取最新一个不同版本）
async function setHistoryFrom(id) {
  if (historyVersionIndex(id) < 0) return;
  const list = S.history.versions || [];
  let other = (S.history.sel || []).find((x) => x !== id && historyVersionIndex(x) >= 0);
  if (!other) other = (list.find((v) => v.id !== id) || {}).id || null;
  S.history.sel = other ? [id, other] : [id];
  S.history.fromId = id;
  S.history.toId = other || null;
  renderHistory();
  await computeDiff();
}

// 「设为新版」：把该版本设为右侧新版，另一侧保留已选中的另一个版本（没有则取最新一个不同版本）
async function setHistoryTo(id) {
  if (historyVersionIndex(id) < 0) return;
  const list = S.history.versions || [];
  let other = (S.history.sel || []).find((x) => x !== id && historyVersionIndex(x) >= 0);
  if (!other) other = (list.find((v) => v.id !== id) || {}).id || null;
  S.history.sel = other ? [other, id] : [id];
  S.history.fromId = other || null;
  S.history.toId = id;
  renderHistory();
  await computeDiff();
}

async function loadHistory() {
  const r = await window.api.historyList();
  if (!r.ok) { toast(r.error || '读取历史失败', true); return; }
  S.history.versions = r.versions || [];
  renderHistory();
  await computeDiff();
}

function toggleHistorySide() {
  const layout = $('#historyLayout');
  if (!layout) return;
  const show = layout.classList.contains('history-collapsed');
  layout.classList.toggle('history-collapsed', !show);
  S.history.showSide = show;
  const btn = $('#btnHistoryToggle');
  if (btn) btn.classList.toggle('active', show);
}

function renderHistory() {
  const list = S.history.versions || [];
  const curSel = Array.isArray(S.history.sel) ? S.history.sel : [];
  // 剔除已删除 / 不存在的选中项（去重，最多 2 个）
  S.history.sel = curSel.filter((id, i, arr) => historyVersionIndex(id) >= 0 && arr.indexOf(id) === i).slice(0, 2);
  if (!list.length) {
    S.history.sel = []; S.history.fromId = null; S.history.toId = null;
  } else if (!S.history.sel.length) {
    // 默认选中最近两个版本（只有 1 个版本时选 1 个，右侧提示再选一个 / 暂无可对比版本）
    S.history.sel = list.slice(0, 2).map((v) => v.id);
    if (list.length >= 2) { S.history.fromId = list[1].id; S.history.toId = list[0].id; }
    else { S.history.fromId = null; S.history.toId = null; }
  } else if (S.history.sel.length === 2) {
    const hasPair = S.history.fromId && S.history.toId && S.history.fromId !== S.history.toId
      && S.history.sel.includes(S.history.fromId) && S.history.sel.includes(S.history.toId);
    if (!hasPair) {
      const pair = orderHistoryPair(list, S.history.sel);
      S.history.fromId = pair ? pair.fromId : null;
      S.history.toId = pair ? pair.toId : null;
    }
  } else {
    S.history.fromId = null;
    S.history.toId = null;
  }
  $('#historyCount').textContent = `${list.length} 个版本`;
  const toggleBtn = $('#btnHistoryToggle');
  if (toggleBtn) {
    toggleBtn.textContent = `版本记录（${list.length}）`;
    toggleBtn.classList.toggle('active', !!S.history.showSide);
  }
  const selFrom = $('#diffFrom'), selTo = $('#diffTo');
  if (!list.length) {
    selFrom.innerHTML = '<option value="">选择旧版…</option>'; selTo.innerHTML = '<option value="">选择新版…</option>';
    $('#historyList').innerHTML = '<div class="small" style="color:var(--muted)">还没有版本记录，先整理一次记忆吧。</div>';
    $('#diffPane').innerHTML = '<div class="diff-empty">暂无历史版本</div>';
    $('#diffStats').textContent = '';
    return;
  }
  const optHtml = (selected) => '<option value="">选择版本…</option>' + list.map((v) => `<option value="${esc(v.id)}" ${v.id === selected ? 'selected' : ''}>${esc(fmtTime(v.createdAt))} · ${esc(TRIGGER_LABEL[v.trigger] || v.trigger)}</option>`).join('');
  selFrom.innerHTML = optHtml(S.history.fromId);
  selTo.innerHTML = optHtml(S.history.toId);

  const pair = !!(S.history.fromId && S.history.toId && S.history.fromId !== S.history.toId);
  $('#historyList').innerHTML = list.map((v, i) => {
    const selected = S.history.sel.includes(v.id);
    const role = pair ? (v.id === S.history.fromId ? '旧版' : (v.id === S.history.toId ? '新版' : '')) : (selected ? '已选中' : '');
    const roleCls = role === '旧版' ? 'from' : (role === '新版' ? 'to' : 'one');
    const red = v.redactions && v.redactions.total ? ` · 脱敏 ${v.redactions.total} 处` : '';
    const meta = `${v.usedAI ? 'AI 整理 · ' + (v.model || '模型') : '旧版整理'} · ${v.agentCount || 0} Agent / ${v.fileCount || 0} 文件${red}`;
    // FR-85：整卡可点击选中 / 取消选中（最多两条版本对比）；FR-84：删除统一为标题行右侧紧凑垃圾桶图标按钮 + 统一确认弹窗
    return `<div class="tl-item ${selected ? 'active selected' : ''}" data-version-id="${esc(v.id)}" role="button" tabindex="0" aria-pressed="${selected ? 'true' : 'false'}" title="点击选中 / 取消选中（最多选两个版本对比）">
      <div class="tl-top">
        <span>${i === 0 ? '最新 · ' : ''}${esc(TRIGGER_LABEL[v.trigger] || v.trigger)}</span>
        <span class="tl-top-right">
          ${role ? `<span class="tl-sel-badge ${roleCls}">${role}</span>` : ''}
          ${v.pinned ? '<span class="badge amber">置顶</span>' : ''}
          <button class="icon-del" data-del-version="${esc(v.id)}" type="button" title="移入${trashWord()}（可恢复）" aria-label="移入${trashWord()}">${ICON_TRASH}</button>
        </span>
      </div>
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

// 版本标题：时间 · 触发方式（diff 两栏标注与下拉框共用）
function historyVersionTitle(id) {
  const v = (S.history.versions || []).find((x) => x.id === id);
  return v ? `${fmtTime(v.createdAt)} · ${TRIGGER_LABEL[v.trigger] || v.trigger}` : String(id || '');
}

async function computeDiff() {
  const list = S.history.versions || [];
  const pane = $('#diffPane');
  const stats = $('#diffStats');
  if (!S.history.fromId || !S.history.toId) {
    if (stats) stats.textContent = '';
    if (pane) {
      pane.innerHTML = `<div class="diff-empty">${list.length < 2 ? '当前只有 1 个版本，至少需要两个版本才能对比；整理或回滚后会生成新版本。' : '已选中 1 个版本，再点击时间线中的另一个版本进行对比。'}</div>`;
    }
    return;
  }
  const r = await window.api.historyDiff(S.history.fromId, S.history.toId);
  if (!r.ok) { $('#diffPane').innerHTML = `<div class="diff-empty">${esc(r.error || '对比失败')}</div>`; return; }
  const rows = r.rows || [];
  const shown = rows.slice(0, 3000);
  $('#diffStats').textContent = `新增 ${r.stats.add} · 删除 ${r.stats.del} · 修改 ${r.stats.mod} · 相同 ${r.stats.equal}${rows.length > 3000 ? ' · 仅显示前 3000 行' : ''}`;
  if (!shown.length) { $('#diffPane').innerHTML = '<div class="diff-empty">两个版本内容相同</div>'; return; }
  const cell = (t) => (t == null ? '' : (esc(t) || '&nbsp;'));
  // 左右两栏顶部标注「旧版 / 新版」与各自版本时间（与 diff 表格两栏对齐、滚动吸顶），使用者一眼分清哪边是旧版哪边是新版
  const paneHead = (role, cls, id) => {
    const title = historyVersionTitle(id);
    return `<div class="diff-pane-head ${cls}"><span class="tl-sel-badge ${cls}">${role}</span><span class="diff-pane-meta mono" title="${esc(title)}">${esc(title)}</span></div>`;
  };
  const panesHead = `<div class="diff-panes-head">${paneHead('旧版', 'from', S.history.fromId)}<div class="diff-panes-gap" aria-hidden="true"></div>${paneHead('新版', 'to', S.history.toId)}</div>`;
  $('#diffPane').innerHTML = panesHead + `<table class="diff-table"><tbody>${shown.map((row) => {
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

// FR-83 / FR-84：版本删除（行内垃圾桶图标按钮 → 统一确认弹窗 → 移入系统废纸篓，可恢复）
async function deleteVersion(id) {
  const v = (S.history.versions || []).find((x) => x.id === id) || null;
  const label = v ? `${fmtTime(v.createdAt)} · ${TRIGGER_LABEL[v.trigger] || v.trigger}` : id;
  const yes = await confirmTrash({
    title: '移入废纸篓？',
    desc: `版本「${esc(label)}」（<span class="mono">AGENTS-${esc(id)}.md</span>）将移入${trashWord()}，可在${trashWord()}中恢复；当前全局记忆 AGENTS.md 不受影响。`
  });
  if (!yes) return;
  const r = await window.api.historyDelete(id);
  if (!r || !r.ok) { toast((r && r.error) || '删除失败', true); return; }
  S.history.lastDel = {
    id,
    fileName: r.fileName || `AGENTS-${id}.md`,
    meta: v ? { trigger: v.trigger, usedAI: v.usedAI, model: v.model, agentCount: v.agentCount, fileCount: v.fileCount, redactions: v.redactions, redactionPreview: v.redactionPreview, createdAt: v.createdAt, note: v.note, pinned: v.pinned } : null,
    trashPath: (r.trash && r.trash.to) || '',
    trashDir: (r.trash && r.trash.trashDir) || ''
  };
  toast(`已移入${trashWord()}（可恢复）`);
  await loadHistory();
  renderHistoryNotice();
}

function renderHistoryNotice() {
  const d = S.history.lastDel;
  const box = $('#historyNotice');
  if (!d || !box) return;
  const label = d.meta ? `${fmtTime(d.meta.createdAt)} · ${TRIGGER_LABEL[d.meta.trigger] || d.meta.trigger}` : d.id;
  box.className = 'swipe-content skill-result';
  box.innerHTML = `<button class="result-close" data-close-result="history" type="button" title="关闭提示" aria-label="关闭提示">×</button>` +
    `<div>已将版本「${esc(label)}」（<span class="mono">${esc(d.fileName)}</span>）移入${trashWord()}（可恢复）。</div>` +
    `<div class="result-actions"><button class="btn sm primary" data-restore-version type="button">恢复</button><button class="btn sm" data-open-trash type="button">打开${trashWord()}</button></div>`;
  showNoticeBox('historyNotice');
}

async function restoreVersionDeletion() {
  const d = S.history.lastDel;
  if (!d) return;
  const btn = $('#historyNotice [data-restore-version]');
  if (btn) { btn.disabled = true; btn.textContent = '正在恢复…'; }
  const r = await window.api.historyRestore({ id: d.id, trashPath: d.trashPath, meta: d.meta });
  if (!r || !r.ok) {
    toast((r && r.error) || '恢复失败', true);
    if (btn) { btn.disabled = false; btn.textContent = '恢复'; }
    return;
  }
  S.history.lastDel = null;
  const box = $('#historyNotice');
  const row = box ? box.closest('.swipe-row') : null;
  hideNoticeBox('historyNotice');
  if (row && typeof closeSwipeRow === 'function') closeSwipeRow(row);
  toast('已恢复该版本');
  await loadHistory();
}
