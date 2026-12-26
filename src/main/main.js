'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, Notification, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { scanMemories } = require('../lib/scanner');
const mergerLib = require('../lib/merger');
const { PROVIDERS, PROVIDER_ORDER, consolidateWithAI, composeDocument } = mergerLib;
const switcher = require('../lib/switcher');
const cfgLib = require('../lib/config');
const history = require('../lib/history');
const nativeMem = require('../lib/native');
const redactor = require('../lib/redactor');
const secretsLib = require('../lib/secrets');
const scheduler = require('../lib/scheduler');
const consolidateLib = require('../lib/consolidate');
const exitGuard = require('../lib/exit-guard');
const diffLib = require('../lib/diff');
const sessionsLib = require('../lib/sessions');
const skillsLib = require('../lib/skills');
const marketLib = require('../lib/skill-market');
const mcpMarketLib = require('../lib/mcp-market');
const trashLib = require('../lib/trash');
const mcpLib = require('../lib/mcp');
const masterEdit = require('../lib/master-edit');
const layoutLib = require('../lib/layout');

// Skill 市场详情缓存（最近 20 条）：安装时复用已拉取的下载包，避免重复下载
const marketCache = new Map();
function rememberMarketPkg(pkg) {
  const id = pkg && pkg.item && pkg.item.id;
  if (!id) return;
  if (marketCache.has(id)) marketCache.delete(id);
  marketCache.set(id, pkg);
  while (marketCache.size > 20) {
    const first = marketCache.keys().next().value;
    marketCache.delete(first);
  }
}

app.setName('AgentNexus');
try {
  // FR-80：用户数据目录随软件名改为 AgentNexus；旧目录 AgentMemoryHub（config.json / api-key.key 等）在新目录不存在时整体改名迁移
  const OLD_UD = path.join(app.getPath('appData'), 'AgentMemoryHub');
  const NEW_UD = path.join(app.getPath('appData'), 'AgentNexus');
  try { if (!fs.existsSync(NEW_UD) && fs.existsSync(OLD_UD)) fs.renameSync(OLD_UD, NEW_UD); } catch (e) { /* ignore */ }
  const ud = process.env.AMH_USER_DATA || NEW_UD;
  app.setPath('userData', ud);
} catch (e) { /* ignore */ }

const HOME = os.homedir();
const PROJECT_DIR = path.join(__dirname, '..', '..'); // 仓库 / 安装包根目录（src/main 上两级）
if (process.argv.some((a) => a.startsWith('--shot='))) app.disableHardwareAcceleration();
let mainWindow = null;

function resolveAppDir() {
  if (!app.isPackaged) return PROJECT_DIR;
  const exec = process.execPath;
  if (process.platform === 'darwin') {
    const idx = exec.indexOf('.app/');
    if (idx !== -1) return path.dirname(exec.slice(0, idx + 4));
  }
  return path.dirname(exec);
}

const APP_DIR = resolveAppDir();
let DOCS_DIR = path.join(HOME, 'Documents');
try { DOCS_DIR = app.getPath('documents') || DOCS_DIR; } catch (e) { /* fallback */ }
const DEFAULT_MEM_DIR = cfgLib.defaultMemoryDir({
  platform: process.platform,
  home: HOME,
  documentsDir: DOCS_DIR,
  isPackaged: app.isPackaged,
  projectDir: PROJECT_DIR
});

// ---------- 密钥安全存储（FR-13 ~ FR-15；2026-12-20 起改用本机密钥文件 AES-256-GCM，彻底不访问系统钥匙串） ----------
let secrets = null;        // 本机密钥文件 AES-256-GCM（enc:v2:），重建 / 更新 App 后仍可解密
let sessionApiKey = ''; // 本地密钥文件不可用时的会话内存 Key（不写 config.json）
let keyMigrationError = null;
let keyDecryptError = null; // 本地密钥文件丢失 / 旧版钥匙串密文无法读取时的解密失败原因

function initSecrets() {
  secrets = secretsLib.createLocalSecrets({ keyFilePath: secretsLib.localKeyPath(app.getPath('userData')) });
  return secrets;
}

// 从配置解析出明文 Key（仅主进程内存使用，绝不返回给渲染进程）
// 注意：这里绝不调用系统钥匙串接口，避免 macOS 弹出「找不到储存 AgentNexus Key 的钥匙串」等授权窗口
function getApiKey(cfg) {
  keyDecryptError = null;
  if (cfg && cfg.apiKeyEnc) {
    const enc = String(cfg.apiKeyEnc);
    if (enc.startsWith(secretsLib.PREFIX_V2)) {
      try { return secrets.unseal(enc); }
      catch (e) {
        keyDecryptError = (e && e.message) || String(e);
        return sessionApiKey || '';
      }
    }
    if (enc.startsWith(secretsLib.PREFIX)) {
      // 旧版 enc:v1:（钥匙串加密）不再尝试解密，提示用户重新输入一次即可（之后保存为 enc:v2: 本机加密）
      keyDecryptError = '旧版钥匙串加密的 API Key 已停用';
      return sessionApiKey || '';
    }
  }
  if (cfg && typeof cfg.apiKey === 'string' && cfg.apiKey) return cfg.apiKey; // 迁移失败时保留的明文（仅内存）
  return sessionApiKey || '';
}

function keyDecryptHint() {
  return '无法解密已保存的 API Key（本地密钥文件可能丢失，或旧版钥匙串密文已停用）。'
    + '请到「设置」重新输入一次 API Key 并保存；新版改为本机加密文件存储，完全不再访问系统钥匙串，之后更新 / 重建软件都不会再出现钥匙串提示。';
}

function withKeyHint(r) {
  if (r && !r.ok && r.aiFailed && keyDecryptError && /未配置 API Key/.test(r.error || '')) r.error = keyDecryptHint();
  return r;
}

// 把明文 Key 安全写入配置对象：优先密文；安全存储不可用时只留在会话内存，不写明文（EX-8）
function storeApiKey(cfg, plain) {
  const key = String(plain == null ? '' : plain).trim();
  if (!key) return { stored: false };
  if (secrets && secrets.available) {
    try {
      cfg.apiKeyEnc = secrets.seal(key);
      delete cfg.apiKey;
      sessionApiKey = key;
      return { stored: true, encrypted: true };
    } catch (e) {
      sessionApiKey = key;
      delete cfg.apiKey;
      delete cfg.apiKeyEnc;
      return { stored: true, encrypted: false, error: '加密失败，API Key 仅保留在本次会话内存中：' + ((e && e.message) || String(e)) };
    }
  }
  sessionApiKey = key;
  delete cfg.apiKey;
  delete cfg.apiKeyEnc;
  return { stored: true, encrypted: false, error: '本地密钥文件不可用，API Key 仅保留在本次会话内存中（不会写入明文配置）' };
}

// FR-79 / FR-80：记忆目录布局迁移（旧 history/ 与旧备份文件导入 bak/ 版本、MCP/Skills 备份回原位），每个目录只跑一次，幂等
// 迁移失败不阻塞启动，且不记入已完成集合（下次 getConfig 会继续重试，迁移本身幂等）
const layoutMigrated = new Set();
function ensureLayout(memoryDir) {
  if (!memoryDir || layoutMigrated.has(memoryDir)) return;
  try {
    layoutLib.migrateMemoryLayout(memoryDir);
    layoutMigrated.add(memoryDir);
  } catch (e) {
    try { console.error('[layout] 记忆目录迁移失败：', (e && e.message) || e); } catch (e2) { /* ignore */ }
  }
}

function getConfig() {
  const cfg = cfgLib.loadConfig(app.getPath('userData'));
  if (!cfg.memoryDir) cfg.memoryDir = DEFAULT_MEM_DIR;
  // FR-80 / FR-82：旧默认目录位置（~/Documents/AgentMemoryHub、~/Documents/AgentNexus）→ ~/AgentNexus（迁移后更新配置，并 repoint 已生效的通用记忆入口）
  let dirRenamed = false;
  try {
    const rn = layoutLib.migrateMemoryDirLocation(cfg.memoryDir, HOME);
    if (rn && rn.ok && rn.dir && rn.dir !== cfg.memoryDir) {
      cfg.memoryDir = rn.dir;
      dirRenamed = true;
      try { cfgLib.saveConfig(app.getPath('userData'), cfg); } catch (e) { /* 下次再保存 */ }
    }
  } catch (e) { /* ignore */ }
  ensureLayout(cfg.memoryDir);
  if (dirRenamed) { try { switcher.repoint(ctxOf(cfg)); } catch (e) { /* ignore */ } }
  if (!secrets) initSecrets();
  // 启动时迁移旧明文 apiKey（FR-14）：成功才落盘删除明文；失败保留原字段并提示，不丢 Key
  if (typeof cfg.apiKey === 'string' && cfg.apiKey.trim()) {
    const mig = secretsLib.migratePlaintextKey(cfg, secrets);
    if (mig.migrated) {
      keyMigrationError = null;
      try { cfgLib.saveConfig(app.getPath('userData'), cfg); } catch (e) { /* 下次再保存 */ }
    } else if (mig.error) {
      keyMigrationError = mig.error;
    }
  }
  return cfg;
}

function ctxOf(cfg) {
  return switcher.makeCtx({ home: HOME, masterPath: cfgLib.memoryPaths(cfg.memoryDir).master });
}

// ---------- 脱敏辅助（FR-7 ~ FR-12）：复用 lib/consolidate 的纯函数 ----------
const summarizeScan = consolidateLib.summarizeScan;
const redactOpts = consolidateLib.redactOptsOf;
const mergeCounts = consolidateLib.mergeCounts;
const previewOf = consolidateLib.previewOf;
const combineRedactions = consolidateLib.combineRedactions;

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    platform: process.platform,
    version: app.getVersion(),
    isPackaged: app.isPackaged,
    appDir: APP_DIR,
    documentsDir: DOCS_DIR,
    home: HOME,
    defaultMemoryDir: DEFAULT_MEM_DIR,
    providers: PROVIDERS,
    providerOrder: PROVIDER_ORDER
  }));

  ipcMain.handle('config:get', () => {
    const cfg = getConfig();
    const mp = cfgLib.memoryPaths(cfg.memoryDir);
    let masterSize = 0, exists = false;
    try { masterSize = fs.statSync(mp.master).size; exists = true; } catch (e) { /* none */ }
    // 只返回 hasApiKey 与末 4 位打码，不返回明文 Key 与密文（FR-15）
    return {
      cfg: secretsLib.publicConfig(cfg, getApiKey(cfg)),
      masterPath: mp.master, masterExists: exists, masterSize,
      keyMigrationError: keyMigrationError || null,
      keyDecryptError: keyDecryptError || null,
      secretsBackend: secrets ? secrets.backend : 'unavailable'
    };
  });

  ipcMain.handle('settings:save', (_e, patch) => {
    const cfg = getConfig();
    for (const k of ['provider', 'baseUrl', 'model']) {
      if (patch && typeof patch[k] === 'string') cfg[k] = patch[k].trim();
    }
    let keyNote = null;
    if (patch && typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      const st = storeApiKey(cfg, patch.apiKey);
      if (st.error) keyNote = st.error;
    }
    if (patch && patch.redact && typeof patch.redact === 'object') {
      const cur = redactOpts(cfg);
      const clean = (v, fb) => (Array.isArray(v)
        ? v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
        : fb);
      cfg.redact = {
        customNames: clean(patch.redact.customNames, cur.customNames),
        customRegex: clean(patch.redact.customRegex, cur.customRegex)
      };
    }
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    return { ok: true, cfg: secretsLib.publicConfig(cfg, getApiKey(cfg)), keyNote };
  });

  ipcMain.handle('onboarding:finish', (_e, patch) => {
    const cfg = getConfig();
    Object.assign(cfg, {
      provider: (patch.provider || cfg.provider || 'deepseek'),
      baseUrl: (patch.baseUrl || cfg.baseUrl || '').trim(),
      model: (patch.model || cfg.model || '').trim(),
      memoryDir: (patch.memoryDir || cfg.memoryDir || DEFAULT_MEM_DIR),
      initialized: true
    });
    let keyNote = null;
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      const st = storeApiKey(cfg, patch.apiKey);
      if (st.error) keyNote = st.error;
    }
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    return { ok: true, cfg: secretsLib.publicConfig(cfg, getApiKey(cfg)), keyNote };
  });

  ipcMain.handle('dialog:chooseDir', async () => {
    const cfg = getConfig();
    const r = await dialog.showOpenDialog(mainWindow, {
      title: '选择通用全局记忆的存放文件夹',
      defaultPath: cfg.memoryDir,
      properties: ['openDirectory', 'createDirectory']
    });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    return { ok: true, dir: r.filePaths[0] };
  });

  ipcMain.handle('memory:scan', (_e, opts) => {
    const cfg = getConfig();
    const dir = (opts && opts.memoryDir) || cfg.memoryDir;
    const scan = scanMemories({ home: HOME, masterPath: cfgLib.memoryPaths(dir).master });
    return summarizeScan(scan);
  });

  // 只扫描 + 调 AI 生成预览，不写任何文件（向导第 3 步用）
  ipcMain.handle('memory:preview', async (_e, opts) => {
    const o = opts || {};
    const cfg = getConfig();
    const dir = o.memoryDir || cfg.memoryDir;
    const masterPath = cfgLib.memoryPaths(dir).master;
    const scan0 = scanMemories({ home: HOME, masterPath });
    if (!scan0.agents.length) {
      return { ok: false, error: '没有扫描到任何可用的 Agent 记忆文件。请先确认至少安装并使用过一个 Agent。' };
    }
    // 发往模型前先脱敏（FR-7 出口①）
    const ro = redactOpts(cfg);
    const redScan = redactor.redactScan(scan0, ro);
    const scan = redScan.scan;
    const apiKey = o.apiKey !== undefined ? o.apiKey : getApiKey(cfg);
    const baseUrl = o.baseUrl !== undefined ? o.baseUrl : cfg.baseUrl;
    const model = o.model !== undefined ? o.model : cfg.model;
    const provider = o.provider !== undefined ? o.provider : cfg.provider;
    // FR-33 / EX-16：只允许 API Key 驱动的 AI 整理，AI 失败直接返回错误、不写盘
    if (!apiKey) {
      return { ok: false, aiFailed: true, error: keyDecryptError ? keyDecryptHint() : '未配置 API Key：请先在设置中填写 API Key 再整理', scan: summarizeScan(scan0) };
    }
    let body, modelUsed = null, usage = null;
    try {
      const r = await consolidateWithAI({ apiKey, baseUrl, model, scan, provider });
      body = r.body; modelUsed = r.model; usage = r.usage;
    } catch (e) {
      return { ok: false, aiFailed: true, error: (e && e.message) || String(e), scan: summarizeScan(scan0) };
    }
    const usedAI = true;
    const composed = composeDocument(body, { usedAI, model: modelUsed, agentCount: scan.agents.length, fileCount: scan.totalFiles });
    // 落盘前兜底脱敏（FR-7 出口②，防模型复述原文）
    const finalRed = redactor.redactText(composed, ro);
    const content = finalRed.text;
    const red = combineRedactions(redScan, finalRed);
    return {
      ok: true, usedAI, model: modelUsed, aiError: null, usage,
      content, memoryDir: dir, masterPath,
      agentCount: scan.agents.length, fileCount: scan.totalFiles,
      redactions: red.redactions, redactionPreview: red.redactionPreview,
      scan: summarizeScan(scan0)
    };
  });

  // 用户确认后才真正写入 AGENTS.md（向导点「下一步」时调用）
  ipcMain.handle('memory:commit', (_e, opts) => {
    const o = opts || {};
    const cfg = getConfig();
    const dir = o.memoryDir || cfg.memoryDir;
    if (!o.content || typeof o.content !== 'string') return { ok: false, error: '没有可写入的内容' };
    try {
      const masterPath = cfgLib.memoryPaths(dir).master;
      const scan = scanMemories({ home: HOME, masterPath });
      // 写入主文件前再兜底脱敏一次（FR-7 出口②）
      const fin = redactor.redactText(o.content, redactOpts(cfg));
      const safeContent = fin.text;
      const prevTotal = (o.redactions && typeof o.redactions.total === 'number') ? o.redactions.total : 0;
      const prevCounts = (o.redactions && o.redactions.counts) || {};
      const prevPreview = Array.isArray(o.redactionPreview) ? o.redactionPreview : [];
      const meta = {
        usedAI: !!o.usedAI, model: o.model || null,
        agentCount: o.agentCount || scan.agents.length, fileCount: o.fileCount || scan.totalFiles,
        trigger: o.trigger || 'manual',
        redactions: { total: prevTotal + fin.total, counts: mergeCounts(prevCounts, fin.counts) },
        redactionPreview: prevPreview.concat(previewOf(fin)).slice(0, 200)
      };
      // 先写版本快照（history/）再写主文件；失败则中止，主文件保持原样
      const snap = history.writeWithHistory({
        memoryDir: dir, masterPath, content: safeContent, scan, meta, keep: cfg.historyKeep
      });
      cfgLib.writeMaster(dir, safeContent, scan, meta); // 更新 sources.json 与 README.txt
      cfg.memoryDir = dir;
      cfg.lastConsolidatedAt = new Date().toISOString();
      cfg.lastEditAt = null;
      cfg.lastAgentCount = meta.agentCount;
      cfg.lastFileCount = meta.fileCount;
      cfg.lastUsedAI = meta.usedAI;
      cfgLib.clearDirtyAgents(cfg); // 整理成功后清空待整理标记
      cfgLib.saveConfig(app.getPath('userData'), cfg);
      return {
        ok: true, masterPath, memoryDir: dir, version: snap.meta, content: safeContent,
        redactions: meta.redactions, redactionPreview: meta.redactionPreview
      };
    } catch (e) {
      return { ok: false, error: '写入失败：' + (e.message || String(e)) };
    }
  });

  ipcMain.handle('memory:consolidate', async (_e, opts) => {
    const o = opts || {};
    const cfg = getConfig();
    const r = await getConsolidator().run({
      cfg,
      trigger: o.trigger || 'manual'
    });
    // 钥匙串读不到 Key 时给出明确原因（而不是笼统的「未配置 API Key」）
    withKeyHint(r);
    if (r.ok) cfgLib.saveConfig(app.getPath('userData'), cfg);
    return r;
  });

  ipcMain.handle('memory:read', () => {
    const cfg = getConfig();
    const mp = cfgLib.memoryPaths(cfg.memoryDir);
    try { return { ok: true, exists: true, path: mp.master, content: fs.readFileSync(mp.master, 'utf8') }; }
    catch (e) { return { ok: true, exists: false, path: mp.master, content: '' }; }
  });

  // 应用内编辑通用全局记忆（FR-64）：dryRun 只做脱敏检查；正式保存先写 history/ 版本快照再原子写主文件
  ipcMain.handle('memory:save', (_e, opts) => {
    const o = opts || {};
    const cfg = getConfig();
    const mp = cfgLib.memoryPaths(cfg.memoryDir);
    const scan = o.dryRun ? null : scanMemories({ home: HOME, masterPath: mp.master });
    const r = masterEdit.saveMasterContent({
      content: o.content, dryRun: !!o.dryRun,
      memoryDir: cfg.memoryDir, masterPath: mp.master, scan,
      keep: cfg.historyKeep, redact: redactOpts(cfg)
    });
    if (!r.ok || r.dryRun) return r;
    const nowIso = new Date().toISOString();
    cfg.lastEditAt = nowIso;
    if (!cfg.lastConsolidatedAt) {
      cfg.lastConsolidatedAt = nowIso;
      cfg.lastAgentCount = scan.agents.length;
      cfg.lastFileCount = scan.totalFiles;
      cfg.lastUsedAI = false;
    }
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    return Object.assign({}, r, { savedAt: nowIso });
  });

  ipcMain.handle('memory:openDir', async () => {
    const cfg = getConfig();
    fs.mkdirSync(cfg.memoryDir, { recursive: true });
    const err = await shell.openPath(cfg.memoryDir);
    return err ? { ok: false, error: err } : { ok: true };
  });

  // 读取单个来源记忆文件内容（向导第 3 步点击文件查看）
  ipcMain.handle('source:read', (_e, filePath) => {
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: '无效的文件路径' };
    try {
      const st = fs.statSync(filePath);
      if (!st.isFile()) return { ok: false, error: '不是普通文件：' + filePath };
      const MAX = 300 * 1024;
      const buf = fs.readFileSync(filePath);
      const truncated = buf.length > MAX;
      const content = (truncated ? buf.slice(0, MAX) : buf).toString('utf8');
      return { ok: true, path: filePath, size: st.size, truncated, content };
    } catch (e) {
      return { ok: false, error: '读取失败：' + ((e && e.message) || e) };
    }
  });

  // 用系统默认应用打开来源文件
  ipcMain.handle('source:open', async (_e, filePath) => {
    if (!filePath || typeof filePath !== 'string') return { ok: false, error: '无效的文件路径' };
    try {
      if (!fs.existsSync(filePath)) return { ok: false, error: '文件不存在：' + filePath };
      const err = await shell.openPath(filePath);
      return err ? { ok: false, error: err } : { ok: true };
    } catch (e) {
      return { ok: false, error: (e && e.message) || String(e) };
    }
  });

  ipcMain.handle('memory:changeDir', (_e, newDir) => {
    if (!newDir || typeof newDir !== 'string') return { ok: false, error: '无效的文件夹路径' };
    const cfg = getConfig();
    const oldDir = cfg.memoryDir;
    const oldMaster = cfgLib.memoryPaths(oldDir).master;
    const newMaster = cfgLib.memoryPaths(newDir).master;
    let historyCopied = 0;
    try {
      fs.mkdirSync(newDir, { recursive: true });
      if (path.resolve(oldMaster) !== path.resolve(newMaster)) {
        // FR-35：先把旧目录 history/ 版本历史迁移到新目录，失败则中止更换，避免历史静默丢失
        const hm = history.migrateHistory(oldDir, newDir);
        if (!hm.ok) return { ok: false, error: '迁移版本历史失败：' + (hm.error || '未知错误') };
        historyCopied = hm.copied || 0;
        if (fs.existsSync(oldMaster) && !fs.existsSync(newMaster)) {
          fs.copyFileSync(oldMaster, newMaster);
        }
      }
    } catch (e) {
      return { ok: false, error: '无法写入该文件夹：' + (e.message || e) };
    }
    cfg.memoryDir = newDir;
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    ensureLayout(newDir); // FR-79：新目录若还是旧布局（.history/ 等）同样迁移
    const repointed = switcher.repoint(ctxOf(cfg));
    return { ok: true, memoryDir: newDir, masterPath: newMaster, repointed, historyCopied };
  });

  ipcMain.handle('switch:status', () => {
    const cfg = getConfig();
    const ctx = ctxOf(cfg);
    return { ok: true, agents: switcher.listStatus(ctx), masterPath: ctx.masterPath };
  });

  ipcMain.handle('switch:set', (_e, { id, mode }) => {
    const cfg = getConfig();
    const ctx = ctxOf(cfg);
    if (!fs.existsSync(ctx.masterPath)) return { ok: false, error: '通用全局记忆文件还不存在，请先整理记忆。' };
    const r = switcher.setMode(id, ctx, mode);
    return Object.assign({ ok: true }, r, { agents: switcher.listStatus(ctx) });
  });

  ipcMain.handle('switch:all', (_e, { mode }) => {
    const cfg = getConfig();
    const ctx = ctxOf(cfg);
    if (!fs.existsSync(ctx.masterPath)) return { ok: false, error: '通用全局记忆文件还不存在，请先整理记忆。' };
    const results = switcher.setAll(ctx, mode);
    const failed = results.filter((r) => !r.ok);
    return { ok: true, results, failed, agents: switcher.listStatus(ctx) };
  });

  // ---------- 版本历史（本地 history/） ----------
  ipcMain.handle('history:list', () => {
    const cfg = getConfig();
    try { return { ok: true, versions: history.listVersions(cfg.memoryDir), memoryDir: cfg.memoryDir }; }
    catch (e) { return { ok: false, error: '读取历史失败：' + ((e && e.message) || e), versions: [] }; }
  });

  ipcMain.handle('history:read', (_e, id) => {
    const cfg = getConfig();
    const v = history.readVersion(cfg.memoryDir, id);
    return v ? { ok: true, meta: v.meta, content: v.content } : { ok: false, error: '版本不存在：' + id };
  });

  ipcMain.handle('history:rollback', (_e, id) => {
    const cfg = getConfig();
    const ctx = ctxOf(cfg);
    const r = history.rollbackTo({ memoryDir: cfg.memoryDir, id, masterPath: ctx.masterPath, ctx });
    if (!r.ok) return r;
    cfg.lastConsolidatedAt = new Date().toISOString();
    cfg.lastEditAt = null;
    cfgLib.clearDirtyAgents(cfg);
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    return { ok: true, version: r.version, repointed: r.repointed, masterPath: ctx.masterPath, agents: switcher.listStatus(ctx) };
  });

  // FR-83：删除单个版本（先移入系统废纸篓，可恢复）与从废纸篓恢复
  ipcMain.handle('history:delete', async (_e, id) => {
    const cfg = getConfig();
    try {
      return await history.deleteVersion({ memoryDir: cfg.memoryDir, id, trashOpts: { trashItem: (p) => shell.trashItem(p) } });
    } catch (e) { return { ok: false, error: '删除版本失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('history:restore', async (_e, opts) => {
    const cfg = getConfig();
    const o = opts || {};
    try {
      return await history.restoreVersion({ memoryDir: cfg.memoryDir, id: o.id, trashPath: o.trashPath, meta: o.meta, trashOpts: { trashItem: (p) => shell.trashItem(p) } });
    } catch (e) { return { ok: false, error: '恢复版本失败：' + ((e && e.message) || e) }; }
  });

  // 两版本行级 diff（FR-4）：fromId 为旧版本，toId 为新版本
  ipcMain.handle('history:diff', (_e, opts) => {
    const o = opts || {};
    const cfg = getConfig();
    const from = history.readVersion(cfg.memoryDir, o.fromId);
    const to = history.readVersion(cfg.memoryDir, o.toId);
    if (!from || !to) return { ok: false, error: '版本不存在，无法对比' };
    const rows = diffLib.diffLines(from.content, to.content);
    return {
      ok: true,
      from: from.meta, to: to.meta,
      rows, stats: diffLib.diffStats(rows),
      truncated: rows.length > 4000
    };
  });

  // ---------- 单 Agent 自带全局记忆读写（绝不改通用版 AGENTS.md） ----------
  ipcMain.handle('native:read', (_e, { id, filePath } = {}) => {
    const cfg = getConfig();
    return nativeMem.readNativeMemory(id, ctxOf(cfg), filePath);
  });

  ipcMain.handle('native:save', (_e, { id, content, dryRun, filePath } = {}) => {
    const cfg = getConfig();
    if (typeof content !== 'string') return { ok: false, error: '内容无效' };
    const ctx = ctxOf(cfg);
    // FR-47：只允许写入该 Agent 清单内的原始记忆文件，防越权
    if (filePath) {
      const list = nativeMem.listNativeFiles(id, ctx);
      if (!list) return { ok: false, error: '未知 Agent 或无法解析其记忆路径：' + id };
      const rp = path.resolve(String(filePath));
      if (!list.files.some((f) => path.resolve(f.path) === rp)) {
        return { ok: false, error: '不允许编辑该文件：' + filePath };
      }
    }
    // 保存前脱敏（FR-31）：只写该 Agent 自己的文件，绝不改通用版
    const fin = redactor.redactText(content, redactOpts(cfg));
    const summary = combineRedactions(null, fin);
    if (dryRun) {
      // 仅返回脱敏报告供 UI 在保存前确认，不写任何文件
      return {
        ok: true, dryRun: true,
        redactions: summary.redactions,
        redactionPreview: summary.redactionPreview,
        content: fin.text
      };
    }
    const r = nativeMem.writeNativeMemory(id, ctx, fin.text, filePath);
    if (r.ok) {
      cfgLib.markDirtyAgent(cfg, id);
      cfgLib.saveConfig(app.getPath('userData'), cfg);
      return Object.assign({}, r, {
        content: fin.text,
        redactions: summary.redactions,
        redactionPreview: summary.redactionPreview
      });
    }
    return r;
  });

  // ---------- 定时 / 自动整理调度（FR-16 ~ FR-20） ----------
  ipcMain.handle('schedule:get', () => {
    const cfg = getConfig();
    return Object.assign({ ok: true }, scheduleStateOf(cfg));
  });

  ipcMain.handle('schedule:save', (_e, patch) => {
    const cfg = getConfig();
    const r = scheduler.applySchedulePatch(cfg, patch || {}, { now: Date.now() });
    if (!r.ok) return Object.assign({ ok: false, error: r.error, code: r.code }, scheduleStateOf(cfg));
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    applySchedulerConfig(cfg);
    return Object.assign({ ok: true }, scheduleStateOf(cfg));
  });

  // 全部功能免费（FR-63）：已移除离线许可与激活入口

  // ---------- 退出确认（FR-32） ----------
  ipcMain.handle('app:requestExit', async () => {
    const decision = runExitFlow();
    if (decision.action === 'cancel') return { action: 'cancel' };
    if (decision.action === 'quit') return { action: 'quit' };
    const r = await consolidateForExit();
    return r.ok
      ? { action: 'consolidate-then-quit' }
      : { action: 'consolidate-then-quit', consolidateError: r.error || '整理失败', note: exitGuard.EXIT_CONSOLIDATE_FAIL_NOTE };
  });

  ipcMain.handle('app:openExternal', (_e, url) => {
    if (typeof url === 'string' && /^https?:\/\//.test(url)) shell.openExternal(url);
  });

  // ---------- 本地会话记录（FR-39，只读） ----------
  ipcMain.handle('sessions:list', (_e, agentId) => {
    try { return sessionsLib.listSessions(agentId, { home: HOME }); }
    catch (e) { return { ok: false, error: '读取会话列表失败：' + ((e && e.message) || e), sessions: [], total: 0 }; }
  });

  ipcMain.handle('sessions:read', (_e, agentId, sessionId) => {
    try { return sessionsLib.readSession(agentId, sessionId, { home: HOME }); }
    catch (e) { return { ok: false, error: '读取会话失败：' + ((e && e.message) || e) }; }
  });

  // ---------- Skill 管理（FR-42~44：扫描去重 / 详情 / 一键去重并注册全局 Skill） ----------
  ipcMain.handle('skills:list', () => {
    try { return skillsLib.listSkills({ home: HOME }); }
    catch (e) { return { ok: false, error: '扫描 Skill 失败：' + ((e && e.message) || e), total: 0, skills: [] }; }
  });

  ipcMain.handle('skills:read', (_e, key) => {
    try { return skillsLib.readSkill(key, { home: HOME }); }
    catch (e) { return { ok: false, error: '读取 Skill 失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('skills:register', () => {
    try {
      const cfg = getConfig();
      return skillsLib.registerSkills({ home: HOME, memoryDir: cfg.memoryDir });
    } catch (e) { return { ok: false, error: '注册 Skill 失败：' + ((e && e.message) || e) }; }
  });

  // ---------- Skill 删除 / 编辑 / 市场（FR-49 ~ FR-51） ----------
  ipcMain.handle('skills:delete', async (_e, opts) => {
    const o = opts || {};
    try {
      return await skillsLib.deleteSkill(o.key, { home: HOME, targets: o.targets, trashItem: (p) => shell.trashItem(p) });
    } catch (e) { return { ok: false, error: '删除 Skill 失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('skills:restore', (_e, opts) => {
    const o = opts || {};
    try {
      return skillsLib.restoreDeletedSkill(o.items, { home: HOME, platform: process.platform });
    } catch (e) { return { ok: false, error: '恢复 Skill 失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('skills:write', (_e, opts) => {
    const o = opts || {};
    try { return skillsLib.writeSkill(o.key, o.content, { home: HOME, scope: o.scope }); }
    catch (e) { return { ok: false, error: '保存 Skill 失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('skills:marketSearch', async (_e, opts) => {
    const o = opts || {};
    try { return await marketLib.searchMarket(o.query, { limit: o.limit }); }
    catch (e) { return { ok: false, error: '搜索 Skill 市场失败：' + ((e && e.message) || e), skills: [] }; }
  });

  ipcMain.handle('skills:marketDetail', async (_e, item) => {
    try {
      const r = await marketLib.fetchMarketSkill(item);
      if (r.ok) rememberMarketPkg(r);
      return r;
    } catch (e) { return { ok: false, error: '读取 Skill 详情失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('skills:marketInstall', async (_e, opts) => {
    const o = opts || {};
    try {
      const item = o.item || {};
      let pkg = marketCache.get(String(item.id || ''));
      if (!pkg) {
        const d = await marketLib.fetchMarketSkill(item);
        if (!d.ok) return { ok: false, error: d.error, installed: [], failed: [] };
        rememberMarketPkg(d);
        pkg = d;
      }
      return await marketLib.installMarketSkill({ home: HOME, platform: process.platform, pkg, targets: o.targets });
    } catch (e) { return { ok: false, error: '安装 Skill 失败：' + ((e && e.message) || e), installed: [], failed: [] }; }
  });

  // ---------- 会话记录删除 / 恢复（FR-52 / FR-67：一律移入系统废纸篓 / 回收站，可一键恢复原位置） ----------
  ipcMain.handle('sessions:delete', async (_e, opts) => {
    const o = opts || {};
    try {
      return await sessionsLib.deleteSession(o.agentId, o.sessionId, { home: HOME, trashItem: (p) => shell.trashItem(p) });
    } catch (e) { return { ok: false, error: '删除会话失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('sessions:restore', async (_e, opts) => {
    const o = opts || {};
    try {
      return await sessionsLib.restoreSession(o.items, { home: HOME, platform: process.platform, listSync: o.listSync || null });
    } catch (e) { return { ok: false, error: '恢复会话失败：' + ((e && e.message) || e) }; }
  });

  // ---------- MCP 管理（FR-56 ~ FR-62：扫描总览 / 详情预览与实时编辑 / 启停 / 新增与总库 / 同步 / 删除到废纸篓 / 还原） ----------
  ipcMain.handle('mcp:list', () => {
    try {
      const r = mcpLib.listMcpServers({ home: HOME });
      r.registry = mcpLib.MCP_AGENTS.map((a) => ({ id: a.id, name: a.name, color: a.color, file: a.file, format: a.format, verified: !!a.verified, canToggle: !!a.toggle }));
      return r;
    } catch (e) { return { ok: false, error: '扫描 MCP 配置失败：' + ((e && e.message) || e), total: 0, servers: [], agents: [], registry: [] }; }
  });

  ipcMain.handle('mcp:read', (_e, key) => {
    try { return mcpLib.readMcpServer(key, { home: HOME }); }
    catch (e) { return { ok: false, error: '读取 MCP 详情失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('mcp:write', (_e, opts) => {
    const o = opts || {};
    try { return mcpLib.writeMcpServer(o.key, { agentId: o.agentId, rawText: o.rawText, scope: o.scope }, { home: HOME, memoryDir: getConfig().memoryDir }); }
    catch (e) { return { ok: false, error: '保存 MCP 配置失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('mcp:toggle', (_e, opts) => {
    const o = opts || {};
    try { return mcpLib.setMcpEnabled(o.key, o.agentId, !!o.enabled, { home: HOME, memoryDir: getConfig().memoryDir }); }
    catch (e) { return { ok: false, error: '启停 MCP 失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('mcp:save', (_e, opts) => {
    const o = opts || {};
    try { return mcpLib.saveMcpServer({ name: o.name, definition: o.definition, targets: o.targets }, { home: HOME, memoryDir: getConfig().memoryDir }); }
    catch (e) { return { ok: false, error: '保存 MCP 服务器失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('mcp:sync', (_e, opts) => {
    const o = opts || {};
    try { return mcpLib.syncMcpServer(o.key, o.targets, { home: HOME, memoryDir: getConfig().memoryDir }); }
    catch (e) { return { ok: false, error: '同步 MCP 失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('mcp:delete', async (_e, opts) => {
    const o = opts || {};
    try { return await mcpLib.deleteMcpServer(o.key, { home: HOME, memoryDir: getConfig().memoryDir, targets: o.targets, trashItem: (p) => shell.trashItem(p) }); }
    catch (e) { return { ok: false, error: '删除 MCP 失败：' + ((e && e.message) || e) }; }
  });

  ipcMain.handle('mcp:trashList', () => {
    try { return mcpLib.listMcpTrash({ home: HOME }); }
    catch (e) { return { ok: false, error: '读取 MCP 废纸篓失败：' + ((e && e.message) || e), items: [] }; }
  });

  ipcMain.handle('mcp:restore', (_e, opts) => {
    const o = opts || {};
    try { return mcpLib.restoreMcpFromTrash(o.trashPath, { home: HOME, memoryDir: getConfig().memoryDir, overwrite: !!o.overwrite }); }
    catch (e) { return { ok: false, error: '还原 MCP 失败：' + ((e && e.message) || e) }; }
  });

  // ---------- MCP 市场（FR-70：官方 MCP Registry 搜索 + 按下载量降序 + 一键安装到所选 Agent） ----------
  ipcMain.handle('mcp:marketSearch', async (_e, opts) => {
    const o = opts || {};
    try { return await mcpMarketLib.searchMcpMarket(o.query, { limit: o.limit, cursor: o.cursor }); }
    catch (e) { return { ok: false, error: '搜索 MCP 市场失败：' + ((e && e.message) || e), servers: [] }; }
  });

  ipcMain.handle('mcp:marketInstall', (_e, opts) => {
    const o = opts || {};
    try {
      return mcpMarketLib.installMarketMcp({ home: HOME, memoryDir: getConfig().memoryDir, item: o.item, targets: o.targets });
    } catch (e) { return { ok: false, error: '安装 MCP 失败：' + ((e && e.message) || e), installed: [], failed: [] }; }
  });

  // 查询指定废纸篓路径是否仍然存在（只认系统废纸篓内的路径；用于删除结果按具体文件实时同步，不靠总数猜）
  ipcMain.handle('trash:status', (_e, opts) => {
    const o = opts || {};
    const paths = Array.isArray(o.paths) ? o.paths : [];
    const exists = {};
    const trashOpts = { home: HOME, platform: process.platform };
    for (const p of paths) {
      if (typeof p !== 'string' || !p) continue;
      let ok = false;
      try { ok = trashLib.isInTrash(p, trashOpts) && trashLib.existsL(p); } catch (e) { ok = false; }
      exists[p] = ok;
    }
    return { ok: true, exists };
  });

  ipcMain.handle('trash:open', async () => {
    try {
      if (process.platform === 'win32') {
        await shell.openExternal('shell:RecycleBinFolder');
        return { ok: true };
      }
      const dir = trashLib.trashDirOf({ home: HOME, platform: process.platform });
      fs.mkdirSync(dir, { recursive: true });
      const err = await shell.openPath(dir);
      return err ? { ok: false, error: err } : { ok: true, dir };
    } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
  });
}

// ---------- 定时 / 托盘 / 退出流程（主进程） ----------
let tray = null;
let consolidator = null;
let sched = null;
let isQuitting = false;
let exiting = false;

function getConsolidator() {
  if (!consolidator) {
    consolidator = consolidateLib.createConsolidator({
      scanMemories, home: HOME, cfgLib, history, redactor, merger: mergerLib,
      getApiKey,
      callAI: (args) => consolidateWithAI(args),
      now: () => Date.now()
    });
  }
  return consolidator;
}

function collectFingerprintFiles(cfg) {
  try {
    const masterPath = cfgLib.memoryPaths(cfg.memoryDir).master;
    const scan = scanMemories({ home: HOME, masterPath });
    // FR-19 / FR-34：除 path/size/mtime 外纳入文件内容 SHA-1
    return scheduler.collectFingerprintFiles(scan);
  } catch (e) { return []; }
}

function getScheduler() {
  if (sched) return sched;
  sched = scheduler.createScheduler({
    pollMs: 60000,
    debounceMs: 60000,
    getFingerprint: () => {
      const cfg = getConfig();
      return scheduler.fingerprint(collectFingerprintFiles(cfg));
    }
  });
  sched.onDue(() => { runAutoConsolidate('schedule'); });
  sched.onWatch(() => { runAutoConsolidate('watch'); });
  return sched;
}

function notifyUser(title, body) {
  try {
    if (Notification.isSupported()) new Notification({ title, body }).show();
  } catch (e) { /* 通知失败不影响流程 */ }
}

async function runAutoConsolidate(trigger) {
  const cfg = getConfig();
  const r = withKeyHint(await getConsolidator().run({ cfg, trigger }));
  if (r.ok) {
    if (trigger === 'schedule') cfg.lastScheduleRunAt = new Date().toISOString();
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    notifyUser(
      trigger === 'schedule' ? '定时整理完成' : '自动整理完成',
      trigger === 'schedule'
        ? '已按计划完成记忆整理并生成新版本。'
        : '检测到记忆文件变更，已自动整理并生成新版本。'
    );
  } else if (!r.skipped) {
    // EX-5：AI 失败或无网络时不写主文件、不产生新版本，保留旧版并通知
    notifyUser('记忆整理失败', (r.error || '未知错误') + '（已保留旧版，未写入主文件）');
  }
  return r;
}

function applySchedulerConfig(cfg) {
  try {
    const s = getScheduler();
    const watch = !!(cfg.autoConsolidate && cfg.autoConsolidate.enabled); // 全部功能免费（FR-63）
    s.start({ schedule: cfg.schedule, watch });
  } catch (e) { /* 调度启动失败不影响主流程 */ }
}

function scheduleStateOf(cfg) {
  const st = sched ? sched.state() : { nextRunAt: null };
  return {
    schedule: cfg.schedule,
    autoConsolidate: cfg.autoConsolidate,
    nextRunAt: st.nextRunAt || null,
    lastScheduleRunAt: cfg.lastScheduleRunAt || null,
    locked: getConsolidator().isBusy(),
    defaultTime: '05:00',
    defaultFreq: 'daily'
  };
}

function fmtLocalTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function showMainWindow() {
  try { if (app.dock && typeof app.dock.show === 'function') app.dock.show(); } catch (e) { /* ignore */ }
  if (!mainWindow) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  try {
    const iconPath = path.join(PROJECT_DIR, 'assets', 'icon.png');
    let img = nativeImage.createFromPath(iconPath);
    if (img.isEmpty()) return null;
    img = img.resize({ width: 16, height: 16 });
    tray = new Tray(img);
    tray.setToolTip('AgentNexus · 全局记忆与工具管家');
    const menu = Menu.buildFromTemplate([
      { label: '打开主界面', click: () => showMainWindow() },
      { label: '立即整理', click: () => { showMainWindow(); runAutoConsolidate('manual'); } },
      { type: 'separator' },
      { label: '退出', click: () => { app.quit(); } }
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => showMainWindow());
    tray.on('double-click', () => showMainWindow());
  } catch (e) { tray = null; }
  return tray;
}

function agentNameList() {
  try {
    const { AGENTS } = require('../lib/agents');
    return AGENTS.map((a) => ({ id: a.id, name: a.name }));
  } catch (e) { return []; }
}

function showMessageSync(opts) {
  if (mainWindow && !mainWindow.isDestroyed()) return dialog.showMessageBoxSync(mainWindow, opts);
  return dialog.showMessageBoxSync(opts);
}

// 退出确认：返回 { action: 'cancel' | 'quit' | 'consolidate-then-quit' }（不直接退出）
function runExitFlow() {
  const cfg = getConfig();
  const prompt = exitGuard.buildExitPrompt(cfg, agentNameList());
  if (!prompt.needed) return { action: 'quit' };
  if (mainWindow && !mainWindow.isVisible()) showMainWindow();
  const idx = showMessageSync({
    type: 'question',
    title: prompt.title,
    message: prompt.message,
    detail: prompt.detail,
    buttons: prompt.buttons,
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  return exitGuard.resolveExitChoice(prompt, idx);
}

async function consolidateForExit() {
  const cfg = getConfig();
  const r = await getConsolidator().run({ cfg, trigger: 'manual' });
  if (r.ok) {
    cfgLib.saveConfig(app.getPath('userData'), cfg);
    return r;
  }
  exitGuard.afterConsolidateFail(cfg); // EX-14：失败保留 dirtyAgents 标记
  cfgLib.saveConfig(app.getPath('userData'), cfg);
  return r;
}

function checkMissedSchedule() {
  try {
    const cfg = getConfig();
    const missed = scheduler.missedRun(new Date(), cfg.schedule, cfg.lastScheduleRunAt);
    if (!missed) return;
    if (mainWindow && !mainWindow.isVisible()) showMainWindow();
    const idx = showMessageSync({
      type: 'question',
      title: '定时整理',
      message: '上次定时整理已错过（' + fmtLocalTime(missed) + '），是否立即补跑？',
      buttons: ['立即补跑', '暂不'],
      defaultId: 0,
      cancelId: 1,
      noLink: true
    });
    if (idx === 0) runAutoConsolidate('schedule');
  } catch (e) { /* 忽略 */ }
}

// 监听系统废纸篓变化：用户在 Finder / 资源管理器里清空或删除回收文件时，实时通知界面同步（FR-66）
let trashWatcher = null;
function startTrashWatcher() {
  try {
    const root = trashLib.trashRootOf({ home: HOME, platform: process.platform });
    if (!root) return;
    fs.mkdirSync(root, { recursive: true });
    let timer = null;
    trashWatcher = fs.watch(root, { persistent: false }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const w of BrowserWindow.getAllWindows()) {
          try { if (!w.isDestroyed()) w.webContents.send('trash:changed'); } catch (e) { /* ignore */ }
        }
      }, 180);
    });
    trashWatcher.on('error', () => { /* 监听失败时由渲染层轮询兜底 */ });
  } catch (e) { trashWatcher = null; }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 780,
    minWidth: 900,
    minHeight: 660,
    title: 'AgentNexus',
    backgroundColor: '#f3ecdd',
    // 使用系统标准标题栏：内容区从标题栏下方开始，macOS 红绿灯与内容互不重叠
    titleBarStyle: 'default',
    icon: path.join(PROJECT_DIR, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  // 关闭窗口最小化到托盘（不退出；退出走托盘 / 菜单的退出流程）
  mainWindow.on('close', (e) => {
    if (isQuitting) return;
    e.preventDefault();
    mainWindow.hide();
    if (process.platform === 'darwin') {
      try { if (app.dock && typeof app.dock.hide === 'function') app.dock.hide(); } catch (err) { /* ignore */ }
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

async function smoke() {
  // 冒烟自检：不弹窗，打印关键信息后退出
  const cfg = getConfig();
  const ctx = ctxOf(cfg);
  const scan = scanMemories({ home: HOME, masterPath: ctx.masterPath });
  console.log(JSON.stringify({
    ok: true, platform: process.platform, isPackaged: app.isPackaged,
    appDir: APP_DIR, defaultMemoryDir: DEFAULT_MEM_DIR, memoryDir: cfg.memoryDir,
    detected: scan.detected, files: scan.totalFiles, chars: scan.totalChars,
    agents: scan.agents.map((a) => ({ id: a.id, files: a.files.length })),
    switch: switcher.listStatus(ctx).map((s) => ({ id: s.id, mode: s.mode })),
    schedule: cfg.schedule,
    autoConsolidate: cfg.autoConsolidate,
    secretsBackend: secrets ? secrets.backend : 'unavailable'
  }, null, 2));
  app.quit();
}

async function shot(outPath, js) {
  // 截图尺寸可用环境变量覆盖（默认 1040×800 窗口；设置 AMH_SHOT_W / AMH_SHOT_H 时按内容区尺寸建窗）
  // AMH_SHOT_JSON_OUT：把执行脚本的返回值写成 JSON（供素材采集脚本记录 layout 坐标）
  const shotW = Number(process.env.AMH_SHOT_W) || 0;
  const shotH = Number(process.env.AMH_SHOT_H) || 0;
  const win = new BrowserWindow({
    width: shotW || 1040, height: shotH || 800,
    ...(shotW && shotH ? { useContentSize: true } : {}),
    show: false,
    backgroundColor: '#f3ecdd',
    webPreferences: { preload: path.join(__dirname, '..', 'preload', 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  await win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  await new Promise((r) => setTimeout(r, 1300));
  if (js) {
    try {
      const out = await win.webContents.executeJavaScript(js);
      if (process.env.AMH_SHOT_JSON_OUT && out !== undefined) {
        fs.writeFileSync(process.env.AMH_SHOT_JSON_OUT, typeof out === 'string' ? out : JSON.stringify(out));
      }
    } catch (e) { console.error('shot js err:', e.message); }
    await new Promise((r) => setTimeout(r, Number(process.env.AMH_SHOT_WAIT || 900)));
  }
  const img = await win.webContents.capturePage();
  fs.writeFileSync(outPath, img.toPNG());
  win.destroy();
}

app.whenReady().then(async () => {
  registerIpc();
  if (process.argv.includes('--smoke')) { smoke(); return; }
  const shotArg = process.argv.find((a) => a.startsWith('--shot='));
  if (shotArg) {
    await shot(shotArg.slice('--shot='.length), process.env.AMH_SHOT_JS || '');
    app.quit();
    return;
  }
  createWindow();
  createTray();
  startTrashWatcher();
  applySchedulerConfig(getConfig());
  checkMissedSchedule();
  app.on('activate', () => { showMainWindow(); });
});

// 退出拦截（FR-32 / AC-22）：有待整理变更或定时/自动整理启用时弹确认框
app.on('before-quit', (e) => {
  if (isQuitting || process.argv.includes('--smoke') || process.argv.some((a) => a.startsWith('--shot='))) return;
  e.preventDefault();
  if (exiting) return;
  exiting = true;
  const decision = runExitFlow();
  if (decision.action === 'cancel') { exiting = false; return; }
  if (decision.action === 'quit') { isQuitting = true; exiting = false; app.quit(); return; }
  // 立即整理并退出：失败按 EX-14 提示后仍退出
  (async () => {
    const r = await consolidateForExit();
    if (!r.ok) {
      try {
        showMessageSync({
          type: 'warning',
          title: 'AgentNexus',
          message: exitGuard.EXIT_CONSOLIDATE_FAIL_NOTE,
          detail: r.error || '',
          buttons: ['退出'],
          defaultId: 0,
          noLink: true
        });
      } catch (err) { /* ignore */ }
    }
    isQuitting = true;
    exiting = false;
    app.quit();
  })();
});

app.on('window-all-closed', () => {
  // 有托盘时常驻后台；无托盘（极端环境）按平台习惯处理
  if (!tray && process.platform !== 'darwin') app.quit();
});
