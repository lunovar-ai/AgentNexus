'use strict';
// 职责：版本历史 / 自带记忆 / 会话 / Skill / MCP / 定时设置事件绑定
function bindV2() {
  // 版本历史
  $('#btnHistoryClose').addEventListener('click', () => switchView('memory'));
  $('#btnHistoryRefresh').addEventListener('click', loadHistory);
  $('#btnHistoryToggle').addEventListener('click', toggleHistorySide);
  $('#historyList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-swipe-del]');
    if (del) { e.stopPropagation(); await handleSwipeDeleteClick(del); return; }
    const row = e.target.closest('.swipe-row');
    if (row && row._justDragged && Date.now() - row._justDragged < 350) return;
    const rb = e.target.closest('[data-rollback]');
    if (rb) { if (row && row.classList.contains('open')) closeSwipeRow(row); await rollbackToVersion(rb.dataset.rollback); return; }
    const sf = e.target.closest('[data-set-from]');
    if (sf) { if (row && row.classList.contains('open')) closeSwipeRow(row); S.history.fromId = sf.dataset.setFrom; renderHistory(); await computeDiff(); return; }
    const st = e.target.closest('[data-set-to]');
    if (st) { if (row && row.classList.contains('open')) closeSwipeRow(row); S.history.toId = st.dataset.setTo; renderHistory(); await computeDiff(); return; }
  });
  $('#diffFrom').addEventListener('change', async () => { S.history.fromId = $('#diffFrom').value; renderHistory(); await computeDiff(); });
  $('#diffTo').addEventListener('change', async () => { S.history.toId = $('#diffTo').value; renderHistory(); await computeDiff(); });
  // FR-83：版本删除结果提示条（关闭 / 恢复 / 打开废纸篓）
  const historyNotice = $('#historyNotice');
  if (historyNotice) {
    historyNotice.addEventListener('click', async (e) => {
      if (e.target.closest('[data-close-result]')) { closeResultNotice('historyNotice'); return; }
      if (e.target.closest('[data-restore-version]')) { await restoreVersionDeletion(); return; }
      if (e.target.closest('[data-open-trash]')) { const r = await window.api.openTrash(); if (r && !r.ok) toast(r.error || '打开废纸篓失败', true); }
    });
  }

  // 单 Agent 自带记忆编辑
  $('#btnNativeCancel').addEventListener('click', () => $('#modalNative').classList.add('hidden'));
  $('#modalNative').addEventListener('click', (e) => { if (e.target.id === 'modalNative') $('#modalNative').classList.add('hidden'); });
  $('#btnNativeSave').addEventListener('click', saveNativeEditor);
  $('#nativeFiles').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-native-file]');
    if (b) await switchNativeFile(b.dataset.nativeFile);
  });
  $('#nativeTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-native-tab]');
    if (b) setNativeTab(b.dataset.nativeTab);
  });
  $('#nativeBody').addEventListener('input', () => {
    // 内容改动后需要重新确认脱敏
    if (S.native.confirm) {
      S.native.confirm = false;
      $('#btnNativeSave').textContent = '保存';
      $('#nativeRedact').classList.add('hidden');
    }
  });

  // 脱敏报告
  $('#btnRedactClose').addEventListener('click', () => $('#modalRedact').classList.add('hidden'));
  $('#modalRedact').addEventListener('click', (e) => { if (e.target.id === 'modalRedact') $('#modalRedact').classList.add('hidden'); });

  // 待整理横幅：立即整理
  $('#btnDirtyConsolidate').addEventListener('click', reconsolidate);

  // Agent 会话记录弹窗（查看 + 左滑两次点击确认删除到废纸篓，FR-65）
  $('#sessionsSearch').addEventListener('input', () => { S.sessions.filter = $('#sessionsSearch').value || ''; renderSessionList(); });
  $('#sessionsList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-swipe-del]');
    if (del) { e.stopPropagation(); await handleSwipeDeleteClick(del); return; }
    const row = e.target.closest('.swipe-row');
    if (row && row._justDragged && Date.now() - row._justDragged < 350) return;
    const item = e.target.closest('[data-sess-id]');
    if (!item) return;
    if (row && row.classList.contains('open')) { closeSwipeRow(row); return; }
    await openSessionDetail(item.dataset.sessId);
  });
  $('#sessionsList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.swipe-actions')) return;
    const item = e.target.closest('[data-sess-id]');
    if (!item) return;
    e.preventDefault();
    const row = item.closest('.swipe-row');
    if (row && row.classList.contains('open')) { closeSwipeRow(row); return; }
    await openSessionDetail(item.dataset.sessId);
  });
  $('#btnSessionsBack').addEventListener('click', () => showSessionsView(true));
  $('#btnSessionDeleteDetail').addEventListener('click', async () => {
    const btn = $('#btnSessionDeleteDetail');
    if (btn.disabled) return;
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.classList.add('primary');
      btn.textContent = '确认删除（移入废纸篓）';
      if (detailDelConfirmTimer) clearTimeout(detailDelConfirmTimer);
      detailDelConfirmTimer = setTimeout(resetSessionDetailDelete, 3500);
      return;
    }
    if (detailDelConfirmTimer) { clearTimeout(detailDelConfirmTimer); detailDelConfirmTimer = null; }
    await deleteSessionFromDetail(S.sessions.detailId);
  });
  $('#btnOpenTrash').addEventListener('click', async () => {
    const r = await window.api.openTrash();
    if (r && !r.ok) toast(r.error || '打开废纸篓失败', true);
  });
  $('#btnSessionRestore').addEventListener('click', restoreSessionDeletion);
  $('#btnSessionsClose').addEventListener('click', () => $('#modalSessions').classList.add('hidden'));
  $('#modalSessions').addEventListener('click', (e) => { if (e.target.id === 'modalSessions') $('#modalSessions').classList.add('hidden'); });

  // Skill 管理（已安装 / Skill 市场 分段页 + 详情预览 / 实时编辑 / 删除）
  $('#skillViewTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-skill-tab]');
    if (b) switchSkillTab(b.dataset.skillTab);
  });
  $('#skillsSearch').addEventListener('input', () => { S.skills.filter = $('#skillsSearch').value || ''; renderSkills(); });
  $('#skillsAgentFilter').addEventListener('change', () => { S.skills.agentFilter = $('#skillsAgentFilter').value || ''; renderSkills(); });
  $('#btnSkillsRefresh').addEventListener('click', loadSkills);
  $('#btnSkillsRegister').addEventListener('click', registerSkills);
  $('#skillsList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-swipe-del]');
    if (del) { e.stopPropagation(); await handleSwipeDeleteClick(del); return; }
    const row = e.target.closest('.swipe-row');
    if (row && row._justDragged && Date.now() - row._justDragged < 350) return;
    const it = e.target.closest('[data-skill-key]');
    if (!it) return;
    if (row && row.classList.contains('open')) { closeSwipeRow(row); return; }
    await openSkillDetail(it.dataset.skillKey);
  });
  $('#skillsList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.swipe-actions')) return;
    const it = e.target.closest('[data-skill-key]');
    if (!it) return;
    e.preventDefault();
    const row = it.closest('.swipe-row');
    if (row && row.classList.contains('open')) { closeSwipeRow(row); return; }
    await openSkillDetail(it.dataset.skillKey);
  });
  $('#skillsResult').addEventListener('click', async (e) => {
    if (e.target.closest('[data-close-result]')) { closeResultNotice('skillsResult'); return; }
    if (e.target.closest('[data-restore-skill]')) { await restoreSkillDeletion(); return; }
    if (e.target.closest('[data-open-trash]')) { const r = await window.api.openTrash(); if (r && !r.ok) toast(r.error || '打开废纸篓失败', true); }
  });
  $('#btnSkillClose').addEventListener('click', () => $('#modalSkill').classList.add('hidden'));
  $('#modalSkill').addEventListener('click', (e) => { if (e.target.id === 'modalSkill') $('#modalSkill').classList.add('hidden'); });
  $('#skillTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-skill-tab-mode]');
    if (b) setSkillTab(b.dataset.skillTabMode);
  });
  $('#skillEditAll').addEventListener('change', updateSkillEditTarget);
  $('#btnSkillSave').addEventListener('click', saveSkillEdit);
  $('#btnSkillDelete').addEventListener('click', openSkillDelete);
  $('#skillDeleteList').addEventListener('change', updateSkillDeleteState);
  $('#btnSkillDelShared').addEventListener('click', () => setSkillDeleteTargets('shared'));
  $('#btnSkillDelAll').addEventListener('click', () => setSkillDeleteTargets('all'));
  $('#btnSkillDelNone').addEventListener('click', () => setSkillDeleteTargets('none'));
  $('#btnSkillDeleteCancel').addEventListener('click', () => $('#modalSkillDelete').classList.add('hidden'));
  $('#modalSkillDelete').addEventListener('click', (e) => { if (e.target.id === 'modalSkillDelete') $('#modalSkillDelete').classList.add('hidden'); });
  $('#btnSkillDeleteConfirm').addEventListener('click', confirmSkillDelete);

  // Skill 市场
  $('#btnMarketSearch').addEventListener('click', marketSearch);
  $('#marketPageSize').addEventListener('change', renderMarketList);
  $('#marketPager').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-page]');
    if (b && !b.disabled) marketGoPage(Number(b.dataset.page));
  });
  $('#marketSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); marketSearch(); } });
  $('#marketList').addEventListener('click', async (e) => {
    const it = e.target.closest('[data-market-id]');
    if (it) await openMarketSkill(it.dataset.marketId);
  });
  $('#marketList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const it = e.target.closest('[data-market-id]');
    if (it) { e.preventDefault(); await openMarketSkill(it.dataset.marketId); }
  });
  $('#marketTargets').addEventListener('change', updateMarketTargetHint);
  $('#btnMarketInstall').addEventListener('click', installFromMarket);
  $('#btnMarketClose').addEventListener('click', () => $('#modalMarketSkill').classList.add('hidden'));
  $('#modalMarketSkill').addEventListener('click', (e) => { if (e.target.id === 'modalMarketSkill') $('#modalMarketSkill').classList.add('hidden'); });

  // MCP 管理（扫描总览 / 详情预览编辑 / 启停 / 新增 / 同步 / 删除 / 废纸篓还原 / MCP 市场）
  $('#mcpViewTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mcp-view-tab]');
    if (b) switchMcpViewTab(b.dataset.mcpViewTab);
  });
  $('#btnMcpMarketSearch').addEventListener('click', mcpMarketSearch);
  $('#mcpMarketPageSize').addEventListener('change', renderMcpMarketList);
  $('#mcpMarketPager').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-page]');
    if (b && !b.disabled) mcpMarketGoPage(Number(b.dataset.page));
  });
  $('#mcpMarketSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); mcpMarketSearch(); } });
  $('#mcpMarketList').addEventListener('click', async (e) => {
    const it = e.target.closest('[data-mcp-market-id]');
    if (it) await openMcpMarketItem(it.dataset.mcpMarketId);
  });
  $('#mcpMarketList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const it = e.target.closest('[data-mcp-market-id]');
    if (it) { e.preventDefault(); await openMcpMarketItem(it.dataset.mcpMarketId); }
  });
  $('#mcpMarketTargets').addEventListener('change', updateMcpMarketTargetHint);
  $('#btnMcpMarketInstall').addEventListener('click', installFromMcpMarket);
  $('#btnMcpMarketClose').addEventListener('click', () => $('#modalMarketMcp').classList.add('hidden'));
  $('#modalMarketMcp').addEventListener('click', (e) => { if (e.target.id === 'modalMarketMcp') $('#modalMarketMcp').classList.add('hidden'); });
  $('#mcpSearch').addEventListener('input', () => { S.mcp.filter = $('#mcpSearch').value || ''; renderMcpList(); });
  $('#mcpAgentFilter').addEventListener('change', () => { S.mcp.agentFilter = $('#mcpAgentFilter').value || ''; renderMcpList(); });
  $('#btnMcpRefresh').addEventListener('click', loadMcp);
  $('#btnMcpAdd').addEventListener('click', openMcpAdd);
  $('#btnMcpTrash').addEventListener('click', openMcpTrash);
  $('#mcpList').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-swipe-del]');
    if (del) { e.stopPropagation(); await handleSwipeDeleteClick(del); return; }
    const row = e.target.closest('.swipe-row');
    if (row && row._justDragged && Date.now() - row._justDragged < 350) return;
    const it = e.target.closest('[data-mcp-key]');
    if (!it) return;
    if (row && row.classList.contains('open')) { closeSwipeRow(row); return; }
    await openMcpDetail(it.dataset.mcpKey);
  });
  $('#mcpList').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('.swipe-actions')) return;
    const it = e.target.closest('[data-mcp-key]');
    if (!it) return;
    e.preventDefault();
    const row = it.closest('.swipe-row');
    if (row && row.classList.contains('open')) { closeSwipeRow(row); return; }
    await openMcpDetail(it.dataset.mcpKey);
  });
  $('#mcpResult').addEventListener('click', async (e) => {
    if (e.target.closest('[data-close-result]')) { closeResultNotice('mcpResult'); return; }
    if (e.target.closest('[data-restore-mcp]')) { await restoreMcpDeletion(); return; }
    if (e.target.closest('[data-open-trash]')) { const r = await window.api.openTrash(); if (r && !r.ok) toast(r.error || '打开废纸篓失败', true); }
  });
  $('#btnMcpClose').addEventListener('click', () => $('#modalMcp').classList.add('hidden'));
  $('#modalMcp').addEventListener('click', (e) => { if (e.target.id === 'modalMcp') $('#modalMcp').classList.add('hidden'); });
  $('#mcpTabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mcp-tab]');
    if (b) setMcpTab(b.dataset.mcpTab);
  });
  $('#btnMcpReveal').addEventListener('click', toggleMcpReveal);
  $('#mcpEditAll').addEventListener('change', updateMcpEditTarget);
  $('#btnMcpSave').addEventListener('click', saveMcpEdit);
  $('#btnMcpDelete').addEventListener('click', openMcpDelete);
  $('#btnMcpSync').addEventListener('click', openMcpSync);
  $('#mcpSources').addEventListener('click', async (e) => {
    const tg = e.target.closest('[data-mcp-toggle]');
    if (tg) { e.stopPropagation(); await toggleMcpSource(tg.dataset.mcpToggle); return; }
    const row = e.target.closest('[data-mcp-source]');
    if (row) setMcpSource(row.dataset.mcpSource);
  });
  $('#mcpSources').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest('[data-mcp-toggle]')) return;
    const row = e.target.closest('[data-mcp-source]');
    if (row) { e.preventDefault(); setMcpSource(row.dataset.mcpSource); }
  });
  $('#mcpAddTransport').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-transport]');
    if (b) setMcpAddTransport(b.dataset.transport);
  });
  $('#btnMcpAddSave').addEventListener('click', submitMcpAdd);
  $('#btnMcpAddCancel').addEventListener('click', () => $('#modalMcpAdd').classList.add('hidden'));
  $('#modalMcpAdd').addEventListener('click', (e) => { if (e.target.id === 'modalMcpAdd') $('#modalMcpAdd').classList.add('hidden'); });
  $('#btnMcpSyncConfirm').addEventListener('click', confirmMcpSync);
  $('#btnMcpSyncCancel').addEventListener('click', () => $('#modalMcpSync').classList.add('hidden'));
  $('#modalMcpSync').addEventListener('click', (e) => { if (e.target.id === 'modalMcpSync') $('#modalMcpSync').classList.add('hidden'); });
  $('#mcpDeleteList').addEventListener('change', updateMcpDeleteState);
  $('#btnMcpDelAll').addEventListener('click', () => setMcpDeleteTargets('all'));
  $('#btnMcpDelNone').addEventListener('click', () => setMcpDeleteTargets('none'));
  $('#btnMcpDeleteConfirm').addEventListener('click', confirmMcpDelete);
  $('#btnMcpDeleteCancel').addEventListener('click', () => $('#modalMcpDelete').classList.add('hidden'));
  $('#modalMcpDelete').addEventListener('click', (e) => { if (e.target.id === 'modalMcpDelete') $('#modalMcpDelete').classList.add('hidden'); });
  $('#mcpTrashList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-mcp-restore]');
    if (b) await restoreMcpFromTrash(b.dataset.mcpRestore);
  });
  $('#btnMcpTrashClose').addEventListener('click', () => $('#modalMcpTrash').classList.add('hidden'));
  $('#modalMcpTrash').addEventListener('click', (e) => { if (e.target.id === 'modalMcpTrash') $('#modalMcpTrash').classList.add('hidden'); });

  // 设置：定时整理 / 自动整理（全部功能免费，FR-63）
  $('#setSchedTime').addEventListener('change', updateSchedUi);
  $('#setSchedTime').addEventListener('input', updateSchedUi);
  $('#setSchedFreqSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-freq]');
    if (!b) return;
    setSchedFreq(b.dataset.freq);
    updateSchedUi();
  });
  $('#setSchedEnabled').addEventListener('change', updateSchedUi);
}
