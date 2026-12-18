'use strict';
// Skill 管理（只读扫描 + 去重 + 一键汇总到 <memoryDir>/Skills 并注册到 ~/.agents/skills）
// 纯 Node，不依赖 Electron，可单测；不联网、不删除/不改写任何 Agent 原有 Skill 目录
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// 全球主流 Agent 的用户级 Skill 根目录注册表（不限于本机已安装；目录不存在自动跳过）
// verified: 2026-12-18 本机实测核对；其余为按各 Agent 公开约定整理的候选路径，目录存在才扫描
const SKILL_AGENTS = [
  { id: 'claude', name: 'Claude Code', color: '#D97757', roots: ['~/.claude/skills'], verified: true },
  { id: 'codex', name: 'Codex CLI', color: '#10A37F', roots: ['~/.codex/skills'], verified: true },
  { id: 'cursor', name: 'Cursor', color: '#111827', roots: ['~/.cursor/skills'], verified: false },
  { id: 'copilot', name: 'GitHub Copilot', color: '#6E40C9', roots: ['~/.copilot/skills'], verified: false },
  { id: 'gemini', name: 'Gemini CLI', color: '#4285F4', roots: ['~/.gemini/skills'], verified: false },
  { id: 'opencode', name: 'OpenCode', color: '#3B82F6', roots: ['~/.config/opencode/skills', '~/.opencode/skills'], verified: true },
  { id: 'windsurf', name: 'Windsurf', color: '#0EA5E9', roots: ['~/.codeium/windsurf/skills'], verified: false },
  { id: 'cline', name: 'Cline', color: '#F59E0B', roots: ['~/.cline/skills'], verified: false },
  { id: 'roo', name: 'Roo Code', color: '#EF4444', roots: ['~/.roo/skills'], verified: false },
  { id: 'kilocode', name: 'Kilo Code', color: '#8B5CF6', roots: ['~/.kilocode/skills'], verified: false },
  { id: 'continue', name: 'Continue', color: '#14B8A6', roots: ['~/.continue/skills'], verified: false },
  { id: 'amp', name: 'Amp', color: '#EC4899', roots: ['~/.amp/skills'], verified: false },
  { id: 'goose', name: 'Goose', color: '#84CC16', roots: ['~/.config/goose/skills'], verified: false },
  { id: 'kiro', name: 'Kiro', color: '#6366F1', roots: ['~/.kiro/skills'], verified: false },
  { id: 'warp', name: 'Warp', color: '#22C55E', roots: ['~/.warp/skills'], verified: false },
  { id: 'crush', name: 'Crush', color: '#F97316', roots: ['~/.config/crush/skills'], verified: false },
  { id: 'droid', name: 'Factory Droid', color: '#64748B', roots: ['~/.factory/skills'], verified: false },
  { id: 'augment', name: 'Augment Code', color: '#7C3AED', roots: ['~/.augment/skills'], verified: false },
  { id: 'junie', name: 'Junie', color: '#A855F7', roots: ['~/.junie/skills'], verified: false },
  { id: 'zed', name: 'Zed', color: '#0F172A', roots: ['~/.zed/skills'], verified: false },
  { id: 'grok', name: 'Grok CLI', color: '#111827', roots: ['~/.grok/skills'], verified: true },
  { id: 'trae', name: 'Trae / TRAE CN', color: '#EF4444', roots: ['~/.trae/skills', '~/.trae-cn/skills'], verified: false },
  { id: 'qoder', name: 'Qoder', color: '#8B5CF6', roots: ['~/.qoder/skills', '~/.qoder-cn/skills'], verified: false },
  { id: 'zcode', name: 'Zcode', color: '#0EA5E9', roots: ['~/.zcode/skills'], verified: false },
  { id: 'codebuddy', name: 'CodeBuddy', color: '#06B6D4', roots: ['~/.codebuddy/skills'], verified: true },
  { id: 'workbuddy-ai', name: 'WorkBuddy 国际版', color: '#2563EB', roots: ['~/.workbuddy-ai/skills'], verified: true },
  { id: 'workbuddy', name: 'WorkBuddy 国内版', color: '#60A5FA', roots: ['~/.workbuddy/skills'], verified: true },
  { id: 'qwen', name: 'Qwen Code', color: '#7C3AED', roots: ['~/.qwen/skills'], verified: false },
  { id: 'iflow', name: 'iFlow CLI', color: '#14B8A6', roots: ['~/.iflow/skills'], verified: false },
  // 跨 Agent 共享目录（Agent Skills 开放标准；本机 Claude / Codex / OpenCode / CodeBuddy / Grok 等均识别或软链到此）
  { id: 'shared', name: '共享目录', color: '#6B7280', roots: ['~/.agents/skills'], verified: true, shared: true }
];

const AGENT_BY_ID = new Map(SKILL_AGENTS.map((a) => [a.id, a]));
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

function scanAll(home) {
  const byKey = new Map();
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
        const hash = sha256(content);
        const hash8 = hash.slice(0, 8);
        const key = normalizedName + '#' + hash;
        let realPath = dir;
        try { realPath = fs.realpathSync(dir); } catch (e) { /* ignore */ }
        let linkType = 'directory';
        try { if (fs.lstatSync(dir).isSymbolicLink()) linkType = 'symlink'; } catch (e) { /* ignore */ }
        const updatedAt = new Date(st.mtimeMs).toISOString();
        let entry = byKey.get(key);
        if (!entry) {
          entry = {
            key, name, normalizedName, hash, hash8,
            description: String(meta.description || '').trim(),
            descriptionText: collapse(meta.description),
            installs: [], conflict: false, conflictKeys: []
          };
          byKey.set(key, entry);
        }
        const existing = entry.installs.find((i) => i.agentId === agent.id);
        if (existing) {
          if (!existing.paths.includes(dir)) existing.paths.push(dir);
        } else {
          entry.installs.push({
            agentId: agent.id, agentName: agent.name, agentColor: agent.color,
            path: dir, paths: [dir], realPath, linkType, hash, updatedAt
          });
        }
      }
    }
  }
  const entries = Array.from(byKey.values());
  const byName = new Map();
  for (const e of entries) {
    if (!byName.has(e.normalizedName)) byName.set(e.normalizedName, []);
    byName.get(e.normalizedName).push(e);
  }
  for (const group of byName.values()) {
    if (group.length > 1) {
      const keys = group.map((e) => e.key);
      for (const e of group) { e.conflict = true; e.conflictKeys = keys; }
    }
  }
  entries.sort((a, b) => a.normalizedName.localeCompare(b.normalizedName) || a.hash.localeCompare(b.hash));
  return { entries, byName };
}

function toSummary(e) {
  return {
    key: e.key, name: e.name, normalizedName: e.normalizedName,
    hash: e.hash, hash8: e.hash8,
    description: e.description, descriptionText: e.descriptionText,
    agentIds: e.installs.map((i) => i.agentId),
    agents: e.installs.map((i) => ({ id: i.agentId, name: i.agentName, color: i.agentColor })),
    installs: e.installs.length,
    installPaths: e.installs.reduce((n, i) => n + i.paths.length, 0),
    conflict: !!e.conflict,
    conflictKeys: e.conflictKeys || [],
    updatedAt: e.installs.reduce((m, i) => (i.updatedAt > m ? i.updatedAt : m), '')
  };
}

function listSkills(opts) {
  const home = homeOf(opts);
  const { entries, byName } = scanAll(home);
  const skills = entries.map(toSummary);
  const conflictGroups = Array.from(byName.values()).filter((g) => g.length > 1).length;
  const agentsPresent = SKILL_AGENTS
    .filter((a) => entries.some((e) => e.installs.some((i) => i.agentId === a.id)))
    .map((a) => ({ id: a.id, name: a.name, color: a.color }));
  return {
    ok: true, total: skills.length,
    conflictEntries: skills.filter((s) => s.conflict).length,
    conflictGroups,
    agents: agentsPresent,
    skills
  };
}

function readSkill(key, opts) {
  const home = homeOf(opts);
  const { entries } = scanAll(home);
  const entry = entries.find((e) => e.key === key);
  if (!entry) return { ok: false, error: 'Skill 不存在：' + key };
  let content = '';
  for (const inst of entry.installs) {
    for (const p of inst.paths) {
      try { content = fs.readFileSync(path.join(p, 'SKILL.md'), 'utf8'); break; } catch (e) { /* try next */ }
    }
    if (content) break;
  }
  const conflictVersions = entry.conflict
    ? entries.filter((e) => e.normalizedName === entry.normalizedName).map((e) => ({
      key: e.key, hash8: e.hash8,
      agentIds: e.installs.map((i) => i.agentId),
      installs: e.installs.length
    }))
    : [];
  return {
    ok: true,
    skill: toSummary(entry),
    installs: entry.installs.map((i) => ({
      agentId: i.agentId, agentName: i.agentName, agentColor: i.agentColor,
      path: i.path, paths: i.paths.slice(), realPath: i.realPath, linkType: i.linkType,
      hash: i.hash, updatedAt: i.updatedAt
    })),
    content,
    conflictVersions
  };
}

function safeName(name) {
  const s = String(name == null ? '' : name).trim().replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '');
  return s || 'skill';
}

function copyFilter(src) {
  const base = path.basename(src);
  return !(base === '.git' || base === '.DS_Store' || base === 'node_modules' || base === '__pycache__');
}

function copyDir(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true, dereference: true, filter: copyFilter });
}

// 一键去重并注册到全局 Skill：
// 1) 汇总到 <memoryDir>/Skills/<name>（同名不同内容用 <name>--<hash8>）
// 2) 注册到 ~/.agents/skills（macOS/Linux 软链；Windows 复制）；已有同内容条目视为已注册，不覆盖
function registerSkills(opts) {
  const o = opts || {};
  const home = homeOf(o);
  const memoryDir = o.memoryDir;
  const platform = o.platform || process.platform;
  if (!memoryDir || typeof memoryDir !== 'string') return { ok: false, error: '缺少通用记忆存放目录' };
  const { entries } = scanAll(home);
  const nameCounts = new Map();
  for (const e of entries) nameCounts.set(e.normalizedName, (nameCounts.get(e.normalizedName) || 0) + 1);
  const hubDir = path.join(memoryDir, 'Skills');
  const globalDir = path.join(home, '.agents', 'skills');
  fs.mkdirSync(hubDir, { recursive: true });
  let addedHub = 0, addedGlobal = 0, skipped = 0;
  const errors = [];
  const outEntries = [];
  for (const e of entries) {
    const conflictName = (nameCounts.get(e.normalizedName) || 1) > 1;
    const folder = conflictName ? `${safeName(e.name)}--${e.hash8}` : safeName(e.name);
    const hubTarget = path.join(hubDir, folder);
    const srcDir = e.installs[0].realPath || e.installs[0].path;
    let hubAction = '';
    let globalAction = '';
    try {
      // 1) 总文件夹
      if (fs.existsSync(hubTarget)) {
        const h = skillMdHash(hubTarget);
        if (h === e.hash) hubAction = 'exists';
        else { hubAction = 'skip-different'; skipped++; errors.push(`总文件夹已存在同名但内容不同的目录：${folder}`); }
      } else {
        copyDir(srcDir, hubTarget);
        if (skillMdHash(hubTarget) !== e.hash) throw new Error('复制后内容校验失败：' + folder);
        hubAction = 'copied';
        addedHub++;
      }
      // 2) 全局 Skill 目录
      if (hubAction === 'skip-different') {
        globalAction = 'skipped';
      } else {
        const plainName = safeName(e.name);
        const plainGlobal = path.join(globalDir, plainName);
        if (fs.existsSync(plainGlobal) && skillMdHash(plainGlobal) === e.hash) {
          globalAction = 'already-registered';
        } else {
          const linkTarget = path.join(globalDir, folder);
          if (fs.existsSync(linkTarget)) {
            const lh = skillMdHash(linkTarget);
            if (lh === e.hash) globalAction = 'already-registered';
            else { globalAction = 'skip-different'; skipped++; errors.push(`全局 Skill 目录已存在不同内容条目：${folder}`); }
          } else {
            fs.mkdirSync(globalDir, { recursive: true });
            if (platform === 'win32') {
              copyDir(hubTarget, linkTarget);
              globalAction = 'copied';
            } else {
              fs.symlinkSync(hubTarget, linkTarget, 'dir');
              globalAction = 'linked';
            }
            addedGlobal++;
          }
        }
      }
    } catch (err) {
      errors.push(`${e.name}: ${(err && err.message) || err}`);
      if (!hubAction) hubAction = 'error';
      if (!globalAction) globalAction = 'error';
    }
    outEntries.push({
      key: e.key, name: e.name, folder, hash: e.hash, hash8: e.hash8,
      agentIds: e.installs.map((i) => i.agentId),
      hubAction, globalAction, hubPath: hubTarget
    });
  }
  return {
    ok: true, hubDir, globalDir,
    addedHub, addedGlobal, skipped, errors, entries: outEntries
  };
}

module.exports = { SKILL_AGENTS, parseFrontmatter, listSkills, readSkill, registerSkills };
