'use strict';
// 配置与存储位置：配置存于系统用户数据目录；通用记忆主文件存于用户选择的文件夹（默认与 App 同目录）
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  initialized: false,
  provider: 'deepseek',
  apiKey: '',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-flash',
  memoryDir: '',
  historyKeep: 0,
  dirtyAgents: [],
  redact: { customNames: [], customRegex: [] },
  schedule: { enabled: false, time: null, freq: 'daily' },
  autoConsolidate: { enabled: false },
  lastScheduleRunAt: null,
  lastConsolidatedAt: null,
  lastEditAt: null,
  lastAgentCount: 0,
  lastFileCount: 0,
  lastUsedAI: true
};

function configPath(userDataDir) { return path.join(userDataDir, 'config.json'); }

function loadConfig(userDataDir) {
  let cfg = Object.assign({}, DEFAULTS);
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(userDataDir), 'utf8'));
    cfg = Object.assign(cfg, raw);
  } catch (e) { /* first run */ }
  // 脱敏自定义规则：缺失字段补齐默认值（FR-12）
  const rd = (cfg.redact && typeof cfg.redact === 'object') ? cfg.redact : {};
  cfg.redact = {
    customNames: Array.isArray(rd.customNames) ? rd.customNames : [],
    customRegex: Array.isArray(rd.customRegex) ? rd.customRegex : []
  };
  // 定时整理 / 自动整理：补齐缺省字段并做类型收敛（全部功能免费，无许可字段，FR-63）
  const sch = (cfg.schedule && typeof cfg.schedule === 'object') ? cfg.schedule : {};
  cfg.schedule = {
    enabled: !!sch.enabled,
    time: sch.time == null || sch.time === '' ? null : String(sch.time).trim(),
    freq: sch.freq === 'weekly' ? 'weekly' : 'daily'
  };
  const ac = (cfg.autoConsolidate && typeof cfg.autoConsolidate === 'object') ? cfg.autoConsolidate : {};
  cfg.autoConsolidate = { enabled: !!ac.enabled };
  // 兼容旧版本配置：清除已废止的付费 / 许可字段
  delete cfg.plan;
  delete cfg.license;
  // 迁移已停用的旧模型名（deepseek-chat/deepseek-reasoner 2026-07-24 停用；gpt-4o-mini 等旧名）
  try {
    const { migrateModel } = require('./merger');
    cfg.model = migrateModel(cfg.provider, cfg.model);
  } catch (e) { /* ignore */ }
  return cfg;
}

function saveConfig(userDataDir, cfg) {
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(configPath(userDataDir), JSON.stringify(cfg, null, 2), 'utf8');
  try { fs.chmodSync(configPath(userDataDir), 0o600); } catch (e) { /* windows ignore */ }
}

function isWritable(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch (e) { return false; }
}

// 默认存储位置推荐（跨平台统一，放在用户可见、好编辑、进备份的「文档」目录）：
//  macOS  : ~/Documents/AgentNexus/              （Finder「文档」里直接可见；FR-80：旧名 AgentMemoryHub 启动时自动改名迁移）
//  Windows: %USERPROFILE%\Documents\AgentNexus\ （资源管理器「文档」里直接可见；若文档被 OneDrive 重定向，用系统实际 Documents 路径）
// 开发模式（未打包）: <项目目录>/memory
function defaultMemoryDir({ platform, home, documentsDir, isPackaged, projectDir }) {
  if (!isPackaged) return path.join(projectDir, 'memory');
  const docs = documentsDir || path.join(home, 'Documents');
  return path.join(docs, 'AgentNexus');
}

function memoryPaths(memoryDir) {
  return {
    dir: memoryDir,
    master: path.join(memoryDir, 'AGENTS.md'),
    sources: path.join(memoryDir, 'sources.json'),
    readme: path.join(memoryDir, 'README.txt'),
    bak: path.join(memoryDir, 'bak') // FR-79 / FR-80：历次 AGENTS.md 版本（bak/AGENTS-<id>.md + bak/meta/<id>.json + bak/index.json）
  };
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 记忆文件夹说明（writeMaster 写入与 layout.js 迁移时复用）
function memoryReadmeText() {
  return [
    'AgentNexus · 通用全局记忆文件夹',
    '',
    'AGENTS.md    通用全局记忆主文件（所有 Agent 共用，可直接编辑；本文件夹只保留这一份）',
    'bak/         本地版本备份（每次写入前自动保存上一版 AGENTS.md，历次版本一直累积；可在「版本历史」中对比或回滚）',
    'sources.json 最近一次整理扫描到的来源清单（可删除，不影响功能）',
    'README.txt   本文件夹说明（可删除）',
    '',
    '说明：本文件夹位置可在应用「设置」中更改；更改后应用会自动把各 Agent 的入口重新指向新位置。'
  ].join('\n');
}

function writeMaster(memoryDir, content, scan, meta) {
  fs.mkdirSync(memoryDir, { recursive: true });
  const paths = memoryPaths(memoryDir);
  // 根目录只保留一个 AGENTS.md；历次版本（上一版 AGENTS.md）一直累积保存在 bak/（见 lib/history.js）
  fs.writeFileSync(paths.master, content, 'utf8');
  const manifest = {
    generatedAt: new Date().toISOString(),
    usedAI: !!(meta && meta.usedAI),
    model: (meta && meta.model) || null,
    agentCount: (meta && meta.agentCount) || 0,
    fileCount: (meta && meta.fileCount) || 0,
    sources: (scan.agents || []).map((a) => ({
      agent: a.name,
      id: a.id,
      files: a.files.map((f) => ({ path: f.path, label: f.label, kind: f.kind, size: f.size }))
    }))
  };
  fs.writeFileSync(paths.sources, JSON.stringify(manifest, null, 2), 'utf8');
  fs.writeFileSync(paths.readme, memoryReadmeText(), 'utf8');
  return paths.master;
}

// 标记某 Agent 的自带全局记忆已被编辑、尚未整理进通用版
function markDirtyAgent(cfg, agentId) {
  const list = Array.isArray(cfg.dirtyAgents) ? cfg.dirtyAgents.filter((x) => x && x.id !== agentId) : [];
  list.push({ id: agentId, updatedAt: new Date().toISOString() });
  cfg.dirtyAgents = list;
  return cfg;
}

// 整理成功后清空待整理标记
function clearDirtyAgents(cfg) {
  cfg.dirtyAgents = [];
  return cfg;
}

module.exports = { DEFAULTS, configPath, loadConfig, saveConfig, defaultMemoryDir, memoryPaths, memoryReadmeText, writeMaster, isWritable, timestamp, markDirtyAgent, clearDirtyAgents };
