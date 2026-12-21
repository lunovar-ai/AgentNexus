'use strict';
// 职责：全局统一的「移入废纸篓」确认弹窗（FR-84）
// 所有删除入口（列表图标按钮 / 详情按钮 / 版本时间线）都调用 confirmTrash()，保证文案、按钮与确认流程一致。
let trashConfirmResolve = null;

function trashConfirmEls() {
  return {
    ov: $('#modalConfirmTrash'),
    title: $('#trashConfirmTitle'),
    desc: $('#trashConfirmDesc'),
    ok: $('#btnTrashConfirmOk'),
    cancel: $('#btnTrashConfirmCancel')
  };
}

function closeTrashConfirm(result) {
  const { ov } = trashConfirmEls();
  if (!ov) return;
  ov.classList.add('hidden');
  const r = trashConfirmResolve;
  trashConfirmResolve = null;
  if (r) r(!!result);
}

// 统一删除确认：resolve(true) = 用户确认移入废纸篓；resolve(false) = 取消 / 关闭 / ESC
function confirmTrash(opts) {
  const o = opts || {};
  const { ov, title, desc, ok } = trashConfirmEls();
  if (!ov) return Promise.resolve(false);
  if (title) title.textContent = o.title || '移入废纸篓？';
  if (desc) desc.innerHTML = o.desc || '';
  if (ok) ok.textContent = o.confirmLabel || '移入废纸篓';
  if (trashConfirmResolve) { const prev = trashConfirmResolve; trashConfirmResolve = null; prev(false); }
  ov.classList.remove('hidden');
  return new Promise((resolve) => { trashConfirmResolve = resolve; });
}

function bindTrashConfirm() {
  const { ov, ok, cancel } = trashConfirmEls();
  if (!ov) return;
  ov.addEventListener('click', (e) => { if (e.target === ov) closeTrashConfirm(false); });
  if (cancel) cancel.addEventListener('click', () => closeTrashConfirm(false));
  if (ok) ok.addEventListener('click', () => closeTrashConfirm(true));
  // ESC 关闭走 modal.js 的 closeTopModalOnEsc（先加 hidden 再派发 modal:closed），这里同步取消
  ov.addEventListener('modal:closed', () => { if (trashConfirmResolve) closeTrashConfirm(false); });
}
