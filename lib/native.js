'use strict';
// 单 Agent 原生（自带）全局记忆读写：只动该 Agent 自己的文件
// 绝不修改通用版 AGENTS.md、不改软链、不改切换状态
const fs = require('fs');
const path = require('path');
const { AGENTS, resolveSwitch } = require('./agents');
const { isOurs, exists } = require('./switcher');

function findAgent(agentId) { return AGENTS.find((a) => a.id === agentId) || null; }

// 解析某 Agent「自带全局记忆」实际应读写的文件：
//  - direct 通道且处于 global 模式：自带记忆保存在 <target>.own
//  - direct 通道且处于 native 模式：原生文件 <target>
//  - aux 通道（Codex / Grok）：原文件永不移动，直接读写 original
function resolveNativeFile(agentId, ctx) {
  const agent = findAgent(agentId);
  if (!agent || !ctx) return null;
  const sw = resolveSwitch(agent, ctx.home);
  if (!sw) return null;
  if (sw.channel === 'aux') {
    const p = sw.original;
    if (!p) return null;
    const global = !!(sw.aux && exists(sw.aux) && isOurs(sw.aux, ctx));
    return { path: p, mode: global ? 'global' : 'native', exists: exists(p), channel: 'aux' };
  }
  const t = sw.target;
  if (!t) return null;
  if (isOurs(t, ctx)) {
    const own = t + '.own';
    return { path: own, mode: 'global', exists: exists(own), channel: 'direct' };
  }
  return { path: t, mode: 'native', exists: exists(t), channel: 'direct' };
}

function readNativeMemory(agentId, ctx) {
  const r = resolveNativeFile(agentId, ctx);
  if (!r) return { ok: false, error: '未知 Agent 或无法解析其记忆路径：' + agentId };
  let content = '';
  if (r.exists) {
    try { content = fs.readFileSync(r.path, 'utf8'); }
    catch (e) { return { ok: false, error: '读取失败：' + ((e && e.message) || e) }; }
  }
  return { ok: true, path: r.path, mode: r.mode, exists: r.exists, content };
}

function writeNativeMemory(agentId, ctx, content) {
  if (typeof content !== 'string') return { ok: false, error: '缺少要保存的内容' };
  if (!content.trim()) return { ok: false, error: '内容不能为空' };
  const r = resolveNativeFile(agentId, ctx);
  if (!r) return { ok: false, error: '未知 Agent 或无法解析其记忆路径：' + agentId };
  try {
    fs.mkdirSync(path.dirname(r.path), { recursive: true });
    fs.writeFileSync(r.path, content, 'utf8');
  } catch (e) {
    return { ok: false, error: '写入失败：' + ((e && e.message) || e) };
  }
  return { ok: true, path: r.path, mode: r.mode };
}

module.exports = { resolveNativeFile, readNativeMemory, writeNativeMemory };
