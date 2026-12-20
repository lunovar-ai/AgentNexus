'use strict';
// Skill 市场（在线搜索 + 预览 + 下载安装）：数据源为 skills.sh 开放 Agent Skills 目录（https://skills.sh）
// 纯 Node，可注入 fetch / baseUrl 单测，不依赖 Electron；除用户选择的安装目标外不改动任何已有 Skill 目录
// - searchMarket(query, opts)       → GET /api/search?q=<关键词>&limit=<N>
// - fetchMarketSkill(item, opts)    → GET /api/download/<owner>/<repo>/<skillId>（校验文件、路径、SKILL.md、大小上限）
// - installMarketSkill(opts)        → 写入 ~/.agents/skills/<name> 或指定 Agent 的第一个 Skill 根目录（相同跳过、不同先备份到 .backups/）
const fs = require('fs');
const os = require('os');
const path = require('path');
const skillsLib = require('./skills');

const { SKILL_AGENTS, parseFrontmatter } = skillsLib;
const DEFAULT_BASE = 'https://skills.sh';
const MAX_FILES = 2000;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 15000;

function baseUrlOf(opts) {
  const o = opts || {};
  const raw = String(o.baseUrl || process.env.AMH_SKILL_MARKET_URL || DEFAULT_BASE).trim();
  return raw.replace(/\/+$/, '') || DEFAULT_BASE;
}

function normalizeItem(raw) {
  const r = raw || {};
  const id = String(r.id || '').trim();
  const source = String(r.source || '').trim();
  const parts = source.split('/');
  let skillId = String(r.skillId || '').trim();
  if (!skillId && source && id.startsWith(source + '/')) skillId = id.slice(source.length + 1);
  if (!id || parts.length !== 2 || !parts[0] || !parts[1] || !skillId) return null;
  const url = 'https://skills.sh/' + id.split('/').map((s) => encodeURIComponent(s)).join('/');
  return {
    id, source, owner: parts[0], repo: parts[1], skillId,
    name: String(r.name || skillId).trim() || skillId,
    installs: Number(r.installs) || 0,
    isDuplicate: !!r.isDuplicate,
    url
  };
}

async function requestJson(url, opts) {
  const o = opts || {};
  const fetchFn = o.fetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (!fetchFn) return { ok: false, error: '当前环境不支持网络请求' };
  const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) { /* ignore */ } }, timeoutMs) : null;
  if (timer && typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetchFn(url, {
      headers: { accept: 'application/json', 'user-agent': 'AgentMemoryHub/2.0' },
      signal: ctrl ? ctrl.signal : undefined
    });
    if (!res || !res.ok) return { ok: false, error: 'Skill 市场请求失败（HTTP ' + (res ? res.status : '?') + '）' };
    let data;
    try { data = await res.json(); } catch (e) { return { ok: false, error: 'Skill 市场返回了无法解析的数据' }; }
    return { ok: true, data };
  } catch (e) {
    const aborted = e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || '')));
    const msg = aborted
      ? '请求超时，请检查网络后重试'
      : '无法连接 Skill 市场（skills.sh），请检查网络：' + ((e && e.message) || String(e));
    return { ok: false, error: msg };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// 搜索全世界的 Skill：返回 { ok, query, total, skills:[{id,source,owner,repo,skillId,name,installs,url}], source:'skills.sh' }
async function searchMarket(query, opts) {
  const o = opts || {};
  const q = String(query == null ? '' : query).trim();
  if (!q) return { ok: false, error: '请输入要搜索的 Skill 关键词', skills: [] };
  const limit = Math.min(Math.max(Number(o.limit) || 30, 1), 100);
  const url = `${baseUrlOf(o)}/api/search?q=${encodeURIComponent(q)}&limit=${limit}`;
  const r = await requestJson(url, o);
  if (!r.ok) return { ok: false, error: r.error, skills: [] };
  const raw = r.data && Array.isArray(r.data.skills) ? r.data.skills : null;
  if (!raw) return { ok: false, error: 'Skill 市场返回格式异常（缺少 skills 列表）', skills: [] };
  const seen = new Set();
  const skills = [];
  for (const item of raw) {
    const n = normalizeItem(item);
    if (!n || seen.has(n.id)) continue;
    seen.add(n.id);
    skills.push(n);
    if (skills.length >= limit) break;
  }
  // 默认按安装量降序：下载量最高的 Skill 排在最前面
  skills.sort((a, b) => (b.installs || 0) - (a.installs || 0) || String(a.id).localeCompare(String(b.id)));
  return { ok: true, query: q, total: skills.length, skills, source: 'skills.sh' };
}

// 校验并规范化下载包内的相对路径；非法（绝对路径 / 盘符 / .. / 空字节）返回 null
function safeRelPath(p) {
  if (!p || typeof p !== 'string') return null;
  const s = p.replace(/\\/g, '/').trim();
  if (!s || s.includes('\0')) return null;
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
  const parts = s.split('/').filter((x) => x && x !== '.');
  if (!parts.length || parts.some((x) => x === '..')) return null;
  return parts.join('/');
}

// 拉取单个 Skill 的详情与文件：返回 { ok, item, name, description, files:[{path,contents}], hash, skillMd }
async function fetchMarketSkill(item, opts) {
  const o = opts || {};
  const n = normalizeItem(item);
  if (!n) return { ok: false, error: '无效的 Skill 条目' };
  const slugPath = n.skillId.split('/').map((s) => encodeURIComponent(s)).join('/');
  const url = `${baseUrlOf(o)}/api/download/${encodeURIComponent(n.owner)}/${encodeURIComponent(n.repo)}/${slugPath}`;
  const r = await requestJson(url, o);
  if (!r.ok) return { ok: false, error: r.error };
  const data = r.data || {};
  if (!Array.isArray(data.files)) return { ok: false, error: 'Skill 下载包格式异常（缺少 files）' };
  const files = [];
  let totalBytes = 0;
  for (const f of data.files) {
    const rel = safeRelPath(f && f.path);
    if (!rel) return { ok: false, error: 'Skill 下载包包含非法文件路径：' + (f && f.path) };
    if (rel === '.DS_Store' || /(^|\/)\.DS_Store$/.test(rel) || /(^|\/)\.git(\/|$)/.test(rel)) continue;
    if (typeof f.contents !== 'string') continue;
    totalBytes += Buffer.byteLength(f.contents, 'utf8');
    if (files.length >= MAX_FILES || totalBytes > MAX_TOTAL_BYTES) return { ok: false, error: 'Skill 下载包过大，已拒绝安装' };
    files.push({ path: rel, contents: f.contents });
  }
  const mdFile = files.find((f) => f.path.toLowerCase() === 'skill.md');
  if (!mdFile) return { ok: false, error: '该下载包缺少 SKILL.md，不是有效的 Skill' };
  const meta = parseFrontmatter(mdFile.contents);
  const fallbackName = n.skillId.split('/').filter(Boolean).pop() || n.name;
  const name = String(meta.name || '').trim() || fallbackName;
  return {
    ok: true,
    item: n,
    name,
    description: String(meta.description || '').trim(),
    files,
    hash: String(data.hash || ''),
    skillMd: mdFile.contents
  };
}

function targetNameOf(targetId) {
  if (targetId === 'shared') return '共享目录';
  const a = SKILL_AGENTS.find((x) => x.id === targetId);
  return a ? a.name : targetId;
}

// 把下载好的 Skill 安装到所选位置（共享目录 / 指定 Agent）
// opts: { home, platform, pkg, targets:[...], folder? }
// 返回 { ok, folder, installed:[{targetId,targetName,path,action:'installed'|'updated'|'skipped',backedUpTo}], failed:[{targetId,error}], error? }
async function installMarketSkill(opts) {
  const o = opts || {};
  const home = o.home || os.homedir();
  const pkg = o.pkg || {};
  const files = Array.isArray(pkg.files) ? pkg.files : [];
  if (!files.length || !files.some((f) => safeRelPath(f && f.path) && safeRelPath(f.path).toLowerCase() === 'skill.md')) {
    return { ok: false, error: '没有可安装的 Skill 文件（缺少 SKILL.md）', installed: [], failed: [] };
  }
  const targets = Array.isArray(o.targets) ? Array.from(new Set(o.targets.map((x) => String(x)))) : [];
  if (!targets.length) return { ok: false, error: '请选择安装位置（共享目录或至少一个 Agent）', installed: [], failed: [] };
  const folder = skillsLib.safeName(o.folder || pkg.name || (pkg.item && pkg.item.skillId) || 'skill');
  const mdFile = files.find((f) => safeRelPath(f.path).toLowerCase() === 'skill.md');
  const newHash = skillsLib.sha256(mdFile.contents);
  const installed = [];
  const failed = [];
  for (const tid of targets) {
    const root = skillsLib.skillRootOf(tid, home);
    if (!root) { failed.push({ targetId: tid, targetName: targetNameOf(tid), error: '未知的安装位置：' + tid }); continue; }
    const dest = path.join(root, folder);
    try {
      // 逐文件校验：写入路径必须落在目标目录内
      for (const f of files) {
        const rel = safeRelPath(f && f.path);
        if (!rel) throw new Error('非法文件路径：' + (f && f.path));
        const abs = path.resolve(dest, rel);
        if (abs !== dest && !abs.startsWith(dest + path.sep)) throw new Error('非法文件路径：' + f.path);
      }
      fs.mkdirSync(root, { recursive: true });
      let action = 'installed';
      let backedUpTo = null;
      if (skillsLib.existsL(dest)) {
        if (skillsLib.skillMdHash(dest) === newHash) {
          installed.push({ targetId: tid, targetName: targetNameOf(tid), path: dest, action: 'skipped', backedUpTo: null });
          continue;
        }
        backedUpTo = skillsLib.backupEntry(root, folder);
        action = 'updated';
      }
      for (const f of files) {
        const rel = safeRelPath(f.path);
        const abs = path.join(dest, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, f.contents, 'utf8');
      }
      if (!fs.existsSync(path.join(dest, 'SKILL.md'))) throw new Error('写入后缺少 SKILL.md');
      installed.push({ targetId: tid, targetName: targetNameOf(tid), path: dest, action, backedUpTo });
    } catch (e) {
      failed.push({ targetId: tid, targetName: targetNameOf(tid), error: (e && e.message) || String(e) });
    }
  }
  return {
    ok: installed.length > 0,
    error: installed.length ? undefined : ((failed[0] && failed[0].error) || '安装失败'),
    folder, installed, failed
  };
}

module.exports = {
  DEFAULT_BASE, baseUrlOf, normalizeItem, safeRelPath,
  searchMarket, fetchMarketSkill, installMarketSkill
};
