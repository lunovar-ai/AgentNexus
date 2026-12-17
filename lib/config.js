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
  historyKeep: 30,
  dirtyAgents: [],
  redact: { customNames: [], customRegex: [] },
  schedule: { enabled: false, time: null, freq: 'daily' },
  autoConsolidate: { enabled: false },
  plan: 'free',
  license: { key: '', activatedAt: null, expiresAt: null },
  lastScheduleRunAt: null,
  lastConsolidatedAt: null,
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
  // 定时整理 / 自动整理 / 许可：补齐缺省字段并做类型收敛
  const sch = (cfg.schedule && typeof cfg.schedule === 'object') ? cfg.schedule : {};
  cfg.schedule = {
    enabled: !!sch.enabled,
    time: sch.time == null || sch.time === '' ? null : String(sch.time).trim(),
    freq: sch.freq === 'weekly' ? 'weekly' : 'daily'
  };
  const ac = (cfg.autoConsolidate && typeof cfg.autoConsolidate === 'object') ? cfg.autoConsolidate : {};
  cfg.autoConsolidate = { enabled: !!ac.enabled };
  const lic = (cfg.license && typeof cfg.license === 'object') ? cfg.license : {};
  cfg.license = {
    key: typeof lic.key === 'string' ? lic.key : '',
    activatedAt: lic.activatedAt || null,
    expiresAt: lic.expiresAt || null
  };
  cfg.plan = cfg.plan === 'pro' ? 'pro' : 'free';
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
//  macOS  : ~/Documents/AgentMemoryHub/           （Finder「文档」里直接可见）
//  Windows: %USERPROFILE%\Documents\AgentMemoryHub\（资源管理器「文档」里直接可见；若文档被 OneDrive 重定向，用系统实际 Documents 路径）
// 开发模式（未打包）: <项目目录>/memory
function defaultMemoryDir({ platform, home, documentsDir, isPackaged, projectDir }) {
  if (!isPackaged) return path.join(projectDir, 'memory');
  const docs = documentsDir || path.join(home, 'Documents');
  return path.join(docs, 'AgentMemoryHub');
}

function memoryPaths(memoryDir) {
  return {
    dir: memoryDir,
    master: path.join(memoryDir, 'AGENTS.md'),
    sources: path.join(memoryDir, 'sources.json'),
    readme: path.join(memoryDir, 'README.txt')
  };
}

function timestamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function writeMaster(memoryDir, content, scan, meta) {
  fs.mkdirSync(memoryDir, { recursive: true });
  const paths = memoryPaths(memoryDir);
  // 根目录只保留一个 AGENTS.md；历史版本快照存于 .history/（见 lib/history.js）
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
  const readme = [
    'AgentMemoryHub · 通用全局记忆文件夹',
    '',
    'AGENTS.md    通用全局记忆主文件（所有 Agent 共用，可直接编辑；本文件夹只保留这一份）',
    'sources.json 最近一次整理扫描到的来源清单',
    '',
    '说明：本文件夹位置可在应用「设置」中更改；更改后应用会自动把各 Agent 的入口重新指向新位置。'
  ].join('\n');
  fs.writeFileSync(paths.readme, readme, 'utf8');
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

module.exports = { DEFAULTS, configPath, loadConfig, saveConfig, defaultMemoryDir, memoryPaths, writeMaster, isWritable, timestamp, markDirtyAgent, clearDirtyAgents };
