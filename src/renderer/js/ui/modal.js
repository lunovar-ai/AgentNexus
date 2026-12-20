'use strict';
// 职责：弹窗通用行为：滚动锁定、拖动、缩放、几何记忆
/* ===================== 全界面弹窗：滚动锁定 + 可拖拽调整大小（FR-53） ===================== */
const MODAL_SIZE_PREFIX = 'amh.modalSize.';
const MODAL_MIN_W = 360;
const MODAL_MIN_H = 220;
const RESIZE_DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

// 任意弹窗打开时锁定背景页面滚动（body.modal-open → overflow: hidden）
function syncModalOpenState() {
  const anyOpen = $$('.overlay').some((o) => !o.classList.contains('hidden'));
  // 只切换 body：body 的 overflow: hidden 会传播到视口锁定滚动，同时保留原滚动位置（同时改 html 会把滚动位置重置为 0）
  document.body.classList.toggle('modal-open', anyOpen);
}

// 滚轮兜底：弹窗打开时滚轮只在当前弹窗内可滚动的内容里移动；滚到边界后不再带动外部页面
function onOverlayWheel(e) {
  const ov = e.currentTarget;
  const dir = e.deltaY > 0 ? 1 : -1;
  let el = e.target;
  let canScroll = false;
  while (el && el !== ov) {
    if (el.nodeType === 1) {
      const cs = getComputedStyle(el);
      if (/(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 1) {
        const atTop = el.scrollTop <= 0;
        const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
        if (dir > 0 ? !atBottom : !atTop) { canScroll = true; break; }
      }
    }
    el = el.parentElement;
  }
  if (!canScroll) e.preventDefault();
}

function modalStorageKey(modal) {
  const ov = modal.closest('.overlay');
  return MODAL_SIZE_PREFIX + ((ov && ov.id) || 'modal');
}

// 应用用户保存过的弹窗尺寸 / 位置（收敛到当前视口内）
function applySavedModalGeometry(modal) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(modalStorageKey(modal)) || 'null'); } catch (e) { saved = null; }
  if (!saved || typeof saved.width !== 'number' || typeof saved.height !== 'number') return;
  const vw = window.innerWidth, vh = window.innerHeight;
  const maxW = Math.max(MODAL_MIN_W, vw - 16);
  const maxH = Math.max(MODAL_MIN_H, vh - 16);
  const w = Math.min(Math.max(saved.width, MODAL_MIN_W), maxW);
  const h = Math.min(Math.max(saved.height, MODAL_MIN_H), maxH);
  let left = typeof saved.left === 'number' ? saved.left : (vw - w) / 2;
  let top = typeof saved.top === 'number' ? saved.top : (vh - h) / 2;
  left = Math.min(Math.max(left, 8), Math.max(8, vw - w - 8));
  top = Math.min(Math.max(top, 8), Math.max(8, vh - h - 8));
  Object.assign(modal.style, {
    position: 'fixed', margin: '0', left: Math.round(left) + 'px', top: Math.round(top) + 'px',
    width: Math.round(w) + 'px', height: Math.round(h) + 'px', maxWidth: 'none', maxHeight: 'none'
  });
  modal.classList.add('resized');
}

// 恢复默认尺寸（清除持久化 + 还原初始内联样式）
function resetModalGeometry(modal) {
  try { localStorage.removeItem(modalStorageKey(modal)); } catch (e) { /* ignore */ }
  const orig = modal.dataset.origStyle || '';
  if (orig.trim()) modal.setAttribute('style', orig); else modal.removeAttribute('style');
  modal.classList.remove('resized');
}

// 拖动判定：按住弹窗标题 / 头部区域（h2、.sess-head）且不是按钮、链接、输入框时拖动整个弹窗
function isModalDragTarget(e) {
  const t = e.target;
  if (!t || !t.closest) return false;
  if (t.closest('button, a, input, textarea, select, label, .modal-resize-handle')) return false;
  return !!t.closest('h2, .sess-head');
}

// 拖动整个弹窗（位置自由移动，限制在视口内）；松手后把位置与尺寸一并持久化，双击标题恢复默认
function startModalDrag(e, modal) {
  if (e.button != null && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = modal.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const start = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
  let started = false;
  const onMove = (ev) => {
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    if (!started) {
      if (Math.abs(dx) + Math.abs(dy) < 3) return; // 只是点击标题，不转换成自由定位
      started = true;
      Object.assign(modal.style, {
        position: 'fixed', margin: '0', left: start.left + 'px', top: start.top + 'px',
        width: start.w + 'px', height: start.h + 'px', maxWidth: 'none', maxHeight: 'none'
      });
      modal.classList.add('resized', 'dragging');
      document.body.classList.add('modal-dragging');
    }
    if (ev.cancelable) ev.preventDefault();
    const maxL = Math.max(4, vw - start.w - 4), maxT = Math.max(4, vh - start.h - 4);
    const left = Math.min(Math.max(start.left + dx, 4), maxL);
    const top = Math.min(Math.max(start.top + dy, 4), maxT);
    modal.style.left = Math.round(left) + 'px';
    modal.style.top = Math.round(top) + 'px';
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    if (!started) return;
    modal.classList.remove('dragging');
    document.body.classList.remove('modal-dragging');
    try {
      localStorage.setItem(modalStorageKey(modal), JSON.stringify({
        left: parseFloat(modal.style.left), top: parseFloat(modal.style.top),
        width: parseFloat(modal.style.width), height: parseFloat(modal.style.height)
      }));
    } catch (err) { /* ignore */ }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// 拖拽 8 个方向的把手调整弹窗大小：按方向调整 left / top / width / height，限制在视口内，松手后持久化
function startModalResize(e, modal, dir) {
  if (e.button != null && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const rect = modal.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  const start = { x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, w: rect.width, h: rect.height };
  Object.assign(modal.style, {
    position: 'fixed', margin: '0', left: start.left + 'px', top: start.top + 'px',
    width: start.w + 'px', height: start.h + 'px', maxWidth: 'none', maxHeight: 'none'
  });
  modal.classList.add('resized', 'resizing');
  document.body.classList.add('modal-resizing');
  const handle = e.currentTarget;
  const pid = e.pointerId;
  try { if (handle && handle.setPointerCapture && pid != null) handle.setPointerCapture(pid); } catch (err) { /* ignore */ }
  const onMove = (ev) => {
    if (ev.cancelable) ev.preventDefault();
    const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
    let left = start.left, top = start.top, w = start.w, h = start.h;
    if (dir.includes('e')) w = start.w + dx;
    if (dir.includes('w')) { w = start.w - dx; left = start.left + dx; }
    if (dir.includes('s')) h = start.h + dy;
    if (dir.includes('n')) { h = start.h - dy; top = start.top + dy; }
    const minL = 4, minT = 4, maxW = Math.max(MODAL_MIN_W, vw - 8), maxH = Math.max(MODAL_MIN_H, vh - 8);
    if (left < minL) { if (dir.includes('w')) w -= (minL - left); left = minL; }
    if (top < minT) { if (dir.includes('n')) h -= (minT - top); top = minT; }
    w = Math.min(Math.max(w, MODAL_MIN_W), maxW);
    h = Math.min(Math.max(h, MODAL_MIN_H), maxH);
    if (left + w > vw - minL) {
      if (dir.includes('e')) w = Math.max(MODAL_MIN_W, vw - minL - left);
      else left = Math.max(minL, vw - minL - w);
    }
    if (top + h > vh - minT) {
      if (dir.includes('s')) h = Math.max(MODAL_MIN_H, vh - minT - top);
      else top = Math.max(minT, vh - minT - h);
    }
    Object.assign(modal.style, { left: Math.round(left) + 'px', top: Math.round(top) + 'px', width: Math.round(w) + 'px', height: Math.round(h) + 'px' });
  };
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    try { if (handle && handle.releasePointerCapture && pid != null && handle.hasPointerCapture && handle.hasPointerCapture(pid)) handle.releasePointerCapture(pid); } catch (err) { /* ignore */ }
    modal.classList.remove('resizing');
    document.body.classList.remove('modal-resizing');
    try {
      localStorage.setItem(modalStorageKey(modal), JSON.stringify({
        left: parseFloat(modal.style.left), top: parseFloat(modal.style.top),
        width: parseFloat(modal.style.width), height: parseFloat(modal.style.height)
      }));
    } catch (err) { /* ignore */ }
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// 初始化单个弹窗：内容包进 .modal-body（滚动容器），边缘挂 8 个方向把手（不随内容滚动），应用已保存尺寸
function decorateModal(modal) {
  if (modal.dataset.resizable === '1') return;
  modal.dataset.resizable = '1';
  modal.dataset.origStyle = modal.getAttribute('style') || '';
  const body = document.createElement('div');
  body.className = 'modal-body';
  while (modal.firstChild) body.appendChild(modal.firstChild);
  modal.appendChild(body);
  for (const dir of RESIZE_DIRS) {
    const h = document.createElement('div');
    h.className = 'modal-resize-handle dir-' + dir;
    h.dataset.dir = dir;
    h.title = '拖动调整弹窗大小 · 双击恢复默认';
    h.addEventListener('pointerdown', (e) => startModalResize(e, modal, dir));
    h.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopPropagation(); resetModalGeometry(modal); });
    modal.appendChild(h);
  }
  // 按住标题 / 头部区域拖动整个弹窗；双击标题恢复默认位置与大小
  modal.addEventListener('pointerdown', (e) => { if (isModalDragTarget(e)) startModalDrag(e, modal); });
  modal.addEventListener('dblclick', (e) => {
    if (!isModalDragTarget(e)) return;
    e.preventDefault();
    e.stopPropagation();
    resetModalGeometry(modal);
  });
  applySavedModalGeometry(modal);
}

// ESC 关闭当前最上层可见弹窗（带 data-no-esc 的弹窗如进度弹窗不响应）
function closeTopModalOnEsc(e) {
  if (e.key !== 'Escape' && e.key !== 'Esc') return;
  if (e.isComposing || e.defaultPrevented) return;
  const open = $$('.overlay').filter((o) => !o.classList.contains('hidden') && o.dataset.noEsc !== '1');
  if (!open.length) return;
  const top = open[open.length - 1];
  e.preventDefault();
  top.classList.add('hidden');
  top.dispatchEvent(new CustomEvent('modal:closed'));
}

function initModalBehavior() {
  $$('.overlay').forEach((ov) => {
    new MutationObserver(syncModalOpenState).observe(ov, { attributes: true, attributeFilter: ['class'] });
    ov.addEventListener('wheel', onOverlayWheel, { passive: false });
  });
  $$('.modal').forEach(decorateModal);
  document.addEventListener('keydown', closeTopModalOnEsc);
  window.addEventListener('resize', () => {
    $$('.modal').forEach((m) => {
      let has = false;
      try { has = !!localStorage.getItem(modalStorageKey(m)); } catch (e) { has = false; }
      if (has) applySavedModalGeometry(m);
    });
  });
  syncModalOpenState();
}
