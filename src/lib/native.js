'use strict';
// 单 Agent 原生（自带）全局记忆读写：只动该 Agent 自己的文件
// 绝不修改通用版 AGENTS.md、不改软链、不改切换状态
const fs = require('fs');
const path = require('path');
const { AGENTS, resolveSwitch } = require('./agents');
const { isOurs, exists } = require('./switcher');
const { scanMemories } = require('./scanner');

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

function statOf(p) {
  try {
    const st = fs.statSync(p);
    return { size: st.size, updatedAt: st.mtime.toISOString() };
  } catch (e) { return null; }
}

// 该 Agent 的全部「原始记忆文件」清单（FR-47）：
// 第一项为入口文件（global 模式下为 .own / original，native 模式下为原生文件），
// 其后为扫描器发现的该 Agent 其他原始记忆文件（自动记忆、规则等），按绝对路径去重。
function listNativeFiles(agentId, ctx) {
  const agent = findAgent(agentId);
  if (!agent || !ctx) return null;
  const entry = resolveNativeFile(agentId, ctx);
  if (!entry) return null;
  const files = [];
  const es = statOf(entry.path);
  files.push({
    path: entry.path,
    label: entry.mode === 'global' ? '切换前的原始全局记忆' : '自带全局记忆',
    kind: 'entry',
    isEntry: true,
    exists: !!es && entry.exists !== false,
    size: es ? es.size : 0,
    updatedAt: es ? es.updatedAt : null
  });
  const seen = new Set([path.resolve(entry.path)]);
  try {
    const scan = scanMemories({ home: ctx.home, masterPath: ctx.masterPath });
    const found = (scan.agents || []).find((a) => a.id === agentId);
    for (const f of (found && found.files) || []) {
      if (f.readOnly) continue; // FR-76：数据库只读导出的自动记忆（伪文件）不可编辑，不进入「编辑自带记忆」列表
      const rp = path.resolve(f.path);
      if (seen.has(rp)) continue;
      seen.add(rp);
      const st = statOf(f.path);
      files.push({
        path: f.path,
        label: f.label || '原始记忆文件',
        kind: f.kind || 'global',
        isEntry: false,
        exists: true,
        size: st ? st.size : (f.size || 0),
        updatedAt: st ? st.updatedAt : null
      });
    }
  } catch (e) { /* 扫描失败不影响入口文件 */ }
  return { ok: true, mode: entry.mode, entryPath: entry.path, entryExists: files[0].exists, files };
}

function readNativeMemory(agentId, ctx, filePath) {
  const list = listNativeFiles(agentId, ctx);
  if (!list) return { ok: false, error: '未知 Agent 或无法解析其记忆路径：' + agentId };
  let target = null;
  if (filePath) {
    const rp = path.resolve(String(filePath));
    target = list.files.find((f) => path.resolve(f.path) === rp) || null;
    if (!target) return { ok: false, error: '该文件不属于此 Agent 的记忆文件：' + filePath };
  } else {
    // 默认：入口文件存在且非空则选入口（兼容既有 .own 行为）；否则选第一份存在的原始记忆文件
    target = list.files.find((f) => f.exists && f.size > 0) || list.files[0];
  }
  let content = '';
  if (target.exists) {
    try { content = fs.readFileSync(target.path, 'utf8'); }
    catch (e) { return { ok: false, error: '读取失败：' + ((e && e.message) || e) }; }
  }
  return {
    ok: true, path: target.path, mode: list.mode, exists: target.exists, content,
    files: list.files, selectedPath: target.path,
    entryPath: list.entryPath, entryExists: list.entryExists
  };
}

function writeNativeMemory(agentId, ctx, content, filePath) {
  if (typeof content !== 'string') return { ok: false, error: '缺少要保存的内容' };
  if (!content.trim()) return { ok: false, error: '内容不能为空' };
  let r;
  if (filePath) {
    const list = listNativeFiles(agentId, ctx);
    if (!list) return { ok: false, error: '未知 Agent 或无法解析其记忆路径：' + agentId };
    const rp = path.resolve(String(filePath));
    const f = list.files.find((x) => path.resolve(x.path) === rp);
    if (!f) return { ok: false, error: '该文件不属于此 Agent 的记忆文件：' + filePath };
    r = { path: f.path, mode: list.mode };
  } else {
    r = resolveNativeFile(agentId, ctx);
    if (!r) return { ok: false, error: '未知 Agent 或无法解析其记忆路径：' + agentId };
  }
  try {
    fs.mkdirSync(path.dirname(r.path), { recursive: true });
    fs.writeFileSync(r.path, content, 'utf8');
  } catch (e) {
    return { ok: false, error: '写入失败：' + ((e && e.message) || e) };
  }
  return { ok: true, path: r.path, mode: r.mode };
}

module.exports = { resolveNativeFile, listNativeFiles, readNativeMemory, writeNativeMemory };
