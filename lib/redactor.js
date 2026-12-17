'use strict';
// 脱敏引擎（纯函数规则引擎）：正则 + 校验位 + 词典 + 上下文模式
// 不依赖外部服务，离线可用、可单测；本机路径（/Users/...、C:\Users\...）不脱敏（FR-9）
const TYPES = ['PHONE', 'LANDLINE', 'EMAIL', 'IDCARD', 'BANKCARD', 'APIKEY', 'PRIVATEKEY', 'PASSWORD', 'NAME', 'SCHOOL', 'COMPANY', 'CUSTOM'];

// 优先级：数值越小越优先（同一位置冲突时取高优先级）
const PRIO = {
  PRIVATEKEY: 1, APIKEY: 2, EMAIL: 3, IDCARD: 4, BANKCARD: 5,
  PHONE: 6, LANDLINE: 7, PASSWORD: 8, CUSTOM: 9, SCHOOL: 10, COMPANY: 11, NAME: 12
};

// 内置常见姓名词典（演示/占位名）；真实姓名由上下文模式与用户自定义词典覆盖
const DEFAULT_NAMES = ['张三', '李四', '王五', '赵六', '小明', '小红', '小刚', '小丽'];

// 实体名前后的常见动词/介词（清洗误捕获的前缀）
const ENTITY_LEAD = ['我的名字叫', '我的名字是', '我叫', '就读于', '毕业于', '就职于', '任职于', '工作于', '供职于', '实习于', '来自', '在读', '在', '是', '于', '叫', '我'];
// 通用词开头（"我们公司""该学院"等不算实体）
const ENTITY_BAD_PREFIX = ['我们', '咱们', '大家', '一家', '这家', '那家', '我', '你', '他', '她', '它', '该', '本', '这', '那', '贵', '各', '某', '其', '此', '子', '分', '总', '母'];
const ENTITY_BAD_VALUES = ['有限公司', '有限责任公司', '股份有限公司', '集团有限公司', '集团', '公司', '工作室', '银行', '医院', '研究院', '研究所', '事务所', '大学', '学院', '中学', '小学', '学校', '幼儿园', '附中', '附小', '职校', '技校'];

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function luhnValid(digits) {
  let sum = 0, alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = digits.charCodeAt(i) - 48;
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

function idCardValid18(v) {
  if (!/^\d{17}[\dXx]$/.test(v)) return false;
  const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(v[i]) * w[i];
  return '10X98765432'[sum % 11] === v[17].toUpperCase();
}

// 打码预览：绝不包含完整原文；任何类型都至少含一个 '*'
function maskPreview(value, type) {
  const v = String(value == null ? '' : value);
  const n = v.length;
  if (!n) return '***';
  if (type === 'PHONE' && n >= 7) return v.slice(0, 3) + '****' + v.slice(-4);
  if (type === 'EMAIL') {
    const at = v.indexOf('@');
    if (at > 0) {
      const local = v.slice(0, at), domain = v.slice(at + 1);
      const lp = local.length <= 2 ? local[0] + '***' : local.slice(0, 2) + '***';
      const dot = domain.lastIndexOf('.');
      const dp = dot > 0 ? domain.slice(dot) : '';
      return lp + '@' + (domain[0] || '') + '***' + dp;
    }
  }
  if (type === 'IDCARD' && n >= 10) return v.slice(0, 3) + '*'.repeat(Math.min(n - 7, 12)) + v.slice(-4);
  if (type === 'BANKCARD') {
    const digits = v.replace(/[ -]/g, '');
    if (digits.length >= 8) return digits.slice(0, 4) + '*'.repeat(Math.min(digits.length - 8, 8)) + digits.slice(-4);
  }
  if (type === 'PRIVATEKEY') return '***PRIVATE KEY***';
  if (type === 'APIKEY' && n >= 8) return v.slice(0, 3) + '****' + v.slice(-3);
  if (n <= 2) return '**';
  if (n <= 4) return v[0] + '***';
  if (n <= 8) return v.slice(0, 1) + '****' + v.slice(-1);
  if (n <= 12) return v.slice(0, 2) + '****' + v.slice(-2);
  return v.slice(0, 3) + '****' + v.slice(-3);
}

function normalizeOpts(opts) {
  const o = opts || {};
  const names = [];
  const seen = new Set();
  const add = (x) => {
    const s = String(x == null ? '' : x).trim();
    if (s.length < 2 || seen.has(s)) return;
    seen.add(s);
    names.push(s);
  };
  DEFAULT_NAMES.forEach(add);
  (Array.isArray(o.customNames) ? o.customNames : []).forEach(add);
  const regexes = [];
  (Array.isArray(o.customRegex) ? o.customRegex : []).forEach((src) => {
    if (!src || typeof src !== 'string') return;
    try { regexes.push(new RegExp(src, 'g')); } catch (e) { /* 无效正则忽略，不阻塞整理 */ }
  });
  return { names, regexes };
}

// 清洗实体捕获：去掉前导动词/介词，或截取内部最后一个上下文动词之后
function sanitizeEntity(value) {
  let start = 0;
  let changed = true;
  while (changed) {
    changed = false;
    for (const w of ENTITY_LEAD) {
      if (value.slice(start).startsWith(w) && value.length - start - w.length >= 2) {
        start += w.length;
        changed = true;
      }
    }
  }
  let v = value.slice(start);
  for (const w of ['我叫', '就读于', '毕业于', '来自', '就职于', '任职于', '工作于', '供职于', '实习于']) {
    const i = v.lastIndexOf(w);
    if (i > 0) { start += i + w.length; v = value.slice(start); }
  }
  return { value: v, start };
}

function entityAcceptable(v) {
  if (!v || v.length < 2) return false;
  if (ENTITY_BAD_VALUES.includes(v)) return false;
  if (v.length <= 5) {
    for (const p of ENTITY_BAD_PREFIX) if (v.startsWith(p)) return false;
  }
  return true;
}

// 收集整段匹配
function pushAll(re, text, type, out, validate) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!m[0]) { re.lastIndex++; continue; }
    const value = m[0];
    if (validate && !validate(value)) continue;
    out.push({ start: m.index, end: m.index + value.length, type, prio: PRIO[type], value });
  }
}

// 收集捕获组（正则需带 d 标志）
function pushGroup(re, text, type, groupIndex, out, transform) {
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (!m[0]) { re.lastIndex++; continue; }
    const idx = m.indices && m.indices[groupIndex];
    if (!idx) continue;
    let [s, e] = idx;
    let value = text.slice(s, e);
    if (transform) {
      const t = transform(value);
      if (!t || !t.value) continue;
      s += t.start || 0;
      value = t.value;
      e = s + value.length;
    }
    if (!value) continue;
    out.push({ start: s, end: e, type, prio: PRIO[type], value });
  }
}

// 各类规则
const RE_PRIVATEKEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const RE_APIKEY_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g
];
const RE_BEARER = /\bBearer\s+([A-Za-z0-9._~+/=-]{16,})/gid;
const RE_TOKEN_ASSIGN = /(?<![A-Za-z])(?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|secret[_-]?key|token)\s*[:=：]\s*['"]?([A-Za-z0-9_.\-]{16,})['"]?/gid;
const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const RE_IDCARD18 = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const RE_IDCARD15 = /(?<!\d)[1-9]\d{5}\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}(?!\d)/g;
const RE_BANKCARD = /(?<!\d)(?:\d[ -]?){15,18}\d(?!\d)/g;
const RE_PHONE_CN = /(?<!\d)(?:\+?86[\s-]?)?1[3-9]\d{9}(?!\d)/g;
const RE_PHONE_INTL = /(?<!\d)\+\d{1,3}[\s-]?\d(?:[\s-]?\d){6,13}(?!\d)/g;
const RE_LANDLINE = /(?<!\d)\(?0\d{2,3}\)?[- ]?\d{7,8}(?!\d)/g;
const RE_PASSWORD = /(?<![A-Za-z])(?:password|passwd|pwd|pass|secret|密码|口令)\s*[:=：]\s*(['"]?)([^\s'"，,;；]{3,})\1/gid;
const RE_NAME_CTX = /(?:我叫|我的名字(?:是|叫)?|名字(?:是|叫)|姓名\s*[:：]?\s*|称呼我|叫我)\s*([\u4e00-\u9fa5]{2,4}?)(?=[，。,.!！?？；;、\s]|$)/gd;
const RE_SCHOOL = /(?:就读于|就读|毕业于|毕业|来自|在读|在|是|于)?\s*([\u4e00-\u9fa5]{2,12}?(?:大学|学院|中学|小学|学校|附中|附小|职校|技校|幼儿园))/gd;
const RE_COMPANY = /(?:在|就职于|任职于|工作于|供职于|实习于|来自|是|于)?\s*([\u4e00-\u9fa5]{2,12}?(?:股份有限公司|有限责任公司|集团有限公司|有限公司|集团|公司|工作室|银行|医院|研究院|研究所|事务所))/gd;

function collectCandidates(text, o) {
  const out = [];

  // 1. 私钥块
  pushAll(RE_PRIVATEKEY, text, 'PRIVATEKEY', out);

  // 2. API Key / Token
  for (const re of RE_APIKEY_PATTERNS) pushAll(re, text, 'APIKEY', out);
  pushGroup(RE_BEARER, text, 'APIKEY', 1, out);
  pushGroup(RE_TOKEN_ASSIGN, text, 'APIKEY', 1, out);

  // 3. 邮箱
  pushAll(RE_EMAIL, text, 'EMAIL', out);

  // 4. 身份证（18 位校验位 / 15 位结构）
  pushAll(RE_IDCARD18, text, 'IDCARD', out, idCardValid18);
  pushAll(RE_IDCARD15, text, 'IDCARD', out);

  // 5. 银行卡（Luhn 校验，允许空格/连字符分组）
  pushAll(RE_BANKCARD, text, 'BANKCARD', out, (v) => {
    const digits = v.replace(/[ -]/g, '');
    return digits.length >= 16 && digits.length <= 19 && luhnValid(digits);
  });

  // 6. 手机号（含 +86 与带 + 的国际号码）
  pushAll(RE_PHONE_CN, text, 'PHONE', out);
  pushAll(RE_PHONE_INTL, text, 'PHONE', out);

  // 7. 座机
  pushAll(RE_LANDLINE, text, 'LANDLINE', out);

  // 8. 密码 / secret 赋值
  pushGroup(RE_PASSWORD, text, 'PASSWORD', 2, out);

  // 9. 用户自定义正则
  for (const re of o.regexes) pushAll(re, text, 'CUSTOM', out);

  // 10. 学校 / 公司（上下文 + 后缀模式）
  pushGroup(RE_SCHOOL, text, 'SCHOOL', 1, out, (v) => {
    const r = sanitizeEntity(v);
    return entityAcceptable(r.value) ? r : null;
  });
  pushGroup(RE_COMPANY, text, 'COMPANY', 1, out, (v) => {
    const r = sanitizeEntity(v);
    return entityAcceptable(r.value) ? r : null;
  });

  // 11. 姓名（上下文模式 + 词典）
  pushGroup(RE_NAME_CTX, text, 'NAME', 1, out);
  for (const name of o.names) {
    pushAll(new RegExp(escapeRegExp(name), 'g'), text, 'NAME', out);
  }

  return out;
}

function selectNonOverlapping(cands) {
  cands.sort((a, b) => a.start - b.start || a.prio - b.prio || (b.end - b.start) - (a.end - a.start));
  const chosen = [];
  let lastEnd = -1;
  for (const c of cands) {
    if (c.start < lastEnd) continue;
    chosen.push(c);
    lastEnd = c.end;
  }
  return chosen;
}

function lineAt(text, idx) {
  let line = 1;
  for (let i = 0; i < idx && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function createEngine(opts) {
  const o = normalizeOpts(opts);
  const placeholders = new Map(); // type -> Map(value -> n)，同一引擎内跨文件复用编号

  function redact(text) {
    const src = String(text == null ? '' : text);
    const chosen = selectNonOverlapping(collectCandidates(src, o));
    const findings = [];
    const counts = {};
    let out = '';
    let cursor = 0;
    for (const c of chosen) {
      let map = placeholders.get(c.type);
      if (!map) { map = new Map(); placeholders.set(c.type, map); }
      let n = map.get(c.value);
      if (!n) { n = map.size + 1; map.set(c.value, n); }
      const placeholder = `<${c.type}_${n}>`;
      findings.push({ type: c.type, line: lineAt(src, c.start), masked: maskPreview(c.value, c.type), placeholder });
      counts[c.type] = (counts[c.type] || 0) + 1;
      out += src.slice(cursor, c.start) + placeholder;
      cursor = c.end;
    }
    out += src.slice(cursor);
    return { text: out, findings, counts, total: findings.length };
  }

  return { redact };
}

function redactText(text, opts) {
  return createEngine(opts).redact(text);
}

// 对 scan.agents[].files[].content 逐个脱敏（共享占位符编号），返回 { scan, findings, counts, files, total }
function redactScan(scan, opts) {
  const engine = createEngine(opts);
  const findings = [];
  const counts = {};
  const files = [];
  const agents = ((scan && scan.agents) || []).map((a) => Object.assign({}, a, {
    files: ((a && a.files) || []).map((f) => {
      const r = engine.redact(f.content || '');
      for (const k of Object.keys(r.counts)) counts[k] = (counts[k] || 0) + r.counts[k];
      for (const fd of r.findings) {
        findings.push(Object.assign({ agentId: a.id, agent: a.name, path: f.path, label: f.label }, fd));
      }
      files.push({ agentId: a.id, path: f.path, label: f.label, total: r.total, counts: r.counts });
      return Object.assign({}, f, { content: r.text, redacted: r.total });
    })
  }));
  return {
    scan: Object.assign({}, scan, { agents }),
    findings, counts, files,
    total: findings.length
  };
}

// 生成可写入 meta.json 的脱敏摘要（只含类型统计与打码预览，不含原文）
function metaSummary(report) {
  const r = report || {};
  const findings = (r.findings || []).map((f) => ({
    type: f.type, line: f.line, masked: f.masked, placeholder: f.placeholder
  }));
  return {
    redactions: { total: r.total || 0, counts: r.counts || {} },
    redactionPreview: findings.slice(0, 200)
  };
}

module.exports = { TYPES, maskPreview, redactText, redactScan, metaSummary };
