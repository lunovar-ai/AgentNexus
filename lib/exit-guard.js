'use strict';
// 退出提醒（FR-32 / AC-22）：纯函数生成确认框内容；main.js 负责 dialog 展示与流程
const EXIT_CONSOLIDATE_FAIL_NOTE = '整理失败，已保留待整理标记，下次打开可手动整理。';

function dirtyAgentIds(cfg) {
  const list = cfg && Array.isArray(cfg.dirtyAgents) ? cfg.dirtyAgents : [];
  return list.map((x) => (x && typeof x === 'object' ? x.id : x)).filter(Boolean);
}

// 需要提醒的条件：有待整理变更，或定时整理 / 自动整理处于启用状态
function buildExitPrompt(cfg, agents) {
  const c = cfg || {};
  const dirty = dirtyAgentIds(c);
  const schedOn = !!(c.schedule && c.schedule.enabled);
  const autoOn = !!(c.autoConsolidate && c.autoConsolidate.enabled);
  const needed = dirty.length > 0 || schedOn || autoOn;
  if (!needed) {
    return { needed: false, title: '', message: '', detail: '', buttons: [], actions: [] };
  }
  const nameOf = (id) => {
    const a = (agents || []).find((x) => x.id === id);
    return (a && a.name) || id;
  };
  const names = dirty.map(nameOf);
  const lines = [];
  if (names.length) lines.push('你更新了 ' + names.join('、') + ' 的全局记忆，尚未合并进通用版。');
  const stopping = [];
  if (schedOn) stopping.push('定时整理');
  if (autoOn) stopping.push('自动整理');
  const detail = stopping.length
    ? '退出后' + stopping.join(' / ') + '将停止，需要时请重新打开应用。'
    : '退出后本次待整理标记会保留，下次打开应用可手动整理。';
  return {
    needed: true,
    title: '确认退出 AgentMemoryHub？',
    message: lines.join('\n') || '定时 / 自动整理正在运行。',
    detail,
    buttons: ['取消', '立即整理并退出', '直接退出'],
    actions: ['cancel', 'consolidate-then-quit', 'quit']
  };
}

// 把对话框按钮下标映射为动作：0 取消 / 1 立即整理并退出 / 2 直接退出
function resolveExitChoice(prompt, index) {
  const actions = (prompt && prompt.actions) || [];
  return { action: actions[index] || 'cancel' };
}

// EX-14：立即整理失败时保留 dirtyAgents 标记（不清理）
function afterConsolidateFail(cfg) {
  return cfg;
}

module.exports = { buildExitPrompt, resolveExitChoice, afterConsolidateFail, dirtyAgentIds, EXIT_CONSOLIDATE_FAIL_NOTE };
