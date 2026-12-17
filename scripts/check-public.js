'use strict';
// 公开仓库检查：确保 SDD、用户记忆、sources.json、明文 Key / apiKey、本机用户路径不会进入公开仓库
// 用法：node scripts/check-public.js [项目目录]；命中任一规则即非零退出并列出命中项
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const SECRET_RULES = [
  { name: 'API Key（sk-）', re: /sk-[A-Za-z0-9_-]{16,}/ },
  { name: 'GitHub Token（ghp_）', re: /ghp_[A-Za-z0-9]{20,}/ },
  { name: 'AWS Access Key（AKIA）', re: /AKIA[0-9A-Z]{16}/ },
  { name: '私钥块', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: '明文 apiKey 字段', re: /"apiKey"\s*:\s*"[^"]{8,}"/ },
  { name: '本机用户绝对路径', re: /(?:\/Users\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\)/ }
];

const FORBIDDEN_PATH_RULES = [
  { name: 'SDD 文档不得进入公开仓库', test: (rel) => rel === 'docs/sdd' || rel.startsWith('docs/sdd/') },
  { name: '用户记忆目录不得进入公开仓库', test: (rel) => rel === 'memory' || rel.startsWith('memory/') },
  { name: 'sources.json 不得进入公开仓库', test: (rel) => path.posix.basename(rel) === 'sources.json' },
  { name: 'config.json 不得进入公开仓库', test: (rel) => path.posix.basename(rel) === 'config.json' }
];

function readGitignore(root) {
  try {
    return fs.readFileSync(path.join(root, '.gitignore'), 'utf8')
      .split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  } catch (e) { return []; }
}

function ignored(rel, patterns) {
  const segs = rel.split('/');
  const base = segs[segs.length - 1];
  for (let p of patterns) {
    if (!p) continue;
    const dirOnly = p.endsWith('/');
    let pat = dirOnly ? p.slice(0, -1) : p;
    if (pat.startsWith('/')) pat = pat.slice(1);
    if (pat.includes('/')) {
      if (dirOnly ? (rel === pat || rel.startsWith(pat + '/')) : rel === pat) return true;
    } else {
      const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
      if (dirOnly) { if (segs.slice(0, -1).some((s) => re.test(s))) return true; }
      else if (re.test(base)) return true;
    }
  }
  return false;
}

// 列出「将被提交 / 已跟踪」的文件（git 仓库用 git ls-files；非 git 仓库按 .gitignore 遍历）
function listFiles(root) {
  let isGit = false;
  try {
    execFileSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, stdio: 'ignore' });
    isGit = true;
  } catch (e) { isGit = false; }
  if (isGit) {
    try {
      const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024
      });
      return out.split('\0').filter(Boolean);
    } catch (e) { /* 回退到遍历 */ }
  }
  const patterns = readGitignore(root);
  const out = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');
      if (e.name === '.git' || ignored(rel, patterns)) continue;
      if (e.isDirectory()) walk(abs);
      else if (e.isFile()) out.push(rel);
    }
  };
  walk(root);
  return out;
}

function check(root) {
  const files = listFiles(root);
  const violations = [];
  for (const rel of files) {
    for (const r of FORBIDDEN_PATH_RULES) {
      if (r.test(rel)) violations.push({ file: rel, rule: r.name });
    }
    let buf;
    try { buf = fs.readFileSync(path.join(root, rel)); } catch (e) { continue; }
    if (buf.length > 2 * 1024 * 1024) continue; // 超大文件跳过
    if (buf.includes(0)) continue; // 二进制跳过
    const text = buf.toString('utf8');
    for (const r of SECRET_RULES) {
      if (r.re.test(text)) violations.push({ file: rel, rule: r.name });
    }
  }
  return { files: files.length, violations };
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
  const { files, violations } = check(root);
  if (violations.length) {
    for (const v of violations) console.error(`VIOLATION ${v.file}: ${v.rule}`);
    console.error(`check:public 失败：共 ${violations.length} 处命中（扫描 ${files} 个文件）`);
    process.exit(1);
  }
  console.log(`check:public OK（扫描 ${files} 个文件，无命中）`);
}

module.exports = { check, listFiles };
