'use strict';
// 职责：提示条左滑关闭手势（FR-65；列表删除已于 FR-84 改为行内图标按钮 + 统一确认弹窗）
/* ===================== 左滑露出「关闭」（仅删除结果提示条） ===================== */
const SWIPE_ACTION_W = 104;
let swipeOpenRow = null;

function swipeOffsetOf(row) {
  if (row && typeof row._swipeOffset === 'number') return row._swipeOffset;
  return row && row.classList.contains('open') ? -SWIPE_ACTION_W : 0;
}

function setSwipeTransform(row, offset) {
  const content = row && row.querySelector('.swipe-content');
  if (!content) return;
  const v = Math.max(-SWIPE_ACTION_W, Math.min(0, offset));
  row._swipeOffset = v;
  // 内容宽度向左收窄，右侧露出关闭按钮（避免把提示文字裁掉半截）
  const reveal = Math.round(-v);
  content.style.width = reveal > 0 ? `calc(100% - ${reveal}px)` : '';
}

function openSwipeRow(row) {
  if (!row) return;
  if (swipeOpenRow && swipeOpenRow !== row) closeSwipeRow(swipeOpenRow);
  row.classList.remove('dragging');
  row.classList.add('open');
  setSwipeTransform(row, -SWIPE_ACTION_W);
  const del = row.querySelector('.swipe-del');
  if (del) del.tabIndex = 0;
  swipeOpenRow = row;
}

function closeSwipeRow(row) {
  if (!row) return;
  row.classList.remove('open', 'dragging');
  setSwipeTransform(row, 0);
  const del = row.querySelector('.swipe-del');
  if (del) del.tabIndex = -1;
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
  const base = row.classList.contains('open') ? -SWIPE_ACTION_W : 0;
  let dragging = false, cur = base;
  const onMove = (ev) => {
    const dx = ev.clientX - startX, dy = ev.clientY - startY;
    if (!dragging) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dx) <= Math.abs(dy)) { cleanup(); return; } // 纵向滚动，不接管
      dragging = true;
      closeAllSwipeRows(row);
      row.classList.add('dragging');
    }
    if (ev.cancelable) ev.preventDefault();
    cur = Math.max(-SWIPE_ACTION_W, Math.min(0, base + dx));
    setSwipeTransform(row, cur);
  };
  const onUp = () => {
    cleanup();
    if (!dragging) return;
    row.classList.remove('dragging');
    if (cur <= -SWIPE_ACTION_W / 2) openSwipeRow(row); else closeSwipeRow(row);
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
    const raw = e.deltaX * (e.deltaMode === 1 ? 16 : 1);
    const next = Math.max(-SWIPE_ACTION_W, Math.min(0, swipeOffsetOf(row) - raw));
    row.classList.add('dragging');
    setSwipeTransform(row, next);
    clearTimeout(row._wheelTimer);
    row._wheelTimer = setTimeout(() => {
      row.classList.remove('dragging');
      if (row._swipeOffset <= -SWIPE_ACTION_W / 2) openSwipeRow(row); else closeSwipeRow(row);
    }, 120);
  }, { passive: false });

  // 点击其他区域收起已展开的行；在行内容上按下时准备鼠标拖动
  document.addEventListener('pointerdown', (e) => {
    const row = e.target && e.target.closest ? e.target.closest('.swipe-row') : null;
    if (swipeOpenRow && (!row || row !== swipeOpenRow)) closeSwipeRow(swipeOpenRow);
    if (row && e.target.closest('.swipe-content')) startSwipeDrag(e, row);
  }, true);

  // 提示条左滑露出的「关闭」按钮
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.swipe-del[data-swipe-del="notice"]') : null;
    if (!btn) return;
    e.stopPropagation();
    closeResultNotice(btn.dataset.target);
  });
}

// 提示框关闭：左滑露出「关闭」按钮后点击，或点右上角 ×，都走这里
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
