'use strict';
// 记忆目录布局（FR-79 / FR-80）：
//   <memoryDir>/AGENTS.md          当前全局记忆
//   <memoryDir>/bak/               历次 AGENTS.md 版本（AGENTS-<id>.md + meta/<id>.json + index.json，一直累积、可恢复任意版本）
//   <memoryDir>/sources.json / README.txt
// 纯 Node，可单测；迁移幂等，只移动 / 合并 / 复制，不丢用户数据（冲突时加序号或保留旧目录）
const fs = require('fs');
const path = require('path');
const history = require('./history');
const cfgLib = require('./config');

const OLD_DIR_NAME = 'AgentMemoryHub';
const NEW_DIR_NAME = 'AgentNexus';

function bakDir(memoryDir) { return path.join(memoryDir, 'bak'); }
function legacyHistoryDirs(memoryDir) { return [path.join(memoryDir, '.history'), path.join(memoryDir, 'history')]; }

// 旧备份文件名：AGENTS.md.bak-*、*.bak、*.bak.*、*.snapshot.md（不含 AGENTS.md 本身，也不含新布局 AGENTS-<id>.md）
function isLegacyBackupName(name) {
  if (!name || name === 'AGENTS.md') return false;
  if (/^AGENTS-[A-Za-z0-9_-]+\.md$/.test(name)) return false;
  return /\.bak($|[-.])/i.test(name) || /\.snapshot\.md$/i.test(name);
}

// 旧备份文件名 → 版本 id（如 AGENTS.md.bak-20261218-1955 → 20261218-1955；AGENTS-20261217-manual.snapshot.md → 20261217-manual）
function legacyIdFromName(name) {
  let s = String(name || '');
  s = s.replace(/^AGENTS\.md\.bak-/i, '').replace(/^AGENTS\.md\.bak$/i, '')
    .replace(/^AGENTS-/i, '').replace(/\.snapshot\.md$/i, '').replace(/\.md$/i, '');
  s = s.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return s || ('legacy-' + Date.now());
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

// 目录改名（FR-80）：<parent>/AgentMemoryHub → <parent>/AgentNexus；目标已存在时合并旧目录（不覆盖目标已有文件）
function migrateMemoryDirName(memoryDir) {
  const out = { ok: true, dir: memoryDir, renamed: false, merged: false };
  if (!memoryDir || typeof memoryDir !== 'string') return out;
  if (path.basename(memoryDir) !== OLD_DIR_NAME) return out;
  const target = path.join(path.dirname(memoryDir), NEW_DIR_NAME);
  if (!fs.existsSync(memoryDir)) { if (fs.existsSync(target)) out.dir = target; return out; }
  try {
    if (!fs.existsSync(target)) {
      fs.renameSync(memoryDir, target);
      out.dir = target; out.renamed = true;
      return out;
    }
    mergeMoveDir(memoryDir, target);
    try { if (!fs.readdirSync(memoryDir).length) fs.rmdirSync(memoryDir); } catch (e) { /* ignore */ }
    out.dir = target; out.merged = true;
  } catch (e) {
    out.ok = false; out.error = (e && e.message) || String(e);
  }
  return out;
}

// 把旧 history 目录（.history/ 或 history/）里的 <id>/{AGENTS.md,meta.json} 导入 bak/ 新布局
function importVersionDir(memoryDir, oldDir) {
  if (!fs.existsSync(oldDir)) return { imported: 0, leftover: false };
  let entries = [];
  try { entries = fs.readdirSync(oldDir, { withFileTypes: true }); } catch (e) { entries = []; }
  let imported = 0, skipped = 0;
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const id = e.name;
    const srcMd = path.join(oldDir, id, 'AGENTS.md');
    if (!/^[A-Za-z0-9_-]+$/.test(id) || !fs.existsSync(srcMd)) { skipped++; continue; }
    const dstMd = history.versionPath(memoryDir, id);
    const dstMeta = history.metaPath(memoryDir, id);
    fs.mkdirSync(history.metaDir(memoryDir), { recursive: true });
    if (!fs.existsSync(dstMd)) fs.copyFileSync(srcMd, dstMd);
    if (!fs.existsSync(dstMeta)) {
      let meta = null;
      try { meta = JSON.parse(fs.readFileSync(path.join(oldDir, id, 'meta.json'), 'utf8')); } catch (e2) { meta = null; }
      if (!meta || typeof meta !== 'object') meta = { createdAt: new Date().toISOString(), trigger: 'legacy', note: '从旧 history 目录导入' };
      meta.id = id;
      fs.writeFileSync(dstMeta, JSON.stringify(meta, null, 2), 'utf8');
    }
    imported++;
  }
  // 全部版本都已导入（无跳过项）才删除旧目录，避免丢失无法识别的文件
  if (!skipped) { try { fs.rmSync(oldDir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  return { imported, leftover: skipped > 0 };
}

// 旧备份文件（AGENTS.md.bak-* / *.snapshot.md）转成 bak/ 版本（AGENTS-<id>.md + meta），原文件删除（内容已保留为版本）
function importLegacyBackup(memoryDir, filePath) {
  const name = path.basename(filePath);
  let id = legacyIdFromName(name);
  const base = id;
  let i = 1;
  while (fs.existsSync(history.versionPath(memoryDir, id))) id = `${base}-${i++}`;
  const content = fs.readFileSync(filePath, 'utf8');
  fs.mkdirSync(history.metaDir(memoryDir), { recursive: true });
  fs.writeFileSync(history.versionPath(memoryDir, id), content, 'utf8');
  let st = null;
  try { st = fs.statSync(filePath); } catch (e) { /* ignore */ }
  const meta = {
    id, createdAt: st ? new Date(st.mtimeMs).toISOString() : new Date().toISOString(),
    trigger: 'legacy', usedAI: false, model: null, agentCount: 0, fileCount: 0, parentId: null,
    note: '旧备份文件导入：' + name, pinned: false, redactions: { total: 0, counts: {} }, redactionPreview: []
  };
  fs.writeFileSync(history.metaPath(memoryDir, id), JSON.stringify(meta, null, 2), 'utf8');
  try { fs.rmSync(filePath, { force: true }); } catch (e) { /* ignore */ }
  return id;
}

// 迁移旧布局（幂等）：返回 { ok, versions, legacy, mcpBackups, skillBackups }
//  - .history/ 与 history/ 里的版本导入 bak/AGENTS-<id>.md + bak/meta/<id>.json（旧目录删除）
//  - 根目录与 bak/ 里的旧备份文件（*.bak-* / *.snapshot.md）转成 bak/ 版本
//  - bak/mcp → MCP/.backups；bak/skills → Skills/.backups（bak/ 只放 AGENTS.md 版本）
//  - 旧版 README.txt 自动刷新为新布局说明
function migrateMemoryLayout(memoryDir) {
  const out = { ok: true, versions: 0, legacy: 0, mcpBackups: 0, skillBackups: 0 };
  if (!memoryDir || typeof memoryDir !== 'string') return out;
  try { if (!fs.statSync(memoryDir).isDirectory()) return out; } catch (e) { return out; }

  // 1) 旧 history 目录 → bak/ 版本
  for (const oldDir of legacyHistoryDirs(memoryDir)) {
    const r = importVersionDir(memoryDir, oldDir);
    out.versions += r.imported;
  }

  // 2) 旧备份文件 → bak/ 版本（根目录 + bak/ 内）
  const legacyFiles = [];
  for (const dir of [memoryDir, bakDir(memoryDir)]) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { entries = []; }
    for (const e of entries) {
      if (e.isFile() && isLegacyBackupName(e.name)) legacyFiles.push(path.join(dir, e.name));
    }
  }
  for (const f of legacyFiles) {
    try { importLegacyBackup(memoryDir, f); out.legacy++; } catch (e) { /* ignore */ }
  }
  if (out.versions > 0 || out.legacy > 0) {
    try { history.rebuildIndex(memoryDir); } catch (e) { /* ignore */ }
  }

  // 3) bak/mcp → MCP/.backups；bak/skills → Skills/.backups（bak/ 只放 AGENTS.md 版本）
  const mcpFrom = path.join(bakDir(memoryDir), 'mcp');
  if (fs.existsSync(mcpFrom)) {
    mergeMoveDir(mcpFrom, path.join(memoryDir, 'MCP', '.backups'));
    try { if (!fs.readdirSync(mcpFrom).length) fs.rmdirSync(mcpFrom); } catch (e) { /* ignore */ }
    out.mcpBackups++;
  }
  const skillFrom = path.join(bakDir(memoryDir), 'skills');
  if (fs.existsSync(skillFrom)) {
    mergeMoveDir(skillFrom, path.join(memoryDir, 'Skills', '.backups'));
    try { if (!fs.readdirSync(skillFrom).length) fs.rmdirSync(skillFrom); } catch (e) { /* ignore */ }
    out.skillBackups++;
  }

  // 4) README.txt 若还是旧版说明（旧标题 AgentMemoryHub / 仍提到 history/ / 没写「本地版本备份」），刷新为新布局说明
  const readmePath = path.join(memoryDir, 'README.txt');
  try {
    if (fs.existsSync(readmePath)) {
      const cur = fs.readFileSync(readmePath, 'utf8');
      if (cur.includes('AgentMemoryHub') || cur.includes('history/') || !cur.includes('本地版本备份')) {
        fs.writeFileSync(readmePath, cfgLib.memoryReadmeText(), 'utf8');
      }
    }
  } catch (e) { /* ignore */ }
  return out;
}

module.exports = {
  OLD_DIR_NAME, NEW_DIR_NAME, bakDir, legacyHistoryDirs, isLegacyBackupName, legacyIdFromName,
  migrateMemoryDirName, migrateMemoryLayout
};
