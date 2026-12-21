'use strict';
// 记忆目录布局（FR-79）：当前全局记忆 + history/（版本快照）+ bak/（备份）统一放在 <memoryDir> 下
// 纯 Node，可单测；migrateMemoryLayout 幂等，只移动 / 合并，不删除用户数据（冲突时加序号或整体移入 bak/ 保留）
const fs = require('fs');
const path = require('path');
const history = require('./history');
const cfgLib = require('./config');

function bakDir(memoryDir) { return path.join(memoryDir, 'bak'); }
function legacyHistoryDir(memoryDir) { return path.join(memoryDir, '.history'); }
function skillsBakDir(memoryDir) { return path.join(memoryDir, 'bak', 'skills'); }
function mcpBakDir(memoryDir, agentId) {
  return agentId ? path.join(memoryDir, 'bak', 'mcp', agentId) : path.join(memoryDir, 'bak', 'mcp');
}

// 根目录旧备份文件名：AGENTS.md.bak-*、*.bak、*.bak.*、*.snapshot.md（不含 AGENTS.md 本身）
function isLegacyBackupName(name) {
  if (!name || name === 'AGENTS.md') return false;
  return /\.bak($|[-.])/i.test(name) || /\.snapshot\.md$/i.test(name);
}

function uniquePath(dest) {
  if (!fs.existsSync(dest)) return dest;
  let i = 1;
  const base = dest;
  let cur = dest;
  while (fs.existsSync(cur)) cur = `${base}-${i++}`;
  return cur;
}

// 把 src（文件或目录）移动到 dstDir 下，保留原名；重名加序号，不覆盖
function moveInto(src, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  const dest = uniquePath(path.join(dstDir, path.basename(src)));
  fs.renameSync(src, dest);
  return dest;
}

// 递归合并目录：把 srcDir 的内容并入 dstDir（同名目录继续合并，同名文件加序号保留），完成后清理空 srcDir
function mergeMoveDir(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  let entries = [];
  try { entries = fs.readdirSync(srcDir, { withFileTypes: true }); } catch (e) { return; }
  for (const e of entries) {
    const s = path.join(srcDir, e.name);
    const d = path.join(dstDir, e.name);
    let dIsDir = false;
    try { dIsDir = fs.statSync(d).isDirectory(); } catch (e2) { dIsDir = false; }
    if (e.isDirectory() && dIsDir) mergeMoveDir(s, d);
    else if (!fs.existsSync(d)) fs.renameSync(s, d);
    else fs.renameSync(s, uniquePath(d));
  }
  try { if (!fs.readdirSync(srcDir).length) fs.rmdirSync(srcDir); } catch (e3) { /* ignore */ }
}

function stamp() { return new Date().toISOString().replace(/[:.]/g, '-'); }

// 迁移旧布局（幂等）：返回 { ok, history: ''|'renamed'|'merged', backups, mcpBackups, skillBackups }
function migrateMemoryLayout(memoryDir) {
  const out = { ok: true, history: '', backups: 0, mcpBackups: 0, skillBackups: 0 };
  if (!memoryDir || typeof memoryDir !== 'string') return out;
  try { if (!fs.statSync(memoryDir).isDirectory()) return out; } catch (e) { return out; }
  const bak = bakDir(memoryDir);

  // 1) 版本快照目录：.history/ → history/
  const oldH = legacyHistoryDir(memoryDir);
  const newH = history.historyDir(memoryDir);
  if (fs.existsSync(oldH)) {
    if (!fs.existsSync(newH)) {
      fs.renameSync(oldH, newH);
      out.history = 'renamed';
    } else {
      let entries = [];
      try { entries = fs.readdirSync(oldH, { withFileTypes: true }); } catch (e) { entries = []; }
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const s = path.join(oldH, e.name);
        const d = path.join(newH, e.name);
        if (!fs.existsSync(d)) fs.renameSync(s, d);
      }
      try { history.rebuildIndex(memoryDir); } catch (e) { /* ignore */ }
      // 旧 .history 剩余内容（index.json / 同名冲突版本）整体保留到 bak/legacy-history-<stamp>
      moveInto(oldH, bak);
      const leftover = path.join(bak, path.basename(oldH));
      if (fs.existsSync(leftover)) fs.renameSync(leftover, uniquePath(path.join(bak, 'legacy-history-' + stamp())));
      out.history = 'merged';
    }
  }

  // 2) 根目录旧备份文件 → bak/
  let rootEntries = [];
  try { rootEntries = fs.readdirSync(memoryDir, { withFileTypes: true }); } catch (e) { rootEntries = []; }
  for (const e of rootEntries) {
    if (!e.isFile() || !isLegacyBackupName(e.name)) continue;
    moveInto(path.join(memoryDir, e.name), bak);
    out.backups++;
  }

  // 3) MCP/.backups → bak/mcp；Skills/.backups → bak/skills
  const mcpOld = path.join(memoryDir, 'MCP', '.backups');
  if (fs.existsSync(mcpOld)) {
    mergeMoveDir(mcpOld, mcpBakDir(memoryDir));
    try { if (!fs.readdirSync(mcpOld).length) fs.rmdirSync(mcpOld); } catch (e) { /* ignore */ }
    out.mcpBackups++;
  }
  const skillOld = path.join(memoryDir, 'Skills', '.backups');
  if (fs.existsSync(skillOld)) {
    mergeMoveDir(skillOld, skillsBakDir(memoryDir));
    try { if (!fs.readdirSync(skillOld).length) fs.rmdirSync(skillOld); } catch (e) { /* ignore */ }
    out.skillBackups++;
  }
  // 4) README.txt 若还是旧版说明（不含 history/），刷新为新布局说明
  const readmePath = path.join(memoryDir, 'README.txt');
  try {
    if (fs.existsSync(readmePath) && !fs.readFileSync(readmePath, 'utf8').includes('history/')) {
      fs.writeFileSync(readmePath, cfgLib.memoryReadmeText(), 'utf8');
    }
  } catch (e) { /* ignore */ }
  return out;
}

module.exports = { bakDir, legacyHistoryDir, skillsBakDir, mcpBakDir, isLegacyBackupName, migrateMemoryLayout };
