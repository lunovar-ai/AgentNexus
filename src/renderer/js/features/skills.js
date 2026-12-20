'use strict';
// 职责：Skill 管理：列表、详情预览编辑、按位置删除、左滑删除与恢复、Skill 市场
/* ===================== v2：Skill 管理（FR-42~44） ===================== */
async function loadSkills() {
  if (S.skills.loading) return;
  S.skills.loading = true;
  const listEl = $('#skillsList');
  if (listEl && !S.skills.list.length) listEl.innerHTML = '<div class="skill-empty">正在扫描各 Agent 的 Skill 目录…</div>';
  try {
    const r = await window.api.skillsList();
    if (!r || !r.ok) {
      if (listEl) listEl.innerHTML = `<div class="skill-empty">${esc((r && r.error) || '扫描 Skill 失败')}</div>`;
      return;
    }
    S.skills.list = r.skills || [];
    S.skills.agents = r.agents || [];
    S.skills.total = r.total || 0;
    S.skills.sourceTotal = r.sourceTotal != null ? r.sourceTotal : (r.skills || []).reduce((n, x) => n + (x.installPaths || x.installs || 0), 0);
    renderSkills();
  } catch (e) {
    if (listEl) listEl.innerHTML = `<div class="skill-empty">${esc((e && e.message) || String(e))}</div>`;
  } finally {
    S.skills.loading = false;
  }
}

function renderSkills() {
  resetSwipeConfirm();
  swipeOpenRow = null;
  $('#skillsStatTotal').textContent = String(S.skills.total || 0);
  $('#skillsStatSources').textContent = String(S.skills.sourceTotal || 0);
  const sel = $('#skillsAgentFilter');
  if (sel) {
    const opts = '<option value="">全部 Agent</option>' + (S.skills.agents || []).map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
    if (sel.dataset.opts !== opts) { sel.innerHTML = opts; sel.dataset.opts = opts; }
    sel.value = (S.skills.agents || []).some((a) => a.id === S.skills.agentFilter) ? S.skills.agentFilter : '';
    S.skills.agentFilter = sel.value;
  }
  const q = (S.skills.filter || '').trim().toLowerCase();
  const af = S.skills.agentFilter || '';
  const list = (S.skills.list || []).filter((s) => {
    if (af && !(s.agentIds || []).includes(af)) return false;
    if (!q) return true;
    return (String(s.name || '') + ' ' + String(s.descriptionText || '') + ' ' + (s.agents || []).map((a) => a.name).join(' ')).toLowerCase().includes(q);
  });
  const box = $('#skillsList');
  if (!box) return;
  if (!list.length) {
    box.innerHTML = `<div class="skill-empty">${S.skills.list.length ? '没有匹配的 Skill' : '未发现任何 Skill：请确认各 Agent 的 Skill 目录（如 ~/.claude/skills、~/.codex/skills、~/.agents/skills）中是否存在含 SKILL.md 的目录'}</div>`;
    return;
  }
  box.innerHTML = list.map((s) => {
    const agents = s.agents || [];
    const shared = agents.some((a) => a.id === 'shared');
    const others = agents.filter((a) => a.id !== 'shared');
    const sharedHtml = shared ? '<span class="skill-shared-tag">共享目录</span>' : '';
    const sep = (shared && others.length) ? '<span class="skill-agents-sep" aria-hidden="true"></span>' : '';
    const icons = others.map((a) => agentIconImg(a.id, a.name, 'skill-agent-ico')).join('');
    const parts = sharedHtml + sep + icons;
    return `<div class="swipe-row" data-swipe-row="skill" data-id="${esc(s.key)}">
      <div class="swipe-actions">
        <button class="swipe-del" data-swipe-del="skill" data-key="${esc(s.key)}" data-swipe-label="删除" data-confirm-label="确认删除" type="button" tabindex="-1" title="再次点击确认删除全部 ${esc(s.installs)} 处，移入废纸篓（可还原）">删除</button>
      </div>
      <div class="swipe-content skill-item" data-skill-key="${esc(s.key)}" role="button" tabindex="0">
        <div class="skill-top">
          <div class="skill-name">${esc(s.name)}</div>
          <span class="small mono">${esc(s.hash8)} · ${esc(s.installs)} 个来源</span>
        </div>
        ${s.descriptionText ? `<div class="skill-desc">${esc(s.descriptionText)}</div>` : ''}
        <div class="skill-agents"><span class="skill-agents-label">安装的 Agent：</span><span class="skill-agent-icons">${parts}</span></div>
      </div>
    </div>`;
  }).join('');
}

// 左滑删除 Skill：删除该 Skill 的全部安装位置（移入系统废纸篓，可还原；详情弹窗里的按位置删除保留）
async function deleteSkillBySwipe(key) {
  const s = (S.skills.list || []).find((x) => x.key === key);
  if (!s) { resetSwipeConfirm(); return; }
  const r = await window.api.skillsDelete(key, 'all');
  if (!r || (!r.ok && !(r.deleted && r.deleted.length))) {
    toast((r && r.error) || '删除 Skill 失败', true);
    resetSwipeConfirm();
    return;
  }
  resetSwipeConfirm();
  swipeOpenRow = null;
  if (S.skills.currentKey === key) { S.skills.detail = null; $('#modalSkill').classList.add('hidden'); }
  S.skills.lastDel = {
    name: s.name, key,
    items: (r.deleted || []).map((x) => ({ agentId: x.agentId, agentName: x.agentName || x.agentId, path: x.path, trashPath: x.trashedTo || '', state: x.trashedTo ? 'pending' : 'gone' })),
    failed: (r.failed || []).slice()
  };
  renderSkillDeleteResult();
  await loadSkills();
  toast(`已移入${trashWord()} ${(r.deleted || []).length} 处，可点击「恢复」还原`);
}

// Skill 删除结果（FR-67）：按具体回收文件状态渲染，待恢复项提供「恢复」按钮
function renderSkillDeleteResult() {
  const d = S.skills.lastDel;
  const box = $('#skillsResult');
  if (!d || !box) return;
  const pending = d.items.filter((i) => i.state === 'pending');
  const restored = d.items.filter((i) => i.state === 'restored');
  const gone = d.items.filter((i) => i.state === 'gone');
  const row = (i, suffix) => `<div class="mono">${esc(i.agentName || i.agentId || '')} · ${esc(shortPath(i.path || ''))}${suffix || ''}</div>`;
  let html = '';
  if (pending.length) html += `已将「${esc(d.name)}」移入${trashWord()} <b>${pending.length}</b> 处（可恢复）：` + pending.map((i) => row(i, '')).join('');
  if (restored.length) html += (pending.length ? '<div style="margin-top:4px"></div>' : '') + `已恢复「${esc(d.name)}」到原位置：` + restored.map((i) => row(i, '')).join('');
  if (gone.length) {
    if (!pending.length && !restored.length) html += `${trashWord()}已清空：已删除的 Skill 回收文件已被清除，「${esc(d.name)}」已彻底删除（不可再恢复）。`;
    else html += gone.map((i) => row(i, `（已从${trashWord()}清除，不可恢复）`)).join('');
  }
  if (d.failed && d.failed.length) html += `<ul>${d.failed.map((f) => `<li>${esc(f.agentName || f.agentId)} · ${esc(f.path || '')}：${esc(f.error)}</li>`).join('')}</ul>`;
  if (pending.length) html += `<div class="result-actions"><button class="btn sm primary" data-restore-skill type="button">恢复</button><button class="btn sm" data-open-trash type="button">打开${trashWord()}</button></div>`;
  box.className = 'swipe-content skill-result';
  box.innerHTML = `<button class="result-close" data-close-result="skill" type="button" title="关闭提示" aria-label="关闭提示">×</button>` + html;
  showNoticeBox('skillsResult');
}

async function restoreSkillDeletion() {
  const d = S.skills.lastDel;
  if (!d) return;
  const pending = d.items.filter((i) => i.state === 'pending');
  if (!pending.length) return;
  const btn = $('#skillsResult [data-restore-skill]');
  if (btn) { btn.disabled = true; btn.textContent = '正在恢复…'; }
  try {
    const r = await window.api.skillsRestore(pending.map((i) => ({ agentId: i.agentId, agentName: i.agentName, path: i.path, trashPath: i.trashPath })));
    const okPaths = new Set(((r && r.restored) || []).map((x) => x.trashPath));
    const failMap = new Map(((r && r.failed) || []).map((f) => [f.path, f.error]));
    for (const it of pending) {
      if (okPaths.has(it.trashPath)) it.state = 'restored';
      else {
        const err = failMap.get(it.path) || (r && r.error) || '恢复失败';
        if (/已不存在|不存在/.test(err)) it.state = 'gone'; else it.lastError = err;
      }
    }
    renderSkillDeleteResult();
    const hard = pending.filter((i) => i.state === 'pending' && i.lastError);
    if (hard.length) toast(hard[0].lastError, true);
    else toast(`已恢复 ${okPaths.size} 处到原位置`);
    await loadSkills();
  } catch (e) {
    toast((e && e.message) || String(e), true);
    renderSkillDeleteResult();
  }
}

/* ---------- Skill 详情：预览 / 实时编辑 / 保存即生效 / 删除（FR-49 / FR-51） ---------- */
function switchSkillTab(tab) {
  const t = tab === 'market' ? 'market' : 'installed';
  S.skills.tab = t;
  $$('#skillViewTabs button').forEach((b) => b.classList.toggle('active', b.dataset.skillTab === t));
  $('#skillPaneInstalled').classList.toggle('hidden', t !== 'installed');
  $('#skillPaneMarket').classList.toggle('hidden', t !== 'market');
  if (t === 'market') setTimeout(() => { const el = $('#marketSearch'); if (el && !el.value) el.focus(); }, 30);
}

async function openSkillDetail(key, opts) {
  const o = opts || {};
  const r = await window.api.skillsRead(key);
  if (!r || !r.ok) { toast((r && r.error) || '读取 Skill 失败', true); return; }
  S.skills.currentKey = key;
  S.skills.detail = r;
  const s = r.skill;
  const latest = r.latest || s.latest || {};
  $('#skillDetailTitle').textContent = s.name;
  const desc = String(s.descriptionText || '');
  const descShort = desc.length > 72 ? desc.slice(0, 72) + '…' : desc;
  $('#skillDetailLead').textContent = [descShort, '最新：' + (latest.agentName || '—'), (r.installs || []).length + ' 个来源'].filter(Boolean).join(' · ');
  const rows = [];
  for (const i of (r.installs || [])) {
    const paths = i.paths && i.paths.length ? i.paths : [i.path];
    const isLatest = latest.agentId === i.agentId && paths.includes(latest.path || i.path);
    paths.forEach((p, idx) => {
      const tag = isLatest && (latest.path || i.path) === p ? ' <span class="skill-latest">最新</span>' : '';
      const ico = i.agentId === 'shared' ? '' : agentIconImg(i.agentId, i.agentName);
      rows.push(`<div class="si-row"><span class="si-agent">${ico}${esc(i.agentName)}${tag}</span><span class="si-path">${esc(p)}${idx === 0 && paths.length > 1 ? '（等 ' + paths.length + ' 处）' : ''}</span><span class="si-type">${i.linkType === 'symlink' ? '软链' : '目录'}</span></div>`);
    });
  }
  $('#skillInstalls').innerHTML = rows.join('') || '<div class="small">没有安装来源记录</div>';
  $('#skillEditBody').value = String(r.content || '');
  $('#skillEditAll').checked = false;
  $('#skillEditResult').classList.add('hidden');
  updateSkillEditTarget();
  setSkillTab(o.tab === 'edit' ? 'edit' : 'preview');
  $('#modalSkill').classList.remove('hidden');
}

function setSkillTab(mode) {
  const m = mode === 'edit' ? 'edit' : 'preview';
  if (!S.skills.detail) return;
  $$('#skillTabs button').forEach((b) => b.classList.toggle('active', b.dataset.skillTabMode === m));
  const editing = m === 'edit';
  $('#modalSkill').classList.toggle('skill-editing', editing);
  $('#skillDetailBody').classList.toggle('hidden', editing);
  $('#skillEditWrap').classList.toggle('hidden', !editing);
  $('#btnSkillSave').classList.toggle('hidden', !editing);
  $('#skillModeHint').textContent = editing ? '保存后立即写入文件' : 'Markdown 预览 · 点「编辑」修改原文';
  if (editing) {
    setTimeout(() => { const el = $('#skillEditBody'); if (el) el.focus({ preventScroll: true }); }, 20);
  } else {
    // 切回预览：按当前文本实时重新渲染（未保存的修改也能先预览）
    const raw = $('#skillEditBody').value;
    const mdBody = String(raw || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    renderDocInto($('#skillDetailBody'), mdBody, 'SKILL.md');
  }
}

function updateSkillEditTarget() {
  const d = S.skills.detail;
  const el = $('#skillEditTarget');
  if (!d || !el) return;
  const all = !!($('#skillEditAll') && $('#skillEditAll').checked);
  const inst = d.installs || [];
  const latest = d.latest || (d.skill && d.skill.latest) || {};
  if (all) {
    const count = inst.reduce((n, i) => n + ((i.paths && i.paths.length) ? i.paths.length : 1), 0);
    el.textContent = `写入全部 ${count} 处`;
  } else {
    el.textContent = `写入：${shortPath(latest.path || '')}/SKILL.md`;
  }
}

async function saveSkillEdit() {
  const d = S.skills.detail;
  const key = S.skills.currentKey;
  if (!d || !key) return;
  const content = $('#skillEditBody').value;
  if (!content.trim()) { toast('Skill 内容不能为空', true); return; }
  const btn = $('#btnSkillSave');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在保存…';
  try {
    const scope = $('#skillEditAll').checked ? 'all' : 'latest';
    const r = await window.api.skillsWrite(key, content, { scope });
    if (!r || !r.ok) { toast((r && r.error) || '保存失败', true); return; }
    await loadSkills();
    await openSkillDetail(key, { tab: 'edit' });
    const box = $('#skillEditResult');
    box.className = 'skill-result';
    box.innerHTML = '已保存并生效：' +
      (r.written || []).map((w) => `<div class="mono">${esc(w.agentName || '')} → ${esc(w.path)}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.path)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    toast('已保存并生效');
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

function openSkillDelete() {
  const d = S.skills.detail;
  if (!d) return;
  S.skills.del = { key: S.skills.currentKey, name: d.skill.name, installs: d.installs || [], latest: d.latest || {} };
  $('#skillDeleteTitle').textContent = `删除 Skill「${d.skill.name}」`;
  $('#skillDeleteLead').textContent = '选择要删除的位置：可只删共享目录或部分 Agent。';
  $('#skillDeleteResult').classList.add('hidden');
  renderSkillDeleteOptions();
  $('#modalSkillDelete').classList.remove('hidden');
}

function renderSkillDeleteOptions() {
  const del = S.skills.del;
  if (!del) return;
  const box = $('#skillDeleteList');
  const rows = [];
  for (const i of del.installs) {
    const paths = i.paths && i.paths.length ? i.paths : [i.path];
    const ico = i.agentId === 'shared' ? '' : agentIconImg(i.agentId, i.agentName);
    const typeLabel = i.linkType === 'symlink' ? '软链' : '目录';
    const checked = i.agentId === 'shared' ? ' checked' : '';
    rows.push(`<label class="skill-delete-row">
      <input type="checkbox" data-skill-del-target="${esc(i.agentId)}" value="${esc(i.agentId)}"${checked}>
      <span class="si-agent">${ico}${esc(i.agentName)}</span>
      <span class="si-path">${esc(paths.map(shortPath).join('、'))} · ${esc(typeLabel)}</span>
    </label>`);
  }
  box.innerHTML = rows.join('') || '<div class="small">没有安装来源记录</div>';
  updateSkillDeleteState();
}

function updateSkillDeleteState() {
  const boxes = $$('#skillDeleteList input[data-skill-del-target]');
  const checked = boxes.filter((b) => b.checked);
  $('#skillDeleteHint').textContent = `已选 ${checked.length} / ${boxes.length}`;
  const btn = $('#btnSkillDeleteConfirm');
  btn.disabled = checked.length === 0;
  btn.textContent = checked.length ? `移入废纸篓（${checked.length} 处）` : '移入废纸篓';
  const sharedBtn = $('#btnSkillDelShared');
  if (sharedBtn) sharedBtn.disabled = !boxes.some((b) => b.value === 'shared');
}

function setSkillDeleteTargets(mode) {
  const boxes = $$('#skillDeleteList input[data-skill-del-target]');
  if (mode === 'shared') boxes.forEach((b) => { b.checked = b.value === 'shared'; });
  else if (mode === 'all') boxes.forEach((b) => { b.checked = true; });
  else boxes.forEach((b) => { b.checked = false; });
  updateSkillDeleteState();
}

async function confirmSkillDelete() {
  const del = S.skills.del;
  if (!del) return;
  const targets = $$('#skillDeleteList input[data-skill-del-target]').filter((b) => b.checked).map((b) => b.value);
  if (!targets.length) { toast('请至少选择一个要删除的位置', true); return; }
  const btn = $('#btnSkillDeleteConfirm');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在移入废纸篓…';
  try {
    const r = await window.api.skillsDelete(del.key, targets);
    if (!r || (!r.ok && !(r.deleted && r.deleted.length))) {
      const errBox = $('#skillDeleteResult');
      errBox.className = 'skill-result err';
      errBox.textContent = (r && r.error) || '删除失败';
      errBox.classList.remove('hidden');
      return;
    }
    // 在 Skill 管理界面顶部持久提示去向，并提供「恢复」按钮（FR-67）
    S.skills.lastDel = {
      name: del.name, key: del.key,
      items: (r.deleted || []).map((x) => ({ agentId: x.agentId, agentName: x.agentName || x.agentId, path: x.path, trashPath: x.trashedTo || '', state: x.trashedTo ? 'pending' : 'gone' })),
      failed: (r.failed || []).slice()
    };
    renderSkillDeleteResult();
    $('#modalSkillDelete').classList.add('hidden');
    await loadSkills();
    if (r.remaining) {
      await openSkillDetail(del.key);
    } else {
      S.skills.detail = null;
      $('#modalSkill').classList.add('hidden');
    }
    toast(`已移入${trashWord()} ${(r.deleted || []).length} 处，可点击「恢复」还原`);
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

async function registerSkills() {
  const btn = $('#btnSkillsRegister');
  const box = $('#skillsResult');
  if (!btn || btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在注册所有 Skill…';
  try {
    const r = await window.api.skillsRegister();
    if (!r || !r.ok) {
      box.className = 'skill-result err';
      box.textContent = (r && r.error) || '注册失败';
      box.classList.remove('hidden');
      return;
    }
    const already = (r.entries || []).filter((e) => e.globalAction === 'already-registered').length;
    box.className = 'skill-result';
    box.innerHTML = `已注册所有 Skill（同名取最新版本）：Skills 总文件夹 新增 <b>${esc(r.addedHub)}</b> 个 / 更新 <b>${esc(r.updatedHub || 0)}</b> 个 · 全局共享文件夹（~/.agents/skills）新增 <b>${esc(r.addedGlobal)}</b> 个 / 更新 <b>${esc(r.updatedGlobal || 0)}</b> 个 · 已存在/已注册 ${esc(already)} 个${r.skipped ? ' · 跳过 ' + esc(r.skipped) + ' 个' : ''}` +
      `<div class="mono">总文件夹：${esc(r.hubDir)}<br>全局 Skill：${esc(r.globalDir)}</div>` +
      ((r.errors && r.errors.length) ? `<ul>${r.errors.slice(0, 6).map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    await loadSkills();
  } catch (e) {
    box.className = 'skill-result err';
    box.textContent = (e && e.message) || String(e);
    box.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}

/* ---------- Skill 市场：在线搜索 skills.sh + 预览 + 安装到指定 Agent / 共享目录（FR-50） ---------- */
function fmtInstalls(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
  return String(v);
}

function marketPageSizeOf() {
  const el = $('#marketPageSize');
  return Math.max(1, Number(el && el.value) || 10);
}

async function marketSearch() {
  const q = ($('#marketSearch').value || '').trim();
  const box = $('#marketResult');
  const listEl = $('#marketList');
  if (q.length < 2) { toast('请输入至少 2 个字符的关键词', true); return; }
  const m = S.skills.market;
  if (m.loading) return;
  m.query = q;
  m.loading = true;
  m.page = 0;
  box.classList.add('hidden');
  listEl.innerHTML = '<div class="skill-empty">正在搜索…</div>';
  $('#btnMarketSearch').disabled = true;
  try {
    const r = await window.api.marketSearch(q, { limit: 100 });
    if (!r || !r.ok) {
      m.results = []; m.pool = [];
      listEl.innerHTML = `<div class="skill-empty">${esc((r && r.error) || '搜索失败')}</div>`;
      return;
    }
    m.pool = r.skills || [];
    m.results = m.pool.slice();
    renderMarketList();
  } catch (e) {
    listEl.innerHTML = `<div class="skill-empty">${esc((e && e.message) || String(e))}</div>`;
  } finally {
    m.loading = false;
    $('#btnMarketSearch').disabled = false;
  }
}

function marketGoPage(page) {
  const m = S.skills.market;
  const size = marketPageSizeOf();
  const pages = Math.max(1, Math.ceil((m.results || []).length / size));
  m.page = Math.min(Math.max(0, Number(page) || 0), pages - 1);
  renderMarketList();
  const listEl = $('#marketList');
  if (listEl) listEl.scrollTop = 0;
}

function renderMarketList() {
  const box = $('#marketList');
  const m = S.skills.market;
  const size = marketPageSizeOf();
  if (m.pageSize !== size) { m.pageSize = size; m.page = 0; }
  const total = (m.results || []).length;
  const pages = Math.max(1, Math.ceil(total / size));
  if (m.page >= pages) m.page = pages - 1;
  if (m.page < 0) m.page = 0;
  const list = m.results.slice(m.page * size, (m.page + 1) * size);
  if ($('#marketCount')) $('#marketCount').textContent = total ? `第 ${m.page + 1} / ${pages} 页 · 共 ${total} 条` : '';
  const pager = $('#marketPager');
  if (pager) pager.innerHTML = total ? pagerHtml(total, m.page, size) : '';
  if (!total) {
    box.innerHTML = `<div class="skill-empty">${m.query ? '没有找到「' + esc(m.query) + '」，换个关键词试试。' : '输入关键词（至少 2 字符），搜索全世界的 Skill'}</div>`;
    return;
  }
  box.innerHTML = list.map((s) => `<div class="skill-item market-item" data-market-id="${esc(s.id)}" role="button" tabindex="0">
      <div class="skill-top">
        <div class="skill-name">${esc(s.name)}</div>
        <span class="small mono">${esc(fmtInstalls(s.installs))} 次安装</span>
      </div>
      <div class="skill-agents"><span class="skill-agents-label">来源：</span><span class="mono market-source">${esc(s.source)}</span><span class="skill-agents-sep" aria-hidden="true"></span><span class="small">${esc(s.skillId)}</span></div>
    </div>`).join('');
}

async function openMarketSkill(id) {
  const m = S.skills.market;
  const item = (m.results || []).find((s) => s.id === id);
  if (!item) return;
  m.current = item;
  m.detail = null;
  m.targets = ['shared'];
  $('#marketDetailTitle').textContent = item.name;
  $('#marketDetailLead').textContent = `${item.source} · ${fmtInstalls(item.installs)} 次安装 · 读取中…`;
  $('#marketDetailLink').onclick = (e) => { e.preventDefault(); if (item.url) window.api.openExternal(item.url); };
  $('#marketDetailBody').innerHTML = '<p class="md-empty">正在从 skills.sh 读取 Skill 详情…</p>';
  $('#marketInstallResult').classList.add('hidden');
  $('#marketInstallHint').textContent = '';
  $('#btnMarketInstall').disabled = true;
  renderMarketTargets();
  $('#modalMarketSkill').classList.remove('hidden');
  try {
    const r = await window.api.marketDetail(item);
    if (m.current !== item) return;
    if (!r || !r.ok) {
      $('#marketDetailLead').textContent = (r && r.error) || '读取 Skill 详情失败';
      $('#marketDetailBody').innerHTML = `<p class="md-empty">${esc((r && r.error) || '读取失败')}</p>`;
      return;
    }
    m.detail = r;
    const mdesc = String(r.description || '');
    $('#marketDetailLead').textContent = [mdesc.length > 72 ? mdesc.slice(0, 72) + '…' : mdesc, item.source, fmtInstalls(item.installs) + ' 次安装'].filter(Boolean).join(' · ');
    const mdBody = String(r.skillMd || '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
    renderDocInto($('#marketDetailBody'), mdBody, 'SKILL.md');
    updateMarketTargetHint();
  } catch (e) {
    $('#marketDetailLead').textContent = (e && e.message) || String(e);
  }
}

function renderMarketTargets() {
  const box = $('#marketTargets');
  if (!box) return;
  const selected = new Set(S.skills.market.targets || ['shared']);
  const localAgents = new Set((S.skills.agents || []).map((a) => a.id));
  const opts = [{ id: 'shared', name: '共享目录', shared: true }].concat(
    Object.keys(AGENT_ICON_FILES).map((id) => ({ id, name: AGENT_ICON_NAMES[id] || id }))
  );
  box.innerHTML = opts.map((o) => {
    const ico = o.id === 'shared' ? '' : agentIconImg(o.id, o.name);
    const detected = !o.shared && localAgents.has(o.id);
    const tip = o.shared ? '全局共享目录 ~/.agents/skills（全部 Agent 可识别）' : (o.name + (detected ? '（本机已检测到 Skill 目录）' : ''));
    return `<label class="market-target${detected ? ' detected' : ''}" title="${esc(tip)}">
      <input type="checkbox" data-market-target="${esc(o.id)}" value="${esc(o.id)}"${selected.has(o.id) ? ' checked' : ''}>
      <span class="mt-name">${ico}${esc(o.name)}${o.shared ? '（全局）' : ''}</span>
    </label>`;
  }).join('');
  updateMarketTargetHint();
}

function updateMarketTargetHint() {
  const boxes = $$('#marketTargets input[data-market-target]');
  const checked = boxes.filter((b) => b.checked);
  S.skills.market.targets = checked.map((b) => b.value);
  $('#marketInstallHint').textContent = checked.length ? `已选 ${checked.length} 个位置` : '请选择安装位置';
  const btn = $('#btnMarketInstall');
  if (btn) btn.disabled = !(S.skills.market.detail && checked.length > 0);
}

async function installFromMarket() {
  const m = S.skills.market;
  if (!m.current || !m.detail) { toast('Skill 详情尚未加载完成', true); return; }
  const targets = $$('#marketTargets input[data-market-target]').filter((b) => b.checked).map((b) => b.value);
  if (!targets.length) { toast('请至少选择一个安装位置', true); return; }
  const btn = $('#btnMarketInstall');
  if (btn.disabled) return;
  const oldText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在下载并安装…';
  try {
    const r = await window.api.marketInstall(m.current, targets);
    const box = $('#marketInstallResult');
    if (!r || (!r.ok && !(r.installed && r.installed.length))) {
      box.className = 'skill-result err';
      box.textContent = (r && r.error) || '安装失败';
      box.classList.remove('hidden');
      return;
    }
    const label = { installed: '已安装', updated: '已更新（旧版已备份）', skipped: '已存在，跳过' };
    box.className = 'skill-result';
    box.innerHTML = `已安装到 ${esc((r.installed || []).length)} 个位置：` +
      (r.installed || []).map((x) => `<div class="mono">${esc(x.targetName)} · ${esc(label[x.action] || x.action)} → ${esc(x.path)}</div>`).join('') +
      ((r.failed && r.failed.length) ? `<ul>${r.failed.map((f) => `<li>${esc(f.targetName || f.targetId)}：${esc(f.error)}</li>`).join('')}</ul>` : '');
    box.classList.remove('hidden');
    toast(`已安装到 ${(r.installed || []).length} 个位置`);
    await loadSkills();
  } catch (e) {
    toast((e && e.message) || String(e), true);
  } finally {
    btn.disabled = false;
    btn.textContent = oldText;
  }
}
