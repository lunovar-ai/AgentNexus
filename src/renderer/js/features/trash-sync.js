'use strict';
// 职责：废纸篓实时同步（按具体回收文件路径判断，fs.watch 事件 + 轮询 + 窗口激活）
/* ===================== 废纸篓实时同步（FR-66）：按具体回收文件判断，不靠废纸篓总数 ===================== */
let trashSyncing = false;
let trashPollTimer = null;

function trackedTrashPaths() {
  const out = [];
  for (const d of [S.mcp.lastDel, S.skills.lastDel]) {
    if (!d) continue;
    for (const it of d.items || []) if (it.state === 'pending' && it.trashPath) out.push(it.trashPath);
  }
  if (S.sessions.lastDel) {
    for (const it of S.sessions.lastDel.items || []) if (it.state === 'pending' && it.to) out.push(it.to);
  }
  return Array.from(new Set(out));
}

async function syncTrashState() {
  if (trashSyncing || document.hidden) return;
  trashSyncing = true;
  try {
    const paths = trackedTrashPaths();
    if (paths.length) {
      const r = await window.api.trashStatus(paths);
      const ex = (r && r.ok && r.exists) || {};
      const apply = (d, key) => {
        let changed = false;
        if (!d) return false;
        for (const it of d.items || []) {
          if (it.state === 'pending' && it[key] && ex[it[key]] === false) { it.state = 'gone'; changed = true; }
        }
        return changed;
      };
      const changedMcp = apply(S.mcp.lastDel, 'trashPath');
      const changedSkill = apply(S.skills.lastDel, 'trashPath');
      const changedSess = apply(S.sessions.lastDel, 'to');
      if (changedMcp) renderMcpDeleteResult();
      if (changedSkill) renderSkillDeleteResult();
      if (changedSess) renderSessionDeleteNotice();
    }
    if (!$('#viewMcp').classList.contains('hidden') || !$('#modalMcpTrash').classList.contains('hidden')) {
      const tr = await window.api.mcpTrashList();
      const items = (tr && tr.ok && tr.items) || [];
      if (items.length !== S.mcp.trashCount) { S.mcp.trashCount = items.length; syncMcpTrashUi(items.length); }
      if (!$('#modalMcpTrash').classList.contains('hidden')) {
        const sig = items.map((i) => i.trashPath).join('|');
        if (sig !== S.mcp.trashSig) await renderMcpTrashList();
      }
    }
  } catch (e) { /* ignore */ } finally { trashSyncing = false; }
}

function refreshOnWindowActive() {
  if (document.hidden) return;
  if (!$('#viewMcp').classList.contains('hidden')) loadMcp();
  if (!$('#viewSkills').classList.contains('hidden')) loadSkills();
  if (!$('#modalMcpTrash').classList.contains('hidden')) renderMcpTrashList();
  syncTrashState();
}

// 主进程 fs.watch 推送 + 1.5 秒轮询兜底 + 窗口回到前台：保证废纸篓外部清空 / 恢复时界面实时同步
function startTrashSync() {
  window.addEventListener('focus', refreshOnWindowActive);
  document.addEventListener('visibilitychange', refreshOnWindowActive);
  if (window.api.onTrashChanged) window.api.onTrashChanged(() => { syncTrashState(); });
  if (trashPollTimer) clearInterval(trashPollTimer);
  trashPollTimer = setInterval(() => { if (!document.hidden) syncTrashState(); }, 1500);
}
