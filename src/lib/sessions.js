'use strict';
// 各 Agent 本地会话记录读取（只读扫描）+ 删除单条会话（一律移入系统废纸篓 / 回收站，不永久删除，不联网）
// 统一输出：listSessions(agentId, { home }) / readSession(agentId, sessionId, { home }) / deleteSession(agentId, sessionId, { home, platform, trashItem })
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { AGENTS } = require('./agents');
const trash = require('./trash');

const SUPPORTED = new Set([
  'claude', 'codex', 'grok', 'opencode', 'workbuddy-ai', 'workbuddy', 'codebuddy',
  'gemini', 'qwen', 'iflow', 'cline', 'roo', 'kilocode', 'continue', 'amp', 'droid', 'copilot'
]);
const MAX_MESSAGES = 500;
const MAX_LIST = 500;
const HEAD_BYTES = 256 * 1024;

function agentMeta(agentId) {
  return AGENTS.find((a) => a.id === agentId) || null;
}

function homeOf(opts) {
  return (opts && opts.home) || os.homedir();
}

function safeWalk(dir, filter, out, depth) {
  const d = depth == null ? 0 : depth;
  if (d > 8) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const e of entries) {
    if (e.name === '.DS_Store' || e.name === 'node_modules' || e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) safeWalk(p, filter, out, d + 1);
    else if (e.isFile() && filter(p, e.name)) out.push(p);
  }
  return out;
}

function readText(file, maxBytes) {
  const buf = fs.readFileSync(file);
  if (maxBytes && buf.length > maxBytes) return buf.slice(0, maxBytes).toString('utf8');
  return buf.toString('utf8');
}

function readMaybeZst(file) {
  const buf = fs.readFileSync(file);
  if (!/\.zst$/i.test(file)) return buf.toString('utf8');
  try {
    if (typeof zlib.zstdDecompressSync === 'function') return zlib.zstdDecompressSync(buf).toString('utf8');
  } catch (e) { /* fall through */ }
  try {
    return execFileSync('zstd', ['-dc', file], { maxBuffer: 128 * 1024 * 1024 }).toString('utf8');
  } catch (e) { return ''; }
}

function parseJsonl(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const s = line.trim();
    if (!s) continue;
    try { out.push(JSON.parse(s)); } catch (e) { /* 跳过损坏行 */ }
  }
  return out;
}

// 提取用户真实输入：优先 <user_query>，其次去掉各 Agent 注入的系统上下文包装
function cleanUserText(raw) {
  let s = String(raw == null ? '' : raw);
  const uq = s.match(/<user_query>([\s\S]*?)<\/user_query>/i);
  if (uq) return uq[1].trim();
  s = s
    .replace(/^#\s*AGENTS\.md instructions[\s\S]*?<\/INSTRUCTIONS>\s*/i, '')
    .replace(/<system-reminder[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
    .replace(/<user_info>[\s\S]*?<\/user_info>/gi, '')
    .replace(/<rules>[\s\S]*?<\/rules>/gi, '')
    .replace(/<user_rules>[\s\S]*?<\/user_rules>/gi, '')
    .replace(/<user_rule>[\s\S]*?<\/user_rule>/gi, '')
    .replace(/<skills>[\s\S]*?<\/skills>/gi, '')
    .replace(/<permissions instructions>[\s\S]*?<\/permissions instructions>/gi, '')
    .trim();
  const req = s.match(/##\s*My request for Codex:\s*([\s\S]*)$/i);
  if (req) s = req[1].trim();
  if (/^Context handoff \(manual_context\):/i.test(s)) return '';
  return s.trim();
}

function blockText(content, opts) {
  const o = opts || {};
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = [];
    for (const b of content) {
      if (!b) continue;
      if (typeof b === 'string') { parts.push(b); continue; }
      const t = b.type;
      if (t === 'text' || t === 'input_text' || t === 'output_text') {
        if (typeof b.text === 'string') parts.push(b.text);
      } else if (t === 'thinking' || t === 'reasoning' || t === 'tool_use' || t === 'tool_result' || t === 'tool') {
        continue;
      } else if (o.allowUnknown && typeof b.text === 'string') {
        parts.push(b.text);
      }
    }
    return parts.join('\n');
  }
  if (typeof content === 'object' && typeof content.text === 'string') return content.text;
  return '';
}

function toIso(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number' && isFinite(v)) {
    const d = new Date(v < 1e12 ? v * 1000 : v);
    return isNaN(d.getTime()) ? '' : d.toISOString();
  }
  const d = new Date(v);
  return isNaN(d.getTime()) ? '' : d.toISOString();
}

function mtimeIso(file) {
  try { return fs.statSync(file).mtime.toISOString(); } catch (e) { return ''; }
}

function titleFrom(text, fallback) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return fallback;
  return s.length > 64 ? s.slice(0, 64) + '…' : s;
}

function baseNameNoExt(file) {
  return path.basename(file).replace(/\.jsonl(\.zst)?$/i, '');
}

function decodeProjectDir(name) {
  // Claude 项目目录名形如 -Users-looong-Documents-Homework，仅作 cwd 缺失时的兜底展示
  return String(name || '').replace(/^-/, '/').replace(/-/g, '/');
}

/* ---------------- Claude Code ---------------- */
function claudeList(home) {
  const base = path.join(home, '.claude', 'projects');
  const files = safeWalk(base, (p) => /\.jsonl$/i.test(p), []);
  const out = [];
  for (const file of files) {
    const folder = path.basename(path.dirname(file));
    const id = baseNameNoExt(file);
    let title = '';
    let project = '';
    let ts = '';
    let count = 0;
    let text = '';
    try { text = readText(file, HEAD_BYTES); } catch (e) { continue; }
    for (const o of parseJsonl(text)) {
      if (o.type === 'user') {
        const t = cleanUserText(blockText(o.message && o.message.content));
        if (t) {
          count++;
          if (!title) title = titleFrom(t, '');
          if (!project && o.cwd) project = o.cwd;
          if (!ts && o.timestamp) ts = toIso(o.timestamp);
        }
      } else if (o.type === 'assistant') {
        const t = blockText(o.message && o.message.content);
        if (t) count++;
      }
    }
    if (/^Generate a title that will help/i.test(title)) continue; // 跳过 Claude 内部生成标题的子会话
    out.push({
      id, title: title || ('Claude 会话 ' + id.slice(0, 8)),
      project: project || decodeProjectDir(folder),
      updatedAt: mtimeIso(file), messageCount: count || null, file
    });
  }
  return out;
}

function claudeRead(entry) {
  const text = readText(entry.file);
  const messages = [];
  let title = entry.title;
  let project = entry.project;
  for (const o of parseJsonl(text)) {
    if (o.type === 'user') {
      const t = cleanUserText(blockText(o.message && o.message.content));
      if (!t) continue;
      if (!title || title === entry.title) title = titleFrom(t, title);
      if (o.cwd) project = o.cwd;
      messages.push({ role: 'user', text: t, ts: toIso(o.timestamp) });
    } else if (o.type === 'assistant') {
      const t = blockText(o.message && o.message.content).trim();
      if (!t) continue;
      messages.push({ role: 'assistant', text: t, ts: toIso(o.timestamp) });
    }
  }
  return { title, project, messages };
}

/* ---------------- Codex（CLI + 桌面版共用 ~/.codex，FR-76） ---------------- */
function codexList(home) {
  const dirs = [path.join(home, '.codex', 'sessions'), path.join(home, '.codex', 'archived_sessions')];
  const files = [];
  for (const d of dirs) safeWalk(d, (p) => /\.jsonl(\.zst)?$/i.test(p), files);
  const out = [];
  for (const file of files) {
    const base = path.basename(file).replace(/\.jsonl(\.zst)?$/i, '');
    const m = base.match(/^rollout-(.+)$/);
    const fallbackId = m ? m[1] : base;
    let id = fallbackId;
    let title = '';
    let project = '';
    let ts = '';
    let text = '';
    try { text = readMaybeZst(file); } catch (e) { continue; }
    for (const o of parseJsonl(text)) {
      if (o.type === 'session_meta') {
        const p = o.payload || {};
        if (p.session_id) id = p.session_id;
        if (p.cwd) project = p.cwd;
        if (p.timestamp) ts = toIso(p.timestamp);
      } else if (o.type === 'response_item' && o.payload && o.payload.type === 'message') {
        const role = o.payload.role;
        if (role !== 'user' && role !== 'assistant') continue;
        let t = blockText(o.payload.content);
        if (role === 'user') t = cleanUserText(t);
        if (!t) continue;
        if (role === 'user' && !title) { title = titleFrom(t, ''); if (!ts) ts = toIso(o.timestamp); }
        if (title && project && ts) break;
      }
    }
    if (!title) {
      const fm = base.match(/^rollout-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})/);
      title = fm ? `Codex 会话 ${fm[1]} ${fm[2]}:${fm[3]}` : ('Codex 会话 ' + String(id).slice(0, 8));
    }
    out.push({ id, title, project: project || '', updatedAt: mtimeIso(file), messageCount: null, file });
  }
  return out;
}

function codexRead(entry) {
  const text = readMaybeZst(entry.file);
  const messages = [];
  let title = '';
  let project = '';
  for (const o of parseJsonl(text)) {
    if (o.type === 'session_meta') {
      const p = o.payload || {};
      if (p.cwd) project = p.cwd;
    } else if (o.type === 'response_item' && o.payload && o.payload.type === 'message') {
      const role = o.payload.role;
      if (role !== 'user' && role !== 'assistant') continue;
      let t = blockText(o.payload.content);
      if (role === 'user') t = cleanUserText(t);
      t = t.trim();
      if (!t) continue;
      if (role === 'user' && !title) title = titleFrom(t, '');
      messages.push({ role, text: t, ts: toIso(o.timestamp) });
    }
  }
  return { title: title || entry.title, project: project || entry.project, messages };
}

/* ---------------- Grok Build TUI（原 Grok CLI，FR-77） ---------------- */
function grokList(home) {
  const base = path.join(home, '.grok', 'sessions');
  const files = safeWalk(base, (p) => path.basename(p) === 'summary.json', []);
  const out = [];
  for (const file of files) {
    let s;
    try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { continue; }
    const dir = path.dirname(file);
    const id = (s.info && s.info.id) || path.basename(dir);
    const chat = path.join(dir, 'chat_history.jsonl');
    if (!fs.existsSync(chat)) continue;
    const title = s.session_summary || s.generated_title || ('Grok 会话 ' + String(id).slice(0, 8));
    out.push({
      id, title, project: (s.info && s.info.cwd) || '',
      updatedAt: toIso(s.updated_at || s.last_active_at || s.created_at) || mtimeIso(chat),
      messageCount: Number(s.num_chat_messages || s.num_messages) || null, file: chat
    });
  }
  return out;
}

function grokRead(entry) {
  const text = readText(entry.file);
  const messages = [];
  for (const o of parseJsonl(text)) {
    if (o.type !== 'user' && o.type !== 'assistant') continue;
    let t = blockText(o.content);
    if (o.type === 'user') t = cleanUserText(t);
    t = t.trim();
    if (!t) continue;
    messages.push({ role: o.type, text: t, ts: toIso(o.ts || o.timestamp) });
  }
  return { title: entry.title, project: entry.project, messages };
}

/* ---------------- OpenCode ---------------- */
function opencodeList(home) {
  const base = path.join(home, '.local', 'share', 'opencode', 'storage');
  const files = safeWalk(path.join(base, 'session'), (p) => /\.json$/i.test(p), []);
  const out = [];
  for (const file of files) {
    let s;
    try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { continue; }
    if (!s || !s.id) continue;
    const msgDir = path.join(base, 'message', s.id);
    let count = 0;
    try { count = fs.readdirSync(msgDir).filter((n) => /\.json$/i.test(n)).length; } catch (e) { count = 0; }
    out.push({
      id: s.id, title: s.title || ('OpenCode 会话 ' + String(s.id).slice(0, 10)),
      project: s.directory || '',
      updatedAt: toIso(s.time && (s.time.updated || s.time.created)) || mtimeIso(file),
      messageCount: count || null, file
    });
  }
  return out;
}

function opencodeRead(entry, home) {
  const base = path.join(home, '.local', 'share', 'opencode', 'storage');
  const msgDir = path.join(base, 'message', entry.id);
  let names = [];
  try { names = fs.readdirSync(msgDir).filter((n) => /\.json$/i.test(n)); } catch (e) { names = []; }
  const msgs = [];
  for (const n of names) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(msgDir, n), 'utf8'));
      if (m.role !== 'user' && m.role !== 'assistant') continue;
      msgs.push(m);
    } catch (e) { /* skip */ }
  }
  msgs.sort((a, b) => ((a.time && a.time.created) || 0) - ((b.time && b.time.created) || 0) || String(a.id).localeCompare(String(b.id)));
  const messages = [];
  for (const m of msgs) {
    const partDir = path.join(base, 'part', m.id);
    let pnames = [];
    try { pnames = fs.readdirSync(partDir).filter((n) => /\.json$/i.test(n)).sort(); } catch (e) { pnames = []; }
    const texts = [];
    for (const pn of pnames) {
      try {
        const p = JSON.parse(fs.readFileSync(path.join(partDir, pn), 'utf8'));
        if (p.type === 'text' && typeof p.text === 'string' && p.text.trim()) texts.push(p.text.trim());
      } catch (e) { /* skip */ }
    }
    const text = texts.join('\n\n').trim();
    if (!text) continue;
    messages.push({ role: m.role, text, ts: toIso(m.time && m.time.created) });
  }
  return { title: entry.title, project: entry.project, messages };
}

/* ---------------- WorkBuddy AI / 旧版 ---------------- */
function workbuddyList(home, rootName) {
  const base = path.join(home, rootName, 'projects');
  const files = safeWalk(base, (p) => /\.jsonl$/i.test(p), [], 0).filter((p) => path.relative(base, p).split(path.sep).length === 2);
  const out = [];
  for (const file of files) {
    const id = baseNameNoExt(file);
    let title = '';
    let project = '';
    let ts = '';
    let text = '';
    try { text = readText(file, HEAD_BYTES); } catch (e) { continue; }
    for (const o of parseJsonl(text)) {
      if (o.type === 'ai-title') {
        if (o.aiTitle) title = String(o.aiTitle);
        if (o.cwd) project = o.cwd;
        if (o.timestamp) ts = toIso(o.timestamp);
      } else if (o.type === 'message' && o.role === 'user') {
        const t = cleanUserText(blockText(o.content));
        if (t) {
          if (!title) title = titleFrom(t, '');
          if (!ts) ts = toIso(o.timestamp);
          if (title) break;
        }
      }
    }
    out.push({
      id, title: title || ('WorkBuddy 会话 ' + id.slice(0, 8)),
      project: project || decodeProjectDir(path.basename(path.dirname(file))),
      updatedAt: mtimeIso(file), messageCount: null, file
    });
  }
  return out;
}

function workbuddyRead(entry) {
  const text = readText(entry.file);
  const messages = [];
  let title = '';
  let project = entry.project;
  for (const o of parseJsonl(text)) {
    if (o.type === 'ai-title') {
      if (o.aiTitle) title = String(o.aiTitle);
      if (o.cwd) project = o.cwd;
      continue;
    }
    if (o.type !== 'message') continue;
    if (o.role !== 'user' && o.role !== 'assistant') continue;
    let t = blockText(o.content);
    if (o.role === 'user') t = cleanUserText(t);
    t = t.trim();
    if (!t) continue;
    if (o.role === 'user' && !title) title = titleFrom(t, '');
    messages.push({ role: o.role, text: t, ts: toIso(o.timestamp) });
  }
  return { title: title || entry.title, project, messages };
}

/* ---------------- Antigravity（原 Gemini CLI）/ Qwen Code / iFlow CLI：chats 会话文件（JSON 或 JSONL） ---------------- */
const GEMINI_CHAT_ROOTS = {
  gemini: ['.gemini/tmp'],
  qwen: ['.qwen/projects', '.qwen/tmp'],
  iflow: ['.iflow/projects', '.iflow/tmp']
};

function stripJsonExt(file) {
  return path.basename(String(file || '')).replace(/\.(jsonl(\.zst)?|json)$/i, '');
}

function parseGeminiFile(file) {
  let text = '';
  try { text = readText(file); } catch (e) { return { meta: {}, messages: [] }; }
  let doc = null;
  try { doc = JSON.parse(text); } catch (e) { doc = null; }
  let meta = {};
  let records = [];
  if (doc && typeof doc === 'object' && !Array.isArray(doc)) {
    meta = doc;
    records = Array.isArray(doc.messages) ? doc.messages : [];
  } else {
    for (const o of parseJsonl(text)) {
      if (!o || typeof o !== 'object') continue;
      if (Array.isArray(o.messages)) {
        if (!Object.keys(meta).length) meta = o;
        records = records.concat(o.messages);
        continue;
      }
      const role = String(o.type || o.role || '').toLowerCase();
      if (role === 'user' || role === 'gemini' || role === 'model' || role === 'assistant') { records.push(o); continue; }
      if (!meta.sessionId && (o.sessionId || o.projectHash || o.startTime)) Object.assign(meta, o);
    }
  }
  const messages = [];
  for (const r of records) {
    if (!r || typeof r !== 'object') continue;
    const roleRaw = String(r.type || r.role || '').toLowerCase();
    const isUser = roleRaw === 'user';
    const isModel = roleRaw === 'gemini' || roleRaw === 'model' || roleRaw === 'assistant';
    if (!isUser && !isModel) continue;
    let t = typeof r.content === 'string' ? r.content : blockText(r.content);
    if (!t && typeof r.text === 'string') t = r.text;
    if (isUser) t = cleanUserText(t);
    t = String(t || '').trim();
    if (!t) continue;
    messages.push({ role: isUser ? 'user' : 'assistant', text: t, ts: toIso(r.timestamp || r.ts) });
  }
  return { meta, messages };
}

function geminiFamilyList(agentId, home) {
  const out = [];
  const seen = new Set();
  for (const rootRel of GEMINI_CHAT_ROOTS[agentId] || []) {
    const root = path.join(home, rootRel);
    let projects = [];
    try { projects = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch (e) { continue; }
    for (const pe of projects) {
      const chatsDir = path.join(root, pe.name, 'chats');
      let files = [];
      try { files = fs.readdirSync(chatsDir).filter((n) => /\.jsonl?$/i.test(n)); } catch (e) { continue; }
      for (const n of files) {
        const file = path.join(chatsDir, n);
        const id = pe.name + '/' + stripJsonExt(file);
        if (seen.has(id)) continue;
        seen.add(id);
        const parsed = parseGeminiFile(file);
        const firstUser = parsed.messages.find((m) => m.role === 'user');
        const fallback = (agentId === 'gemini' ? 'Gemini' : agentId === 'qwen' ? 'Qwen' : 'iFlow') + ' 会话 ' + stripJsonExt(file).slice(0, 12);
        out.push({
          id,
          title: titleFrom((firstUser && firstUser.text) || String(parsed.meta.title || ''), fallback),
          project: pe.name,
          updatedAt: toIso(parsed.meta.lastUpdated || parsed.meta.startTime) || mtimeIso(file),
          messageCount: parsed.messages.length || null,
          file
        });
      }
    }
  }
  return out;
}

function geminiFamilyRead(entry) {
  const parsed = parseGeminiFile(entry.file);
  return { title: entry.title, project: entry.project, messages: parsed.messages };
}

/* ---------------- Cline / Roo Code / Kilo Code：VS Code 系列 globalStorage 任务目录 ---------------- */
const CLINE_EXT_IDS = { cline: 'saoudrizwan.claude-dev', roo: 'rooveterinaryinc.roo-cline', kilocode: 'kilocode.kilo-code' };

function vscodeGlobalStorageDirs(home, platform) {
  const variants = ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf', 'Trae', 'Trae CN'];
  return variants.map((v) => {
    if (platform === 'win32') return path.join(home, 'AppData', 'Roaming', v, 'User', 'globalStorage');
    if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', v, 'User', 'globalStorage');
    return path.join(home, '.config', v, 'User', 'globalStorage');
  });
}

function clineTaskRoots(agentId, home, platform) {
  const extId = CLINE_EXT_IDS[agentId];
  const roots = [];
  if (extId) roots.push(path.join(home, '.' + agentId, 'data', 'tasks'));
  for (const gs of vscodeGlobalStorageDirs(home, platform)) roots.push(path.join(gs, extId || '', 'tasks'));
  return roots;
}

function clineReadTask(dir) {
  const messages = [];
  const apiFile = path.join(dir, 'api_conversation_history.json');
  if (trash.existsL(apiFile)) {
    try {
      const arr = JSON.parse(fs.readFileSync(apiFile, 'utf8'));
      if (Array.isArray(arr)) {
        for (const m of arr) {
          if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
          let t = blockText(m.content);
          if (m.role === 'user') t = cleanUserText(t);
          t = String(t || '').trim();
          if (!t) continue;
          messages.push({ role: m.role, text: t, ts: '' });
        }
      }
    } catch (e) { /* 损坏的记录跳过 */ }
  }
  if (!messages.length) {
    const uiFile = path.join(dir, 'ui_messages.json');
    if (trash.existsL(uiFile)) {
      try {
        const arr = JSON.parse(fs.readFileSync(uiFile, 'utf8'));
        if (Array.isArray(arr)) {
          for (const m of arr) {
            if (!m || typeof m.text !== 'string' || !m.text.trim()) continue;
            const role = m.say === 'user_feedback' || m.ask === 'followup' ? 'user' : (m.type === 'say' ? 'assistant' : '');
            if (!role) continue;
            const t = role === 'user' ? cleanUserText(m.text) : String(m.text).trim();
            if (!t) continue;
            messages.push({ role, text: t, ts: toIso(m.ts) });
          }
        }
      } catch (e) { /* 损坏的记录跳过 */ }
    }
  }
  return { messages };
}

function clineTaskList(agentId, home, platform) {
  const out = [];
  const seen = new Set();
  for (const root of clineTaskRoots(agentId, home, platform)) {
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch (e) { continue; }
    for (const de of dirs) {
      const dir = path.join(root, de.name);
      const uiFile = path.join(dir, 'ui_messages.json');
      const apiFile = path.join(dir, 'api_conversation_history.json');
      if (!trash.existsL(uiFile) && !trash.existsL(apiFile)) continue;
      const id = de.name;
      if (seen.has(id)) continue;
      seen.add(id);
      const parsed = clineReadTask(dir);
      const firstUser = parsed.messages.find((m) => m.role === 'user');
      let title = '';
      try {
        const hi = JSON.parse(fs.readFileSync(path.join(dir, 'history_item.json'), 'utf8'));
        title = String((hi && (hi.task || hi.title)) || '');
      } catch (e) { /* ignore */ }
      if (!title) title = firstUser ? firstUser.text : '';
      out.push({
        id,
        title: titleFrom(title, '任务 ' + id.slice(0, 8)),
        project: '',
        updatedAt: mtimeIso(trash.existsL(uiFile) ? uiFile : apiFile),
        messageCount: parsed.messages.length || null,
        file: dir
      });
    }
  }
  return out;
}

/* ---------------- Continue / Amp / Droid / Copilot：通用会话记录解析 ---------------- */
function genericMessages(records) {
  const messages = [];
  for (const r of Array.isArray(records) ? records : []) {
    if (!r || typeof r !== 'object') continue;
    const m = r.message && typeof r.message === 'object' && !Array.isArray(r.message) ? r.message : r;
    const data = r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : null;
    let role = String(m.role || (data && data.role) || '').toLowerCase();
    if (role !== 'user' && role !== 'assistant') {
      const ty = String(r.type || m.type || '').toLowerCase();
      if (/user/.test(ty)) role = 'user';
      else if (/assistant|model|agent|gemini/.test(ty)) role = 'assistant';
    }
    if (role !== 'user' && role !== 'assistant') continue;
    let raw = m.content != null ? m.content : (data && data.content != null ? data.content : (m.text != null ? m.text : (r.text != null ? r.text : (r.content != null ? r.content : ''))));
    let t = typeof raw === 'string' ? raw : blockText(raw);
    if (!t && typeof m.message === 'string') t = m.message;
    if (role === 'user') t = cleanUserText(t);
    t = String(t || '').trim();
    if (!t) continue;
    messages.push({ role, text: t, ts: toIso(r.timestamp || r.ts || m.timestamp || m.ts || (data && data.timestamp)) });
  }
  return messages;
}

function continueMessages(doc) {
  const hist = Array.isArray(doc && doc.history) ? doc.history : (Array.isArray(doc && doc.messages) ? doc.messages : []);
  return genericMessages(hist.map((h) => (h && h.message ? h.message : h)));
}

function continueList(home) {
  const dir = path.join(home, '.continue', 'sessions');
  let files = [];
  try { files = fs.readdirSync(dir).filter((n) => /\.json$/i.test(n) && n !== 'index.json'); } catch (e) { return []; }
  const out = [];
  for (const n of files) {
    const file = path.join(dir, n);
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { continue; }
    if (!doc || typeof doc !== 'object') continue;
    const msgs = continueMessages(doc);
    const firstUser = msgs.find((m) => m.role === 'user');
    const id = String(doc.sessionId || stripJsonExt(file));
    out.push({
      id,
      title: titleFrom(String(doc.title || '') || (firstUser && firstUser.text) || '', 'Continue 会话 ' + id.slice(0, 8)),
      project: String(doc.workspaceDirectory || doc.cwd || ''),
      updatedAt: mtimeIso(file), messageCount: msgs.length || null, file
    });
  }
  return out;
}

function ampRoots(home) {
  const roots = [];
  const env = String(process.env.AMP_DATA_DIR || '').split(',').map((x) => x.trim()).filter(Boolean);
  if (env.length) for (const d of env) roots.push(path.join(d, 'threads'));
  else roots.push(path.join(home, '.local', 'share', 'amp', 'threads'));
  return roots;
}

function ampList(home) {
  const files = [];
  for (const r of ampRoots(home)) safeWalk(r, (p) => /\.json$/i.test(p), files);
  const out = [];
  for (const file of files) {
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { continue; }
    if (!doc || typeof doc !== 'object') continue;
    const msgs = genericMessages(Array.isArray(doc.messages) ? doc.messages : []);
    const firstUser = msgs.find((m) => m.role === 'user');
    const id = String(doc.id || stripJsonExt(file));
    out.push({
      id,
      title: titleFrom(String(doc.title || '') || (firstUser && firstUser.text) || '', 'Amp 会话 ' + id.slice(0, 10)),
      project: String(doc.cwd || doc.workspace || ''),
      updatedAt: mtimeIso(file), messageCount: msgs.length || null, file
    });
  }
  return out;
}

function droidRoots(home) {
  const env = String(process.env.FACTORY_DIR || '').trim();
  return [env ? path.join(env, 'sessions') : path.join(home, '.factory', 'sessions')];
}

function droidList(home) {
  const files = [];
  for (const r of droidRoots(home)) safeWalk(r, (p) => /\.jsonl$/i.test(p), files);
  const out = [];
  for (const file of files) {
    let records = [];
    try { records = parseJsonl(readText(file)); } catch (e) { records = []; }
    const msgs = genericMessages(records);
    const firstUser = msgs.find((m) => m.role === 'user');
    let project = '';
    for (const o of records) { if (o && o.settings && o.settings.cwd) { project = String(o.settings.cwd); break; } }
    const id = stripJsonExt(file);
    out.push({
      id,
      title: titleFrom((firstUser && firstUser.text) || '', 'Droid 会话 ' + id.slice(0, 10)),
      project,
      updatedAt: mtimeIso(file), messageCount: msgs.length || null, file
    });
  }
  return out;
}

function copilotList(home) {
  const root = path.join(home, '.copilot', 'session-state');
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch (e) { return []; }
  const out = [];
  for (const de of dirs) {
    const file = path.join(root, de.name, 'events.jsonl');
    if (!trash.existsL(file)) continue;
    let records = [];
    try { records = parseJsonl(readText(file)); } catch (e) { records = []; }
    const msgs = genericMessages(records);
    const firstUser = msgs.find((m) => m.role === 'user');
    out.push({
      id: de.name,
      title: titleFrom((firstUser && firstUser.text) || '', 'Copilot 会话 ' + de.name.slice(0, 8)),
      project: '',
      updatedAt: mtimeIso(file), messageCount: msgs.length || null, file
    });
  }
  return out;
}

function readGenericSession(agentId, entry, home) {
  let messages = [];
  if (GEMINI_CHAT_ROOTS[agentId]) messages = parseGeminiFile(entry.file).messages;
  else if (CLINE_EXT_IDS[agentId]) messages = clineReadTask(entry.file).messages;
  else if (agentId === 'continue') {
    try { messages = continueMessages(JSON.parse(fs.readFileSync(entry.file, 'utf8'))); } catch (e) { messages = []; }
  } else if (agentId === 'amp') {
    try { messages = genericMessages(JSON.parse(fs.readFileSync(entry.file, 'utf8')).messages || []); } catch (e) { messages = []; }
  } else if (agentId === 'droid' || agentId === 'copilot') {
    try { messages = genericMessages(parseJsonl(readText(entry.file))); } catch (e) { messages = []; }
  }
  return { title: entry.title, project: entry.project, messages };
}

/* ---------------- 对外接口 ---------------- */
function collect(agentId, home, platform) {
  if (!SUPPORTED.has(agentId)) return null;
  const plat = platform || process.platform;
  if (agentId === 'claude') return claudeList(home);
  if (agentId === 'codex') return codexList(home);
  if (agentId === 'grok') return grokList(home);
  if (agentId === 'opencode') return opencodeList(home);
  if (agentId === 'workbuddy-ai') return workbuddyList(home, '.workbuddy-ai');
  if (agentId === 'workbuddy') return workbuddyList(home, '.workbuddy');
  if (agentId === 'codebuddy') return workbuddyList(home, '.codebuddy');
  if (GEMINI_CHAT_ROOTS[agentId]) return geminiFamilyList(agentId, home);
  if (CLINE_EXT_IDS[agentId]) return clineTaskList(agentId, home, plat);
  if (agentId === 'continue') return continueList(home);
  if (agentId === 'amp') return ampList(home);
  if (agentId === 'droid') return droidList(home);
  if (agentId === 'copilot') return copilotList(home);
  return null;
}

function listSessions(agentId, opts) {
  const meta = agentMeta(agentId);
  if (!meta) return { ok: false, error: '未知 Agent：' + agentId, agentId, sessions: [], total: 0 };
  const home = homeOf(opts);
  if (!SUPPORTED.has(agentId)) {
    return {
      ok: true, agentId, name: meta.name, supported: false, sessions: [], total: 0,
      note: '该 Agent 的会话保存在云端或专有数据库中，暂不支持在软件内查看与删除；目前支持 Claude Code、Codex、Grok Build TUI、OpenCode、WorkBuddy 国际版 / 国内版、WorkBuddy Code、Antigravity、Qwen Code、iFlow CLI、Cline、Roo Code、Kilo Code、Continue、Amp、Factory Droid、GitHub Copilot 的本地会话记录'
    };
  }
  let entries = [];
  try { entries = collect(agentId, home, (opts && opts.platform) || process.platform) || []; } catch (e) { entries = []; }
  entries.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  const total = entries.length;
  const sessions = entries.slice(0, MAX_LIST).map((e) => ({
    id: e.id, title: e.title, project: e.project || '', updatedAt: e.updatedAt || '',
    messageCount: e.messageCount == null ? null : e.messageCount
  }));
  return { ok: true, agentId, name: meta.name, supported: true, sessions, total, truncated: total > sessions.length };
}

function readSession(agentId, sessionId, opts) {
  const meta = agentMeta(agentId);
  if (!meta) return { ok: false, error: '未知 Agent：' + agentId };
  if (!SUPPORTED.has(agentId)) return { ok: false, error: '该 Agent 暂不支持读取本地会话记录' };
  const home = homeOf(opts);
  let entries = [];
  try { entries = collect(agentId, home, (opts && opts.platform) || process.platform) || []; } catch (e) { entries = []; }
  const entry = entries.find((e) => e.id === sessionId);
  if (!entry) return { ok: false, error: '会话不存在：' + sessionId };
  let data;
  try {
    if (agentId === 'claude') data = claudeRead(entry);
    else if (agentId === 'codex') data = codexRead(entry);
    else if (agentId === 'grok') data = grokRead(entry);
    else if (agentId === 'opencode') data = opencodeRead(entry, home);
    else if (agentId === 'workbuddy-ai' || agentId === 'workbuddy' || agentId === 'codebuddy') data = workbuddyRead(entry);
    else data = readGenericSession(agentId, entry, home);
  } catch (e) {
    return { ok: false, error: '读取会话失败：' + ((e && e.message) || e) };
  }
  let messages = Array.isArray(data.messages) ? data.messages : [];
  const truncated = messages.length > MAX_MESSAGES;
  if (truncated) messages = messages.slice(messages.length - MAX_MESSAGES);
  return {
    ok: true,
    session: {
      id: entry.id, title: data.title || entry.title, project: data.project || entry.project || '',
      updatedAt: entry.updatedAt || ''
    },
    messages, truncated
  };
}

/* ---------------- 删除会话：一律移入系统废纸篓 / 回收站（不永久删除） ---------------- */
// 同一目录下属于该会话的全部产物：<sessionId>/ 会话文件夹（Claude 的 subagents / workflows、WorkBuddy 的 tool-results 等）
// 与 <sessionId>.* 附属文件（.acp-session.json、.file-rollback.ndjson 等）；只按会话文件名精确匹配，不碰其它会话
function sessionSidecarTargets(file) {
  const dir = path.dirname(file);
  const sid = baseNameNoExt(file);
  if (!sid) return [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return []; }
  const out = [];
  for (const n of names) {
    if (n === sid || n.startsWith(sid + '.')) out.push(path.join(dir, n));
  }
  return out;
}

// 定位某条会话对应的磁盘文件 / 目录（只允许删除会话扫描结果里对应会话的文件，白名单）
function sessionTargetsOf(agentId, entry, home) {
  if (agentId === 'grok') return [path.dirname(entry.file)]; // 整个会话目录（summary.json / chat_history.jsonl 等）
  if (agentId === 'opencode') {
    const base = path.join(home, '.local', 'share', 'opencode', 'storage');
    const out = [entry.file];
    const msgDir = path.join(base, 'message', entry.id);
    out.push(msgDir);
    // 按会话 id 存放的附带数据（存在时一并清理）
    for (const sub of ['session_diff', 'todo']) {
      const p = path.join(base, sub, entry.id + '.json');
      if (trash.existsL(p)) out.push(p);
    }
    let names = [];
    try { names = fs.readdirSync(msgDir).filter((n) => /\.json$/i.test(n)); } catch (e) { names = []; }
    for (const n of names) {
      try {
        const m = JSON.parse(fs.readFileSync(path.join(msgDir, n), 'utf8'));
        if (m && m.id) out.push(path.join(base, 'part', String(m.id)));
      } catch (e) { /* 跳过损坏消息 */ }
    }
    return out;
  }
  // Claude / Codex / WorkBuddy / CodeBuddy：会话文件本体 + 同目录下同名的会话文件夹与附属文件
  if (agentId === 'claude' || agentId === 'codex' || agentId === 'workbuddy-ai' || agentId === 'workbuddy' || agentId === 'codebuddy') {
    const out = [entry.file];
    for (const p of sessionSidecarTargets(entry.file)) {
      if (p !== entry.file) out.push(p);
    }
    return out;
  }
  // Gemini / Qwen / iFlow 的会话文件、Cline 系列任务目录、Continue / Amp / Droid / Copilot 会话文件或目录
  return [entry.file];
}

// 删除一条本地会话：文件（或会话目录）移入废纸篓，返回去向供界面提示
// 返回 { ok, agentId, sessionId, title, trashed:[{from,to}], failed:[{from,error}], trashDir, listSync, note, error? }
async function deleteSession(agentId, sessionId, opts) {
  const o = opts || {};
  const meta = agentMeta(agentId);
  if (!meta) return { ok: false, error: '未知 Agent：' + agentId };
  if (!SUPPORTED.has(agentId)) return { ok: false, error: '该 Agent 暂不支持删除本地会话记录' };
  const home = homeOf(o);
  let entries = [];
  try { entries = collect(agentId, home, (o.platform || process.platform)) || []; } catch (e) { entries = []; }
  const entry = entries.find((e) => e.id === sessionId);
  if (!entry) return { ok: false, error: '会话不存在：' + sessionId };
  const targets = sessionTargetsOf(agentId, entry, home);
  const trashOpts = { home, platform: o.platform, trashItem: o.trashItem, now: o.now };
  const trashed = [];
  const failed = [];
  for (const t of targets) {
    if (!trash.existsL(t)) continue;
    const r = await trash.moveToTrash(t, trashOpts);
    if (r.ok) trashed.push({ from: t, to: r.to || null });
    else failed.push({ from: t, error: r.error });
  }
  if (!trashed.length) {
    return {
      ok: false,
      error: (failed[0] && failed[0].error) || '没有找到可删除的会话文件',
      failed, trashDir: trash.trashDirOf(trashOpts)
    };
  }
  // WorkBuddy 国际版 / 国内版 / CodeBuddy：同步从「最近会话」列表彻底移除（FR-68：数据库软删除；WorkBuddy 另清理侧栏快照）
  let listSync = null;
  if (LIST_SYNC_AGENTS[agentId]) {
    try { listSync = hideWorkbuddySessionFromList(agentId, home, sessionId, o.now); }
    catch (e) {
      listSync = {
        ok: false, sessionId, dbPath: path.join(workbuddyListRoot(agentId, home), LIST_SYNC_AGENTS[agentId].dbFile),
        dbUpdated: 0, snapshot: [], prev: null,
        error: '同步最近会话列表失败：' + ((e && e.message) || e)
      };
    }
  }
  return {
    ok: true, agentId, sessionId, title: entry.title || '',
    trashed, failed,
    trashDir: trash.trashDirOf(trashOpts),
    listSync,
    note: '已移入系统废纸篓（可在软件内点击「恢复」还原）'
  };
}

/* ---------------- 最近会话列表同步（FR-68）：WorkBuddy 系列 sessions.deleted_at 软删除 + 侧栏快照；CodeBuddy conversations.deleted_at ---------------- */
const LIST_SYNC_AGENTS = {
  workbuddy: { root: '.workbuddy', dbFile: 'workbuddy.db', table: 'sessions', withUpdated: true, snapshots: true },
  'workbuddy-ai': { root: '.workbuddy-ai', dbFile: 'workbuddy.db', table: 'sessions', withUpdated: true, snapshots: true },
  codebuddy: { root: '.codebuddy', dbFile: 'codebuddy.db', table: 'conversations', withUpdated: false, snapshots: false }
};

function workbuddyListRoot(agentId, home) {
  const cfg = LIST_SYNC_AGENTS[agentId];
  return path.join(home, cfg ? cfg.root : (agentId === 'workbuddy-ai' ? '.workbuddy-ai' : '.workbuddy'));
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.amh-tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
  fs.renameSync(tmp, file);
}

// 把会话从 WorkBuddy 最近会话列表移除：与 WorkBuddy 自身删除一致，UPDATE sessions SET deleted_at/updated_at/unread=0
// 并清理侧栏启动快照缓存；返回 { ok, sessionId, dbPath, dbUpdated, snapshot:[{path,removed:[{index,item}]}], prev, error? }
function hideWorkbuddySessionFromList(agentId, home, sessionId, now) {
  const cfg = LIST_SYNC_AGENTS[agentId] || LIST_SYNC_AGENTS.workbuddy;
  const root = workbuddyListRoot(agentId, home);
  const dbPath = path.join(root, cfg.dbFile);
  const ts = now != null && isFinite(new Date(now).getTime()) ? new Date(now).getTime() : Date.now();
  const out = { ok: false, sessionId, dbPath, dbUpdated: 0, snapshot: [], prev: null, error: '' };
  if (!trash.existsL(dbPath)) { out.error = '未找到会话数据库：' + dbPath; return out; }
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); }
  catch (e) { out.error = '当前运行环境不支持 SQLite，无法同步最近会话列表'; return out; }
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { timeout: 4000 });
    let row = null;
    try {
      row = cfg.withUpdated
        ? db.prepare(`SELECT deleted_at, updated_at, unread FROM ${cfg.table} WHERE id = ?`).get(sessionId)
        : db.prepare(`SELECT deleted_at FROM ${cfg.table} WHERE id = ?`).get(sessionId);
    } catch (e) { out.error = '读取会话数据库失败：' + ((e && e.message) || e); return out; }
    if (row && (row.deleted_at == null || row.deleted_at < 0)) {
      const info = cfg.withUpdated
        ? db.prepare(`UPDATE ${cfg.table} SET deleted_at = ?, updated_at = ?, unread = 0 WHERE id = ? AND (deleted_at IS NULL OR deleted_at < 0)`).run(ts, ts, sessionId)
        : db.prepare(`UPDATE ${cfg.table} SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`).run(ts, sessionId);
      out.dbUpdated = Number(info.changes) || 0;
      if (out.dbUpdated > 0) out.prev = cfg.withUpdated ? { updatedAt: row.updated_at, unread: row.unread } : {};
    }
  } catch (e) {
    out.error = '同步最近会话列表失败：' + ((e && e.message) || e);
    return out;
  } finally {
    try { if (db) db.close(); } catch (e) { /* ignore */ }
  }
  if (!cfg.snapshots) { out.ok = true; return out; }
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch (e) { entries = []; }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const snapPath = path.join(root, ent.name, 'sidebar-list-snapshot.json');
    if (!trash.existsL(snapPath)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
      if (!data || !Array.isArray(data.items)) continue;
      const removed = [];
      data.items = data.items.filter((it, idx) => {
        if (it && it.id === sessionId) { removed.push({ index: idx, item: it }); return false; }
        return true;
      });
      if (!removed.length) continue;
      writeJsonAtomic(snapPath, data);
      out.snapshot.push({ path: snapPath, removed });
    } catch (e) { /* 单个快照损坏 / 写入失败不影响其它步骤 */ }
  }
  out.ok = true;
  return out;
}

// 恢复 WorkBuddy 最近会话列表：还原 sessions 行（deleted_at = NULL、原 updated_at / unread）并把快照条目按原下标插回
function restoreWorkbuddyList(info) {
  const res = { ok: true, dbRestored: 0, snapshotRestored: 0, error: '' };
  if (!info || typeof info !== 'object') return res;
  if (info.dbPath && info.sessionId && info.prev) {
    try {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(info.dbPath, { timeout: 4000 });
      try {
        const r = /workbuddy\.db$/i.test(info.dbPath)
          ? db.prepare('UPDATE sessions SET deleted_at = NULL, updated_at = ?, unread = ? WHERE id = ?').run(info.prev.updatedAt, info.prev.unread || 0, info.sessionId)
          : db.prepare('UPDATE conversations SET deleted_at = NULL WHERE id = ?').run(info.sessionId);
        res.dbRestored = Number(r.changes) || 0;
      } finally { db.close(); }
    } catch (e) {
      res.ok = false;
      res.error = '恢复 WorkBuddy 最近会话列表失败：' + ((e && e.message) || e);
    }
  }
  for (const s of Array.isArray(info.snapshot) ? info.snapshot : []) {
    if (!s || !s.path) continue;
    try {
      const data = JSON.parse(fs.readFileSync(s.path, 'utf8'));
      if (!data || !Array.isArray(data.items)) continue;
      if (data.items.some((it) => it && it.id === info.sessionId)) continue;
      const removed = Array.isArray(s.removed) ? s.removed.slice().sort((a, b) => a.index - b.index) : [];
      for (const r of removed) {
        if (!r || !r.item) continue;
        const idx = Math.max(0, Math.min(data.items.length, Number(r.index) || 0));
        data.items.splice(idx, 0, r.item);
      }
      writeJsonAtomic(s.path, data);
      res.snapshotRestored++;
    } catch (e) { /* 快照只是启动缓存，恢复失败不影响主流程 */ }
  }
  return res;
}

// 恢复被删除的会话文件（FR-67）：把删除结果里的 to（废纸篓路径）移回 from（原位置），不覆盖已有文件
// 返回 { ok, restored:[{from, trashPath}], failed:[{from, error}], error? }
async function restoreSession(items, opts) {
  const o = opts || {};
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { ok: false, error: '没有可恢复的会话文件' };
  const home = homeOf(o);
  const restored = [];
  const failed = [];
  for (const it of list) {
    if (!it || !it.from || !it.to) { failed.push({ from: (it && it.from) || '', error: '缺少恢复路径' }); continue; }
    const r = trash.restoreFromTrash(it.to, it.from, { home, platform: o.platform });
    if (r.ok) restored.push({ from: it.from, trashPath: it.to });
    else failed.push({ from: it.from, error: r.error });
  }
  let listSync = null;
  if (restored.length && o.listSync) {
    try { listSync = restoreWorkbuddyList(o.listSync); }
    catch (e) { listSync = { ok: false, dbRestored: 0, snapshotRestored: 0, error: '恢复 WorkBuddy 最近会话列表失败：' + ((e && e.message) || e) }; }
  }
  return {
    ok: restored.length > 0,
    restored, failed,
    listSync,
    error: restored.length ? undefined : ((failed[0] && failed[0].error) || '恢复失败')
  };
}

module.exports = { listSessions, readSession, deleteSession, restoreSession, hideWorkbuddySessionFromList, restoreWorkbuddyList, SUPPORTED };
