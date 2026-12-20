'use strict';
// MCP 市场（在线搜索 + 预览 + 安装）：数据源为官方 MCP Registry（https://registry.modelcontextprotocol.io）
// 纯 Node，可注入 fetch / baseUrl 单测，不依赖 Electron；除用户选择的安装目标外不改动任何已有 MCP 配置
// - searchMcpMarket(query, opts)  → GET /v0/servers?search=<q>&limit=<N>，过滤非最新版本并按名称去重，
//                                   再查询 npm / PyPI 月下载量，默认按下载量降序排序
// - marketDefinition(item)        → 把市场条目转成规范定义 { transport, command, args, env } / { transport, url, headers }
// - installMarketMcp(opts)        → 调用 mcp.saveMcpServer 写入 MCP 总库并分发到所选 Agent（相同跳过、不同先备份再更新）
const mcpLib = require('./mcp');

const DEFAULT_REGISTRY = 'https://registry.modelcontextprotocol.io';
const DEFAULT_NPM = 'https://api.npmjs.org';
const DEFAULT_PYPI = 'https://pypistats.org';
const DEFAULT_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 6000;
const DOWNLOAD_CONCURRENCY = 6;

function trimSlash(u) { return String(u || '').trim().replace(/\/+$/, ''); }
function registryBaseOf(opts) { return trimSlash((opts && opts.baseUrl) || process.env.AMH_MCP_MARKET_URL || DEFAULT_REGISTRY) || DEFAULT_REGISTRY; }
function npmBaseOf(opts) { return trimSlash((opts && opts.npmBase) || process.env.AMH_MCP_MARKET_NPM_URL || DEFAULT_NPM) || DEFAULT_NPM; }
function pypiBaseOf(opts) { return trimSlash((opts && opts.pypiBase) || process.env.AMH_MCP_MARKET_PYPI_URL || DEFAULT_PYPI) || DEFAULT_PYPI; }

function fetchFnOf(opts) {
  const o = opts || {};
  return o.fetch || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
}

async function requestJson(url, opts) {
  const o = opts || {};
  const fetchFn = fetchFnOf(o);
  if (!fetchFn) return { ok: false, error: '当前环境不支持网络请求' };
  const timeoutMs = Number(o.timeoutMs) > 0 ? Number(o.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) { /* ignore */ } }, timeoutMs) : null;
  if (timer && typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetchFn(url, {
      headers: { accept: 'application/json', 'user-agent': 'AgentNexus/2.0' },
      signal: ctrl ? ctrl.signal : undefined
    });
    if (!res || !res.ok) return { ok: false, error: 'MCP 市场请求失败（HTTP ' + (res ? res.status : '?') + '）' };
    let data;
    try { data = await res.json(); } catch (e) { return { ok: false, error: 'MCP 市场返回了无法解析的数据' }; }
    return { ok: true, data };
  } catch (e) {
    const aborted = e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || '')));
    const msg = aborted
      ? '请求超时，请检查网络后重试'
      : '无法连接 MCP 市场（registry.modelcontextprotocol.io），请检查网络：' + ((e && e.message) || String(e));
    return { ok: false, error: msg };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function safeShortName(serverName) {
  const raw = String(serverName || '').split('/').filter(Boolean).pop() || String(serverName || 'mcp');
  const s = raw.replace(/[^A-Za-z0-9_.\-\u4e00-\u9fa5]+/g, '-').replace(/^[.\-]+/, '').slice(0, 64);
  return s || 'mcp';
}

function argValues(list) {
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    if (!a || typeof a !== 'object') continue;
    const type = String(a.type || '').toLowerCase();
    if (a.value != null && a.value !== '') {
      if (type === 'named' && a.name) out.push('--' + a.name, String(a.value));
      else out.push(String(a.value));
    } else if (type === 'named' && a.name) {
      // 必填但市场未给默认值：留 --name 占位，安装后可在编辑页补全取值
      out.push('--' + a.name);
    }
  }
  return out;
}

function packageToDef(p) {
  const rt = String(p.registryType || '').toLowerCase();
  const hint = String(p.runtimeHint || '').toLowerCase();
  const rtArgs = argValues(p.runtimeArguments);
  const pkgArgs = argValues(p.packageArguments);
  const identifier = String(p.identifier || '').trim();
  if (!identifier) return null;
  if (rt === 'npm') {
    const args = (rtArgs.length ? rtArgs : ['-y']).concat([identifier], pkgArgs);
    return { command: hint || 'npx', args };
  }
  if (rt === 'pypi') {
    return { command: hint || 'uvx', args: rtArgs.concat([identifier], pkgArgs) };
  }
  if (rt === 'oci') {
    return { command: 'docker', args: ['run', '-i', '--rm'].concat(rtArgs, [identifier], pkgArgs) };
  }
  return null;
}

// 把官方 Registry 的 server 对象规范化成市场条目；无法识别（缺命令 / URL）返回 null
function normalizeServer(raw) {
  const s = raw || {};
  const id = String(s.name || '').trim();
  if (!id) return null;
  const pkgs = Array.isArray(s.packages) ? s.packages : [];
  const remotes = Array.isArray(s.remotes) ? s.remotes : [];
  const pick = pkgs.find((p) => p && /^npm$/i.test(String(p.registryType || '')))
    || pkgs.find((p) => p && /^pypi$/i.test(String(p.registryType || '')))
    || pkgs.find((p) => p && /^oci$/i.test(String(p.registryType || '')));
  let transport = 'stdio';
  let command = '';
  let args = [];
  let packageType = '';
  let packageId = '';
  let url = '';
  let envVars = [];
  let headers = [];
  if (pick) {
    const def = packageToDef(pick);
    if (!def) return null;
    transport = 'stdio';
    command = def.command;
    args = def.args;
    packageType = String(pick.registryType || '').toLowerCase();
    packageId = String(pick.identifier || '');
    envVars = (Array.isArray(pick.environmentVariables) ? pick.environmentVariables : []).map((e) => ({
      name: String((e && e.name) || ''), description: String((e && e.description) || ''),
      isRequired: !!(e && e.isRequired), isSecret: !!(e && e.isSecret),
      default: e && e.default != null ? String(e.default) : ''
    })).filter((e) => e.name);
  } else if (remotes.length) {
    const r = remotes[0] || {};
    const t = String(r.type || '').toLowerCase();
    transport = t === 'sse' ? 'sse' : 'http';
    url = String(r.url || '').trim();
    if (!url) return null;
    packageType = 'remote';
    packageId = url;
    headers = (Array.isArray(r.headers) ? r.headers : []).map((h) => ({
      name: String((h && h.name) || ''), description: String((h && h.description) || ''),
      isRequired: !!(h && h.isRequired), isSecret: !!(h && h.isSecret),
      default: h && h.default != null ? String(h.default) : ''
    })).filter((h) => h.name);
  } else {
    return null;
  }
  const shortName = safeShortName(id);
  return {
    id,
    name: String(s.title || '').trim() || shortName,
    shortName,
    description: String(s.description || '').trim(),
    version: String(s.version || ''),
    repository: (s.repository && s.repository.url) || '',
    websiteUrl: String(s.websiteUrl || ''),
    transport, packageType, packageId, command, args, envVars, url, headers,
    downloads: 0, downloadSource: ''
  };
}

function marketDefinition(item) {
  const it = item || {};
  if (it.transport === 'stdio') {
    const env = {};
    for (const e of it.envVars || []) {
      if (e && e.name && e.default != null && e.default !== '') env[e.name] = String(e.default);
    }
    return { transport: 'stdio', command: String(it.command || ''), args: (it.args || []).map(String), env };
  }
  const hdrs = {};
  for (const h of it.headers || []) {
    if (h && h.name && h.default != null && h.default !== '') hdrs[h.name] = String(h.default);
  }
  return { transport: it.transport === 'sse' ? 'sse' : 'http', url: String(it.url || ''), headers: hdrs };
}

async function fetchDownloads(item, opts) {
  const o = opts || {};
  const fetchFn = fetchFnOf(o);
  if (!fetchFn) return { downloads: 0, source: '' };
  const dlOpts = { fetch: fetchFn, timeoutMs: DOWNLOAD_TIMEOUT_MS };
  try {
    if (item.packageType === 'npm' && item.packageId) {
      const url = `${npmBaseOf(o)}/downloads/point/last-month/${item.packageId}`;
      const r = await requestJson(url, dlOpts);
      if (r.ok && r.data && typeof r.data.downloads === 'number') return { downloads: r.data.downloads, source: 'npm' };
    } else if (item.packageType === 'pypi' && item.packageId) {
      const url = `${pypiBaseOf(o)}/api/packages/${encodeURIComponent(item.packageId)}/recent`;
      const r = await requestJson(url, dlOpts);
      if (r.ok && r.data && r.data.data && typeof r.data.data.last_month === 'number') return { downloads: r.data.data.last_month, source: 'pypi' };
    }
  } catch (e) { /* 下载量查询失败按 0 处理，不影响搜索 */ }
  return { downloads: 0, source: '' };
}

async function mapPool(items, limit, fn) {
  let idx = 0;
  const n = Math.max(1, Math.min(limit || 1, items.length || 1));
  const workers = [];
  for (let w = 0; w < n; w++) {
    workers.push((async () => {
      while (idx < items.length) {
        const cur = items[idx++];
        try { await fn(cur); } catch (e) { /* 单项失败不影响其它 */ }
      }
    })());
  }
  await Promise.all(workers);
}

// 搜索 MCP 市场：返回 { ok, query, total, servers:[...按 downloads 降序], source:'registry.modelcontextprotocol.io' }
// 空关键词时浏览热门（官方 Registry 最新发布的一批），同样按下载量降序
async function searchMcpMarket(query, opts) {
  const o = opts || {};
  const q = String(query == null ? '' : query).trim();
  // 与 Skill 市场保持一致：必须输入至少 2 字符关键词，不提供空搜索 / 热门浏览
  if (q.length < 2) return { ok: false, error: '请输入至少 2 个字符的关键词', servers: [] };
  const limit = Math.min(Math.max(Number(o.limit) || 30, 1), 100);
  const fetchLimit = 100; // 一次多取一些，过滤旧版本并按下载量排序后再分页
  let url = `${registryBaseOf(o)}/v0/servers?limit=${fetchLimit}&search=${encodeURIComponent(q)}`;
  if (o.cursor) url += `&cursor=${encodeURIComponent(o.cursor)}`;
  const r = await requestJson(url, o);
  if (!r.ok) return { ok: false, error: r.error, servers: [] };
  const raw = r.data && Array.isArray(r.data.servers) ? r.data.servers : null;
  if (!raw) return { ok: false, error: 'MCP 市场返回格式异常（缺少 servers 列表）', servers: [] };
  const seen = new Set();
  const servers = [];
  for (const it of raw) {
    const meta = it && it._meta && it._meta['io.modelcontextprotocol.registry/official'];
    if (meta && meta.isLatest === false) continue;
    const n = normalizeServer(it && it.server);
    if (!n || seen.has(n.id)) continue;
    seen.add(n.id);
    servers.push(n);
  }
  await mapPool(servers, DOWNLOAD_CONCURRENCY, async (s) => {
    const d = await fetchDownloads(s, o);
    s.downloads = d.downloads;
    s.downloadSource = d.source;
  });
  // 默认按下载量降序：下载量最高的 MCP 排在最前面
  servers.sort((a, b) => (b.downloads || 0) - (a.downloads || 0) || String(a.id).localeCompare(String(b.id)));
  const out = servers.slice(0, limit);
  const meta = (r.data && r.data.metadata) || {};
  return { ok: true, query: q, total: servers.length, servers: out, nextCursor: String(meta.nextCursor || ''), source: 'registry.modelcontextprotocol.io' };
}

// 安装市场条目：写入 MCP 总库并分发到所选 Agent
// opts: { home, memoryDir, item, targets:[agentId...] }
function installMarketMcp(opts) {
  const o = opts || {};
  const it = o.item || {};
  const name = String(it.shortName || '').trim();
  if (!name) return { ok: false, error: '无效的 MCP 条目', installed: [], failed: [] };
  const def = marketDefinition(it);
  if (def.transport === 'stdio' ? !def.command : !def.url) return { ok: false, error: '该 MCP 条目缺少可安装的命令或 URL', installed: [], failed: [] };
  return mcpLib.saveMcpServer({ name, definition: def, targets: o.targets }, { home: o.home, memoryDir: o.memoryDir });
}

module.exports = {
  DEFAULT_REGISTRY, registryBaseOf, npmBaseOf, pypiBaseOf,
  normalizeServer, marketDefinition, safeShortName, argValues, packageToDef,
  searchMcpMarket, installMarketMcp
};
