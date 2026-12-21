'use strict';
// Skill 管理（只读扫描 + 同名合并最新版本 + 一键汇总到 <memoryDir>/Skills 并注册到 ~/.agents/skills + 按位置删除 + 实时编辑）
// 纯 Node，不依赖 Electron，可单测；扫描不联网、不改写任何 Agent 原有 Skill 目录（删除 / 编辑仅在用户明确操作时触发）
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const trash = require('./trash');
const existsL = trash.existsL;

// 全球主流 Agent 的用户级 Skill 根目录注册表（不限于本机已安装；目录不存在自动跳过）
// verified: 2026-12-18 本机实测核对；其余为按各 Agent 公开约定整理的候选路径，目录存在才扫描
const SKILL_AGENTS = [
  { id: 'claude', name: 'Claude Code', color: '#D97757', roots: ['~/.claude/skills'], verified: true },
  { id: 'codex', name: 'Codex', color: '#10A37F', roots: ['~/.codex/skills'], verified: true },
  { id: 'cursor', name: 'Grok Build 桌面版', color: '#111827', roots: ['~/.cursor/skills'], verified: false },
  { id: 'copilot', name: 'GitHub Copilot', color: '#6E40C9', roots: ['~/.copilot/skills'], verified: false },
  { id: 'gemini', name: 'Antigravity', color: '#4285F4', roots: ['~/.gemini/skills', '~/.gemini/antigravity-cli/skills', '~/.gemini/config/skills'], verified: false },
  { id: 'opencode', name: 'OpenCode', color: '#3B82F6', roots: ['~/.config/opencode/skills', '~/.opencode/skills'], verified: true },
  { id: 'windsurf', name: 'Devin Desktop', color: '#0EA5E9', roots: ['~/.codeium/windsurf/skills'], verified: false },
  { id: 'cline', name: 'Cline', color: '#F59E0B', roots: ['~/.cline/skills'], verified: false },
  { id: 'roo', name: 'Roo Code', color: '#EF4444', roots: ['~/.roo/skills'], verified: false },
  { id: 'kilocode', name: 'Kilo Code', color: '#8B5CF6', roots: ['~/.kilocode/skills'], verified: false },
  { id: 'continue', name: 'Continue', color: '#14B8A6', roots: ['~/.continue/skills'], verified: false },
  { id: 'amp', name: 'Amp', color: '#EC4899', roots: ['~/.amp/skills'], verified: false },
  { id: 'kiro', name: 'Kiro', color: '#6366F1', roots: ['~/.kiro/skills'], verified: false },
  { id: 'warp', name: 'Warp', color: '#22C55E', roots: ['~/.warp/skills'], verified: false },
  { id: 'droid', name: 'Factory Droid', color: '#64748B', roots: ['~/.factory/skills'], verified: false },
  { id: 'augment', name: 'Augment Code', color: '#7C3AED', roots: ['~/.augment/skills'], verified: false },
  { id: 'junie', name: 'Junie', color: '#A855F7', roots: ['~/.junie/skills'], verified: false },
  { id: 'zed', name: 'Zed', color: '#0F172A', roots: ['~/.zed/skills'], verified: false },
  { id: 'grok', name: 'Grok Build TUI', color: '#111827', roots: ['~/.grok/skills'], verified: true },
  { id: 'trae', name: 'TRAE', color: '#EF4444', roots: ['~/.trae/skills', '~/.trae-cn/skills'], verified: false },
  { id: 'qoder', name: 'Qoder IDE', color: '#8B5CF6', roots: ['~/.qoder/skills', '~/.qoder-cn/skills'], verified: false },
  { id: 'zcode', name: 'Zcode', color: '#0EA5E9', roots: ['~/.zcode/skills'], verified: false },
  { id: 'codebuddy', name: 'WorkBuddy Code', color: '#06B6D4', roots: ['~/.codebuddy/skills'], verified: true },
  { id: 'workbuddy-ai', name: 'WorkBuddy 国际版', color: '#2563EB', roots: ['~/.workbuddy-ai/skills'], verified: true },
  { id: 'workbuddy', name: 'WorkBuddy 国内版', color: '#60A5FA', roots: ['~/.workbuddy/skills'], verified: true },
  { id: 'qwen', name: 'Qwen Code', color: '#7C3AED', roots: ['~/.qwen/skills'], verified: false },
  { id: 'iflow', name: 'iFlow CLI', color: '#14B8A6', roots: ['~/.iflow/skills'], verified: false },
  // 跨 Agent 共享目录（Agent Skills 开放标准；本机 Claude / Codex / OpenCode / CodeBuddy / Grok 等均识别或软链到此）
  { id: 'shared', name: '共享目录', color: '#6B7280', roots: ['~/.agents/skills'], verified: true, shared: true }
];

const SKIP_NAMES = new Set(['.git', 'node_modules', '.DS_Store', '.system', 'bundled', 'skills-marketplace', '__pycache__']);
const MAX_DEPTH = 4;

function homeOf(opts) {
  return (opts && opts.home) || os.homedir();
}

function expandHome(spec, home) {
  if (spec === '~') return home;
  if (spec.startsWith('~/')) return path.join(home, spec.slice(2));
  return spec;
}

function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch (e) { return false; }
}

function sha256(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

function skillMdHash(dir) {
  try { return sha256(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')); } catch (e) { return null; }
}

function collapse(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

// 解析 SKILL.md 顶部 YAML frontmatter（支持单行、引号、> / | 多行块）
function parseFrontmatter(raw) {
  const out = {};
  const s = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = s.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (!m) return out;
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = lines[i].match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    let val = kv[2].trim();
    if (val === '>' || val === '|' || val === '>-' || val === '|-') {
      const style = val[0];
      const buf = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const l = lines[j];
        if (l.trim() === '') { buf.push(''); continue; }
        if (/^\s+\S/.test(l)) buf.push(l.replace(/^\s{1,4}/, ''));
        else break;
      }
      i = j - 1;
      val = style === '>' ? buf.join(' ').replace(/\s+/g, ' ').trim() : buf.join('\n').trim();
    } else if (val.length >= 2 && ((val[0] === '"' && val[val.length - 1] === '"') || (val[0] === "'" && val[val.length - 1] === "'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function walkSkillRoot(root, out) {
  const visited = new Set();
  function walk(dir, depth) {
    if (depth > MAX_DEPTH) return;
    let real;
    try { real = fs.realpathSync(dir); } catch (e) { return; }
    if (visited.has(real)) return;
    visited.add(real);
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    let hasSkill = false;
    try { hasSkill = fs.statSync(path.join(dir, 'SKILL.md')).isFile(); } catch (e) { hasSkill = false; }
    if (hasSkill) { out.push(dir); return; } // 找到 Skill 后不再深入其内部
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP_NAMES.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory() || e.isSymbolicLink()) {
        if (isDir(p)) walk(p, depth + 1);
      }
    }
  }
  walk(root, 0);
}

// 扫描并按 normalizedName 聚合；同名合并为一条，取 SKILL.md mtime 最新的安装作为规范版本
function scanAll(home) {
  const byName = new Map();
  let order = 0;
  for (const agent of SKILL_AGENTS) {
    for (const rootSpec of agent.roots) {
      const root = expandHome(rootSpec, home);
      if (!isDir(root)) continue;
      const dirs = [];
      walkSkillRoot(root, dirs);
      for (const dir of dirs) {
        const mdPath = path.join(dir, 'SKILL.md');
        let content, st;
        try { content = fs.readFileSync(mdPath, 'utf8'); st = fs.statSync(mdPath); } catch (e) { continue; }
        const meta = parseFrontmatter(content);
        const name = String(meta.name || '').trim() || path.basename(dir);
        const normalizedName = name.trim().toLowerCase();
        if (!normalizedName) continue;
        const hash = sha256(content);
        let realPath = dir;
        try { realPath = fs.realpathSync(dir); } catch (e) { /* ignore */ }
        let linkType = 'directory';
        try { if (fs.lstatSync(dir).isSymbolicLink()) linkType = 'symlink'; } catch (e) { /* ignore */ }
        const mtimeMs = st.mtimeMs;
        const updatedAt = new Date(mtimeMs).toISOString();
        let entry = byName.get(normalizedName);
        if (!entry) {
          entry = { key: normalizedName, normalizedName, rawInstalls: [] };
          byName.set(normalizedName, entry);
        }
        entry.rawInstalls.push({
          agentId: agent.id, agentName: agent.name, agentColor: agent.color,
          path: dir, realPath, linkType, hash, mtimeMs, updatedAt,
          name, description: String(meta.description || '').trim(), descriptionText: collapse(meta.description),
          order: order++
        });
      }
    }
  }
  const entries = [];
  for (const e of byName.values()) {
    const raws = e.rawInstalls;
    // 最新版本：mtime 最大；mtime 相同按注册表/扫描顺序靠前者
    let latest = raws[0];
    for (const r of raws) {
      if (r.mtimeMs > latest.mtimeMs || (r.mtimeMs === latest.mtimeMs && r.order < latest.order)) latest = r;
    }
    // 按 Agent 合并安装记录（同一 Agent 多根目录保留全部路径；主信息取该 Agent 下最新的路径）
    const byAgent = new Map();
    for (const r of raws) {
      let inst = byAgent.get(r.agentId);
      if (!inst) {
        inst = {
          agentId: r.agentId, agentName: r.agentName, agentColor: r.agentColor,
          path: r.path, paths: [], realPath: r.realPath, linkType: r.linkType,
          hash: r.hash, updatedAt: r.updatedAt, _mtime: r.mtimeMs, _order: r.order
        };
        byAgent.set(r.agentId, inst);
      }
      if (!inst.paths.includes(r.path)) inst.paths.push(r.path);
      if (r.mtimeMs > inst._mtime || (r.mtimeMs === inst._mtime && r.order < inst._order)) {
        inst.path = r.path; inst.realPath = r.realPath; inst.linkType = r.linkType;
        inst.hash = r.hash; inst.updatedAt = r.updatedAt; inst._mtime = r.mtimeMs; inst._order = r.order;
      }
    }
    const installs = Array.from(byAgent.values()).map((i) => ({
      agentId: i.agentId, agentName: i.agentName, agentColor: i.agentColor,
      path: i.path, paths: i.paths, realPath: i.realPath, linkType: i.linkType,
      hash: i.hash, updatedAt: i.updatedAt
    }));
    entries.push({
      key: e.normalizedName, name: latest.name, normalizedName: e.normalizedName,
      hash: latest.hash, hash8: latest.hash.slice(0, 8),
      description: latest.description, descriptionText: latest.descriptionText,
      installs,
      installPaths: raws.length,
      latest: {
        agentId: latest.agentId, agentName: latest.agentName, path: latest.path,
        updatedAt: latest.updatedAt, hash: latest.hash, hash8: latest.hash.slice(0, 8)
      },
      updatedAt: latest.updatedAt
    });
  }
  entries.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName));
  return entries;
}

function toSummary(e) {
  return {
    key: e.key, name: e.name, normalizedName: e.normalizedName,
    hash: e.hash, hash8: e.hash8,
    description: e.description, descriptionText: e.descriptionText,
    agentIds: e.installs.map((i) => i.agentId),
    agents: e.installs.map((i) => ({ id: i.agentId, name: i.agentName, color: i.agentColor })),
    installs: e.installs.length,
    installPaths: e.installPaths,
    latest: {
      agentId: e.latest.agentId, agentName: e.latest.agentName,
      path: e.latest.path, updatedAt: e.latest.updatedAt, hash8: e.latest.hash8
    },
    updatedAt: e.updatedAt
  };
}

function listSkills(opts) {
  const home = homeOf(opts);
  const entries = scanAll(home);
  const skills = entries.map(toSummary);
  const agentsPresent = SKILL_AGENTS
    .filter((a) => entries.some((e) => e.installs.some((i) => i.agentId === a.id)))
    .map((a) => ({ id: a.id, name: a.name, color: a.color }));
  return {
    ok: true,
    total: skills.length,
    sourceTotal: skills.reduce((n, s) => n + s.installPaths, 0),
    agents: agentsPresent,
    skills
  };
}

function readSkill(key, opts) {
  const home = homeOf(opts);
  const entries = scanAll(home);
  const entry = entries.find((e) => e.key === key || e.normalizedName === String(key || '').trim().toLowerCase());
  if (!entry) return { ok: false, error: 'Skill 不存在：' + key };
  let content = '';
  const tryPaths = [entry.latest.path].concat(entry.installs.map((i) => i.path));
  for (const p of tryPaths) {
    try { content = fs.readFileSync(path.join(p, 'SKILL.md'), 'utf8'); break; } catch (e) { /* try next */ }
  }
  return {
    ok: true,
    skill: toSummary(entry),
    installs: entry.installs.map((i) => ({
      agentId: i.agentId, agentName: i.agentName, agentColor: i.agentColor,
      path: i.path, paths: i.paths.slice(), realPath: i.realPath, linkType: i.linkType,
      hash: i.hash, updatedAt: i.updatedAt
    })),
    latest: entry.latest,
    content
  };
}

function safeName(name) {
  const s = String(name == null ? '' : name).trim().replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '');
  return s || 'skill';
}

function copyFilter(src) {
  const base = path.basename(src);
  return !(base === '.git' || base === '.DS_Store' || base === 'node_modules' || base === '__pycache__' || base === '.backups');
}

function copyDir(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true, dereference: true, filter: copyFilter });
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

// 备份被替换的条目：默认放 <parentDir>/.backups；传 opts.backupRoot 时改放指定目录（FR-79：<memoryDir>/bak/skills）
function backupEntry(parentDir, name, opts) {
  const backupDir = (opts && opts.backupRoot) || path.join(parentDir, '.backups');
  fs.mkdirSync(backupDir, { recursive: true });
  let dest = path.join(backupDir, `${name}-${stamp()}`);
  let i = 1;
  while (fs.existsSync(dest)) dest = path.join(backupDir, `${name}-${stamp()}-${i++}`);
  fs.renameSync(path.join(parentDir, name), dest);
  return dest;
}

// 一键去重并注册到全局 Skill（v1.1：每个 name 只保留最新版本）：
// 1) 汇总到 <memoryDir>/Skills/<name>（已存在不同内容先备份到 <memoryDir>/bak/skills 再更新）
// 2) 注册到 ~/.agents/skills/<name>（macOS/Linux 软链；Windows 复制）；已有不同内容先备份再更新
function registerSkills(opts) {
  const o = opts || {};
  const home = homeOf(o);
  const memoryDir = o.memoryDir;
  const platform = o.platform || process.platform;
  if (!memoryDir || typeof memoryDir !== 'string') return { ok: false, error: '缺少通用记忆存放目录' };
  const entries = scanAll(home);
  const hubDir = path.join(memoryDir, 'Skills');
  const globalDir = path.join(home, '.agents', 'skills');
  fs.mkdirSync(hubDir, { recursive: true });
  let addedHub = 0, updatedHub = 0, addedGlobal = 0, updatedGlobal = 0, skipped = 0;
  const errors = [];
  const outEntries = [];
  for (const e of entries) {
    const folder = safeName(e.name);
    const hubTarget = path.join(hubDir, folder);
    const globalTarget = path.join(globalDir, folder);
    const srcDir = e.latest.path;
    let hubAction = '';
    let globalAction = '';
    try {
      // 1) 总文件夹
      if (fs.existsSync(hubTarget)) {
        if (skillMdHash(hubTarget) === e.hash) {
          hubAction = 'exists';
        } else {
          backupEntry(hubDir, folder, { backupRoot: path.join(memoryDir, 'bak', 'skills') });
          copyDir(srcDir, hubTarget);
          if (skillMdHash(hubTarget) !== e.hash) throw new Error('更新后内容校验失败：' + folder);
          hubAction = 'updated';
          updatedHub++;
        }
      } else {
        copyDir(srcDir, hubTarget);
        if (skillMdHash(hubTarget) !== e.hash) throw new Error('复制后内容校验失败：' + folder);
        hubAction = 'copied';
        addedHub++;
      }
      // 2) 全局 Skill 目录
      if (fs.existsSync(globalTarget)) {
        if (skillMdHash(globalTarget) === e.hash) {
          globalAction = 'already-registered';
        } else {
          backupEntry(globalDir, folder);
          if (platform === 'win32') { copyDir(hubTarget, globalTarget); globalAction = 'updated'; }
          else { fs.symlinkSync(hubTarget, globalTarget, 'dir'); globalAction = 'updated'; }
          updatedGlobal++;
        }
      } else {
        fs.mkdirSync(globalDir, { recursive: true });
        if (platform === 'win32') { copyDir(hubTarget, globalTarget); globalAction = 'copied'; }
        else { fs.symlinkSync(hubTarget, globalTarget, 'dir'); globalAction = 'linked'; }
        addedGlobal++;
      }
    } catch (err) {
      errors.push(`${e.name}: ${(err && err.message) || err}`);
      if (!hubAction) hubAction = 'error';
      if (!globalAction) globalAction = 'error';
      skipped++;
    }
    outEntries.push({
      key: e.key, name: e.name, folder, hash: e.hash, hash8: e.hash8,
      agentIds: e.installs.map((i) => i.agentId),
      hubAction, globalAction, hubPath: hubTarget
    });
  }
  return {
    ok: true, hubDir, globalDir,
    addedHub, updatedHub, addedGlobal, updatedGlobal, skipped, errors, entries: outEntries
  };
}

// 某个安装目标（'shared' 或 Agent id）对应的用户级 Skill 根目录（取注册表第一个根目录）；未知目标返回 null
function skillRootOf(targetId, home) {
  const a = SKILL_AGENTS.find((x) => x.id === targetId);
  if (!a) return null;
  return expandHome(a.roots[0], home || os.homedir());
}

function findEntry(entries, key) {
  const k = String(key == null ? '' : key).trim().toLowerCase();
  return entries.find((e) => e.key === k || e.normalizedName === k) || null;
}

// 删除 Skill（按位置选择）：targets 为 'all' 或 Agent id 数组（含 'shared'）
// 只允许删除 scanAll 扫描到的该 Skill 的安装路径（白名单，不接受任意路径）；一律移入系统废纸篓（可还原）
// 返回 { ok, key, name, deleted:[{agentId,agentName,path,linkType,trashedTo}], failed, remaining, trashDir, error? }
async function deleteSkill(key, opts) {
  const o = opts || {};
  const home = homeOf(o);
  const entries = scanAll(home);
  const entry = findEntry(entries, key);
  if (!entry) return { ok: false, error: 'Skill 不存在：' + key };
  const installedIds = entry.installs.map((i) => i.agentId);
  let targets;
  if (o.targets === 'all') targets = installedIds.slice();
  else if (Array.isArray(o.targets)) targets = Array.from(new Set(o.targets.map((x) => String(x))));
  else targets = [];
  if (!targets.length) return { ok: false, error: '请选择要删除的位置' };
  const bad = targets.filter((t) => !installedIds.includes(t));
  if (bad.length) return { ok: false, error: '所选位置没有安装该 Skill：' + bad.join(', ') };

  const trashOpts = { home, platform: o.platform, trashItem: o.trashItem, now: o.now };
  const deleted = [];
  const failed = [];
  for (const inst of entry.installs) {
    if (!targets.includes(inst.agentId)) continue;
    const paths = inst.paths && inst.paths.length ? inst.paths : [inst.path];
    for (const p of paths) {
      if (!existsL(p)) continue;
      const r = await trash.moveToTrash(p, trashOpts);
      if (r.ok) deleted.push({ agentId: inst.agentId, agentName: inst.agentName, path: p, linkType: inst.linkType, trashedTo: r.to || null });
      else failed.push({ agentId: inst.agentId, agentName: inst.agentName, path: p, error: r.error });
    }
  }
  const after = scanAll(home);
  const still = findEntry(after, entry.key);
  return {
    ok: deleted.length > 0,
    error: deleted.length ? undefined : ((failed[0] && failed[0].error) || '没有可删除的 Skill 目录'),
    key: entry.key, name: entry.name,
    deleted, failed,
    remaining: still ? { installs: still.installs.length, agentIds: still.installs.map((i) => i.agentId) } : null,
    trashDir: trash.trashDirOf(trashOpts)
  };
}

// 恢复被删除的 Skill（FR-67）：按删除结果把废纸篓里的目录 / 软链移回原位置（不覆盖已有文件）
// items: [{ agentId, agentName, path, trashPath }]；返回 { ok, restored:[{agentId,agentName,path,trashPath}], failed:[{...}] }
function restoreDeletedSkill(items, opts) {
  const o = opts || {};
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { ok: false, error: '没有可恢复的 Skill', restored: [], failed: [] };
  const home = homeOf(o);
  const restored = [];
  const failed = [];
  for (const it of list) {
    if (!it || !it.path || !it.trashPath) {
      failed.push({ agentId: it && it.agentId, agentName: it && it.agentName, path: it && it.path, error: '缺少恢复路径' });
      continue;
    }
    const r = trash.restoreFromTrash(it.trashPath, it.path, { home, platform: o.platform });
    if (r.ok) restored.push({ agentId: it.agentId, agentName: it.agentName, path: it.path, trashPath: it.trashPath });
    else failed.push({ agentId: it.agentId, agentName: it.agentName, path: it.path, error: r.error });
  }
  return {
    ok: restored.length > 0,
    restored, failed,
    error: restored.length ? undefined : ((failed[0] && failed[0].error) || '恢复失败')
  };
}

// 编辑 Skill 的 SKILL.md（保存即生效）：scope 'latest'（默认，最新版本）或 'all'（全部安装位置）
// 解析真实路径后写临时文件再 rename 覆盖真实文件：软链本身保持不变，保存后各 Agent 立即读取新内容
// 返回 { ok, key, name, written:[{agentId,agentName,path,realPath}], failed, hash, hash8, skill, content, error? }
function writeSkill(key, content, opts) {
  const o = opts || {};
  if (typeof content !== 'string') return { ok: false, error: '内容无效' };
  if (!content.trim()) return { ok: false, error: 'Skill 内容不能为空' };
  const home = homeOf(o);
  const entries = scanAll(home);
  const entry = findEntry(entries, key);
  if (!entry) return { ok: false, error: 'Skill 不存在：' + key };
  const scope = o.scope === 'all' ? 'all' : 'latest';
  const targets = [];
  if (scope === 'all') {
    for (const i of entry.installs) {
      const paths = i.paths && i.paths.length ? i.paths : [i.path];
      for (const p of paths) targets.push({ agentId: i.agentId, agentName: i.agentName, path: p });
    }
  } else {
    targets.push({ agentId: entry.latest.agentId, agentName: entry.latest.agentName, path: entry.latest.path });
  }
  const written = [];
  const failed = [];
  const seenReal = new Set();
  for (const t of targets) {
    const mdPath = path.join(t.path, 'SKILL.md');
    let real = mdPath;
    try { real = fs.realpathSync(mdPath); } catch (e) { /* 文件不存在则按原路径创建 */ }
    if (seenReal.has(real)) continue; // 软链指向同一真实文件只写一次
    seenReal.add(real);
    const tmp = path.join(path.dirname(real), '.SKILL.md.amh-tmp-' + process.pid + '-' + Date.now() + '-' + written.length);
    try {
      fs.mkdirSync(path.dirname(real), { recursive: true });
      fs.writeFileSync(tmp, content, 'utf8');
      fs.renameSync(tmp, real);
      written.push({ agentId: t.agentId, agentName: t.agentName, path: mdPath, realPath: real });
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch (e2) { /* ignore */ }
      failed.push({ agentId: t.agentId, agentName: t.agentName, path: mdPath, error: (e && e.message) || String(e) });
    }
  }
  const hash = sha256(content);
  const after = scanAll(home);
  const ne = findEntry(after, entry.key);
  return {
    ok: written.length > 0,
    error: written.length ? undefined : ((failed[0] && failed[0].error) || '写入失败'),
    key: entry.key, name: entry.name, scope,
    written, failed,
    hash, hash8: hash.slice(0, 8),
    skill: ne ? toSummary(ne) : null,
    content
  };
}

module.exports = {
  SKILL_AGENTS, parseFrontmatter, listSkills, readSkill, registerSkills,
  deleteSkill, restoreDeletedSkill, writeSkill, skillRootOf,
  safeName, backupEntry, skillMdHash, sha256, copyDir, copyFilter, stamp, expandHome, existsL
};
