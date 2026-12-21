'use strict';
// 版本历史（FR-79 / FR-80 / FR-81）：每次写入通用记忆时把上一版 / 新一版 AGENTS.md 存到 <memoryDir>/bak/
// bak/ 里只放 AGENTS.md 历次版本：AGENTS-<YYYY-MM-DD_HHmmss>.md（文件名即修改时间，秒级；同一秒重名加 -2、-3）
// 版本元数据（触发方式 / 模型 / 脱敏统计 / 置顶 / 备注）集中放在隐藏文件 <memoryDir>/.history-index.json；丢失时按 bak/ 文件名自动重建
// 历次版本一直累积、不自动清理（historyKeep <= 0 表示永不清理），可随时在版本历史中对比 / 回滚到任意版本
// 全部本地文件，不引入数据库，不上传任何服务器
const fs = require('fs');
const path = require('path');

function historyDir(memoryDir) { return path.join(memoryDir, 'bak'); }
function indexPath(memoryDir) { return path.join(memoryDir, '.history-index.json'); }
function versionPath(memoryDir, id) { return path.join(historyDir(memoryDir), `AGENTS-${id}.md`); }
function isValidId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id); }

function pad2(n) { return String(n).padStart(2, '0'); }
// 版本 id = 本地时间 YYYY-MM-DD_HHmmss（直接作为 bak/ 文件名中的时间）
function formatVersionId(d) {
  const t = d instanceof Date && !isNaN(d.getTime()) ? d : new Date();
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}_${pad2(t.getHours())}${pad2(t.getMinutes())}${pad2(t.getSeconds())}`;
}
function parseVersionId(id) {
  const m = String(id || '').match(/^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return isNaN(d.getTime()) ? null : d;
}

function initHistory(memoryDir) { fs.mkdirSync(historyDir(memoryDir), { recursive: true }); }

function makeVersionId(memoryDir, now) {
  const base = formatVersionId(now);
  let id = base;
  let i = 2;
  while (fs.existsSync(versionPath(memoryDir, id))) id = `${base}-${i++}`;
  return id;
}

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
  fs.mkdirSync(memoryDir, { recursive: true });
  fs.writeFileSync(indexPath(memoryDir), JSON.stringify(sortDesc(list), null, 2), 'utf8');
}

function loadIndexRaw(memoryDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(indexPath(memoryDir), 'utf8'));
    return Array.isArray(raw) ? raw : null;
  } catch (e) { return null; }
}

// 扫描 bak/ 里的 AGENTS-*.md，返回版本 id 列表
function scanVersionIds(memoryDir) {
  let entries = [];
  try { entries = fs.readdirSync(historyDir(memoryDir), { withFileTypes: true }); } catch (e) { return []; }
  const out = [];
  for (const e of entries) {
    if (!e.isFile()) continue;
    const m = e.name.match(/^AGENTS-(.+)\.md$/);
    if (!m || !isValidId(m[1])) continue;
    out.push(m[1]);
  }
  return out;
}

// 没有索引记录时的默认 meta：时间取自文件名里的时间，取不到用文件 mtime
function defaultMetaFor(memoryDir, id) {
  const d = parseVersionId(id);
  let createdAt;
  if (d) createdAt = d.toISOString();
  else {
    try { createdAt = fs.statSync(versionPath(memoryDir, id)).mtime.toISOString(); }
    catch (e) { createdAt = new Date().toISOString(); }
  }
  return normalizeMeta({ id, createdAt, trigger: 'manual' }, id);
}

// 合并写入索引条目（layout.js 迁移旧版本时用）：已有同 id 的以新条目为准，其余保留
function mergeIndex(memoryDir, metas) {
  const cur = loadIndexRaw(memoryDir) || [];
  const map = new Map();
  for (const m of cur) { const n = normalizeMeta(m); if (n.id) map.set(n.id, n); }
  for (const m of metas || []) { const n = normalizeMeta(m); if (n.id) map.set(n.id, n); }
  writeIndex(memoryDir, Array.from(map.values()));
}

// 版本列表：按 createdAt 倒序；以 bak/ 实际文件为准，索引缺失 / 损坏 / 有新文件时自动补齐或重建
function listVersions(memoryDir) {
  const dir = historyDir(memoryDir);
  if (!fs.existsSync(dir)) return [];
  const files = scanVersionIds(memoryDir);
  const raw = loadIndexRaw(memoryDir);
  const byId = new Map();
  if (raw) for (const m of raw) { const n = normalizeMeta(m); if (n.id) byId.set(n.id, n); }
  const list = files.map((id) => {
    const meta = byId.get(id) || defaultMetaFor(memoryDir, id);
    meta.id = id;
    return meta;
  });
  // 索引缺失 / 损坏，或 bak/ 里有索引未记录的文件（如手动放进来的 AGENTS-xxx.md）→ 重建索引
  const needRebuild = !raw || list.some((v) => !byId.has(v.id)) || byId.size !== list.length;
  const sorted = sortDesc(list);
  if (needRebuild) { try { writeIndex(memoryDir, sorted); } catch (e) { /* ignore */ } }
  return sorted;
}

// 创建一个版本快照：写 bak/AGENTS-<YYYY-MM-DD_HHmmss>.md，并把元数据并入 .history-index.json
function createSnapshot(memoryDir, content, meta) {
  if (typeof content !== 'string') throw new Error('createSnapshot 缺少内容');
  initHistory(memoryDir);
  const m = normalizeMeta(meta);
  const id = makeVersionId(memoryDir, m.createdAt ? new Date(m.createdAt) : new Date());
  fs.writeFileSync(versionPath(memoryDir, id), content, 'utf8');
  m.id = id;
  const list = listVersions(memoryDir).filter((v) => v.id !== id);
  list.unshift(m);
  writeIndex(memoryDir, list);
  return { id, meta: m };
}

function readVersion(memoryDir, id) {
  if (!isValidId(id)) return null;
  let content;
  try { content = fs.readFileSync(versionPath(memoryDir, id), 'utf8'); } catch (e) { return null; }
  let meta = null;
  const raw = loadIndexRaw(memoryDir);
  if (raw) for (const m of raw) { const n = normalizeMeta(m); if (n.id === id) { meta = n; break; } }
  if (!meta) meta = defaultMetaFor(memoryDir, id);
  meta.id = id;
  return { meta, content };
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

// 更换存放目录时迁移版本历史（FR-35）：复制旧目录 bak/ 中目标不存在的版本文件 AGENTS-*.md，合并索引；
// 不覆盖目标已有版本；旧目录历史保留不删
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
    fs.mkdirSync(dst, { recursive: true });
    const oldRaw = loadIndexRaw(oldMemoryDir) || [];
    const oldById = new Map();
    for (const m of oldRaw) { const n = normalizeMeta(m); if (n.id) oldById.set(n.id, n); }
    let copied = 0;
    const collected = [];
    for (const id of scanVersionIds(oldMemoryDir)) {
      const to = versionPath(newMemoryDir, id);
      if (!fs.existsSync(to)) { fs.copyFileSync(versionPath(oldMemoryDir, id), to); copied++; }
      collected.push(oldById.get(id) || defaultMetaFor(oldMemoryDir, id));
    }
    if (collected.length) mergeIndex(newMemoryDir, collected);
    const merged = listVersions(newMemoryDir);
    return { ok: true, copied, total: merged.length };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
}

// 删除单个版本（FR-83）：把 bak/AGENTS-<id>.md 移入系统废纸篓（可还原），并从 .history-index.json 移除记录；绝不永久删除
async function deleteVersion(opts) {
  const { memoryDir, id, trashOpts } = opts || {};
  if (!memoryDir || !isValidId(id)) return { ok: false, error: '版本不存在：' + id };
  const file = versionPath(memoryDir, id);
  if (!fs.existsSync(file)) return { ok: false, error: '版本不存在：' + id };
  const trash = require('./trash');
  const r = await trash.moveToTrash(file, trashOpts || {});
  if (!r.ok) return { ok: false, error: r.error || '移入废纸篓失败' };
  try {
    const cur = loadIndexRaw(memoryDir) || [];
    writeIndex(memoryDir, cur.filter((m) => m && m.id !== id));
  } catch (e) { /* ignore */ }
  return { ok: true, id, fileName: path.basename(file), trash: { from: r.from, to: r.to, trashDir: r.trashDir, platform: r.platform } };
}

// 从废纸篓恢复被删除的版本（FR-83）：还原 bak/AGENTS-<id>.md 并恢复元数据
async function restoreVersion(opts) {
  const { memoryDir, id, trashPath, meta, trashOpts } = opts || {};
  if (!memoryDir || !isValidId(id)) return { ok: false, error: '版本不存在：' + id };
  if (!trashPath) return { ok: false, error: '缺少废纸篓路径，无法恢复' };
  const trash = require('./trash');
  const to = versionPath(memoryDir, id);
  const r = trash.restoreFromTrash(String(trashPath), to, trashOpts || {});
  if (!r.ok) return { ok: false, error: r.error || '恢复失败' };
  const m = Object.assign({}, meta || {}, { id });
  if (!m.createdAt) { const d = parseVersionId(id); m.createdAt = d ? d.toISOString() : new Date().toISOString(); }
  try { mergeIndex(memoryDir, [m]); } catch (e) { /* ignore */ }
  return { ok: true, id, restored: { from: r.from, to: r.to } };
}

module.exports = {
  historyDir, indexPath, versionPath, formatVersionId, parseVersionId, initHistory, createSnapshot, listVersions, readVersion,
  mergeIndex, rebuildIndex: listVersions, pruneVersions, writeWithHistory, rollbackTo, migrateHistory, deleteVersion, restoreVersion
};
