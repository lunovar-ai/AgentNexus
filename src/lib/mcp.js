'use strict';
// MCP 管理（FR-56 ~ FR-62）：扫描各 Agent 用户级 MCP 配置 → 同名合并总览 → 详情预览 / 实时编辑写回 → 启停 →
// 新增 / 总库 / 同步分发 → 按位置删除（被删条目写成回收文件直接移入系统废纸篓）→ 从废纸篓还原。
// 纯 Node，不依赖 Electron，可单测；不执行任何 MCP 命令、不联网；列表与日志不返回密钥值。
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const toml = require('./mcp-toml');
const trash = require('./trash');

// 各 Agent 的用户级 MCP 配置文件注册表
// verified: 2026-12-19 本机实测核对；其余为按公开约定整理的候选路径，文件存在才扫描
// toggle: null = 该 Agent 配置格式无原生启停字段；'enabled-false' / 'disabled-true' = 原生启停字段
const MCP_AGENTS = [
  { id: 'claude', name: 'Claude Code', color: '#D97757', file: '~/.claude.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: true, builtinNames: [] },
  { id: 'codex', name: 'Codex', color: '#10A37F', file: '~/.codex/config.toml', format: 'toml', rootKey: 'mcp_servers', shape: 'codex', toggle: 'enabled-false', verified: true, builtinNames: ['node_repl', 'computer-use', 'computer_use', 'browser'] },
  { id: 'opencode', name: 'OpenCode', color: '#3B82F6', file: '~/.config/opencode/opencode.json', format: 'json', rootKey: 'mcp', shape: 'opencode', toggle: 'enabled-false', verified: true, builtinNames: [] },
  { id: 'copilot', name: 'GitHub Copilot', color: '#6E40C9', file: '~/.copilot/mcp-config.json', format: 'json', rootKey: 'mcpServers', shape: 'copilot', toggle: null, verified: true, builtinNames: [] },
  { id: 'codebuddy', name: 'WorkBuddy Code', color: '#06B6D4', file: '~/.codebuddy/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'workbuddy', toggle: 'disabled-true', verified: true, builtinNames: [] },
  { id: 'workbuddy-ai', name: 'WorkBuddy 国际版', color: '#2563EB', file: '~/.workbuddy-ai/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'workbuddy', toggle: 'disabled-true', verified: true, builtinNames: [] },
  { id: 'workbuddy', name: 'WorkBuddy 国内版', color: '#60A5FA', file: '~/.workbuddy/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'workbuddy', toggle: 'disabled-true', verified: true, builtinNames: [] },
  // ---- 候选（按公开约定整理，文件存在才扫描；路径在实现时逐家核对） ----
  { id: 'gemini', name: 'Antigravity', color: '#4285F4', file: '~/.gemini/config/mcp_config.json', format: 'json', rootKey: 'mcpServers', shape: 'gemini', toggle: null, verified: false, builtinNames: [] },
  { id: 'qwen', name: 'Qwen Code', color: '#7C3AED', file: '~/.qwen/settings.json', format: 'json', rootKey: 'mcpServers', shape: 'gemini', toggle: null, verified: false, builtinNames: [] },
  { id: 'iflow', name: 'iFlow CLI', color: '#14B8A6', file: '~/.iflow/settings.json', format: 'json', rootKey: 'mcpServers', shape: 'gemini', toggle: null, verified: false, builtinNames: [] },
  { id: 'cursor', name: 'Grok Build 桌面版', color: '#111827', file: '~/.cursor/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'windsurf', name: 'Devin Desktop', color: '#0EA5E9', file: '~/.codeium/windsurf/mcp_config.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'kiro', name: 'Kiro', color: '#6366F1', file: '~/.kiro/settings/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'workbuddy', toggle: 'disabled-true', verified: false, builtinNames: [] },
  { id: 'droid', name: 'Factory Droid', color: '#64748B', file: '~/.factory/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'junie', name: 'Junie', color: '#A855F7', file: '~/.junie/mcp/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'zed', name: 'Zed', color: '#0F172A', file: '~/.zed/settings.json', format: 'json', rootKey: 'context_servers', shape: 'zed', toggle: null, verified: false, builtinNames: [] },
  { id: 'amp', name: 'Amp', color: '#EC4899', file: '~/.config/amp/settings.json', format: 'json', rootKey: 'amp.mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'zcode', name: 'Zcode', color: '#0EA5E9', file: '~/.zcode/cli/config.json', format: 'json', rootKey: 'mcp.servers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'trae', name: 'TRAE', color: '#EF4444', file: '~/.trae/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'qoder', name: 'Qoder IDE', color: '#8B5CF6', file: '~/.qoder/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] },
  { id: 'grok', name: 'Grok Build TUI', color: '#111827', file: '~/.grok/mcp.json', format: 'json', rootKey: 'mcpServers', shape: 'claude', toggle: null, verified: false, builtinNames: [] }
];

const TRASH_KIND = 'agent-memory-hub.mcp-trash';
const SECRET_TABLE_RE = /^(env|environment|headers|http_headers|env_http_headers)$/i;

function homeOf(opts) { return (opts && opts.home) || os.homedir(); }
function expandHome(spec, home) {
  if (spec === '~') return home;
  if (String(spec).startsWith('~/')) return path.join(home, String(spec).slice(2));
  return spec;
}
function sha256(text) { return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex'); }
function safeName(name) { return String(name == null ? '' : name).trim().replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^\.+/, '') || 'mcp'; }
function isValidName(name) { return /^[A-Za-z0-9_\u4e00-\u9fa5][A-Za-z0-9_.\-\u4e00-\u9fa5]{0,63}$/.test(String(name || '')); }
function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v);
}

function getRoot(container, rootKey) {
  if (!isPlainObject(container)) return null;
  if (Object.prototype.hasOwnProperty.call(container, rootKey)) {
    return isPlainObject(container[rootKey]) ? container[rootKey] : null;
  }
  let cur = container;
  for (const p of String(rootKey).split('.')) {
    if (!isPlainObject(cur)) return null;
    cur = cur[p];
  }
  return isPlainObject(cur) ? cur : null;
}

function ensureRoot(container, rootKey) {
  if (Object.prototype.hasOwnProperty.call(container, rootKey) && isPlainObject(container[rootKey])) return container[rootKey];
  let cur = container;
  for (const p of String(rootKey).split('.')) {
    if (!isPlainObject(cur[p])) cur[p] = {};
    cur = cur[p];
  }
  return cur;
}

// 把各 Agent 的原生条目统一成 { transport, command, args, env, url, headers, timeout, enabled }
function normalizeEntry(agent, raw) {
  const r = isPlainObject(raw) ? raw : {};
  const shape = agent.shape;
  let transport = 'stdio';
  let command = '';
  let args = [];
  let env = {};
  let url = '';
  let headers = {};
  let timeout = null;
  let enabled = true;
  const remoteType = () => (/^sse$/i.test(String(r.type || '')) ? 'sse' : 'http');
  if (shape === 'opencode') {
    if (r.type === 'remote') {
      transport = 'http'; url = String(r.url || ''); headers = isPlainObject(r.headers) ? r.headers : {};
    } else {
      const cmd = Array.isArray(r.command) ? r.command : (r.command ? [r.command] : []);
      command = String(cmd[0] || ''); args = cmd.slice(1).map(String);
      env = isPlainObject(r.environment) ? r.environment : {};
    }
    enabled = r.enabled !== false;
  } else if (shape === 'codex') {
    if (r.command) {
      command = String(r.command); args = Array.isArray(r.args) ? r.args.map(String) : [];
      env = isPlainObject(r.env) ? r.env : {};
    } else {
      transport = 'http'; url = String(r.url || ''); headers = isPlainObject(r.http_headers) ? r.http_headers : {};
    }
    enabled = r.enabled !== false;
  } else if (shape === 'zed') {
    if (isPlainObject(r.command)) {
      command = String(r.command.path || ''); args = Array.isArray(r.command.args) ? r.command.args.map(String) : [];
      env = isPlainObject(r.command.env) ? r.command.env : {};
    } else {
      transport = 'http'; url = String(r.url || ''); headers = isPlainObject(r.headers) ? r.headers : {};
    }
    enabled = r.enabled !== false;
  } else if (shape === 'gemini') {
    if (r.command) {
      command = String(r.command); args = Array.isArray(r.args) ? r.args.map(String) : [];
      env = isPlainObject(r.env) ? r.env : {};
    } else {
      transport = remoteType(); url = String(r.serverUrl || r.httpUrl || r.url || ''); headers = isPlainObject(r.headers) ? r.headers : {};
    }
    enabled = r.enabled !== false && r.disabled !== true;
  } else if (shape === 'workbuddy') {
    if (r.command) {
      command = String(r.command); args = Array.isArray(r.args) ? r.args.map(String) : [];
      env = isPlainObject(r.env) ? r.env : {};
    } else {
      transport = remoteType(); url = String(r.url || ''); headers = isPlainObject(r.headers) ? r.headers : {};
    }
    timeout = typeof r.timeout === 'number' ? r.timeout : null;
    enabled = r.disabled !== true;
  } else if (shape === 'copilot') {
    if (r.command) {
      command = String(r.command); args = Array.isArray(r.args) ? r.args.map(String) : [];
      env = isPlainObject(r.env) ? r.env : {};
    } else {
      transport = remoteType(); url = String(r.url || ''); headers = isPlainObject(r.headers) ? r.headers : {};
    }
    enabled = r.disabled !== true && r.enabled !== false;
  } else { // claude
    if (r.command) {
      command = String(r.command); args = Array.isArray(r.args) ? r.args.map(String) : [];
      env = isPlainObject(r.env) ? r.env : {};
    } else {
      transport = remoteType(); url = String(r.url || ''); headers = isPlainObject(r.headers) ? r.headers : {};
    }
    timeout = typeof r.timeout === 'number' ? r.timeout : null;
    enabled = r.disabled !== true && r.enabled !== false;
  }
  return { transport, command, args, env, url, headers, timeout, enabled };
}

function definitionOf(norm) {
  const d = { transport: norm.transport };
  if (norm.transport === 'stdio') {
    d.command = norm.command; d.args = norm.args.slice(); d.env = Object.assign({}, norm.env);
  } else {
    d.url = norm.url; d.headers = Object.assign({}, norm.headers);
  }
  if (norm.timeout != null) d.timeout = norm.timeout;
  return d;
}

function summaryOf(norm) {
  if (norm.transport === 'stdio') {
    const s = [norm.command].concat(norm.args || []).join(' ').replace(/\s+/g, ' ').trim();
    return s.length > 96 ? s.slice(0, 96) + '…' : s;
  }
  return norm.url || '';
}

function isBuiltin(agent, key, norm) {
  const names = (agent.builtinNames || []).map((x) => String(x).toLowerCase());
  if (names.includes(key)) return true;
  const envKeys = Object.keys(norm.env || {});
  return envKeys.some((k) => /^(CODEX_HOME|NODE_REPL_)/.test(k));
}

// 读取单个 Agent 的 MCP 配置：返回 { exists, path, entries, text, data, error? }
function readAgentConfig(agent, home) {
  const filePath = expandHome(agent.file, home);
  if (!fs.existsSync(filePath)) return { exists: false, path: filePath, entries: {}, text: '' };
  let text = '';
  try { text = fs.readFileSync(filePath, 'utf8'); } catch (e) { return { exists: true, path: filePath, entries: {}, text: '', error: '读取失败：' + ((e && e.message) || e) }; }
  if (!text.trim()) return { exists: true, path: filePath, entries: {}, text };
  if (agent.format === 'toml') {
    const p = toml.parseToml(text);
    if (!p.ok) return { exists: true, path: filePath, entries: {}, text, error: 'TOML 解析失败：' + p.error };
    const servers = isPlainObject(p.data && p.data[agent.rootKey]) ? p.data[agent.rootKey] : {};
    return { exists: true, path: filePath, entries: servers, text, data: p.data };
  }
  let data;
  try { data = JSON.parse(text); } catch (e) { return { exists: true, path: filePath, entries: {}, text, error: 'JSON 解析失败：' + ((e && e.message) || e) }; }
  const root = getRoot(data, agent.rootKey);
  return { exists: true, path: filePath, entries: root || {}, text, data };
}

function findRawName(entries, name) {
  const k = String(name || '').trim().toLowerCase();
  return Object.keys(entries || {}).find((x) => x.toLowerCase() === k) || null;
}

function scanAll(home) {
  const byKey = new Map();
  const errors = [];
  const agentsPresent = [];
  let sourceTotal = 0;
  let order = 0;
  for (const agent of MCP_AGENTS) {
    const cfg = readAgentConfig(agent, home);
    if (!cfg.exists) continue;
    if (cfg.error) { errors.push({ agentId: agent.id, agentName: agent.name, path: cfg.path, error: cfg.error }); continue; }
    const names = Object.keys(cfg.entries || {});
    if (!names.length) continue;
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(cfg.path).mtimeMs; } catch (e) { /* ignore */ }
    let hasAny = false;
    for (const rawName of names) {
      const raw = cfg.entries[rawName];
      if (!isPlainObject(raw)) continue;
      const key = String(rawName).trim().toLowerCase();
      if (!key) continue;
      const norm = normalizeEntry(agent, raw);
      let entry = byKey.get(key);
      if (!entry) { entry = { key, name: String(rawName).trim(), raws: [] }; byKey.set(key, entry); }
      entry.raws.push({ agent, rawName, norm, raw, hash: sha256(JSON.stringify(raw)), builtin: isBuiltin(agent, key, norm), path: cfg.path, mtimeMs, order: order++ });
      hasAny = true;
      sourceTotal++;
    }
    if (hasAny) agentsPresent.push({ id: agent.id, name: agent.name, color: agent.color });
  }
  const servers = [];
  for (const e of byKey.values()) {
    const raws = e.raws;
    let latest = raws[0];
    for (const r of raws) if (r.mtimeMs > latest.mtimeMs || (r.mtimeMs === latest.mtimeMs && r.order < latest.order)) latest = r;
    const sigSet = new Set(raws.map((r) => JSON.stringify([r.norm.transport, r.norm.command, r.norm.args, r.norm.url])));
    const envKeys = Array.from(new Set(raws.reduce((acc, r) => acc.concat(Object.keys(r.norm.env || {})), [])));
    const headerKeys = Array.from(new Set(raws.reduce((acc, r) => acc.concat(Object.keys(r.norm.headers || {})), [])));
    const installs = raws.map((r) => ({
      agentId: r.agent.id, agentName: r.agent.name, agentColor: r.agent.color,
      path: r.path, format: r.agent.format, enabled: r.norm.enabled,
      canToggle: !!r.agent.toggle, toggleKind: r.agent.toggle || null,
      builtin: r.builtin, hash: r.hash
    }));
    servers.push({
      key: e.key, name: e.name, transport: latest.norm.transport,
      command: latest.norm.command, args: latest.norm.args.slice(), url: latest.norm.url,
      summary: summaryOf(latest.norm), envKeys, headerKeys,
      installs, agents: installs.map((i) => ({ id: i.agentId, name: i.agentName, color: i.agentColor })),
      installCount: installs.length, enabledCount: installs.filter((i) => i.enabled).length,
      builtin: installs.every((i) => i.builtin), conflict: sigSet.size > 1,
      latestAgentId: latest.agent.id, updatedAt: new Date(latest.mtimeMs).toISOString()
    });
  }
  servers.sort((a, b) => a.key.localeCompare(b.key));
  return { servers, agentsPresent, errors, sourceTotal };
}

// 列表总览：不返回任何 env / header 的值（只返回键名）
function listMcpServers(opts) {
  const home = homeOf(opts);
  const scan = scanAll(home);
  return {
    ok: true,
    total: scan.servers.length,
    sourceTotal: scan.sourceTotal,
    enabledCount: scan.servers.filter((s) => s.enabledCount > 0).length,
    servers: scan.servers,
    agents: scan.agentsPresent,
    errors: scan.errors
  };
}

function maskRaw(raw) {
  let clone;
  try { clone = JSON.parse(JSON.stringify(raw)); } catch (e) { return raw; }
  if (!isPlainObject(clone)) return clone;
  for (const k of Object.keys(clone)) {
    if (SECRET_TABLE_RE.test(k) && isPlainObject(clone[k])) {
      for (const key of Object.keys(clone[k])) clone[k][key] = '••••••';
    }
  }
  return clone;
}

function maskTomlFragment(fragment) {
  const lines = String(fragment == null ? '' : fragment).split('\n');
  let inSecret = false;
  return lines.map((line) => {
    const stripped = toml.stripComment(line).trim();
    const hm = stripped.match(/^\[(.+)\]$/);
    if (hm) {
      const p = toml.parseKeyPath(hm[1]);
      inSecret = p.length >= 3 && SECRET_TABLE_RE.test(p[p.length - 1]);
      return line;
    }
    if (!inSecret) return line;
    const eq = line.indexOf('=');
    if (eq < 0) return line;
    const left = line.slice(0, eq);
    const commentIdx = line.indexOf('#', eq);
    const tail = commentIdx >= 0 ? '  ' + line.slice(commentIdx) : '';
    return left + '= "••••••"' + tail;
  }).join('\n');
}

// 详情：返回每个来源的原文 text（真实值，供编辑 / 显示）与 maskedText（默认预览）
function readMcpServer(key, opts) {
  const home = homeOf(opts);
  const scan = scanAll(home);
  const k = String(key == null ? '' : key).trim().toLowerCase();
  const entry = scan.servers.find((s) => s.key === k);
  if (!entry) return { ok: false, error: 'MCP 服务器不存在：' + key };
  const installs = entry.installs.map((i) => {
    const agent = MCP_AGENTS.find((a) => a.id === i.agentId);
    const cfg = readAgentConfig(agent, home);
    const rawName = findRawName(cfg.entries, entry.name) || entry.name;
    const raw = cfg.entries[rawName];
    let text = '';
    let maskedText = '';
    if (agent.format === 'toml') {
      text = (toml.getServerFragment(cfg.text, rawName) || '').replace(/\s+$/, '');
      maskedText = maskTomlFragment(text);
    } else {
      text = JSON.stringify(raw, null, 2);
      maskedText = JSON.stringify(maskRaw(raw), null, 2);
    }
    return Object.assign({}, i, { rawName, text, maskedText });
  });
  const server = Object.assign({}, entry);
  delete server.installs;
  return { ok: true, server, installs, latestAgentId: entry.latestAgentId };
}

function detectIndent(text) {
  const m = String(text || '').match(/\n([ \t]+)"/);
  if (m) return m[1][0] === '\t' ? '\t' : m[1].length;
  return 2;
}

function atomicWriteText(filePath, text) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = path.join(path.dirname(filePath), '.' + path.basename(filePath) + '.amh-tmp-' + process.pid + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6));
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, filePath);
}

// 读取现有 JSON 配置 → 交给 mutate 修改 → 返回新文本（保留缩进风格）
function buildJsonText(agent, filePath, mutate) {
  const text = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  let data = {};
  if (text.trim()) data = JSON.parse(text);
  if (!isPlainObject(data)) throw new Error('配置文件格式异常（顶层不是对象）');
  mutate(data);
  return JSON.stringify(data, null, detectIndent(text)) + '\n';
}

function backupConfig(memoryDir, agentId, filePath) {
  if (!memoryDir || !fs.existsSync(filePath)) return null;
  const dir = path.join(memoryDir, 'MCP', '.backups', agentId); // FR-80：MCP 备份留在 MCP/.backups/<agentId>/（bak/ 只放 AGENTS.md 版本）
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let dest = path.join(dir, stamp + '-' + path.basename(filePath));
  let i = 1;
  while (fs.existsSync(dest)) dest = path.join(dir, stamp + '-' + i++ + '-' + path.basename(filePath));
  fs.copyFileSync(filePath, dest);
  return dest;
}

// 写配置文件：先备份原文件，再原子写入；失败时用备份回滚
function writeConfigFile(agent, filePath, newText, opts) {
  const o = opts || {};
  const write = typeof o.writeText === 'function' ? o.writeText : atomicWriteText;
  const backup = backupConfig(o.memoryDir, agent.id, filePath);
  try {
    write(filePath, newText);
    return { ok: true, backup };
  } catch (e) {
    if (backup && fs.existsSync(backup)) {
      try { atomicWriteText(filePath, fs.readFileSync(backup, 'utf8')); } catch (e2) { /* ignore */ }
    }
    return { ok: false, error: (e && e.message) || String(e), backup };
  }
}

function tomlKey(k) { return /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(String(k)); }
function tomlString(v) { return JSON.stringify(String(v)); }

// 规范定义 → 某个 Agent 的原生条目（JSON）或 TOML 片段
function toNative(agent, name, def, opts) {
  const o = opts || {};
  const existingEnabled = o.existing ? normalizeEntry(agent, o.existing).enabled : true;
  const disabled = existingEnabled === false;
  const env = Object.assign({}, def.env || {});
  const headers = Object.assign({}, def.headers || {});
  const args = (def.args || []).slice();
  if (agent.format === 'toml') {
    const keyPath = 'mcp_servers.' + tomlKey(name);
    const lines = ['[' + keyPath + ']'];
    if (def.transport === 'stdio') {
      lines.push('command = ' + tomlString(def.command));
      lines.push('args = [' + args.map(tomlString).join(', ') + ']');
      if (disabled) lines.push('enabled = false');
      if (Object.keys(env).length) {
        lines.push('');
        lines.push('[' + keyPath + '.env]');
        for (const k of Object.keys(env)) lines.push(tomlKey(k) + ' = ' + tomlString(env[k]));
      }
    } else {
      lines.push('url = ' + tomlString(def.url));
      if (disabled) lines.push('enabled = false');
      if (Object.keys(headers).length) {
        lines.push('');
        lines.push('[' + keyPath + '.http_headers]');
        for (const k of Object.keys(headers)) lines.push(tomlKey(k) + ' = ' + tomlString(headers[k]));
      }
    }
    return { kind: 'toml', fragment: lines.join('\n') + '\n' };
  }
  const shape = agent.shape;
  if (shape === 'opencode') {
    if (def.transport === 'stdio') return { kind: 'json', entry: { type: 'local', command: [def.command].concat(args), environment: env, enabled: !disabled } };
    return { kind: 'json', entry: { type: 'remote', url: def.url, headers, enabled: !disabled } };
  }
  if (shape === 'zed') {
    if (def.transport === 'stdio') return { kind: 'json', entry: { command: { path: def.command, args, env } } };
    return { kind: 'json', entry: { url: def.url, headers } };
  }
  if (shape === 'copilot') {
    if (def.transport === 'stdio') return { kind: 'json', entry: { type: 'local', command: def.command, args, env } };
    return { kind: 'json', entry: { type: 'http', url: def.url, headers } };
  }
  if (shape === 'gemini') {
    if (def.transport === 'stdio') return { kind: 'json', entry: { command: def.command, args, env } };
    return { kind: 'json', entry: { httpUrl: def.url, headers } };
  }
  if (shape === 'workbuddy') {
    const entry = def.transport === 'stdio'
      ? { type: 'stdio', command: def.command, args, env }
      : { type: def.transport, url: def.url, headers };
    if (def.timeout != null) entry.timeout = def.timeout;
    if (disabled) entry.disabled = true;
    return { kind: 'json', entry };
  }
  // claude 形态
  if (def.transport === 'stdio') return { kind: 'json', entry: { type: 'stdio', command: def.command, args, env } };
  return { kind: 'json', entry: { type: def.transport, url: def.url, headers } };
}

function normalizeDefinition(input) {
  const d = isPlainObject(input) ? input : {};
  const transport = ['stdio', 'http', 'sse'].includes(d.transport) ? d.transport : (d.command ? 'stdio' : 'http');
  if (transport === 'stdio') {
    const command = String(d.command == null ? '' : d.command).trim();
    if (!command) return { ok: false, error: 'stdio 需要填写命令（command）' };
    const args = Array.isArray(d.args) ? d.args.map((x) => String(x)) : [];
    const env = {};
    if (isPlainObject(d.env)) for (const k of Object.keys(d.env)) env[k] = String(d.env[k]);
    const def = { transport, command, args, env };
    if (typeof d.timeout === 'number' && d.timeout > 0) def.timeout = d.timeout;
    return { ok: true, definition: def };
  }
  const url = String(d.url == null ? '' : d.url).trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: '远程 MCP 需要填写 http(s):// 开头的 URL' };
  const headers = {};
  if (isPlainObject(d.headers)) for (const k of Object.keys(d.headers)) headers[k] = String(d.headers[k]);
  const def = { transport, url, headers };
  if (typeof d.timeout === 'number' && d.timeout > 0) def.timeout = d.timeout;
  return { ok: true, definition: def };
}

// 编辑并写回某个来源的原文（默认只写该来源；scope:'all' 时按各 Agent 原生格式同步到全部安装位置）
function writeMcpServer(key, opts, ctx) {
  const o = opts || {};
  const c = ctx || {};
  const home = homeOf(c);
  const memoryDir = c.memoryDir;
  if (typeof o.rawText !== 'string' || !o.rawText.trim()) return { ok: false, error: '内容不能为空' };
  const scan = scanAll(home);
  const k = String(key == null ? '' : key).trim().toLowerCase();
  const entry = scan.servers.find((s) => s.key === k);
  if (!entry) return { ok: false, error: 'MCP 服务器不存在：' + key };
  const srcInstall = entry.installs.find((i) => i.agentId === o.agentId);
  if (!srcInstall) return { ok: false, error: '该 Agent 没有安装此 MCP 服务器：' + o.agentId };
  const srcAgent = MCP_AGENTS.find((a) => a.id === o.agentId);
  const rawText = o.rawText.replace(/\r\n/g, '\n');
  let srcRaw = null;
  let srcFragment = '';
  try {
    if (srcAgent.format === 'toml') {
      const p = toml.parseToml(rawText);
      if (!p.ok) return { ok: false, error: 'TOML 语法错误：' + p.error };
      const servers = isPlainObject(p.data && p.data[srcAgent.rootKey]) ? p.data[srcAgent.rootKey] : {};
      const nm = findRawName(servers, entry.name);
      if (!nm) return { ok: false, error: '片段里需要保留 [mcp_servers.' + entry.name + '] 表头' };
      srcRaw = servers[nm];
      srcFragment = rawText.replace(/\s+$/, '') + '\n';
    } else {
      let parsed;
      try { parsed = JSON.parse(rawText); } catch (e) { return { ok: false, error: 'JSON 语法错误：' + ((e && e.message) || e) }; }
      if (!isPlainObject(parsed)) return { ok: false, error: 'JSON 内容必须是对象' };
      srcRaw = parsed;
    }
  } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
  const srcNorm = normalizeEntry(srcAgent, srcRaw);
  if (srcNorm.transport === 'stdio' ? !srcNorm.command : !srcNorm.url) return { ok: false, error: '配置无效：缺少 command 或 url' };
  const def = definitionOf(srcNorm);
  const scope = o.scope === 'all' ? 'all' : 'one';
  const targets = scope === 'all' ? entry.installs.map((i) => i.agentId) : [srcAgent.id];
  const written = [];
  const failed = [];
  for (const tid of targets) {
    const agent = MCP_AGENTS.find((a) => a.id === tid);
    if (!agent) continue;
    const cfgPath = expandHome(agent.file, home);
    try {
      const cfg = readAgentConfig(agent, home);
      if (cfg.error) throw new Error(cfg.error);
      const existingName = findRawName(cfg.entries || {}, entry.name) || entry.name;
      let newText;
      if (tid === srcAgent.id) {
        if (agent.format === 'toml') newText = toml.replaceServerFragment(cfg.text || '', existingName, srcFragment);
        else newText = buildJsonText(agent, cfgPath, (data) => { const root = ensureRoot(data, agent.rootKey); root[existingName] = srcRaw; });
      } else {
        const native = toNative(agent, existingName, def, { existing: cfg.entries[existingName] });
        if (native.kind === 'toml') newText = toml.replaceServerFragment(cfg.text || '', existingName, native.fragment);
        else newText = buildJsonText(agent, cfgPath, (data) => { const root = ensureRoot(data, agent.rootKey); root[existingName] = native.entry; });
      }
      const wr = writeConfigFile(agent, cfgPath, newText, { memoryDir, writeText: c.writeText });
      if (!wr.ok) { failed.push({ agentId: agent.id, agentName: agent.name, path: cfgPath, error: wr.error }); continue; }
      written.push({ agentId: agent.id, agentName: agent.name, path: cfgPath });
    } catch (e) {
      failed.push({ agentId: tid, agentName: agent ? agent.name : tid, path: cfgPath, error: (e && e.message) || String(e) });
    }
  }
  const after = scanAll(home);
  const updated = after.servers.find((s) => s.key === k);
  return {
    ok: written.length > 0,
    error: written.length ? undefined : ((failed[0] && failed[0].error) || '写入失败'),
    written, failed, scope, server: updated || null
  };
}

// 启停：只修改该 Agent 的原生启停字段（enabled / disabled）；无原生字段的 Agent 返回 ok:false
function setMcpEnabled(key, agentId, enabled, opts) {
  const o = opts || {};
  const home = homeOf(o);
  const scan = scanAll(home);
  const k = String(key == null ? '' : key).trim().toLowerCase();
  const entry = scan.servers.find((s) => s.key === k);
  if (!entry) return { ok: false, error: 'MCP 服务器不存在：' + key };
  const inst = entry.installs.find((i) => i.agentId === agentId);
  if (!inst) return { ok: false, error: '该 Agent 没有安装此 MCP 服务器：' + agentId };
  const agent = MCP_AGENTS.find((a) => a.id === agentId);
  if (!agent || !agent.toggle) return { ok: false, error: '该 Agent 不支持文件级启停：' + (agent ? agent.name : agentId) };
  const cfg = readAgentConfig(agent, home);
  if (cfg.error) return { ok: false, error: cfg.error };
  const rawName = findRawName(cfg.entries, entry.name);
  if (!rawName) return { ok: false, error: '配置文件中找不到该条目' };
  let newText;
  try {
    if (agent.format === 'toml') {
      newText = agent.toggle === 'enabled-false'
        ? toml.setServerKey(cfg.text, rawName, 'enabled', enabled ? null : 'false')
        : cfg.text;
    } else {
      newText = buildJsonText(agent, cfg.path, (data) => {
        const root = ensureRoot(data, agent.rootKey);
        const raw = root[rawName];
        if (!isPlainObject(raw)) throw new Error('配置条目格式异常');
        if (agent.toggle === 'enabled-false') raw.enabled = !!enabled;
        else raw.disabled = !enabled;
      });
    }
  } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
  const wr = writeConfigFile(agent, cfg.path, newText, { memoryDir: o.memoryDir, writeText: o.writeText });
  if (!wr.ok) return { ok: false, error: wr.error };
  const after = scanAll(home);
  return { ok: true, enabled: !!enabled, agentId, server: after.servers.find((s) => s.key === k) || null };
}

/* ---------------- MCP 总库 / 新增 / 同步分发 ---------------- */
function hubPathOf(memoryDir) { return path.join(memoryDir, 'MCP', 'servers.json'); }

function readHub(memoryDir) {
  if (!memoryDir) return { version: 1, servers: {} };
  try {
    const j = JSON.parse(fs.readFileSync(hubPathOf(memoryDir), 'utf8'));
    if (isPlainObject(j) && isPlainObject(j.servers)) return { version: j.version || 1, servers: j.servers };
  } catch (e) { /* ignore */ }
  return { version: 1, servers: {} };
}

function writeHub(memoryDir, hub) {
  const p = hubPathOf(memoryDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  atomicWriteText(p, JSON.stringify({ version: 1, servers: hub.servers }, null, 2) + '\n');
  return p;
}

function findHubName(hub, name) {
  const k = String(name || '').trim().toLowerCase();
  return Object.keys(hub.servers || {}).find((x) => x.toLowerCase() === k) || null;
}

// 把规范定义写入所选 Agent（相同跳过、不同先备份再更新、不存在则追加）
function distributeDefinition(o) {
  const installed = [];
  const failed = [];
  for (const tid of o.targets) {
    const agent = MCP_AGENTS.find((a) => a.id === tid);
    if (!agent) { failed.push({ targetId: tid, targetName: tid, error: '未知的安装位置：' + tid }); continue; }
    const cfgPath = expandHome(agent.file, o.home);
    try {
      const cfg = readAgentConfig(agent, o.home);
      if (cfg.error) throw new Error(cfg.error);
      const existingName = findRawName(cfg.entries || {}, o.name);
      const existingRaw = existingName ? cfg.entries[existingName] : null;
      if (existingRaw) {
        const curDef = definitionOf(normalizeEntry(agent, existingRaw));
        if (stable(curDef) === stable(o.def)) {
          installed.push({ agentId: agent.id, agentName: agent.name, path: cfgPath, action: 'skipped', backedUpTo: null });
          continue;
        }
      }
      const native = toNative(agent, existingName || o.name, o.def, { existing: existingRaw });
      let newText;
      if (native.kind === 'toml') {
        newText = toml.replaceServerFragment(cfg.exists ? (cfg.text || '') : '', existingName || o.name, native.fragment);
      } else {
        newText = buildJsonText(agent, cfgPath, (data) => { const root = ensureRoot(data, agent.rootKey); root[existingName || o.name] = native.entry; });
      }
      const wr = writeConfigFile(agent, cfgPath, newText, { memoryDir: o.memoryDir, writeText: o.writeText });
      if (!wr.ok) { failed.push({ targetId: tid, targetName: agent.name, error: wr.error }); continue; }
      installed.push({ agentId: agent.id, agentName: agent.name, path: cfgPath, action: existingRaw ? 'updated' : 'installed', backedUpTo: wr.backup || null });
    } catch (e) {
      failed.push({ targetId: tid, targetName: agent.name, error: (e && e.message) || String(e) });
    }
  }
  return { installed, failed };
}

// 新增 MCP 服务器：保存到 MCP 总库，并按各 Agent 原生格式写入所选 Agent
function saveMcpServer(opts, ctx) {
  const o = opts || {};
  const c = ctx || {};
  const home = homeOf(c);
  const memoryDir = c.memoryDir;
  if (!memoryDir) return { ok: false, error: '缺少通用记忆存放目录' };
  const name = String(o.name == null ? '' : o.name).trim();
  if (!isValidName(name)) return { ok: false, error: '名称只能包含字母、数字、中文、-、_、.，且不能有空格或斜杠' };
  const nd = normalizeDefinition(o.definition);
  if (!nd.ok) return { ok: false, error: nd.error };
  const def = nd.definition;
  const hub = readHub(memoryDir);
  const hubName = findHubName(hub, name) || name;
  hub.servers[hubName] = def;
  const hubPath = writeHub(memoryDir, hub);
  const targets = Array.isArray(o.targets) ? Array.from(new Set(o.targets.map(String))) : [];
  const dist = distributeDefinition({ name: hubName, def, targets, home, memoryDir, writeText: c.writeText });
  return {
    ok: dist.failed.length === 0 || dist.installed.length > 0,
    error: dist.installed.length || dist.failed.length === 0 ? undefined : (dist.failed[0] && dist.failed[0].error),
    name: hubName, hubPath, definition: def, installed: dist.installed, failed: dist.failed
  };
}

// 同步：把某条服务器的规范定义（总库优先，否则取已扫描到的最新来源）同步到所选 Agent
function syncMcpServer(key, targets, ctx) {
  const c = ctx || {};
  const home = homeOf(c);
  const memoryDir = c.memoryDir;
  const list = Array.isArray(targets) ? Array.from(new Set(targets.map(String))) : [];
  if (!list.length) return { ok: false, error: '请选择要同步到的 Agent' };
  const scan = scanAll(home);
  const k = String(key == null ? '' : key).trim().toLowerCase();
  const entry = scan.servers.find((s) => s.key === k) || null;
  const hub = readHub(memoryDir);
  const hubName = findHubName(hub, entry ? entry.name : key);
  if (!entry && !hubName) return { ok: false, error: 'MCP 服务器不存在：' + key };
  const name = hubName || entry.name;
  let def = null;
  if (hubName) {
    const nd = normalizeDefinition(hub.servers[hubName]);
    if (nd.ok) def = nd.definition;
  }
  if (!def && entry) {
    const inst = entry.installs.find((i) => i.agentId === entry.latestAgentId) || entry.installs[0];
    const agent = MCP_AGENTS.find((a) => a.id === inst.agentId);
    const cfg = readAgentConfig(agent, home);
    const rawName = findRawName(cfg.entries || {}, entry.name);
    if (rawName) def = definitionOf(normalizeEntry(agent, cfg.entries[rawName]));
  }
  if (!def) return { ok: false, error: '无法解析该 MCP 服务器的定义' };
  const dist = distributeDefinition({ name, def, targets: list, home, memoryDir, writeText: c.writeText });
  return {
    ok: dist.installed.length > 0,
    error: dist.installed.length ? undefined : ((dist.failed[0] && dist.failed[0].error) || '同步失败'),
    name, definition: def, installed: dist.installed, failed: dist.failed
  };
}

/* ---------------- 删除（被删条目写成回收文件直接移入系统废纸篓）+ 从废纸篓还原 ---------------- */
function undoTrash(trashedTo, tmpFile) {
  try {
    if (trashedTo && fs.existsSync(trashedTo)) {
      fs.mkdirSync(path.dirname(tmpFile), { recursive: true });
      try { fs.renameSync(trashedTo, tmpFile); } catch (e) { fs.copyFileSync(trashedTo, tmpFile); fs.rmSync(trashedTo, { force: true }); }
    }
  } catch (e) { /* ignore */ }
  try { fs.rmSync(tmpFile, { force: true }); } catch (e) { /* ignore */ }
}

// 删除 MCP 服务器（按位置选择）：只允许删除扫描到的来源；把被删条目写成回收文件 mcp-<name>@<agentId>.json
// 经 lib/trash.js 移入系统废纸篓，再从真实配置文件移除该条目；写回失败则撤回回收文件并回滚配置
async function deleteMcpServer(key, opts) {
  const o = opts || {};
  const home = homeOf(o);
  const memoryDir = o.memoryDir;
  const scan = scanAll(home);
  const k = String(key == null ? '' : key).trim().toLowerCase();
  const entry = scan.servers.find((s) => s.key === k);
  if (!entry) return { ok: false, error: 'MCP 服务器不存在：' + key };
  const installedIds = entry.installs.map((i) => i.agentId);
  let targets;
  if (o.targets === 'all') targets = installedIds.slice();
  else if (Array.isArray(o.targets)) targets = Array.from(new Set(o.targets.map(String)));
  else targets = [];
  if (!targets.length) return { ok: false, error: '请选择要删除的位置' };
  const bad = targets.filter((t) => !installedIds.includes(t));
  if (bad.length) return { ok: false, error: '所选位置没有该 MCP 服务器：' + bad.join(', ') };
  const trashOpts = { home, platform: o.platform, trashItem: o.trashItem, now: o.now };
  const deleted = [];
  const failed = [];
  for (const inst of entry.installs) {
    if (!targets.includes(inst.agentId)) continue;
    const agent = MCP_AGENTS.find((a) => a.id === inst.agentId);
    const cfg = readAgentConfig(agent, home);
    if (cfg.error) { failed.push({ agentId: agent.id, agentName: agent.name, error: cfg.error }); continue; }
    const rawName = findRawName(cfg.entries, entry.name);
    if (!rawName) { failed.push({ agentId: agent.id, agentName: agent.name, error: '条目已不存在' }); continue; }
    const raw = cfg.entries[rawName];
    let snapshotRaw;
    let newText;
    try {
      if (agent.format === 'toml') {
        snapshotRaw = (toml.getServerFragment(cfg.text, rawName) || '').replace(/\s+$/, '') + '\n';
        newText = toml.removeServerFragment(cfg.text, rawName);
      } else {
        snapshotRaw = JSON.parse(JSON.stringify(raw));
        newText = buildJsonText(agent, cfg.path, (data) => { const root = ensureRoot(data, agent.rootKey); delete root[rawName]; });
      }
    } catch (e) { failed.push({ agentId: agent.id, agentName: agent.name, error: (e && e.message) || String(e) }); continue; }
    const snapshot = {
      kind: TRASH_KIND, version: 1, name: rawName, agentId: agent.id, agentName: agent.name,
      configPath: cfg.path, format: agent.format, rootKey: agent.rootKey,
      deletedAt: new Date(o.now || Date.now()).toISOString(), raw: snapshotRaw
    };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-mcp-trash-'));
    const tmpFile = path.join(tmpDir, 'mcp-' + safeName(rawName) + '@' + agent.id + '.json');
    let tr;
    try {
      fs.writeFileSync(tmpFile, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
      tr = await trash.moveToTrash(tmpFile, trashOpts);
    } catch (e) { tr = { ok: false, error: (e && e.message) || String(e) }; }
    if (!tr.ok) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      failed.push({ agentId: agent.id, agentName: agent.name, error: tr.error || '移入废纸篓失败' });
      continue;
    }
    const wr = writeConfigFile(agent, cfg.path, newText, { memoryDir, writeText: o.writeText });
    if (!wr.ok) {
      undoTrash(tr.to, tmpFile);
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      failed.push({ agentId: agent.id, agentName: agent.name, error: wr.error || '写入配置失败' });
      continue;
    }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    deleted.push({
      agentId: agent.id, agentName: agent.name, path: cfg.path, configPath: cfg.path,
      format: agent.format, trashedTo: tr.to || null, trashDir: tr.trashDir || trash.trashDirOf(trashOpts)
    });
  }
  const after = scanAll(home);
  const still = after.servers.find((s) => s.key === k);
  return {
    ok: deleted.length > 0,
    error: deleted.length ? undefined : ((failed[0] && failed[0].error) || '删除失败'),
    key: entry.key, name: entry.name,
    deleted, failed,
    remaining: still ? { installs: still.installs.length, agentIds: still.installs.map((i) => i.agentId) } : null,
    trashDir: trash.trashDirOf(trashOpts)
  };
}

// 列出系统废纸篓中的 MCP 回收文件（Windows 回收站不暴露路径 → 返回空列表）
function listMcpTrash(opts) {
  const o = opts || {};
  const home = homeOf(o);
  const platform = o.platform || process.platform;
  const trashDir = trash.trashDirOf({ home, platform });
  if (platform === 'win32' || !trashDir || !fs.existsSync(trashDir)) return { ok: true, items: [], trashDir, supported: platform !== 'win32' };
  let names = [];
  try { names = fs.readdirSync(trashDir); } catch (e) { names = []; }
  const items = [];
  for (const n of names) {
    if (!/^mcp-.*\.json$/i.test(n)) continue;
    const p = path.join(trashDir, n);
    try {
      const st = fs.lstatSync(p);
      if (!st.isFile()) continue;
      const j = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (!isPlainObject(j) || j.kind !== TRASH_KIND) continue;
      items.push({
        trashPath: p, fileName: n, name: j.name, agentId: j.agentId, agentName: j.agentName,
        configPath: j.configPath, format: j.format, rootKey: j.rootKey, deletedAt: j.deletedAt, raw: j.raw
      });
    } catch (e) { /* 跳过损坏文件 */ }
  }
  items.sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || '')));
  return { ok: true, items, trashDir, supported: true };
}

// 从废纸篓还原：把回收文件里的 raw 按原格式只插回原配置文件的那一条（不覆盖整个文件）
function restoreMcpFromTrash(trashPath, opts) {
  const o = opts || {};
  const home = homeOf(o);
  const memoryDir = o.memoryDir;
  const platform = o.platform || process.platform;
  const trashDir = path.resolve(trash.trashDirOf({ home, platform }));
  const p = path.resolve(String(trashPath || ''));
  if (path.dirname(p) !== trashDir) return { ok: false, error: '只能还原系统废纸篓中的 MCP 回收文件' };
  if (!fs.existsSync(p)) return { ok: false, error: '回收文件不存在：' + trashPath };
  let snap;
  try { snap = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return { ok: false, error: '回收文件无法解析' }; }
  if (!isPlainObject(snap) || snap.kind !== TRASH_KIND || !snap.name || !snap.agentId) return { ok: false, error: '不是有效的 MCP 回收文件' };
  const agent = MCP_AGENTS.find((a) => a.id === snap.agentId);
  if (!agent) return { ok: false, error: '未知的 Agent：' + snap.agentId };
  const cfgPath = expandHome(agent.file, home);
  if (snap.configPath && path.resolve(expandHome(snap.configPath, home)) !== path.resolve(cfgPath)) {
    return { ok: false, error: '回收文件记录的原配置文件路径与当前 Agent 注册表不一致' };
  }
  const cfg = readAgentConfig(agent, home);
  if (cfg.error) return { ok: false, error: '原配置文件解析失败，无法还原：' + cfg.error };
  const existingName = findRawName(cfg.entries || {}, snap.name);
  if (existingName && !o.overwrite) {
    return { ok: false, error: '原配置文件中已存在同名条目：' + snap.name + '（可勾选覆盖后再还原）', exists: true };
  }
  let newText;
  try {
    if (agent.format === 'toml') {
      const frag = typeof snap.raw === 'string' ? snap.raw : '';
      const parsed = toml.parseToml(frag);
      if (!parsed.ok) throw new Error('回收文件中的 TOML 片段无效');
      newText = toml.replaceServerFragment(cfg.exists ? (cfg.text || '') : '', existingName || snap.name, frag);
    } else {
      if (!isPlainObject(snap.raw)) throw new Error('回收文件中的条目无效');
      const raw = snap.raw;
      newText = buildJsonText(agent, cfgPath, (data) => { const root = ensureRoot(data, agent.rootKey); root[existingName || snap.name] = raw; });
    }
  } catch (e) { return { ok: false, error: '还原失败：' + ((e && e.message) || e) }; }
  const wr = writeConfigFile(agent, cfgPath, newText, { memoryDir, writeText: o.writeText });
  if (!wr.ok) return { ok: false, error: '写入配置失败：' + (wr.error || '') };
  try { fs.rmSync(p, { force: true }); } catch (e) { /* ignore */ }
  return { ok: true, restored: { name: snap.name, agentId: agent.id, agentName: agent.name, path: cfgPath, overwritten: !!existingName } };
}

module.exports = {
  MCP_AGENTS, TRASH_KIND,
  listMcpServers, readMcpServer, writeMcpServer, setMcpEnabled,
  saveMcpServer, syncMcpServer, deleteMcpServer, listMcpTrash, restoreMcpFromTrash,
  normalizeEntry, definitionOf, normalizeDefinition, maskRaw, maskTomlFragment, hubPathOf
};
