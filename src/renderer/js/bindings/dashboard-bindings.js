'use strict';
// 职责：主面板 / 设置 / 通用记忆弹窗事件绑定
function bindDash() {
  // 左侧导航：记忆管理 / Skill 管理 / MCP 管理（Skill 与 MCP 当前为占位界面）
  $$('.sidebar [data-view]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.view === 'skills') switchView('skills');
    else if (b.dataset.view === 'mcp') switchView('mcp');
    else switchView('memory');
  }));
  $('#agentGrid').addEventListener('click', async (e) => {
    const nb = e.target.closest('button[data-native]');
    if (nb) { await openNativeEditor(nb.dataset.native); return; }
    const btn = e.target.closest('button[data-agent]');
    if (btn) {
      const id = btn.dataset.agent, mode = btn.dataset.mode;
      const r = await window.api.switchSet(id, mode);
      if (!r.ok) { toast(r.error || '切换失败', true); return; }
      await refreshStatus();
      renderDash();
      toast(mode === 'global' ? '已切换为通用记忆' : '已切回自带记忆');
      return;
    }
    const card = e.target.closest('[data-agent-card]');
    if (card) { await openSessions(card.dataset.agentCard); }
  });
  $('#btnAllGlobal').addEventListener('click', async () => {
    const r = await window.api.switchAll('global');
    if (!r.ok) { toast(r.error || '切换失败', true); return; }
    await refreshStatus();
    renderDash();
    if (r.failed && r.failed.length) toast('部分失败：' + r.failed.map((f) => f.name || f.id).join('、'), true);
    else toast('已全部切换为通用记忆');
  });
  $('#btnAllNative').addEventListener('click', async () => {
    const r = await window.api.switchAll('native');
    if (!r.ok) { toast(r.error || '切换失败', true); return; }
    await refreshStatus();
    renderDash();
    if (r.failed && r.failed.length) toast('部分失败：' + r.failed.map((f) => f.name || f.id).join('、'), true);
    else toast('已全部切回各自记忆');
  });
  $('#btnOpenFile').addEventListener('click', openPreview);
  $('#btnOpenDir').addEventListener('click', async () => { const r = await window.api.openDir(); if (!r.ok) toast(r.error || '打开失败', true); });
  $('#btnReconsolidate').addEventListener('click', reconsolidate);
  $('#btnChangeDir').addEventListener('click', () => changeDirFlow());

  // 设置弹窗
  $('#btnOpenSettings').addEventListener('click', openSettings);
  $('#btnSettingsCancel').addEventListener('click', () => $('#modalSettings').classList.add('hidden'));
  $('#modalSettings').addEventListener('click', (e) => { if (e.target.id === 'modalSettings') $('#modalSettings').classList.add('hidden'); });
  $$('#setProviderSeg button').forEach((b) => b.addEventListener('click', () => {
    $$('#setProviderSeg button').forEach((x) => x.classList.toggle('active', x === b));
    const prov = providerOf(b.dataset.provider);
    if (prov.baseUrl) $('#setBaseUrl').value = prov.baseUrl;
    fillModelControl('#setModel', '#setModelCustom', b.dataset.provider, prov.model || '');
  }));
  $('#btnSettingsSave').addEventListener('click', async () => {
    const active = $('#setProviderSeg button.active');
    const newKey = $('#setApiKey').value.trim();
    const sr = await window.api.saveSettings({
      provider: active ? active.dataset.provider : S.cfg.provider,
      apiKey: newKey, // 留空表示保持原 Key 不变
      baseUrl: $('#setBaseUrl').value.trim(),
      model: readModel('#setModel', '#setModelCustom')
    });
    // 定时整理 / 自动整理（主进程校验：未选时间不可启用；全部功能免费）
    const timeVal = $('#setSchedTime').value || '';
    const valid = /^\d{2}:\d{2}$/.test(timeVal);
    const schedPatch = {
      schedule: {
        enabled: !!$('#setSchedEnabled').checked && valid,
        time: valid ? timeVal : null,
        freq: schedFreqOf()
      },
      autoConsolidate: { enabled: !!$('#setAutoEnabled').checked }
    };
    const sres = await window.api.scheduleSave(schedPatch);
    if (!sres || !sres.ok) {
      toast((sres && sres.error) || '定时设置保存失败', true);
      return;
    }
    await refreshConfig();
    $('#modalSettings').classList.add('hidden');
    renderDash();
    if (sr && sr.keyNote) toast(sr.keyNote, true);
    else toast('设置已保存');
  });
  $('#btnSetChangeDir').addEventListener('click', () => changeDirFlow((cr) => { $('#setDirPath').textContent = cr.memoryDir; }));

  // 通用全局记忆弹窗（应用内预览 / 编辑 / 保存，FR-64）
  $('#btnPreviewClose').addEventListener('click', () => $('#modalPreview').classList.add('hidden'));
  $('#modalPreview').addEventListener('click', (e) => { if (e.target.id === 'modalPreview') $('#modalPreview').classList.add('hidden'); });
  $('#masterTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-master-tab]');
    if (b) setMasterTab(b.dataset.masterTab);
  });
  $('#btnMasterSave').addEventListener('click', saveMasterEdit);
  $('#masterEditBody').addEventListener('input', () => {
    if (S.master.confirm) resetMasterConfirm();
  });
}
