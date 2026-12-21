'use strict';
// 记忆目录布局（FR-79 / FR-80 / FR-81）：
//   <memoryDir>/AGENTS.md            当前全局记忆
//   <memoryDir>/bak/                 只放 AGENTS.md 历次版本：AGENTS-<YYYY-MM-DD_HHmmss>.md（文件名即修改时间）
//   <memoryDir>/.history-index.json  版本元数据索引（隐藏文件，丢失时按 bak/ 文件名自动重建）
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

function pad2(n) { return String(n).padStart(2, '0'); }
function localId(d) {
  const t = d instanceof Date && !isNaN(d.getTime()) ? d : new Date();
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}_${pad2(t.getHours())}${pad2(t.getMinutes())}${pad2(t.getSeconds())}`;
}
// 新命名：AGENTS-YYYY-MM-DD_HHmmss.md（同一秒冲突时带 -2、-3 后缀）
function isReadableId(id) { return /^\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?$/.test(String(id || '')); }

// 旧版本 id → 新可读 id：优先取旧 id 里的日期时间（20261218-203747-7873 → 2026-12-18_203747），
// 否则用 meta.createdAt，再否则用文件 mtime / 当前时间
function readableIdFromOld(oldId, meta, filePath) {
  const s = String(oldId || '');
  let m = s.match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})?(?:-|$)/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}_${m[4]}${m[5]}${m[6] || '00'}`;
  m = s.match(/^(\d{4})(\d{2})(\d{2})(?:-|$)/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}_000000`;
  if (meta && meta.createdAt) { const d = new Date(meta.createdAt); if (!isNaN(d.getTime())) return localId(d); }
  if (filePath) { try { return localId(fs.statSync(filePath).mtime); } catch (e) { /* ignore */ } }
  return localId(new Date());
}

// 旧备份文件名：AGENTS.md.bak-*、*.bak、*.bak.*、*.snapshot.md（不含 AGENTS.md 本身）
function isLegacyBackupName(name) {
  if (!name || name === 'AGENTS.md') return false;
  if (/^AGENTS-[A-Za-z0-9_-]+\.md$/.test(name)) return false;
  return /\.bak($|[-.])/i.test(name) || /\.snapshot\.md$/i.test(name);
}

// 旧备份文件名 → 旧版本 id（如 AGENTS.md.bak-20261218-1955 → 20261218-1955；AGENTS-20261217-manual.snapshot.md → 20261217-manual）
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

// 默认目录位置迁移（FR-80 / FR-82）：旧默认位置 ~/Documents/AgentMemoryHub、~/Documents/AgentNexus → ~/AgentNexus
// 目标不存在时整体改名；目标已存在时合并旧目录（不覆盖目标已有文件，冲突加序号）；只处理旧默认位置，用户自定义目录不动
function migrateMemoryDirLocation(memoryDir, home) {
  const out = { ok: true, dir: memoryDir, moved: false, merged: false };
  if (!memoryDir || typeof memoryDir !== 'string' || !home) return out;
  const rp = (p) => { try { return path.resolve(p); } catch (e) { return String(p); } };
  const target = path.join(home, NEW_DIR_NAME);
  const legacyDirs = [path.join(home, 'Documents', OLD_DIR_NAME), path.join(home, 'Documents', NEW_DIR_NAME)];
  const isLegacy = legacyDirs.some((d) => rp(d) === rp(memoryDir));
  if (!isLegacy || rp(memoryDir) === rp(target)) return out;
  try {
    if (!fs.existsSync(memoryDir)) { if (fs.existsSync(target)) out.dir = target; return out; }
    if (!fs.existsSync(target)) {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(memoryDir, target);
      out.dir = target; out.moved = true;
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

// 把一个版本写进 bak/ 新命名（AGENTS-<YYYY-MM-DD_HHmmss>.md），返回带新 id 的 meta
function addVersion(memoryDir, content, meta, oldId, filePath) {
  fs.mkdirSync(history.historyDir(memoryDir), { recursive: true });
  const baseId = isReadableId(oldId) ? oldId : readableIdFromOld(oldId, meta, filePath);
  let id = baseId, i = 2;
  while (fs.existsSync(history.versionPath(memoryDir, id))) id = `${baseId}-${i++}`;
  fs.writeFileSync(history.versionPath(memoryDir, id), content, 'utf8');
  const m = Object.assign({}, meta || {}, { id });
  if (!m.createdAt) {
    const d = history.parseVersionId(id);
    m.createdAt = d ? d.toISOString() : new Date().toISOString();
  }
  return m;
}

// 迁移旧布局（幂等）：返回 { ok, versions, legacy, mcpBackups, skillBackups }
//  - 旧 .history/ 与 history/ 里的版本 → bak/AGENTS-<YYYY-MM-DD_HHmmss>.md（元数据保留）
//  - bak/ 里旧命名的 AGENTS-<旧id>.md（+ 旧 bak/meta/<id>.json）→ 改成带修改时间的文件名
//  - 根目录与 bak/ 里的旧备份文件（*.bak-* / *.snapshot.md）→ bak/ 版本（trigger: legacy）
//  - 元数据统一并入 <memoryDir>/.history-index.json；bak/ 里只留 AGENTS-*.md 文件
//  - bak/mcp → MCP/.backups；bak/skills → Skills/.backups；旧版 README.txt 刷新
function migrateMemoryLayout(memoryDir) {
  const out = { ok: true, versions: 0, legacy: 0, mcpBackups: 0, skillBackups: 0 };
  if (!memoryDir || typeof memoryDir !== 'string') return out;
  try { if (!fs.statSync(memoryDir).isDirectory()) return out; } catch (e) { return out; }

  const collected = [];
  // 0) 读取现有索引（新 .history-index.json 或旧 bak/index.json）保留元数据
  const metaById = new Map();
  for (const src of [history.indexPath(memoryDir), path.join(bakDir(memoryDir), 'index.json')]) {
    try {
      const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
      if (Array.isArray(raw)) for (const m of raw) { if (m && m.id) metaById.set(String(m.id), m); }
    } catch (e) { /* ignore */ }
  }

  // 1) 旧 history 目录（.history/、history/）→ bak/ 新命名
  for (const oldDir of legacyHistoryDirs(memoryDir)) {
    if (!fs.existsSync(oldDir)) continue;
    let entries = [];
    try { entries = fs.readdirSync(oldDir, { withFileTypes: true }); } catch (e) { entries = []; }
    let skipped = 0;
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const oldId = e.name;
      const srcMd = path.join(oldDir, oldId, 'AGENTS.md');
      if (!/^[A-Za-z0-9_-]+$/.test(oldId) || !fs.existsSync(srcMd)) { skipped++; continue; }
      let meta = metaById.get(oldId) || null;
      if (!meta) { try { meta = JSON.parse(fs.readFileSync(path.join(oldDir, oldId, 'meta.json'), 'utf8')); } catch (e2) { meta = null; } }
      collected.push(addVersion(memoryDir, fs.readFileSync(srcMd, 'utf8'), meta, oldId, srcMd));
      out.versions++;
    }
    // 全部版本都已导入（无跳过项）才删除旧目录，避免丢失无法识别的文件
    if (!skipped) { try { fs.rmSync(oldDir, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
  }

  // 2) bak/ 里旧命名版本（如 AGENTS-20261218-203747-7873.md）→ 改成带修改时间的文件名
  let bakEntries = [];
  try { bakEntries = fs.readdirSync(bakDir(memoryDir), { withFileTypes: true }); } catch (e) { bakEntries = []; }
  for (const e of bakEntries) {
    if (!e.isFile()) continue;
    const mm = e.name.match(/^AGENTS-(.+)\.md$/);
    if (!mm) continue;
    const oldId = mm[1];
    if (!/^[A-Za-z0-9_-]+$/.test(oldId) || isReadableId(oldId)) continue;
    const filePath = path.join(bakDir(memoryDir), e.name);
    let meta = metaById.get(oldId) || null;
    if (!meta) { try { meta = JSON.parse(fs.readFileSync(path.join(bakDir(memoryDir), 'meta', oldId + '.json'), 'utf8')); } catch (e2) { meta = null; } }
    const newMeta = addVersion(memoryDir, fs.readFileSync(filePath, 'utf8'), meta, oldId, filePath);
    try { fs.rmSync(filePath, { force: true }); } catch (e3) { /* ignore */ }
    collected.push(newMeta);
    out.versions++;
  }
  // 清理旧的 bak/meta 与 bak/index.json（bak/ 只留 AGENTS-*.md）
  try { const md = path.join(bakDir(memoryDir), 'meta'); if (fs.existsSync(md)) fs.rmSync(md, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  try { const oi = path.join(bakDir(memoryDir), 'index.json'); if (fs.existsSync(oi)) fs.rmSync(oi, { force: true }); } catch (e) { /* ignore */ }

  // 3) 旧备份文件（根目录 + bak/ 里的 *.bak-* / *.snapshot.md）→ bak/ 版本（trigger: legacy）
  const legacyFiles = [];
  for (const dir of [memoryDir, bakDir(memoryDir)]) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { entries = []; }
    for (const e of entries) {
      if (e.isFile() && isLegacyBackupName(e.name)) legacyFiles.push(path.join(dir, e.name));
    }
  }
  for (const f of legacyFiles) {
    try {
      const name = path.basename(f);
      let st = null;
      try { st = fs.statSync(f); } catch (e) { /* ignore */ }
      const meta = {
        createdAt: st ? new Date(st.mtimeMs).toISOString() : new Date().toISOString(),
        trigger: 'legacy', usedAI: false, model: null, agentCount: 0, fileCount: 0, parentId: null,
        note: '旧备份文件导入：' + name, pinned: false, redactions: { total: 0, counts: {} }, redactionPreview: []
      };
      collected.push(addVersion(memoryDir, fs.readFileSync(f, 'utf8'), meta, legacyIdFromName(name), f));
      try { fs.rmSync(f, { force: true }); } catch (e) { /* ignore */ }
      out.legacy++;
    } catch (e) { /* ignore */ }
  }

  // 4) 元数据并入索引（.history-index.json）
  if (collected.length) { try { history.mergeIndex(memoryDir, collected); } catch (e) { /* ignore */ } }

  // 5) bak/mcp → MCP/.backups；bak/skills → Skills/.backups（bak/ 只放 AGENTS.md 版本）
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

  // 6) README.txt 若还是旧版说明（旧标题 AgentMemoryHub / 仍提到 history/ / 没写「本地版本备份」），刷新为新布局说明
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
  OLD_DIR_NAME, NEW_DIR_NAME, bakDir, legacyHistoryDirs, isLegacyBackupName, legacyIdFromName, isReadableId, readableIdFromOld,
  migrateMemoryDirLocation, migrateMemoryLayout
};
