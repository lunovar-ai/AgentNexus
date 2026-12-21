'use strict';
// 职责：应用启动入口：初始化与全局事件绑定
/* ===================== 启动 ===================== */
async function init() {
  S.info = await window.api.info();
  document.body.classList.add('platform-' + S.info.platform);
  renderProviderButtons();
  renderMcpAgentIcons();
  const c = await window.api.getConfig();
  S.cfg = c.cfg; S.masterPath = c.masterPath; S.masterExists = c.masterExists; S.masterSize = c.masterSize;
  S.keyDecryptError = c.keyDecryptError || null;
  if (!S.cfg.initialized) startWizard();
  else {
    await showDash();
    if (S.keyDecryptError) toast('无法解密已保存的 API Key，请在「设置」中重新输入', true);
  }
}

/* ===================== 启动 ===================== */
window.addEventListener('DOMContentLoaded', async () => {
  initModalBehavior();
  bindTrashConfirm();
  bindSwipeGestures();
  bindWizard();
  bindDash();
  bindV2();
  bindMdLinkClicks();
  startTrashSync();
  try { await init(); }
  catch (e) { toast('初始化失败：' + ((e && e.message) || e), true); }
});
