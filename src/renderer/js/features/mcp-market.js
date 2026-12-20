'use strict';
// 职责：MCP 市场：官方 MCP Registry 搜索（按下载量降序）、详情预览、一键安装到所选 Agent
/* ===================== MCP 市场（FR-70） ===================== */
function switchMcpViewTab(tab) {
  const t = tab === 'market' ? 'market' : 'installed';
  S.mcp.viewTab = t;
  $$('#mcpViewTabs button').forEach((b) => b.classList.toggle('active', b.dataset.mcpViewTab === t));
  $('#mcpPaneInstalled').classList.toggle('hidden', t !== 'installed');
  $('#mcpPaneMarket').classList.toggle('hidden', t !== 'market');
  if (t === 'market') setTimeout(() => { const el = $('#mcpMarketSearch'); if (el && !el.value) el.focus(); }, 30);
}

function mcpMarketSourceLabel(s) {
  if (s.transport !== 'stdio') return '远程 ' + (s.transport === 'sse' ? 'SSE' : 'HTTP');
  if (s.packageType === 'npm') return 'npm';
  if (s.packageType === 'pypi') return 'PyPI';
  if (s.packageType === 'oci') return 'Docker';
  return s.packageType || 'stdio';
}

function mcpMarketPageSizeOf() {
  const el = $('#mcpMarketPageSize');
  return Math.max(1, Number(el && el.value) || 10);
}

async function mcpMarketSearch() {
  const q = ($('#mcpMarketSearch').value || '').trim();
  const box = $('#mcpMarketResult');
  const listEl = $('#mcpMarketList');
  const m = S.mcp.market;
  if (q.length < 2) { toast('请输入至少 2 个字符的关键词', true); return; }
  if (m.loading) return;
  m.query = q;
  m.loading = true;
  m.page = 0;
  m.cursor = '';
  m.hasMore = false;
  box.classList.add('hidden');
  listEl.innerHTML = '<div class="skill-empty">正在搜索 MCP 市场…</div>';
  $('#btnMcpMarketSearch').disabled = true;
  try {
    const r = await window.api.mcpMarketSearch(q, { limit: 100 });
    if (!r || !r.ok) {
      m.results = [];
      listEl.innerHTML = `<div class="skill-empty">${esc((r && r.error) || '搜索失败')}</div>`;
      return;
    }
    m.results = r.servers || [];
    m.cursor = r.nextCursor || '';
    m.hasMore = !!m.cursor;
    renderMcpMarketList();
  } catch (e) {
    listEl.innerHTML = `<div class="skill-empty">${esc((e && e.message) || String(e))}</div>`;
  } finally {
    m.loading = false;
    $('#btnMcpMarketSearch').disabled = false;
  }
}

async function mcpMarketLoadMore() {
  const m = S.mcp.market;
  if (m.loadingMore || !m.hasMore || !m.cursor) return;
  m.loadingMore = true;
  const btn = $('#btnMcpMarketLoadMore');
  if (btn) btn.disabled = true;
  try {
    const r = await window.api.mcpMarketSearch(m.query, { limit: 100, cursor: m.cursor });
    if (r && r.ok) {
      const seen = new Set((m.results || []).map((s) => s.id));
      for (const s of (r.servers || [])) {
        if (!seen.has(s.id)) { m.results.push(s); seen.add(s.id); }
      }
      m.cursor = r.nextCursor || '';
      m.hasMore = !!m.cursor;
      m.page += 1;
      renderMcpMarketList();
    }
  } catch (e) { toast((e && e.message) || String(e), true); }
  finally {
    m.loadingMore = false;
    if (btn) btn.disabled = false;
  }
}

function renderMcpMarketList() {
  const box = $('#mcpMarketList');
  const m = S.mcp.market;
  const size = mcpMarketPageSizeOf();
  if (m.pageSize !== size) { m.pageSize = size; m.page = 0; }
  const total = (m.results || []).length;
  const list = m.results.slice(0, (m.page + 1) * size);
  if ($('#mcpMarketCount')) $('#mcpMarketCount').textContent = total ? `已显示 ${list.length} / 共 ${total}` : '';
  const more = $('#mcpMarketLoadMore');
  if (more) more.classList.toggle('hidden', !total || list.length >= total);
  if (!total) {
    box.innerHTML = `<div class="skill-empty">${m.query ? '没有找到「' + esc(m.query) + '」，换个关键词试试。' : '输入关键词（至少 2 字符），搜索全世界的 MCP 服务器'}</div>`;
    return;
  }
  box.innerHTML = list.map((s) => `<div class="skill-item market-item" data-mcp-market-id="${esc(s.id)}" role="button" tabindex="0">
      <div class="skill-top">
        <div class="skill-name">${esc(s.name)} <span class="mcp-badge t-${esc(s.transport)}">${esc(mcpTransportLabel(s.transport))}</span></div>
        <span class="small mono">${esc(fmtInstalls(s.downloads))} 次下载</span>
      </div>
      ${s.description ? `<div class="skill-desc">${esc(s.description)}</div>` : ''}
      <div class="skill-agents"><span class="skill-agents-label">来源：</span><span class="mono market-source">${esc(s.id)}</span><span class="skill-agents-sep" aria-hidden="true"></span><span class="small">${esc(mcpMarketSourceLabel(s))}${s.version ? ' · v' + esc(s.version) : ''}</span></div>
    </div>`).join('');
}

function mcpMarketDefPreview(item) {
  if (item.transport === 'stdio') {
    const env = {};
    for (const e of item.envVars || []) if (e && e.name && e.default) env[e.name] = String(e.default);
    return { transport: 'stdio', command: item.command || '', args: (item.args || []).map(String), env };
  }
  const headers = {};
  for (const h of item.headers || []) if (h && h.name && h.default) headers[h.name] = String(h.default);
  return { transport: item.transport === 'sse' ? 'sse' : 'http', url: item.url || '', headers };
}

function mcpMarketEnvTable(list, title) {
  if (!list || !list.length) return '';
  return `<div class="mcp-market-section-title">${esc(title)}</div><div class="mcp-market-env">` + list.map((e) =>
    `<div class="mcp-market-env-row"><span class="mono">${esc(e.name)}</span>${e.isRequired ? '<span class="mcp-badge off">必填</span>' : ''}${e.isSecret ? '<span class="mcp-badge builtin">密钥</span>' : ''}<span class="small">${esc(e.description || '')}${e.default ? '（默认 ' + esc(e.default) + '）' : ''}</span></div>`
  ).join('') + '</div>';
}

function renderMcpMarketDetail(item) {
  const def = mcpMarketDefPreview(item);
  let html = '';
  if (item.description) html += `<p class="mcp-market-desc">${esc(item.description)}</p>`;
  const rows = [];
  rows.push(['注册表名称', item.id]);
  if (item.version) rows.push(['版本', 'v' + item.version]);
  if (item.transport === 'stdio') {
    rows.push(['启动命令', [item.command].concat(item.args || []).join(' ')]);
    rows.push(['包来源', mcpMarketSourceLabel(item) + (item.packageId ? ' · ' + item.packageId : '')]);
  } else {
    rows.push(['服务地址', item.url]);
  }
  if (item.repository) rows.push(['代码仓库', item.repository]);
  html += `<div class="mcp-market-meta">` + rows.map(([k, v]) => `<div class="mcp-market-meta-row"><span class="k">${esc(k)}</span><span class="mono v">${esc(v)}</span></div>`).join('') + '</div>';
  html += mcpMarketEnvTable(item.envVars, '环境变量');
  html += mcpMarketEnvTable(item.headers, '请求头');
  html += `<div class="mcp-market-section-title">将写入的配置（预览）</div><pre class="mcp-code">${esc(JSON.stringify(def, null, 2))}</pre>`;
  if ((item.envVars || []).some((e) => e.isRequired && !e.default)) {
    html += `<div class="hint">部分环境变量为必填且没有默认值：安装后可在 MCP 详情「编辑」中补充取值。</div>`;
  }
  $('#mcpMarketDetailBody').innerHTML = html;
}

function openMcpMarketItem(id) {
  const m = S.mcp.market;
  const item = (m.results || []).find((s) => s.id === id);
  if (!item) return;
  m.current = item;
  const detected = (S.mcp.agents || []).map((a) => a.id);
  m.targets = detected.length ? detected.slice() : ['claude'];
  $('#mcpMarketDetailTitle').textContent = item.name;
  const desc = String(item.description || '');
  $('#mcpMarketDetailLead').textContent = [desc.length > 80 ? desc.slice(0, 80) + '…' : desc, fmtInstalls(item.downloads) + ' 次下载', item.version ? 'v' + item.version : ''].filter(Boolean).join(' · ');
  const href = item.repository || ('https://registry.modelcontextprotocol.io/v0/servers?search=' + encodeURIComponent(item.id));
  $('#mcpMarketDetailLink').onclick = (e) => { e.preventDefault(); window.api.openExternal(href); };
  $('#mcpMarketInstallResult').classList.add('hidden');
  $('#btnMcpMarketInstall').disabled = true;
  renderMcpTargets('mcpMarketTargets', m.targets);
  updateMcpMarketTargetHint();
  renderMcpMarketDetail(item);
  $('#modalMarketMcp').classList.remove('hidden');
}

function updateMcpMarketTargetHint() {
  const checked = mcpTargetsOf('mcpMarketTargets');
  S.mcp.market.targets = checked;
  $('#mcpMarketInstallHint').textContent = checked.length ? `已选 ${checked.length} 个位置` : '请选择安装位置';
  const btn = $('#btnMcpMarketInstall');
  if (btn) btn.disabled = !(S.mcp.market.current && checked.length > 0);
}

async function installFromMcpMarket() {
  const m = S.mcp.market;
  if (!m.current) { toast('MCP 详情尚未加载完成', true); return; }
  const targets = mcpTargetsOf('mcpMarketTargets');
  if (!targets.length) { toast('请至少选择一个安装位置', true); return; }
  const btn = $('#btnMcpMarketInstall');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在安装…';
  try {
    const r = await window.api.mcpMarketInstall(m.current, targets);
    const box = $('#mcpMarketInstallResult');
    if (!r || (!r.ok && !(r.installed && r.installed.length))) {
      box.className = 'skill-result err';
      box.textContent = (r && r.error) || '安装失败';
      box.classList.remove('hidden');
      return;
    }
    const label = { installed: '已写入', updated: '已更新（旧版已备份）', skipped: '已存在，跳过' };
    box.className = 'skill-result';
    box.innerHTML = `已安装「${esc(r.name || m.current.name)}」到 ${esc((r.installed || []).length)} 个位置：` +
      (r.installed || []).map((x) => `<div class="mono">${esc(x.agentName)} · ${esc(label[x.action] || x.action)} → ${esc(shortPath(x.path))}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.targetName || f.targetId)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    toast(`已安装到 ${(r.installed || []).length} 个位置`);
    await loadMcp();
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}
