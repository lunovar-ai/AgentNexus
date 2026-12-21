'use strict';
// 版本历史（FR-79 / FR-80）：每次写入通用记忆时把上一版 / 新一版 AGENTS.md 存到 <memoryDir>/bak/
// 目录布局：bak/AGENTS-<id>.md（该版 AGENTS.md 内容）+ bak/meta/<id>.json（元数据）+ bak/index.json（索引）
// 历次版本一直累积、不自动清理（historyKeep <= 0 表示永不清理），可随时在版本历史中对比 / 回滚到任意版本
// 全部本地文件，不引入数据库，不上传任何服务器
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function historyDir(memoryDir) { return path.join(memoryDir, 'bak'); }
function metaDir(memoryDir) { return path.join(historyDir(memoryDir), 'meta'); }
function indexPath(memoryDir) { return path.join(historyDir(memoryDir), 'index.json'); }
function versionPath(memoryDir, id) { return path.join(historyDir(memoryDir), `AGENTS-${id}.md`); }
function metaPath(memoryDir, id) { return path.join(metaDir(memoryDir), `${id}.json`); }
function isValidId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id); }

function initHistory(memoryDir) { fs.mkdirSync(metaDir(memoryDir), { recursive: true }); }

function makeVersionId(memoryDir, now) {
  const d = now instanceof Date && !isNaN(d_getTime(now)) ? now : new Date();
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  for (let i = 0; i < 20; i++) {
    const id = `${stamp}-${crypto.randomBytes(2).toString('hex')}`;
    if (!fs.existsSync(versionPath(memoryDir, id))) return id;
  }
  return `${stamp}-${crypto.randomBytes(4).toString('hex')}`;
}

function d_getTime(d) { try { return d.getTime(); } catch (e) { return NaN; } }

// 统一 meta 字段，缺省值补齐（只存统计与打码预览，不存敏感原文）
function normalizeMeta(raw, fallbackId) {
  const m = raw || {};
  const red = m.redactions && typeof m.redactions === 'object' ? m.redactions : {};
  return {
    id: m.id || fallbackId || null,
    createdAt: m.createdAt || new Date().toISOString(),
    trigger: m.trigger || 'manual',
    usedAI: !!m.usedAI,
    model: m.model || null,
    agentCount: Number(m.agentCount) || 0,
    fileCount: Number(m.fileCount) || 0,
    parentId: m.parentId || null,
    note: m.note || '',
    pinned: !!m.pinned,
    redactions: {
      total: Number(red.total) || 0,
      counts: red.counts && typeof red.counts === 'object' ? red.counts : {}
    },
    redactionPreview: Array.isArray(m.redactionPreview) ? m.redactionPreview : []
  };
}

function sortDesc(list) {
  return list.slice().sort((a, b) => {
    if (a.createdAt === b.createdAt) return String(b.id).localeCompare(String(a.id));
    return String(b.createdAt).localeCompare(String(a.createdAt));
  });
}

function writeIndex(memoryDir, list) {
  fs.mkdirSync(historyDir(memoryDir), { recursive: true });
  fs.writeFileSync(indexPath(memoryDir), JSON.stringify(sortDesc(list), null, 2), 'utf8');
}

// index.json 损坏或缺失时，从 bak/meta/*.json 重建
function rebuildIndex(memoryDir) {
  const dir = metaDir(memoryDir);
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; }
  const list = [];
  for (const e of entries) {
    if (!e.isFile() || !/\.json$/i.test(e.name)) continue;
    const id = e.name.replace(/\.json$/i, '');
    if (!isValidId(id)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, e.name), 'utf8'));
      list.push(normalizeMeta(meta, id));
    } catch (e2) { /* 跳过损坏 meta */ }
  }
  const sorted = sortDesc(list);
  try { writeIndex(memoryDir, sorted); } catch (e3) { /* ignore */ }
  return sorted;
}

// 版本列表：按 createdAt 倒序；索引不可用时自动重建
function listVersions(memoryDir) {
  const dir = historyDir(memoryDir);
  if (!fs.existsSync(dir)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(indexPath(memoryDir), 'utf8'));
    if (!Array.isArray(raw)) return rebuildIndex(memoryDir);
    return sortDesc(raw.map((m) => normalizeMeta(m)));
  } catch (e) {
    return rebuildIndex(memoryDir);
  }
}

// 创建一个版本快照：写 bak/AGENTS-<id>.md + bak/meta/<id>.json，并更新 bak/index.json
function createSnapshot(memoryDir, content, meta) {
  if (typeof content !== 'string') throw new Error('createSnapshot 缺少内容');
  initHistory(memoryDir);
  const m = normalizeMeta(meta);
  const id = makeVersionId(memoryDir, m.createdAt ? new Date(m.createdAt) : new Date());
  fs.writeFileSync(versionPath(memoryDir, id), content, 'utf8');
  m.id = id;
  fs.writeFileSync(metaPath(memoryDir, id), JSON.stringify(m, null, 2), 'utf8');
  const list = listVersions(memoryDir);
  list.unshift(m);
  writeIndex(memoryDir, list);
  return { id, meta: m };
}

function readVersion(memoryDir, id) {
  if (!isValidId(id)) return null;
  try {
    const content = fs.readFileSync(versionPath(memoryDir, id), 'utf8');
    let meta;
    try { meta = normalizeMeta(JSON.parse(fs.readFileSync(metaPath(memoryDir, id), 'utf8')), id); }
    catch (e) { meta = normalizeMeta({ id }); }
    meta.id = id;
    return { meta, content };
  } catch (e) { return null; }
}

// 清理：keep <= 0 表示永不清理（FR-80：历次版本一直累积）；keep > 0 时保留最新 keep 个未置顶版本 + 全部置顶版本，永不删除当前（最新）版本
function pruneVersions(memoryDir, keep) {
  const k = Number(keep);
  if (!Number.isFinite(k) || k <= 0) return { removed: [] };
  const limit = Math.floor(k);
  const list = listVersions(memoryDir);
  if (list.length <= limit) return { removed: [] };
  const keepIds = new Set([list[0].id]);
  let keptUnpinned = 0;
  for (const v of list) {
    if (v.pinned) { keepIds.add(v.id); continue; }
    if (keptUnpinned < limit) { keptUnpinned++; keepIds.add(v.id); }
  }
  const removed = [];
  const remaining = [];
  for (const v of list) {
    if (keepIds.has(v.id)) { remaining.push(v); continue; }
    try { fs.rmSync(versionPath(memoryDir, v.id), { force: true }); } catch (e) { /* ignore */ }
    try { fs.rmSync(metaPath(memoryDir, v.id), { force: true }); } catch (e) { /* ignore */ }
    removed.push(v.id);
  }
  if (removed.length) writeIndex(memoryDir, remaining);
  return { removed };
}

// 写入通用记忆：先把上一版 / 当前主文件存成 bak 版本 -> 写新版本 -> 原子写主文件
// 任一步失败都不会覆盖主文件；返回新版本 { id, meta }
function writeWithHistory(opts) {
  const { memoryDir, masterPath, content, meta, keep } = opts || {};
  if (!memoryDir || !masterPath) throw new Error('writeWithHistory 缺少 memoryDir 或 masterPath');
  if (typeof content !== 'string') throw new Error('writeWithHistory 缺少 content');
  initHistory(memoryDir);
  const list = listVersions(memoryDir);
  const latest = list[0] || null;
  let current = null;
  try { current = fs.readFileSync(masterPath, 'utf8'); } catch (e) { current = null; }
  if (current !== null && current !== '') {
    let latestContent = null;
    if (latest) { const v = readVersion(memoryDir, latest.id); latestContent = v ? v.content : null; }
    if (latestContent !== current) {
      // EX-6：主文件与最新版本不一致（用户手动改过 / 旧版本升级），先把当前（上一版）内容存进 bak
      createSnapshot(memoryDir, current, {
        trigger: 'snapshot', usedAI: false, model: null,
        note: '整理前自动保存上一版（主文件与最新版本不一致）',
        createdAt: new Date(Date.now() - 1000).toISOString(),
        agentCount: meta && meta.agentCount, fileCount: meta && meta.fileCount
      });
    }
  }
  const newMeta = Object.assign({}, meta || {}, { parentId: (meta && meta.parentId) || (latest ? latest.id : null) });
  const snap = createSnapshot(memoryDir, content, newMeta);
  try {
    fs.mkdirSync(path.dirname(masterPath), { recursive: true });
    const tmp = masterPath + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, masterPath);
  } catch (e) {
    // 主文件写入失败：撤销刚创建的新版本，保持历史与主文件一致
    try { fs.rmSync(versionPath(memoryDir, snap.id), { force: true }); } catch (e2) { /* ignore */ }
    try { fs.rmSync(metaPath(memoryDir, snap.id), { force: true }); } catch (e2) { /* ignore */ }
    try { writeIndex(memoryDir, listVersions(memoryDir).filter((v) => v.id !== snap.id)); } catch (e3) { /* ignore */ }
    throw e;
  }
  try { pruneVersions(memoryDir, keep === undefined ? (meta && meta.keep) : keep); } catch (e) { /* 清理失败不影响写入 */ }
  return snap;
}

// 回滚到指定版本：以目标版本内容产生一个新版本（历史只增不减），并把通用模式入口重新指向
function rollbackTo(opts) {
  const { memoryDir, id, masterPath, ctx } = opts || {};
  const target = readVersion(memoryDir, id);
  if (!target) return { ok: false, error: '版本不存在：' + id };
  let snap;
  try {
    snap = writeWithHistory({
      memoryDir, masterPath, content: target.content,
      meta: {
        trigger: 'rollback', usedAI: target.meta.usedAI, model: target.meta.model,
        agentCount: target.meta.agentCount, fileCount: target.meta.fileCount,
        note: '回滚至 ' + id,
        redactions: target.meta.redactions, redactionPreview: target.meta.redactionPreview
      }
    });
  } catch (e) {
    return { ok: false, error: '回滚失败：' + (e.message || e) };
  }
  let repointed = [];
  if (ctx) {
    try { repointed = require('./switcher').repoint(ctx); } catch (e) { repointed = []; }
  }
  return { ok: true, version: snap, repointed };
}

// 更换存放目录时迁移版本历史（FR-35）：复制旧目录 bak/ 中目标不存在的版本文件（AGENTS-*.md 与 meta/*.json），
// 不覆盖目标已有版本，合并后重建 index.json；旧目录历史保留不删
function migrateHistory(oldMemoryDir, newMemoryDir) {
  if (!oldMemoryDir || !newMemoryDir) return { ok: false, error: '缺少目录' };
  const src = historyDir(oldMemoryDir);
  const dst = historyDir(newMemoryDir);
  if (path.resolve(src) === path.resolve(dst)) {
    return { ok: true, copied: 0, total: listVersions(newMemoryDir).length, skipped: true };
  }
  if (!fs.existsSync(src)) {
    return { ok: true, copied: 0, total: listVersions(newMemoryDir).length, skipped: true };
  }
  try {
    fs.mkdirSync(metaDir(newMemoryDir), { recursive: true });
    let copied = 0;
    const entries = fs.readdirSync(src, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isFile()) continue;
      const m = e.name.match(/^AGENTS-(.+)\.md$/);
      if (!m || !isValidId(m[1])) continue;
      const to = path.join(dst, e.name);
      if (fs.existsSync(to)) continue; // 目标已有同版本，不覆盖
      fs.copyFileSync(path.join(src, e.name), to);
      const metaFrom = path.join(src, 'meta', `${m[1]}.json`);
      const metaTo = metaPath(newMemoryDir, m[1]);
      if (fs.existsSync(metaFrom) && !fs.existsSync(metaTo)) fs.copyFileSync(metaFrom, metaTo);
      copied++;
    }
    const merged = rebuildIndex(newMemoryDir);
    return { ok: true, copied, total: merged.length };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
}

module.exports = {
  historyDir, metaDir, indexPath, versionPath, metaPath, initHistory, createSnapshot, listVersions, readVersion, rebuildIndex,
  pruneVersions, writeWithHistory, rollbackTo, migrateHistory
};
