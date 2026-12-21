'use strict';
// 轻量 TOML 片段级读写（服务于 Codex 的 ~/.codex/config.toml 中 [mcp_servers.<name>] 及其子表；CLI 与桌面版共用）
// 只替换 / 追加 / 移除目标服务器的块，文件其余内容、注释与缩进原样保留；不依赖第三方库，可单测。
// 支持的 TOML 子集：表头 [a.b."c"]、点分键、基本字符串 "..."、字面量字符串 '...'、数字、布尔、数组（可多行）、内联表 { k = v }、行尾注释。

function stripComment(line) {
  let out = '';
  let quote = null;
  let esc = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      out += ch;
      if (quote === '"') {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') quote = null;
      } else if (ch === "'") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; out += ch; continue; }
    if (ch === '#') break;
    out += ch;
  }
  return out;
}

function parseKeyPath(inner) {
  const parts = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) { cur += inner[++i]; continue; }
      if (ch === quote) { quote = null; continue; }
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '.') {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.filter((p) => p.length > 0);
}

function splitTopLevel(s, sep) {
  const out = [];
  let cur = '';
  let quote = null;
  let esc = false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (quote === '"') {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') quote = null;
      } else if (ch === "'") quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}

function parseStringToken(raw) {
  const s = raw.trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    const body = s.slice(1, -1);
    try { return JSON.parse('"' + body + '"'); } catch (e) { /* fallthrough */ }
    return body.replace(/\\(["\\/bfnrt])/g, (m, c) => ({ '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[c]));
  }
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") return s.slice(1, -1);
  return null;
}

function parseValue(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if (s[0] === '"' || s[0] === "'") {
    const str = parseStringToken(s);
    if (str !== null) return str;
  }
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s[0] === '[' && s[s.length - 1] === ']') {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map((x) => x.trim()).filter((x) => x.length > 0).map((x) => parseValue(x));
  }
  if (s[0] === '{' && s[s.length - 1] === '}') {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const part of splitTopLevel(inner, ',')) {
      const p = part.trim();
      if (!p) continue;
      const eq = findTopLevelEq(p);
      if (eq < 0) continue;
      const kp = parseKeyPath(p.slice(0, eq));
      if (!kp.length) continue;
      setPath(obj, kp, parseValue(p.slice(eq + 1)));
    }
    return obj;
  }
  const num = s.replace(/_/g, '');
  if (/^[+-]?\d+$/.test(num)) return parseInt(num, 10);
  if (/^[+-]?(\d+\.\d*|\.\d+)([eE][+-]?\d+)?$/.test(num) || /^[+-]?\d+[eE][+-]?\d+$/.test(num)) return parseFloat(num);
  return s;
}

function findTopLevelEq(s) {
  let quote = null;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    else if (ch === '=' && depth === 0) return i;
  }
  return -1;
}

function setPath(obj, path, value) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (!cur[k] || typeof cur[k] !== 'object' || Array.isArray(cur[k])) cur[k] = {};
    cur = cur[k];
  }
  cur[path[path.length - 1]] = value;
}

// 扫描一行后的括号深度与字符串状态（用于识别多行数组 / 多行值）
function scanLineState(line, depth, inStr) {
  let quote = inStr;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '#') break;
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
  }
  return { depth, inStr: quote };
}

function valueBalanced(raw) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
  }
  return depth <= 0 && !quote;
}

// 解析整段 TOML 文本为 JS 对象；失败返回 { ok:false, error }
function parseToml(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = src.split('\n');
  const data = {};
  let current = data;
  for (let i = 0; i < lines.length; i++) {
    let stripped = stripComment(lines[i]).trim();
    if (!stripped) continue;
    if (stripped.startsWith('[[')) {
      const m = stripped.match(/^\[\[(.+)\]\]$/);
      if (!m) return { ok: false, error: '第 ' + (i + 1) + ' 行表头无法解析' };
      const path = parseKeyPath(m[1]);
      let cur = data;
      for (let k = 0; k < path.length; k++) {
        const key = path[k];
        if (k === path.length - 1) {
          if (!Array.isArray(cur[key])) cur[key] = [];
          const item = {};
          cur[key].push(item);
          cur = item;
        } else {
          if (!cur[key] || typeof cur[key] !== 'object' || Array.isArray(cur[key])) cur[key] = {};
          cur = cur[key];
        }
      }
      current = cur;
      continue;
    }
    if (stripped.startsWith('[')) {
      const m = stripped.match(/^\[(.+)\]$/);
      if (!m) return { ok: false, error: '第 ' + (i + 1) + ' 行表头无法解析' };
      const path = parseKeyPath(m[1]);
      if (!path.length) return { ok: false, error: '第 ' + (i + 1) + ' 行表头为空' };
      const target = {};
      setPath(data, path, target);
      current = target;
      continue;
    }
    const eq = findTopLevelEq(stripped);
    if (eq < 0) return { ok: false, error: '第 ' + (i + 1) + ' 行缺少 =' };
    const keyPath = parseKeyPath(stripped.slice(0, eq));
    if (!keyPath.length) return { ok: false, error: '第 ' + (i + 1) + ' 行键为空' };
    let valRaw = stripped.slice(eq + 1).trim();
    let j = i;
    while (!valueBalanced(valRaw) && j + 1 < lines.length) {
      j++;
      valRaw += '\n' + stripComment(lines[j]).trim();
    }
    if (!valueBalanced(valRaw)) return { ok: false, error: '第 ' + (i + 1) + ' 行值未闭合' };
    i = j;
    setPath(current, keyPath, parseValue(valRaw));
  }
  return { ok: true, data };
}

// 把文本切成表块：{ path, headerLine, start, end }（root 块 path=[]，headerLine=-1）
function scanSections(text) {
  const lines = String(text == null ? '' : text).split('\n');
  const sections = [];
  let cur = { path: [], headerLine: -1, start: 0, end: lines.length };
  let depth = 0;
  let inStr = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (depth === 0 && !inStr) {
      const stripped = stripComment(line).trim();
      let m = stripped.match(/^\[\[(.+)\]\]$/);
      if (m) {
        cur.end = i;
        sections.push(cur);
        cur = { path: parseKeyPath(m[1]), headerLine: i, start: i, end: lines.length, array: true };
        continue;
      }
      m = stripped.match(/^\[(.+)\]$/);
      if (m) {
        cur.end = i;
        sections.push(cur);
        cur = { path: parseKeyPath(m[1]), headerLine: i, start: i, end: lines.length };
        continue;
      }
    }
    const st = scanLineState(line, depth, inStr);
    depth = st.depth;
    inStr = st.inStr;
  }
  sections.push(cur);
  return sections;
}

function isServerSection(sec, name) {
  return sec.path.length >= 2 && sec.path[0] === 'mcp_servers' && sec.path[1] === name;
}

function getServerBlocks(text, name) {
  return scanSections(text).filter((s) => isServerSection(s, name));
}

// 取某个 MCP 服务器的原始片段（主表 + 其子表，去掉尾部空行）
function getServerFragment(text, name) {
  const blocks = getServerBlocks(text, name);
  if (!blocks.length) return null;
  const lines = String(text == null ? '' : text).split('\n');
  const start = blocks[0].headerLine;
  const end = blocks[blocks.length - 1].end;
  const frag = lines.slice(start, end);
  while (frag.length && frag[frag.length - 1].trim() === '') frag.pop();
  return frag.join('\n') + '\n';
}

// 移除某个 MCP 服务器的全部块（保留其它内容；删除位置前后若都是空行则合并为一个）
function removeServerFragment(text, name) {
  const src = String(text == null ? '' : text);
  const blocks = getServerBlocks(src, name);
  if (!blocks.length) return src;
  let lines = src.split('\n');
  // 从后往前删除，保证行号不失效
  for (let b = blocks.length - 1; b >= 0; b--) {
    const s = blocks[b].headerLine;
    const e = blocks[b].end;
    const before = lines.slice(0, s);
    const after = lines.slice(e);
    while (before.length && before[before.length - 1].trim() === '' && after.length && after[0].trim() === '') after.shift();
    lines = before.concat(after);
  }
  return lines.join('\n');
}

// 替换（或追加）某个 MCP 服务器的块为 fragment
function replaceServerFragment(text, name, fragment) {
  const src = String(text == null ? '' : text);
  const frag = String(fragment == null ? '' : fragment).replace(/\r\n/g, '\n').replace(/\s+$/, '') + '\n';
  const fragLines = frag.slice(0, -1).split('\n');
  const blocks = getServerBlocks(src, name);
  const lines = src.split('\n');
  if (blocks.length) {
    const s = blocks[0].headerLine;
    const e = blocks[blocks.length - 1].end;
    const before = lines.slice(0, s);
    let after = lines.slice(e);
    // 片段自带结尾换行：保留原来的分隔空行结构，去掉重复空行
    while (after.length && after[0].trim() === '' && fragLines.length && fragLines[fragLines.length - 1].trim() === '') after.shift();
    return before.concat(fragLines, after).join('\n');
  }
  const base = src.replace(/\s+$/, '');
  return (base ? base + '\n\n' : '') + frag;
}

// 在 [mcp_servers.<name>] 主表中设置 / 删除一个键（如 enabled = false）；valueText 为 null 表示删除该键
function setServerKey(text, name, key, valueText) {
  const src = String(text == null ? '' : text);
  const lines = src.split('\n');
  const main = scanSections(src).find((s) => s.path.length === 2 && s.path[0] === 'mcp_servers' && s.path[1] === name);
  if (!main) return src;
  const keyRe = new RegExp('^\\s*' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=');
  let idx = -1;
  for (let i = main.headerLine + 1; i < main.end; i++) {
    if (keyRe.test(stripComment(lines[i]))) { idx = i; break; }
  }
  if (valueText == null) {
    if (idx >= 0) { lines.splice(idx, 1); return lines.join('\n'); }
    return src;
  }
  const newLine = key + ' = ' + valueText;
  if (idx >= 0) { lines[idx] = newLine; return lines.join('\n'); }
  // 插在主表表头后的第一行
  lines.splice(main.headerLine + 1, 0, newLine);
  return lines.join('\n');
}

module.exports = {
  parseToml, parseValue, parseKeyPath, stripComment,
  scanSections, getServerBlocks, getServerFragment, removeServerFragment, replaceServerFragment, setServerKey
};
