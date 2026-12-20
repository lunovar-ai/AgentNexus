'use strict';
// 职责：本地会话记录：列表、详情、左滑删除与恢复
/* ===================== v2：Agent 本地会话记录（FR-39 查看 / FR-52 删除到废纸篓） ===================== */
function showSessionsView(rerender) {
  $('#sessionsDetailView').classList.add('hidden');
  $('#sessionsListView').classList.remove('hidden');
  $('#btnSessionsBack').classList.add('hidden');
  $('#btnSessionDeleteDetail').classList.add('hidden');
  resetSessionDetailDelete();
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
  S.sessions = { agentId: id, agentName: a.name, supported: true, list: [], filter: '', note: '', truncated: false, detailId: null, lastDel: null };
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
  resetSwipeConfirm();
  swipeOpenRow = null;
  const st = S.sessions;
  const q = (st.filter || '').trim().toLowerCase();
  const list = q ? st.list.filter((s) => (String(s.title || '') + ' ' + String(s.project || '')).toLowerCase().includes(q)) : st.list;
  $('#sessionsCount').textContent = q ? `匹配 ${list.length} / ${st.list.length}` : `共 ${st.list.length} 条`;
  if (!list.length) {
    $('#sessionsList').innerHTML = `<div class="sess-empty">${st.list.length ? '没有匹配的会话' : esc(st.note || '未找到本地会话记录')}</div>`;
    return;
  }
  $('#sessionsList').innerHTML = list.map((s) => `
    <div class="swipe-row" data-swipe-row="session" data-id="${esc(s.id)}">
      <div class="swipe-actions">
        <button class="swipe-del" data-swipe-del="session" data-id="${esc(s.id)}" data-swipe-label="删除" data-confirm-label="确认删除" type="button" tabindex="-1" title="再次点击确认删除，移入废纸篓（可还原）">删除</button>
      </div>
      <div class="swipe-content sess-item" data-sess-id="${esc(s.id)}" role="button" tabindex="0">
        <div class="sess-main">
          <div class="sess-title">${esc(s.title)}</div>
          <div class="sess-sub">
            ${s.project ? `<span class="mono">${esc(s.project)}</span>` : ''}
            <span>${esc(fmtTime(s.updatedAt))}</span>
            ${s.messageCount != null ? `<span>${esc(s.messageCount)} 条消息</span>` : ''}
          </div>
        </div>
      </div>
    </div>`).join('');
}

async function openSessionDetail(sessionId) {
  const st = S.sessions;
  const item = st.list.find((s) => s.id === sessionId);
  if (!item) return;
  st.detailId = sessionId;
  resetSessionDetailDelete();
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


// 会话记录删除结果 / 恢复（FR-52 / FR-66 / FR-67）
// S.sessions.lastDel = { title, agentId, items:[{from,to,state:'pending'|'restored'|'gone',lastError?}], failed:[] }
function setSessionLastDeleted(title, res) {
  S.sessions.lastDel = {
    title: title || '',
    agentId: S.sessions.agentId,
    items: ((res && res.trashed) || []).map((t) => ({ from: t.from, to: t.to || '', state: t.to ? 'pending' : 'gone' })),
    failed: ((res && res.failed) || []).slice()
  };
}

function renderSessionDeleteNotice() {
  const d = S.sessions.lastDel;
  const el = $('#sessionsNotice');
  if (!el) return;
  if (!d) { el.classList.add('hidden'); return; }
  const pending = d.items.filter((i) => i.state === 'pending');
  const restored = d.items.filter((i) => i.state === 'restored');
  const gone = d.items.filter((i) => i.state === 'gone');
  // 会话已彻底删除（废纸篓已清空，没有待恢复 / 已恢复 / 失败项）：移除「已移入废纸篓」提示框，不再停留
  if (!pending.length && !restored.length && !(d.failed && d.failed.length)) {
    S.sessions.lastDel = null;
    $('#sessionsNoticeText').innerHTML = '';
    $('#sessionsNotice').classList.add('hidden');
    return;
  }
  const rows = (arr) => arr.map((t) => `<div class="mono sess-notice-path">${esc(t.from)}${t.state === 'pending' ? ' → ' + esc(t.to) : (t.state === 'gone' ? '（已从' + trashWord() + '清除，不可恢复）' : '')}</div>`).join('');
  let text = '';
  if (pending.length) text += `已移入${trashWord()}（可恢复）：` + rows(pending);
  if (restored.length) text += (text ? '' : '') + `已恢复到原位置：` + rows(restored);
  if (gone.length && (pending.length || restored.length)) text += rows(gone);
  if (d.failed && d.failed.length) text += `<div class="sess-notice-fail">另有 ${d.failed.length} 项未能移入：${d.failed.map((f) => esc(f.error || f.from)).join('；')}</div>`;
  $('#sessionsNoticeText').innerHTML = text;
  $('#btnOpenTrash').textContent = '打开' + trashWord();
  const rb = $('#btnSessionRestore');
  if (rb) {
    rb.classList.toggle('hidden', !pending.length);
    rb.disabled = false;
    rb.textContent = '恢复';
  }
  el.classList.remove('hidden');
}

async function restoreSessionDeletion() {
  const d = S.sessions.lastDel;
  if (!d) return;
  const pending = d.items.filter((i) => i.state === 'pending');
  if (!pending.length) return;
  const btn = $('#btnSessionRestore');
  if (btn) { btn.disabled = true; btn.textContent = '正在恢复…'; }
  try {
    const r = await window.api.sessionsRestore(pending.map((i) => ({ from: i.from, to: i.to })));
    const okFrom = new Set(((r && r.restored) || []).map((x) => x.from));
    const failMap = new Map(((r && r.failed) || []).map((f) => [f.from, f.error]));
    for (const it of pending) {
      if (okFrom.has(it.from)) it.state = 'restored';
      else {
        const err = failMap.get(it.from) || (r && r.error) || '恢复失败';
        if (/已不存在|不存在/.test(err)) it.state = 'gone'; else it.lastError = err;
      }
    }
    renderSessionDeleteNotice();
    const hard = pending.filter((i) => i.state === 'pending' && i.lastError);
    if (hard.length) toast(hard[0].lastError, true);
    else toast(`已恢复 ${okFrom.size} 项到原位置`);
    await loadSessionList(d.agentId || S.sessions.agentId);
  } catch (e) {
    toast((e && e.message) || String(e), true);
    renderSessionDeleteNotice();
  }
}
async function deleteSessionBySwipe(sessionId) {
  const st = S.sessions;
  if (!st.agentId || !sessionId) { resetSwipeConfirm(); return; }
  const item = st.list.find((s) => s.id === sessionId) || {};
  const r = await window.api.sessionsDelete(st.agentId, sessionId);
  if (!r || !r.ok) { toast((r && r.error) || '删除会话失败', true); resetSwipeConfirm(); return; }
  resetSwipeConfirm();
  swipeOpenRow = null;
  setSessionLastDeleted(item.title || sessionId, r);
  renderSessionDeleteNotice();
  await loadSessionList(st.agentId);
  toast(`已移入${trashWord()}，可点击「恢复」还原`);
}

// 会话详情页删除键：同样两次点击确认
function resetSessionDetailDelete() {
  if (detailDelConfirmTimer) { clearTimeout(detailDelConfirmTimer); detailDelConfirmTimer = null; }
  const btn = $('#btnSessionDeleteDetail');
  if (!btn) return;
  btn.dataset.confirm = '0';
  btn.classList.remove('primary');
  btn.disabled = false;
  btn.textContent = '删除此会话';
}

async function deleteSessionFromDetail(sessionId) {
  const st = S.sessions;
  if (!st.agentId || !sessionId) return;
  const item = st.list.find((s) => s.id === sessionId) || {};
  const btn = $('#btnSessionDeleteDetail');
  btn.disabled = true;
  btn.textContent = '正在删除…';
  try {
    const r = await window.api.sessionsDelete(st.agentId, sessionId);
    if (!r || !r.ok) { toast((r && r.error) || '删除会话失败', true); resetSessionDetailDelete(); return; }
    resetSessionDetailDelete();
    setSessionLastDeleted(item.title || sessionId, r);
    renderSessionDeleteNotice();
    showSessionsView(false);
    await loadSessionList(st.agentId);
    toast(`已移入${trashWord()}，可点击「恢复」还原`);
  } catch (e) {
    toast((e && e.message) || String(e), true);
    resetSessionDetailDelete();
  }
}
