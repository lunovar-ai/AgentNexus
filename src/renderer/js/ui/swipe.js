'use strict';
// 职责：列表左滑手势与两次点击删除确认
/* ===================== 左滑露出删除 + 两次点击确认（FR-65：MCP 列表 / 会话列表） ===================== */
const SWIPE_ACTION_W = 104;
let swipeOpenRow = null;
let swipeConfirmTimer = null;
let swipeConfirmBtn = null;
let detailDelConfirmTimer = null;

// 行级露出宽度：默认 104px；行上带 data-swipe-action-w 时用该值（版本时间线卡片较高，删除按钮改紧凑宽度）
function swipeActionWidthOf(row) {
  const w = row && row.dataset ? parseInt(row.dataset.swipeActionW, 10) : 0;
  return w > 0 ? w : SWIPE_ACTION_W;
}

function swipeOffsetOf(row) {
  if (row && typeof row._swipeOffset === 'number') return row._swipeOffset;
  return row && row.classList.contains('open') ? -swipeActionWidthOf(row) : 0;
}

function setSwipeTransform(row, offset) {
  const content = row && row.querySelector('.swipe-content');
  if (!content) return;
  const v = Math.max(-swipeActionWidthOf(row), Math.min(0, offset));
  row._swipeOffset = v;
  // 内容宽度向左收窄，右侧露出删除按钮（避免把卡片文字裁掉半截）
  const reveal = Math.round(-v);
  content.style.width = reveal > 0 ? `calc(100% - ${reveal}px)` : '';
}

function resetSwipeConfirm() {
  if (swipeConfirmTimer) { clearTimeout(swipeConfirmTimer); swipeConfirmTimer = null; }
  if (!swipeConfirmBtn) return;
  const b = swipeConfirmBtn;
  swipeConfirmBtn = null;
  b.dataset.confirm = '0';
  b.classList.remove('confirm');
  b.disabled = false;
  b.textContent = b.dataset.swipeLabel || '删除';
}

function armSwipeConfirm(btn, label) {
  resetSwipeConfirm();
  swipeConfirmBtn = btn;
  btn.dataset.confirm = '1';
  btn.classList.add('confirm');
  btn.textContent = label || '确认删除';
  swipeConfirmTimer = setTimeout(() => { if (swipeConfirmBtn === btn) resetSwipeConfirm(); }, 3500);
}

function openSwipeRow(row) {
  if (!row) return;
  if (swipeOpenRow && swipeOpenRow !== row) closeSwipeRow(swipeOpenRow);
  row.classList.remove('dragging');
  row.classList.add('open');
  setSwipeTransform(row, -swipeActionWidthOf(row));
  const del = row.querySelector('.swipe-del');
  if (del) del.tabIndex = 0;
  swipeOpenRow = row;
  resetSwipeConfirm();
}

function closeSwipeRow(row) {
  if (!row) return;
  row.classList.remove('open', 'dragging');
  setSwipeTransform(row, 0);
  const del = row.querySelector('.swipe-del');
  if (del) del.tabIndex = -1;
  if (del && swipeConfirmBtn === del) resetSwipeConfirm();
  if (swipeOpenRow === row) swipeOpenRow = null;
}

function closeAllSwipeRows(except) {
  if (swipeOpenRow && swipeOpenRow !== except) closeSwipeRow(swipeOpenRow);
}

// 鼠标按住向左拖动（触控板双指轻扫走 wheel）：拖动后 350ms 内抑制行点击
function startSwipeDrag(e, row) {
  if (e.button != null && e.button !== 0) return;
  const content = row.querySelector('.swipe-content');
  if (!content) return;
  const startX = e.clientX, startY = e.clientY;
  const w = swipeActionWidthOf(row);
  const base = row.classList.contains('open') ? -w : 0;
  let dragging = false, cur = base;
  const onMove = (ev) => {
    const dx = ev.clientX - startX, dy = ev.clientY - startY;
    if (!dragging) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dx) <= Math.abs(dy)) { cleanup(); return; } // 纵向滚动，不接管
      dragging = true;
      closeAllSwipeRows(row);
      resetSwipeConfirm();
      row.classList.add('dragging');
    }
    if (ev.cancelable) ev.preventDefault();
    cur = Math.max(-w, Math.min(0, base + dx));
    setSwipeTransform(row, cur);
  };
  const onUp = () => {
    cleanup();
    if (!dragging) return;
    row.classList.remove('dragging');
    if (cur <= -w / 2) openSwipeRow(row); else closeSwipeRow(row);
    row._justDragged = Date.now();
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function bindSwipeGestures() {
  // 触控板双指左右轻扫：横向 wheel 事件累计 deltaX（非 passive 才能 preventDefault，避免页面横滑 / 后退）
  document.addEventListener('wheel', (e) => {
    if (e.ctrlKey) return;
    const row = e.target && e.target.closest ? e.target.closest('.swipe-row') : null;
    if (!row) { closeAllSwipeRows(); return; }
    const ax = Math.abs(e.deltaX), ay = Math.abs(e.deltaY);
    if (ax < 0.5 || ax <= ay) return;
    e.preventDefault();
    closeAllSwipeRows(row);
    resetSwipeConfirm();
    const raw = e.deltaX * (e.deltaMode === 1 ? 16 : 1);
    const rw = swipeActionWidthOf(row);
    const next = Math.max(-rw, Math.min(0, swipeOffsetOf(row) - raw));
    row.classList.add('dragging');
    setSwipeTransform(row, next);
    clearTimeout(row._wheelTimer);
    row._wheelTimer = setTimeout(() => {
      row.classList.remove('dragging');
      if (row._swipeOffset <= -swipeActionWidthOf(row) / 2) openSwipeRow(row); else closeSwipeRow(row);
    }, 120);
  }, { passive: false });

  // 点击其他区域收起已展开的行；在行内容上按下时准备鼠标拖动
  document.addEventListener('pointerdown', (e) => {
    const row = e.target && e.target.closest ? e.target.closest('.swipe-row') : null;
    if (swipeOpenRow && (!row || row !== swipeOpenRow)) closeSwipeRow(swipeOpenRow);
    if (row && e.target.closest('.swipe-content')) startSwipeDrag(e, row);
  }, true);
}

// 提示框关闭：左滑露出「关闭」按钮后点击，或点右上角 ×，都走这里（不套用两次确认）
function closeResultNotice(target) {
  const box = target ? document.getElementById(target) : null;
  if (!box) return;
  hideNoticeBox(target);
  if (target === 'skillsResult') S.skills.lastDel = null;
  else if (target === 'mcpResult') S.mcp.lastDel = null;
  else if (target === 'sessionsNotice') S.sessions.lastDel = null;
  else if (target === 'historyNotice') S.history.lastDel = null;
  const row = box.closest('.swipe-row');
  if (row) closeSwipeRow(row);
}

// 删除按钮点击：第一次只进入「确认删除」态，第二次才真正执行
async function handleSwipeDeleteClick(btn) {
  if (!btn || btn.disabled) return;
  if (btn.dataset.swipeDel === 'notice') { closeResultNotice(btn.dataset.target); return; }
  if (btn.dataset.confirm !== '1') {
    armSwipeConfirm(btn, btn.dataset.confirmLabel || '确认删除');
    return;
  }
  const kind = btn.dataset.swipeDel;
  const id = btn.dataset.id || btn.dataset.key || '';
  if (swipeConfirmTimer) { clearTimeout(swipeConfirmTimer); swipeConfirmTimer = null; }
  btn.disabled = true;
  btn.textContent = '删除中…';
  try {
    if (kind === 'session') await deleteSessionBySwipe(id);
    else if (kind === 'mcp') await deleteMcpBySwipe(id);
    else if (kind === 'skill') await deleteSkillBySwipe(id);
    else if (kind === 'history') await deleteVersionBySwipe(id);
    else resetSwipeConfirm();
  } catch (e) {
    toast((e && e.message) || String(e), true);
    resetSwipeConfirm();
  }
}
