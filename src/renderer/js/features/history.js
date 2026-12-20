'use strict';
// 职责：版本历史、两屏 diff 与回滚
/* ===================== v2：版本历史 / 两屏 diff / 回滚（FR-3 ~ FR-5） ===================== */
const TRIGGER_LABEL = { first: '首次整理', manual: '手动整理', schedule: '定时整理', watch: '自动整理', rollback: '回滚', snapshot: '快照' };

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
  $('#historyCount').textContent = `${list.length} 个版本`;
  const toggleBtn = $('#btnHistoryToggle');
  if (toggleBtn) {
    toggleBtn.textContent = `版本记录（${list.length}）`;
    toggleBtn.classList.toggle('active', !!S.history.showSide);
  }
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
