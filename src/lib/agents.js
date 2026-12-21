'use strict';
// Agent 目录：各 Agent 全局记忆的官方固定路径（macOS / Windows 通用，基于用户主目录）
// read: 用于扫描整理的记忆文件；sw: 切换通用全局记忆时的入口定义
//   channel: 'direct' = 原路径直接放通用版（原文件就地改名 .own 保留）
//            'aux'    = 原文件不动，用官方覆盖/附加入口（Codex override / Grok rules）
const path = require('path');
const fs = require('fs');

const MARKER = '<!-- managed-by: AgentMemoryHub -->';

function expand(spec, home) {
  if (!spec) return [];
  let segs;
  let base;
  if (spec.startsWith('~/') || spec === '~') {
    base = home;
    segs = spec.replace(/^~\/?/, '').split('/').filter(Boolean);
  } else if (path.isAbsolute(spec)) {
    base = path.parse(spec).root;
    segs = spec.slice(base.length).split('/').filter(Boolean);
  } else {
    base = process.cwd();
    segs = spec.split('/').filter(Boolean);
  }
  let cur = [base];
  for (const seg of segs) {
    const next = [];
    for (const dir of cur) {
      if (seg.includes('*')) {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { entries = []; }
        const re = new RegExp('^' + seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
        for (const e of entries) {
          if (re.test(e.name)) next.push(path.join(dir, e.name));
        }
      } else {
        next.push(path.join(dir, seg));
      }
    }
    cur = next;
  }
  return cur;
}

function expandFiles(spec, home) {
  return expand(spec, home).filter((p) => {
    try { return fs.statSync(p).isFile(); } catch (e) { return false; }
  });
}

function expandDirs(spec, home) {
  return expand(spec, home).filter((p) => {
    try { return fs.statSync(p).isDirectory(); } catch (e) { return false; }
  });
}

// 说明：DeepSeek Harness（DSH）暂不支持文件级接管（本期暂缓，按用户 2026-12-17 决定不实现，也不引入 MCP/hook 注入方案）
// 国内主流 Agent 条目核对记录（2026-12-17；2026-12-21 FR-77 跟随官方改名同步展示名，id 不变）：
//   Zcode：全局 ~/.zcode/AGENTS.md；Qoder IDE（原 Qoder）：全局 ~/.qoder-cn/AGENTS.md；TRAE（原 Trae / TRAE CN）：~/.trae(-cn)/memory/user_profile.md；
//   WorkBuddy Code（原 CodeBuddy）：~/.codebuddy/CODEBUDDY.md；WorkBuddy：~/.workbuddy-ai 与旧版 ~/.workbuddy 的 user-*/MEMORY.md；
//   iFlow CLI：~/.iflow/IFLOW.md；Qwen Code：~/.qwen/QWEN.md。详见 docs/sdd/implement-v2.0.md 的 Task 3 核对记录。
const AGENTS = [
  {
    id: 'claude', name: 'Claude Code', color: '#D97757',
    detect: ['~/.claude'],
    read: [
      { spec: '~/.claude/CLAUDE.md', label: '用户级 CLAUDE.md', kind: 'global' },
      { spec: '~/.claude/rules/*.md', label: '用户级规则', kind: 'global' },
      { spec: '~/.claude/projects/*/memory/MEMORY.md', label: '自动记忆索引（按项目）', kind: 'auto' },
      { spec: '~/.claude/projects/*/memory/*.md', label: '自动记忆主题（按项目）', kind: 'auto', exclude: ['MEMORY.md'] }
    ],
    sw: { channel: 'direct', target: '~/.claude/CLAUDE.md' }
  },
  {
    // FR-76（2026-12-21）：官方已把 Codex（CLI）与 Codex 桌面版合并为一个应用（本机桌面版为 ChatGPT.app，bundle id com.openai.codex，
    // 内置 codex-cli），两者共用 ~/.codex（AGENTS.md / config.toml / skills / sessions / memories_v2），因此只保留这一个 Codex 条目。
    id: 'codex', name: 'Codex', color: '#10A37F',
    detect: ['~/.codex'],
    read: [
      { spec: '~/.codex/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' },
      { spec: '~/.codex/AGENTS.override.md', label: '全局覆盖 AGENTS.override.md', kind: 'global' },
      { spec: '~/.codex/memories_v2/extensions/ad_hoc/*.md', label: '自动记忆 · ad-hoc 笔记', kind: 'auto', exclude: ['instructions.md'] },
      { spec: '~/.codex/memories_v2/rollout_summaries/*.md', label: '自动记忆 · 会话摘要', kind: 'auto' },
      { db: 'codex-memories', label: '自动记忆（DB）', kind: 'auto' }
    ],
    sw: { channel: 'aux', aux: '~/.codex/AGENTS.override.md', original: '~/.codex/AGENTS.md' }
  },
  {
    id: 'opencode', name: 'OpenCode', color: '#3B82F6',
    detect: ['~/.config/opencode', '~/.opencode'],
    read: [
      { spec: '~/.config/opencode/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' },
      { spec: '~/.opencode/AGENTS.md', label: '全局 AGENTS.md（备用目录）', kind: 'global' }
    ],
    sw: { channel: 'direct', target: '~/.config/opencode/AGENTS.md' }
  },
  {
    // FR-77：原 Grok CLI 已更名 Grok Build（终端 TUI），配置目录仍为 ~/.grok
    id: 'grok', name: 'Grok Build TUI', color: '#111827',
    detect: ['~/.grok'],
    read: [
      { spec: '~/.grok/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' },
      { spec: '~/.grok/rules/*.md', label: '全局规则', kind: 'global', exclude: ['universal-memory.md'] },
      { spec: '~/.grok/memory-v2/global/MEMORY.md', label: '跨会话记忆索引', kind: 'auto' },
      { spec: '~/.grok/memory-v2/global/topics/*.md', label: '跨会话记忆主题', kind: 'auto' },
      { spec: '~/.grok/memory/MEMORY.md', label: '旧版记忆索引', kind: 'auto' }
    ],
    sw: { channel: 'aux', aux: '~/.grok/rules/universal-memory.md', original: '~/.grok/AGENTS.md' }
  },
  {
    // FR-77：2026-12-14 CodeBuddy 更名 WorkBuddy Code，全局记忆 / Skills / MCP 继续沿用 ~/.codebuddy
    id: 'codebuddy', name: 'WorkBuddy Code', color: '#06B6D4',
    detect: ['~/.codebuddy', '~/.codebuddycn'],
    read: [
      { spec: '~/.codebuddy/CODEBUDDY.md', label: '用户级 CODEBUDDY.md', kind: 'global' },
      { spec: '~/.codebuddy/rules/*.md', label: '用户级规则', kind: 'global' },
      { spec: '~/.codebuddy/rules/*/*.md', label: '用户级规则（子目录）', kind: 'global' },
      { spec: '~/.codebuddy/memories/global/MEMORY.md', label: '全局自动记忆', kind: 'auto' },
      { spec: '~/.codebuddy/memery/*_memery.md', label: '旧版用户画像', kind: 'auto' }
    ],
    sw: { channel: 'direct', target: '~/.codebuddy/CODEBUDDY.md' }
  },
  {
    id: 'copilot', name: 'GitHub Copilot', color: '#6E40C9',
    detect: ['~/.copilot'],
    read: [
      { spec: '~/.copilot/copilot-instructions.md', label: '用户级指令', kind: 'global' },
      { spec: '~/.copilot/instructions/*.instructions.md', label: '模块化指令', kind: 'global' },
      { spec: '~/.copilot/instructions/*/*.instructions.md', label: '模块化指令（子目录）', kind: 'global' }
    ],
    sw: { channel: 'direct', target: '~/.copilot/copilot-instructions.md' }
  },
  {
    id: 'workbuddy-ai', name: 'WorkBuddy 国际版', color: '#2563EB',
    detect: ['~/.workbuddy-ai'],
    read: [
      { spec: '~/.workbuddy-ai/user-*/MEMORY.md', label: '用户级本地记忆', kind: 'global' },
      { spec: '~/.workbuddy-ai/user-*/SOUL.md', label: '身份 SOUL.md', kind: 'identity' },
      { spec: '~/.workbuddy-ai/user-*/USER.md', label: '用户画像 USER.md', kind: 'identity' },
      { spec: '~/.workbuddy-ai/user-*/IDENTITY.md', label: '身份 IDENTITY.md', kind: 'identity' },
      { spec: '~/.workbuddy-ai/memory/*_memory.md', label: '云端记忆画像镜像', kind: 'auto' }
    ],
    sw: { channel: 'direct', target: '~/.workbuddy-ai/user-*/MEMORY.md' }
  },
  {
    id: 'workbuddy', name: 'WorkBuddy 国内版', color: '#60A5FA',
    detect: ['~/.workbuddy'],
    read: [
      { spec: '~/.workbuddy/user-*/MEMORY.md', label: '用户级本地记忆', kind: 'global' },
      { spec: '~/.workbuddy/user-*/SOUL.md', label: '身份 SOUL.md', kind: 'identity' },
      { spec: '~/.workbuddy/user-*/USER.md', label: '用户画像 USER.md', kind: 'identity' },
      { spec: '~/.workbuddy/memory/*_memory.md', label: '云端记忆画像镜像', kind: 'auto' }
    ],
    sw: { channel: 'direct', target: '~/.workbuddy/user-*/MEMORY.md' }
  },
  {
    // FR-77：2026-10-09 TraeWork + TraeCode 合并为统一 TRAE，路径仍为 ~/.trae / ~/.trae-cn
    id: 'trae', name: 'TRAE', color: '#EF4444',
    detect: ['~/.trae', '~/.trae-cn'],
    read: [
      { spec: '~/.trae/memory/user_profile.md', label: '全局记忆', kind: 'global' },
      { spec: '~/.trae/memory/projects/*/project_memory.md', label: '项目记忆', kind: 'auto' },
      { spec: '~/.trae-cn/memory/user_profile.md', label: '全局记忆（CN）', kind: 'global' },
      { spec: '~/.trae-cn/memory/projects/*/project_memory.md', label: '项目记忆（CN）', kind: 'auto' }
    ],
    sw: { channel: 'direct', target: '~/.trae/memory/user_profile.md', altTarget: '~/.trae-cn/memory/user_profile.md' }
  },
  {
    // FR-77：2026-08-12 Qoder 桌面应用更名 Qoder IDE（国内版 Qoder CN IDE），用户级记忆仍为 ~/.qoder-cn/AGENTS.md
    id: 'qoder', name: 'Qoder IDE', color: '#8B5CF6',
    detect: ['~/.qoder-cn', '~/.qoder'],
    read: [
      { spec: '~/.qoder-cn/AGENTS.md', label: '用户级 AGENTS.md', kind: 'global' },
      { spec: '~/.qoder-cn/memory/MEMORY.md', label: '用户级自动记忆', kind: 'auto' },
      { spec: '~/.qoder-cn/projects/*/memory/MEMORY.md', label: '项目自动记忆', kind: 'auto' },
      { spec: '~/.qoder/memories/*/global/*/*.md', label: 'IDE 全局记忆', kind: 'auto' }
    ],
    sw: { channel: 'direct', target: '~/.qoder-cn/AGENTS.md' }
  },
  {
    id: 'zcode', name: 'Zcode', color: '#0EA5E9',
    detect: ['~/.zcode'],
    read: [
      { spec: '~/.zcode/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' },
      { spec: '~/.zcode/cli/memories/projects/*/memory/MEMORY.md', label: '项目记忆索引', kind: 'auto' },
      { spec: '~/.zcode/cli/memories/projects/*/memory/*.md', label: '项目记忆主题', kind: 'auto', exclude: ['MEMORY.md'] }
    ],
    sw: { channel: 'direct', target: '~/.zcode/AGENTS.md' }
  },
  {
    // FR-77（2026-12-21）：Gemini CLI 个人版 2026-06-18 停服，由 Antigravity CLI（agy）接替；id 仍为 gemini。
    // 官方迁移说明：全局 ~/.gemini/GEMINI.md 仍读取；全局发现层为 ~/.gemini/config/（GEMINI.md / AGENTS.md / rules / skills / mcp_config.json）。
    id: 'gemini', name: 'Antigravity', color: '#4285F4',
    detect: ['~/.gemini'],
    read: [
      { spec: '~/.gemini/GEMINI.md', label: '全局 GEMINI.md', kind: 'global' },
      { spec: '~/.gemini/config/GEMINI.md', label: '全局 GEMINI.md（全局发现层）', kind: 'global' },
      { spec: '~/.gemini/config/AGENTS.md', label: '全局 AGENTS.md（全局发现层）', kind: 'global' },
      { spec: '~/.gemini/config/rules/*.md', label: '全局规则（全局发现层）', kind: 'global' }
    ],
    sw: { channel: 'direct', target: '~/.gemini/GEMINI.md' }
  },
  {
    id: 'qwen', name: 'Qwen Code', color: '#7C3AED',
    detect: ['~/.qwen'],
    read: [{ spec: '~/.qwen/QWEN.md', label: '全局 QWEN.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.qwen/QWEN.md' }
  },
  {
    id: 'iflow', name: 'iFlow CLI', color: '#14B8A6',
    detect: ['~/.iflow'],
    read: [{ spec: '~/.iflow/IFLOW.md', label: '全局 IFLOW.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.iflow/IFLOW.md' }
  },
  // ---- 全球主流 Agent（2026-12-18 v1.1 扩展：覆盖 27 个；以下为候选路径，目录存在才展示/生效，后续逐家核对官方文档） ----
  {
    // FR-77：2026-12-01 Cursor 桌面应用更名 Grok Build 桌面应用（沿用 ~/.cursor，原 IDE / 会话 / 第三方模型照常）
    id: 'cursor', name: 'Grok Build 桌面版', color: '#111827',
    detect: ['~/.cursor'],
    read: [
      { spec: '~/.cursor/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' },
      { spec: '~/.cursor/rules/*.mdc', label: '全局规则', kind: 'global' }
    ],
    sw: { channel: 'direct', target: '~/.cursor/AGENTS.md' }
  },
  {
    // FR-77：2026-06-02 Windsurf 更名 Devin Desktop（Cognition OTA），配置目录仍为 ~/.codeium/windsurf
    id: 'windsurf', name: 'Devin Desktop', color: '#0EA5E9',
    detect: ['~/.codeium/windsurf'],
    read: [{ spec: '~/.codeium/windsurf/memories/global_rules.md', label: '全局规则', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.codeium/windsurf/memories/global_rules.md' }
  },
  {
    id: 'cline', name: 'Cline', color: '#F59E0B',
    detect: ['~/.cline'],
    read: [{ spec: '~/.cline/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.cline/AGENTS.md' }
  },
  {
    id: 'roo', name: 'Roo Code', color: '#EF4444',
    detect: ['~/.roo'],
    read: [{ spec: '~/.roo/rules/*.md', label: '全局规则', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.roo/rules/AGENTS.md' }
  },
  {
    id: 'kilocode', name: 'Kilo Code', color: '#8B5CF6',
    detect: ['~/.kilocode'],
    read: [{ spec: '~/.kilocode/rules/*.md', label: '全局规则', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.kilocode/rules/AGENTS.md' }
  },
  {
    id: 'continue', name: 'Continue', color: '#14B8A6',
    detect: ['~/.continue'],
    read: [{ spec: '~/.continue/rules/*.md', label: '全局规则', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.continue/rules/AGENTS.md' }
  },
  {
    id: 'amp', name: 'Amp', color: '#EC4899',
    detect: ['~/.amp', '~/.config/amp'],
    read: [{ spec: '~/.config/amp/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.config/amp/AGENTS.md' }
  },
  {
    id: 'kiro', name: 'Kiro', color: '#6366F1',
    detect: ['~/.kiro'],
    read: [{ spec: '~/.kiro/steering/*.md', label: '全局 Steering', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.kiro/steering/AGENTS.md' }
  },
  {
    id: 'warp', name: 'Warp', color: '#22C55E',
    detect: ['~/.warp'],
    read: [{ spec: '~/.warp/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.warp/AGENTS.md' }
  },
  {
    id: 'droid', name: 'Factory Droid', color: '#64748B',
    detect: ['~/.factory'],
    read: [{ spec: '~/.factory/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.factory/AGENTS.md' }
  },
  {
    id: 'augment', name: 'Augment Code', color: '#7C3AED',
    detect: ['~/.augment'],
    read: [{ spec: '~/.augment/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.augment/AGENTS.md' }
  },
  {
    id: 'junie', name: 'Junie', color: '#A855F7',
    detect: ['~/.junie'],
    read: [{ spec: '~/.junie/guidelines.md', label: '全局 guidelines.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.junie/guidelines.md' }
  },
  {
    id: 'zed', name: 'Zed', color: '#0F172A',
    detect: ['~/.zed', '~/.config/zed'],
    read: [{ spec: '~/.config/zed/AGENTS.md', label: '全局 AGENTS.md', kind: 'global' }],
    sw: { channel: 'direct', target: '~/.config/zed/AGENTS.md' }
  }
];

// 解析某 Agent 的切换入口路径（处理通配符与备选路径）
function resolveSwitch(agent, home) {
  const sw = agent.sw;
  if (!sw) return null;
  const pick = (spec) => {
    if (!spec) return null;
    if (!spec.includes('*')) return path.join(home, spec.replace(/^~\/?/, ''));
    // 含通配：优先已存在的文件，其次已存在的父目录
    const existing = expandFiles(spec, home);
    if (existing.length) return existing[0];
    const parts = spec.split('/');
    const fileName = parts.pop();
    const dirs = expandDirs(parts.join('/'), home);
    if (dirs.length) return path.join(dirs[0], fileName);
    return null;
  };
  let target = pick(sw.target);
  if (sw.altTarget) {
    const alt = pick(sw.altTarget);
    const targetDirExists = target && fs.existsSync(path.dirname(target));
    if (!targetDirExists && alt) target = alt;
  }
  if (sw.channel === 'aux') {
    const aux = sw.aux ? path.join(home, sw.aux.replace(/^~\/?/, '')) : null;
    const original = sw.original ? path.join(home, sw.original.replace(/^~\/?/, '')) : null;
    return { channel: 'aux', aux, original, target: original };
  }
  return { channel: 'direct', target };
}

function detectAgents(home) {
  const out = [];
  for (const a of AGENTS) {
    const found = (a.detect || []).some((d) => {
      const p = path.join(home, d.replace(/^~\/?/, ''));
      return fs.existsSync(p);
    });
    if (found) out.push(a.id);
  }
  return out;
}

// 安装形态探测（FR-76 / FR-78）：只用于记忆管理卡片标注「CLI + 桌面版 / 仅 CLI / 仅桌面版」，不拆分成多个 Agent 条目。
// 目前覆盖 Codex（CLI + 桌面版共用 ~/.codex）、Claude Code（CLI + 桌面版共用 ~/.claude）、GitHub Copilot（CLI + 桌面版共用 ~/.copilot）；其余 Agent 返回 null。
// opts 可注入 platform / pathEnv / binDirs / appDirs（测试用）：提供 binDirs / appDirs 时完全替换默认候选目录。
const SURFACES = {
  codex: {
    cli: ['codex'],
    // ChatGPT.app 为合并后的 Codex 桌面端（bundle id com.openai.codex，内置 codex-cli）；Codex.app 为旧版桌面端
    darwin: [
      { app: 'ChatGPT.app', markers: ['Contents/Resources/codex-cli', 'Contents/Resources/com.openai.codex.manifest'] },
      { app: 'Codex.app', markers: ['Contents/Resources'] }
    ],
    win32: ['AppData/Local/Programs/Codex', 'AppData/Local/Programs/ChatGPT']
  },
  claude: {
    cli: ['claude'],
    // Claude Desktop（Code 选项卡即 Claude Code 桌面版，与 CLI 共用 ~/.claude / CLAUDE.md）
    darwin: [{ app: 'Claude.app' }],
    win32: ['AppData/Local/Programs/Claude', 'AppData/Local/AnthropicClaude']
  },
  copilot: {
    cli: ['copilot'],
    // GitHub Copilot app（独立桌面应用，与 Copilot CLI 共用 ~/.copilot）
    darwin: [{ app: 'GitHub Copilot.app' }, { app: 'Copilot.app' }],
    win32: ['AppData/Local/Programs/GitHub Copilot', 'AppData/Local/Programs/Copilot']
  }
};

function detectSurfaces(agent, home, opts) {
  const spec = agent && SURFACES[agent.id];
  if (!spec) return null;
  const o = opts || {};
  const platform = o.platform || process.platform;
  const h = home || '';
  const expandP = (p) => (p === '~' ? h : (String(p).startsWith('~/') ? path.join(h, String(p).slice(2)) : String(p)));
  const statOf = (p) => { try { return fs.statSync(p); } catch (e) { return null; } };
  const isDir = (p) => { const st = statOf(p); return !!(st && st.isDirectory()); };
  const isExec = (p) => {
    const st = statOf(p);
    if (!st || !st.isFile()) return false;
    if (platform === 'win32') return true;
    try { fs.accessSync(p, fs.constants.X_OK); return true; } catch (e) { return false; }
  };

  // CLI：PATH + 常见安装目录里的可执行文件
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  const cliNames = [].concat(...spec.cli.map((n) => exts.map((e) => n + e)));
  let binDirs;
  if (Array.isArray(o.binDirs)) {
    binDirs = o.binDirs.map(expandP);
  } else {
    const pathEnv = o.pathEnv === undefined ? (process.env.PATH || '') : String(o.pathEnv || '');
    binDirs = pathEnv.split(path.delimiter).filter(Boolean);
    if (platform === 'darwin') binDirs.push('/opt/homebrew/bin', '/usr/local/bin', '~/.local/bin', '~/bin', '~/.claude/local', '~/.bun/bin');
    else if (platform === 'win32') binDirs.push('~/AppData/Roaming/npm', '~/.local/bin');
    else binDirs.push('/usr/local/bin', '~/.local/bin', '~/bin', '~/.claude/local', '~/.bun/bin');
    binDirs = binDirs.map(expandP);
  }
  const cli = binDirs.some((d) => cliNames.some((n) => isExec(path.join(d, n))));

  // 桌面版：macOS 在 /Applications、~/Applications 下探测 .app（Codex 要求内含 codex-cli 标记，其余目录存在即算）；Windows 探测安装目录
  let desktop = false;
  if (platform === 'darwin') {
    const appDirs = (Array.isArray(o.appDirs) ? o.appDirs : ['/Applications', '~/Applications']).map(expandP);
    const apps = spec.darwin || [];
    outer: for (const dir of appDirs) {
      for (const a of apps) {
        const appPath = path.join(dir, a.app);
        if (a.markers && a.markers.length) {
          if (a.markers.some((m) => statOf(path.join(appPath, m)))) { desktop = true; break outer; }
        } else if (isDir(appPath)) { desktop = true; break outer; }
      }
    }
  } else if (platform === 'win32') {
    const dirs = Array.isArray(o.appDirs) ? o.appDirs.map(expandP) : (spec.win32 || []).map((rel) => path.join(h, rel));
    desktop = dirs.some((d) => isDir(d));
  }

  const label = cli && desktop ? 'CLI + 桌面版' : cli ? '仅 CLI' : desktop ? '仅桌面版' : '';
  return { cli, desktop, label };
}

module.exports = { AGENTS, MARKER, expand, expandFiles, expandDirs, resolveSwitch, detectAgents, detectSurfaces };
