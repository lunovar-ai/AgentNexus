'use strict';
// v2 单测：版本历史 / 单 Agent 原生记忆 / 公开仓库检查（测试名带 AC 编号）
// 部分断言按北京时间（UTC+8）格式化版本时间：在测试进程内固定时区，避免 UTC 环境下失败。
process.env.TZ = 'Asia/Shanghai';
// 删除相关断言按 macOS 语义编写（~/.Trash）：在测试进程内把默认平台固定为 darwin，
// 使 Linux CI 上也能稳定运行（跨平台行为通过显式 platform 参数单独测试）；REAL_PLATFORM 保留真实平台。
const REAL_PLATFORM = process.platform;
try { Object.defineProperty(process, 'platform', { value: 'darwin' }); } catch (e) { /* ignore */ }
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { MARKER } = require('../src/lib/agents');
const cfgLib = require('../src/lib/config');
const switcher = require('../src/lib/switcher');
const history = require('../src/lib/history');
const nativeMem = require('../src/lib/native');
const redactor = require('../src/lib/redactor');
const { scanMemories } = require('../src/lib/scanner');

// 源码读取辅助：按逻辑名读取拆分后的企业级目录（src/main、src/preload、src/renderer、src/lib）
function walkSourceFiles(dir, exts, out) {
  const list = out || [];
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return list; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) walkSourceFiles(abs, exts, list);
    else if (exts.some((x) => e.name.endsWith(x))) list.push(abs);
  }
  return list;
}
function readSrc(root, rel) {
  const join = (arr) => arr.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  if (rel === 'main.js') return join(walkSourceFiles(path.join(root, 'src', 'main'), ['.js']));
  if (rel === 'preload.js') return fs.readFileSync(path.join(root, 'src', 'preload', 'preload.js'), 'utf8');
  if (rel === 'renderer/app.js') return join(walkSourceFiles(path.join(root, 'src', 'renderer', 'js'), ['.js']));
  if (rel === 'renderer/index.html') return fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');
  if (rel === 'renderer/styles.css') return join(walkSourceFiles(path.join(root, 'src', 'renderer', 'styles'), ['.css']));
  if (rel.startsWith('lib/')) return fs.readFileSync(path.join(root, 'src', rel), 'utf8');
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

let passed = 0;
function ok(name, cond, extra) {
  if (!cond) { console.error('FAIL:', name, extra || ''); process.exitCode = 1; }
  else { passed++; console.log('  ok  ' + name); }
}

function mkHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-v2-'));
  const p = path.join(home, '.claude', 'CLAUDE.md');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, '# Claude 原记忆\n- 喜欢先结论后原因', 'utf8');
  return home;
}

function mkMaster(home, content) {
  const memoryDir = path.join(home, 'memory');
  fs.mkdirSync(memoryDir, { recursive: true });
  const masterPath = path.join(memoryDir, 'AGENTS.md');
  if (content !== undefined) fs.writeFileSync(masterPath, content, 'utf8');
  return { memoryDir, masterPath };
}

const doc = (t) => MARKER + '\n# 全局记忆（通用版）\n\n' + t + '\n';
const baseMeta = (extra) => Object.assign({ trigger: 'manual', usedAI: false, model: 'local-merge', agentCount: 1, fileCount: 1, redactions: { total: 0, counts: {} } }, extra || {});

// ---------- AC-1 版本快照 ----------
console.log('== AC-1 版本快照 ==');
{
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home);
  const v1 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第一版'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first', usedAI: true, model: 'm1', createdAt: '2026-12-17T01:00:00.000Z' }) });
  const v2 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第二版'), scan: { agents: [] }, meta: baseMeta({ createdAt: '2026-12-17T02:00:00.000Z' }) });
  ok('AC-1 两次写入产生 2 个版本目录', history.listVersions(memoryDir).length === 2, JSON.stringify(history.listVersions(memoryDir).map((v) => v.id)));
  const newest = history.readVersion(memoryDir, v2.id);
  ok('AC-1 最新版本 AGENTS.md 与主文件逐字节一致', !!newest && newest.content === fs.readFileSync(masterPath, 'utf8'));
  const rootEntries = fs.readdirSync(memoryDir).filter((n) => n !== 'bak' && n !== '.history-index.json');
  ok('AC-1 根目录只保留 AGENTS.md（无 .bak 文件）', rootEntries.length === 1 && rootEntries[0] === 'AGENTS.md', JSON.stringify(rootEntries));
  ok('AC-1 v1 内容未被覆盖', history.readVersion(memoryDir, v1.id).content === doc('第一版'));
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- AC-2 版本列表 ----------
console.log('== AC-2 版本列表 ==');
{
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home);
  const ids = [];
  ['01', '02', '03'].forEach((h, i) => {
    const r = history.writeWithHistory({
      memoryDir, masterPath, content: doc('第' + (i + 1) + '版'), scan: { agents: [] },
      meta: baseMeta({ trigger: i === 0 ? 'first' : 'manual', usedAI: i % 2 === 0, model: 'm' + i, createdAt: '2026-12-17T0' + h + ':00:00.000Z' })
    });
    ids.push(r.id);
  });
  const list = history.listVersions(memoryDir);
  ok('AC-2 返回 3 条', list.length === 3);
  ok('AC-2 按 createdAt 倒序', list[0].id === ids[2] && list[1].id === ids[1] && list[2].id === ids[0], JSON.stringify(list.map((v) => v.id)));
  ok('AC-2 每条含 trigger/usedAI/model/redactions', list.every((v) => typeof v.trigger === 'string' && typeof v.usedAI === 'boolean' && typeof v.model === 'string' && v.redactions && typeof v.redactions.total === 'number'));
  fs.writeFileSync(path.join(memoryDir, '.history-index.json'), '{broken', 'utf8');
  const rebuilt = history.listVersions(memoryDir);
  ok('AC-2 index 损坏时从 meta.json 重建', rebuilt.length === 3 && rebuilt[0].id === ids[2], JSON.stringify(rebuilt.map((v) => v.id)));
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- AC-4 回滚 ----------
console.log('== AC-4 回滚 ==');
{
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home);
  const ctx = switcher.makeCtx({ home, masterPath, copyMode: false });
  const v1 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第一版'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first', createdAt: '2026-12-17T01:00:00.000Z' }) });
  const v2 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第二版'), scan: { agents: [] }, meta: baseMeta({ usedAI: true, model: 'm', createdAt: '2026-12-17T02:00:00.000Z' }) });
  switcher.setAll(ctx, 'global');
  const r = history.rollbackTo({ memoryDir, id: v1.id, masterPath, ctx });
  ok('AC-4 回滚成功', r.ok === true, JSON.stringify(r));
  ok('AC-4 主文件等于 v1 内容', fs.readFileSync(masterPath, 'utf8') === doc('第一版'));
  const list = history.listVersions(memoryDir);
  ok('AC-4 新增 v3（trigger=rollback，note 指向 v1）', list.length === 3 && list[0].trigger === 'rollback' && String(list[0].note).includes(v1.id), JSON.stringify(list[0]));
  ok('AC-4 v1/v2 仍在', !!history.readVersion(memoryDir, v1.id) && !!history.readVersion(memoryDir, v2.id));
  ok('AC-4 各 Agent 入口指向回滚内容', fs.readlinkSync(path.join(home, '.claude', 'CLAUDE.md')) === masterPath && fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md'), 'utf8') === doc('第一版'));
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- AC-5 清理 ----------
console.log('== AC-5 清理 ==');
{
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home);
  const ids = [];
  for (let i = 1; i <= 5; i++) {
    const r = history.writeWithHistory({ memoryDir, masterPath, content: doc('v' + i), scan: { agents: [] }, meta: baseMeta({ createdAt: '2026-12-17T0' + i + ':00:00.000Z' }) });
    ids.push(r.id);
  }
  history.pruneVersions(memoryDir, 3);
  const list = history.listVersions(memoryDir);
  ok('AC-5 无置顶时只保留最新 3 个', list.length === 3 && list.map((v) => v.id).join() === [ids[4], ids[3], ids[2]].join(), JSON.stringify(list.map((v) => v.id)));
  ok('AC-5 被清理版本目录已删除', !fs.existsSync(path.join(memoryDir, 'bak', 'AGENTS-' + ids[0] + '.md')) && !fs.existsSync(path.join(memoryDir, 'bak', 'AGENTS-' + ids[1] + '.md')));

  const home2 = mkHome();
  const m2 = mkMaster(home2);
  const ids2 = [];
  for (let i = 1; i <= 5; i++) {
    const r = history.writeWithHistory({ memoryDir: m2.memoryDir, masterPath: m2.masterPath, content: doc('v' + i), scan: { agents: [] }, meta: baseMeta({ pinned: i === 1, createdAt: '2026-12-17T0' + i + ':00:00.000Z' }) });
    ids2.push(r.id);
  }
  history.pruneVersions(m2.memoryDir, 3);
  const list2 = history.listVersions(m2.memoryDir);
  ok('AC-5 置顶版本不被清理', list2.some((v) => v.id === ids2[0]) && list2.length === 4, JSON.stringify(list2.map((v) => [v.id, v.pinned])));
  ok('AC-5 永不删除当前（最新）版本', list2.some((v) => v.id === ids2[4]));
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(home2, { recursive: true, force: true });
}

// ---------- AC-21 单 Agent 原生记忆编辑 ----------
console.log('== AC-21 单 Agent 原生记忆编辑 ==');
{
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home, doc('通用版 U'));
  const ctx = switcher.makeCtx({ home, masterPath, copyMode: false });
  const cfg = Object.assign({}, cfgLib.DEFAULTS, { dirtyAgents: [] });
  switcher.setAll(ctx, 'global');
  const before = fs.readFileSync(masterPath, 'utf8');
  const w = nativeMem.writeNativeMemory('claude', ctx, '# Claude 新记忆\n- 我改了自己的记忆');
  ok('AC-21 写入成功且目标是 .own', w.ok && w.path === path.join(home, '.claude', 'CLAUDE.md.own'), JSON.stringify(w));
  ok('AC-21 .own 内容已更新', fs.readFileSync(path.join(home, '.claude', 'CLAUDE.md.own'), 'utf8') === '# Claude 新记忆\n- 我改了自己的记忆');
  ok('AC-21 通用版 AGENTS.md 逐字节未变', fs.readFileSync(masterPath, 'utf8') === before);
  ok('AC-21 软链仍指向通用版', fs.lstatSync(path.join(home, '.claude', 'CLAUDE.md')).isSymbolicLink() && fs.readlinkSync(path.join(home, '.claude', 'CLAUDE.md')) === masterPath);
  const rd = nativeMem.readNativeMemory('claude', ctx);
  ok('AC-21 读回的是 .own 最新内容', rd.ok && rd.mode === 'global' && rd.content.includes('我改了自己的记忆'));
  cfgLib.markDirtyAgent(cfg, 'claude');
  ok('AC-21 dirtyAgents 含 claude', cfg.dirtyAgents.length === 1 && cfg.dirtyAgents[0].id === 'claude', JSON.stringify(cfg.dirtyAgents));
  history.writeWithHistory({ memoryDir, masterPath, content: doc('通用版 U2'), scan: { agents: [] }, meta: baseMeta() });
  cfgLib.clearDirtyAgents(cfg);
  ok('AC-21 整理成功后 dirtyAgents 清空', cfg.dirtyAgents.length === 0);
  const sc = scanMemories({ home, masterPath });
  ok('AC-21 scanner 仍能从 .own 读到最新编辑', sc.agents.some((a) => a.id === 'claude' && a.files.some((f) => f.content.includes('我改了自己的记忆'))));
  switcher.setAll(ctx, 'native');
  const rn = nativeMem.resolveNativeFile('claude', ctx);
  ok('AC-21 native 模式解析到原生文件', rn && rn.mode === 'native' && rn.path === path.join(home, '.claude', 'CLAUDE.md'), JSON.stringify(rn));
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- AC-18 check:public ----------
console.log('== AC-18 check:public ==');
{
  const script = path.join(__dirname, '..', 'scripts', 'check-public.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-pub-'));
  fs.writeFileSync(path.join(dir, '.gitignore'), 'docs/sdd/\nmemory/\nsources.json\nconfig.json\nnode_modules/\n', 'utf8');
  fs.mkdirSync(path.join(dir, 'docs', 'sdd'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'sdd', 'spec.md'), '# SDD 本地文档', 'utf8');
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'ok.js'), "'use strict';\nmodule.exports = 1;\n", 'utf8');
  let r = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  ok('AC-18 干净仓库退出码 0', r.status === 0, (r.stdout || '') + (r.stderr || ''));
  fs.writeFileSync(path.join(dir, 'src', 'leak.js'), "const key = 'sk-" + 'a1b2c3d4e5f6g7h8i9j0' + "';\n", 'utf8');
  r = spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
  ok('AC-18 含 sk- 样例时非零退出并列出命中项', r.status !== 0 && (r.stdout + r.stderr).includes('src/leak.js'), (r.stdout || '') + (r.stderr || ''));
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------- 脱敏测试夹具 ----------
// 生成带正确校验位的 18 位身份证号
function makeIdCard(prefix17) {
  const w = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(prefix17[i]) * w[i];
  return prefix17 + '10X98765432'[sum % 11];
}
// 生成通过 Luhn 校验的银行卡号（按最终位数确定需要加倍的奇偶位）
function makeLuhn(prefix) {
  const L = prefix.length + 1;
  let sum = 0;
  for (let i = 0; i < prefix.length; i++) {
    let d = Number(prefix[i]);
    if ((L - 1 - i) % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return prefix + String((10 - (sum % 10)) % 10);
}

const ID_RAW = makeIdCard('44512120040915123');
const BANK_RAW = makeLuhn('622202123456789');
const SECRETS = {
  PHONE: '13812345678',
  LANDLINE: '0755-12345678',
  EMAIL: 'zhangsan@example.com',
  IDCARD: ID_RAW,
  BANKCARD: BANK_RAW,
  APIKEY: 'sk-' + 'a1b2c3d4e5f6g7h8i9j0',
  PASSWORD: 'MySecret123',
  NAME: '张三',
  SCHOOL: '韩山师范学院',
  COMPANY: '腾讯科技有限公司'
};
const SENSITIVE_TEXT = [
  '# 用户记忆',
  '- 手机号 ' + SECRETS.PHONE + '，座机 ' + SECRETS.LANDLINE + '，邮箱 ' + SECRETS.EMAIL,
  '- 身份证 ' + SECRETS.IDCARD + '，银行卡 ' + SECRETS.BANKCARD,
  '- API Key: ' + SECRETS.APIKEY,
  // 私钥块样例用拼接生成，避免公开仓库扫描把测试夹具误判为真实私钥
  '- ' + '-----BEGIN RSA ' + 'PRIVATE KEY-----',
  'MIIEowIBAAKCAQEA1234567890abcdef',
  '- ' + '-----END RSA ' + 'PRIVATE KEY-----',
  '- 密码 password=' + SECRETS.PASSWORD,
  '- 我叫' + SECRETS.NAME + '，就读于' + SECRETS.SCHOOL + '，在' + SECRETS.COMPANY + '实习。'
].join('\n');

// ---------- AC-6 整理链路两个出口都脱敏 ----------
console.log('== AC-6 整理链路脱敏 ==');
{
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home);
  const scan = {
    agents: [{ id: 'claude', name: 'Claude Code', color: '#000', files: [{ path: path.join(home, '.claude', 'CLAUDE.md'), label: '用户级 CLAUDE.md', kind: 'global', size: SENSITIVE_TEXT.length, content: SENSITIVE_TEXT }] }],
    totalFiles: 1, totalChars: SENSITIVE_TEXT.length, detected: ['claude']
  };
  const red = redactor.redactScan(scan, { customNames: [], customRegex: [] });
  const safeText = red.scan.agents[0].files[0].content;
  const rawValues = Object.values(SECRETS).concat(['MIIEowIBAAKCAQEA1234567890abcdef']);
  ok('AC-6 脱敏后的扫描内容不含任何敏感原文', rawValues.every((v) => !safeText.includes(v)), safeText);
  const expected = ['<PHONE_1>', '<LANDLINE_1>', '<EMAIL_1>', '<IDCARD_1>', '<BANKCARD_1>', '<APIKEY_1>', '<PRIVATEKEY_1>', '<PASSWORD_1>', '<NAME_1>', '<SCHOOL_1>', '<COMPANY_1>'];
  ok('AC-6 含全部对应占位符', expected.every((p) => safeText.includes(p)), expected.filter((p) => !safeText.includes(p)).join(','));
  const msgs = require('../src/lib/merger').buildMessages(red.scan);
  ok('AC-6 发往模型的 prompt 不含敏感原文', rawValues.every((v) => !msgs.user.includes(v)));
  const composed = require('../src/lib/merger').composeDocument(safeText, { usedAI: true, model: 'm', agentCount: 1, fileCount: 1 });
  const final = redactor.redactText(composed, {});
  ok('AC-6 落盘前兜底脱敏后不含敏感原文', rawValues.every((v) => !final.text.includes(v)) && final.text.includes('<EMAIL_1>'));
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- AC-7 本机路径不脱敏 ----------
console.log('== AC-7 本机路径不脱敏 ==');
{
  const p1 = ['', 'Users', 'looong', 'Documents', 'AgentMemoryHub'].join('/');
  const p2 = ['C:', 'Users', 'looong', 'AppData', 'Roaming'].join('\\');
  const text = '主文件：' + p1 + '/AGENTS.md\nWindows：' + p2 + '\\x.txt\n';
  const r = redactor.redactText(text, {});
  ok('AC-7 本机路径原样保留', r.text === text && r.total === 0, JSON.stringify(r.findings));
  fs.rmSync(fs.mkdtempSync(path.join(os.tmpdir(), 'amh-noop-')), { recursive: true, force: true });
}

// ---------- AC-8 占位符复用 ----------
console.log('== AC-8 占位符复用 ==');
{
  const text = '邮箱 ' + SECRETS.EMAIL + ' 和 ' + SECRETS.EMAIL + ' 还有 ' + 'lisi@example.com';
  const r = redactor.redactText(text, {});
  ok('AC-8 同一邮箱复用 <EMAIL_1>', (r.text.match(/<EMAIL_1>/g) || []).length === 2 && !r.text.includes('zhangsan@example.com'), r.text);
  ok('AC-8 不同邮箱为 <EMAIL_2> 且无 <EMAIL_3>', r.text.includes('<EMAIL_2>') && !r.text.includes('<EMAIL_3>') && !r.text.includes('lisi@example.com') && r.counts.EMAIL === 3, r.text);
}

// ---------- AC-9 脱敏报告不泄露原文 ----------
console.log('== AC-9 脱敏报告 ==');
{
  const r = redactor.redactText(SENSITIVE_TEXT, {});
  const report = JSON.stringify({ findings: r.findings, counts: r.counts });
  const rawValues = Object.values(SECRETS).concat(['MIIEowIBAAKCAQEA1234567890abcdef']);
  ok('AC-9 报告含每类数量', r.counts.PHONE === 1 && r.counts.EMAIL === 1 && r.counts.IDCARD === 1 && r.counts.BANKCARD === 1 && r.counts.APIKEY === 1 && r.counts.PRIVATEKEY === 1 && r.counts.PASSWORD === 1 && r.counts.NAME === 1 && r.counts.SCHOOL === 1 && r.counts.COMPANY === 1, JSON.stringify(r.counts));
  ok('AC-9 报告含打码预览且不含任何原始敏感值', r.findings.every((f) => typeof f.masked === 'string' && f.masked.includes('*')) && rawValues.every((v) => !report.includes(v)), report.slice(0, 400));
  ok('AC-9 findings 含 type/line/masked/placeholder', r.findings.every((f) => typeof f.type === 'string' && typeof f.line === 'number' && typeof f.masked === 'string' && typeof f.placeholder === 'string'));
  // meta.json 落盘后不含任何原始敏感值
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home);
  const summary = redactor.metaSummary(r);
  const w = history.writeWithHistory({
    memoryDir, masterPath, content: doc(r.text), scan: { agents: [] },
    meta: baseMeta({ redactions: summary.redactions, redactionPreview: summary.redactionPreview })
  });
  const metaRaw = fs.readFileSync(path.join(memoryDir, '.history-index.json'), 'utf8');
  ok('AC-9 版本元数据索引含类型统计与打码预览且不含任何原始敏感值',
    summary.redactions.total === r.total && rawValues.every((v) => !metaRaw.includes(v)) && metaRaw.includes('138****5678'),
    metaRaw.slice(0, 300));
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- AC-20 自定义脱敏自动替换 ----------
console.log('== AC-20 自定义脱敏 ==');
{
  const text = '张三负责项目，学号 20241234，再次出现张三。';
  const r = redactor.redactText(text, { customNames: ['张三'], customRegex: ['学号\\s*\\d{6,8}'] });
  ok('AC-20 自定义姓名替换为 <NAME_1> 并复用', (r.text.match(/<NAME_1>/g) || []).length === 2 && !r.text.includes('张三'), r.text);
  ok('AC-20 自定义正则替换为 <CUSTOM_1>', r.text.includes('<CUSTOM_1>') && !r.text.includes('20241234') && r.counts.CUSTOM === 1 && r.counts.NAME === 2, r.text);
}

// ---------- AC-10 明文 Key 迁移 ----------
console.log('== AC-10 明文 Key 迁移 ==');
{
  const secretsLib = require('../src/lib/secrets');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-cfg-'));
  const KEY = 'sk-' + 'migrate1234567890abcd';
  cfgLib.saveConfig(dir, Object.assign({}, cfgLib.DEFAULTS, { apiKey: KEY }));
  const cfg = cfgLib.loadConfig(dir);
  const fake = {
    isAvailable: () => true,
    encrypt: (s) => Buffer.from('FAKE:' + s, 'utf8'),
    decrypt: (b) => { const t = b.toString('utf8'); if (!t.startsWith('FAKE:')) throw new Error('bad'); return t.slice(5); }
  };
  const sec = secretsLib.createSecrets(fake);
  ok('AC-10 假 adapter 可用且 backend 有值', sec.available === true && typeof sec.backend === 'string' && sec.backend.length > 0);
  const r = secretsLib.migratePlaintextKey(cfg, sec);
  ok('AC-10 迁移成功', r.migrated === true && !!cfg.apiKeyEnc && !('apiKey' in cfg), JSON.stringify(r));
  cfgLib.saveConfig(dir, cfg);
  const raw = fs.readFileSync(cfgLib.configPath(dir), 'utf8');
  ok('AC-10 config.json 不再含明文 apiKey、出现 apiKeyEnc', !raw.includes(KEY) && !/"apiKey"\s*:/.test(raw) && raw.includes('"apiKeyEnc"') && raw.includes('enc:v1:'), raw.slice(0, 200));
  ok('AC-10 内存中可解出原 Key', sec.unseal(JSON.parse(raw).apiKeyEnc) === KEY);

  // 安全存储不可用：拒绝 seal、保留原字段并返回错误，不丢 Key（EX-8 / FR-14）
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-cfg2-'));
  cfgLib.saveConfig(dir2, Object.assign({}, cfgLib.DEFAULTS, { apiKey: KEY }));
  const cfg2 = cfgLib.loadConfig(dir2);
  const secNo = secretsLib.createSecrets({ isAvailable: () => false, encrypt: () => { throw new Error('x'); }, decrypt: () => { throw new Error('x'); } });
  ok('AC-10 安全存储不可用时 available=false', secNo.available === false);
  let sealThrew = false;
  try { secNo.seal(KEY); } catch (e) { sealThrew = true; }
  const r2 = secretsLib.migratePlaintextKey(cfg2, secNo);
  ok('AC-10 不可用时拒绝 seal 且保留原字段并返回错误', sealThrew && r2.migrated === false && !!r2.error && cfg2.apiKey === KEY && !cfg2.apiKeyEnc, JSON.stringify(r2));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
}

// ---------- AC-11 渲染进程返回值不泄露 Key ----------
console.log('== AC-11 Key 不外泄 ==');
{
  const secretsLib = require('../src/lib/secrets');
  const KEY = 'sk-' + 'public1234567890wxyz';
  const cfg = Object.assign({}, cfgLib.DEFAULTS, { apiKeyEnc: 'enc:v1:AAAA' });
  const pub = secretsLib.publicConfig(cfg, KEY);
  const pubJson = JSON.stringify(pub);
  ok('AC-11 publicConfig 不含明文 Key 与密文', !pubJson.includes(KEY) && !pubJson.includes('apiKeyEnc') && !('apiKey' in pub), pubJson.slice(0, 200));
  ok('AC-11 publicConfig 返回 hasApiKey 与末 4 位打码', pub.hasApiKey === true && pub.apiKeyMasked === '****wxyz' && pub.apiKeyMasked !== KEY);
  const none = secretsLib.publicConfig(cfg, '');
  ok('AC-11 无 Key 时 hasApiKey=false', none.hasApiKey === false && none.apiKeyMasked === '');
  ok('AC-11 maskKey 短 Key 不泄露', secretsLib.maskKey('abc') === '****' && secretsLib.maskKey('') === '');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-cfg3-'));
  const fake = { isAvailable: () => true, encrypt: (s) => Buffer.from('FAKE:' + s), decrypt: (b) => b.toString().slice(5) };
  const sec = secretsLib.createSecrets(fake);
  const cfg3 = cfgLib.loadConfig(dir);
  cfg3.apiKeyEnc = sec.seal(KEY);
  cfgLib.saveConfig(dir, cfg3);
  const raw = fs.readFileSync(cfgLib.configPath(dir), 'utf8');
  ok('AC-11 落盘 config 不含明文 Key', !raw.includes(KEY) && raw.includes('enc:v1:'));
  ok('AC-11 解出后返回给渲染层仍为打码', secretsLib.publicConfig(cfg3, sec.unseal(cfg3.apiKeyEnc)).apiKeyMasked === '****wxyz');
  fs.rmSync(dir, { recursive: true, force: true });
  const root = path.join(__dirname, '..');
  const mainSrc = readSrc(root, 'main.js');
  const appSrc = readSrc(root, 'renderer/app.js');
  const htmlSrc = readSrc(root, 'renderer/index.html');
  ok('AC-11 解密失败时不再静默当作未配置：记录 keyDecryptError 并返回明确提示',
    /let keyDecryptError = null/.test(mainSrc) && /keyDecryptError = \(e && e\.message\)/.test(mainSrc)
    && /keyDecryptError: keyDecryptError \|\| null/.test(mainSrc) && /function keyDecryptHint\(/.test(mainSrc)
    && /withKeyHint\(r\)/.test(mainSrc) && /keyDecryptError \? keyDecryptHint\(\)/.test(mainSrc)
    && /id="setKeyHint"/.test(htmlSrc) && /S\.keyDecryptError = c\.keyDecryptError \|\| null/.test(appSrc)
    && /无法解密已保存的 API Key/.test(appSrc));
}

// ---------- AC-62 本机密钥文件加密（不依赖系统钥匙串，FR-13 修订） ----------
console.log('== AC-62 本机密钥文件加密：重建后仍可解密、不依赖钥匙串 ==');
{
  const secretsLib = require('../src/lib/secrets');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-keyfile-'));
  const keyFile = secretsLib.localKeyPath(dir);
  const s1 = secretsLib.createLocalSecrets({ keyFilePath: keyFile });
  ok('AC-62 本地密钥文件自动创建且仅当前用户可读（0600）',
    s1.available === true && fs.existsSync(keyFile) && (fs.statSync(keyFile).mode & 0o777) === 0o600,
    JSON.stringify({ mode: (fs.statSync(keyFile).mode & 0o777).toString(8) }));
  const KEY = 'sk-' + 'local1234567890abcd';
  const enc1 = s1.seal(KEY);
  const enc2 = s1.seal(KEY);
  ok('AC-62 seal 输出 enc:v2: 密文，随机 IV 使同一明文两次密文不同且不含明文',
    enc1.startsWith('enc:v2:') && enc1 !== enc2 && !enc1.includes(KEY) && !enc2.includes(KEY));
  const s2 = secretsLib.createLocalSecrets({ keyFilePath: keyFile });
  ok('AC-62 重建后（新实例读取同一密钥文件）仍可解密出原 Key', s2.unseal(enc1) === KEY && s2.unseal(enc2) === KEY);
  ok('AC-62 密文被篡改时解密失败', (() => { try { s2.unseal(enc1.slice(0, -4) + 'AAAA'); return false; } catch (e) { return true; } })());
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-keyfile2-'));
  const s3 = secretsLib.createLocalSecrets({ keyFilePath: secretsLib.localKeyPath(dir2) });
  ok('AC-62 不同密钥文件无法解密（AES-GCM 认证失败）', (() => { try { s3.unseal(enc1); return false; } catch (e) { return true; } })());
  fs.rmSync(keyFile, { force: true });
  const s4 = secretsLib.createLocalSecrets({ keyFilePath: keyFile });
  ok('AC-62 密钥文件丢失后 unseal 抛错（不会静默返回空）', s4.available === true && (() => { try { s4.unseal(enc1); return false; } catch (e) { return true; } })());
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
  const root = path.join(__dirname, '..');
  const mainSrc = readSrc(root, 'main.js');
  const htmlSrc = readSrc(root, 'renderer/index.html');
  ok('AC-62 main.js 新保存使用 createLocalSecrets（enc:v2:）且完全不再调用 safeStorage / 钥匙串；旧 enc:v1: 只提示重新输入一次；界面不再宣称依赖钥匙串',
    /secretsLib\.createLocalSecrets\(\{ keyFilePath: secretsLib\.localKeyPath/.test(mainSrc)
    && /secretsLib\.PREFIX_V2/.test(mainSrc) && /secretsLib\.PREFIX\)/.test(mainSrc)
    && /旧版钥匙串加密的 API Key 已停用/.test(mainSrc)
    && !/safeStorage/.test(mainSrc) && !/migrateLegacyEnc/.test(mainSrc)
    && /不依赖系统钥匙串/.test(htmlSrc) && !/Keychain \/ DPAPI/.test(htmlSrc));
}

// ---------- AC-17 国产模型预设 ----------
console.log('== AC-17 国产模型预设 ==');
{
  const { PROVIDERS, migrateModel } = require('../src/lib/merger');
  const ids = ['qwen', 'moonshot', 'zhipu', 'doubao', 'minimax', 'siliconflow'];
  for (const id of ids) {
    const p = PROVIDERS[id];
    ok('AC-17 ' + id + ' 预设完整', !!p && p.id === id && /^https:\/\//.test(p.baseUrl) && /^https:\/\//.test(p.keyUrl) && Array.isArray(p.models) && p.models.length >= 1, JSON.stringify(p && { baseUrl: p.baseUrl, keyUrl: p.keyUrl }));
    ok('AC-17 ' + id + ' 默认模型在列表中', !!p && p.models.some((m) => m.id === p.model));
  }
  ok('AC-17 默认仍为 deepseek', cfgLib.DEFAULTS.provider === 'deepseek' && PROVIDERS.deepseek.model === 'deepseek-flash');
  const legacy = [
    ['qwen', 'qwen-turbo', 'qwen-flash'],
    ['qwen', 'qwen3.5-plus', 'qwen3.8-flash'],
    ['moonshot', 'moonshot-v1-8k', 'kimi-k3.1-pro'],
    ['moonshot', 'kimi-k2-0905-preview', 'kimi-k3.1-pro'],
    ['zhipu', 'glm-4-flash', 'glm-5.3-flash'],
    ['zhipu', 'glm-4-plus', 'glm-5.4'],
    ['doubao', 'doubao-1-5-pro-32k-250115', 'doubao-seed-2-1-turbo-260628'],
    ['minimax', 'abab6.5s-chat', 'MiniMax-M3'],
    ['minimax', 'MiniMax-M2.5', 'MiniMax-M3'],
    ['siliconflow', 'deepseek-ai/DeepSeek-V4-Pro', 'deepseek-ai/DeepSeek-V4-Pro-0813']
  ];
  ok('AC-17 migrateModel 迁移旧模型名到可用模型', legacy.every(([pv, oldM, expect]) => {
    const got = migrateModel(pv, oldM);
    return got === expect && PROVIDERS[pv].models.some((m) => m.id === got);
  }), JSON.stringify(legacy.map(([pv, oldM]) => migrateModel(pv, oldM))));
  ok('AC-17 migrateModel 空模型名回落到默认模型', ids.every((id) => migrateModel(id, '') === PROVIDERS[id].model));
}

// ---------- AC-23 Agent 目录自检 ----------
console.log('== AC-23 Agent 目录自检 ==');
{
  const { AGENTS } = require('../src/lib/agents');
  const ids = AGENTS.map((a) => a.id);
  ok('AC-23 共 27 个 Agent（14 原有 + 13 全球主流）', AGENTS.length === 27, ids.join(','));
  const globalMust = ['cursor', 'windsurf', 'cline', 'roo', 'kilocode', 'continue', 'amp', 'kiro', 'warp', 'droid', 'augment', 'junie', 'zed'];
  ok('AC-23 含全球主流新增 Agent', globalMust.every((id) => ids.includes(id)), globalMust.filter((id) => !ids.includes(id)).join(','));
  ok('AC-23 Agent id 唯一', new Set(ids).size === ids.length);
  const must = ['zcode', 'trae', 'qoder', 'codebuddy', 'workbuddy-ai', 'workbuddy', 'iflow', 'qwen'];
  ok('AC-23 含全部国内主流 Agent', must.every((id) => ids.includes(id)), must.filter((id) => !ids.includes(id)).join(','));
  ok('AC-23 不含 DeepSeek Harness 条目', !AGENTS.some((a) => /deepseek\s*harness|dsh/i.test(a.id + ' ' + a.name)), ids.join(','));
  ok('AC-23 每个 Agent 都有全局记忆入口与切换定义', AGENTS.every((a) => a.read.some((f) => f.kind === 'global') && a.sw && (a.sw.target || a.sw.aux)));
  const trae = AGENTS.find((a) => a.id === 'trae');
  ok('AC-23 Trae 全局记忆含 ~/.trae-cn/memory/user_profile.md', trae.read.some((f) => f.spec === '~/.trae-cn/memory/user_profile.md'));
  const qoder = AGENTS.find((a) => a.id === 'qoder');
  ok('AC-23 Qoder 全局记忆为 ~/.qoder-cn/AGENTS.md', qoder.read.some((f) => f.spec === '~/.qoder-cn/AGENTS.md') && qoder.sw.target === '~/.qoder-cn/AGENTS.md');
  const zcode = AGENTS.find((a) => a.id === 'zcode');
  ok('AC-23 Zcode 全局记忆为 ~/.zcode/AGENTS.md', zcode.read.some((f) => f.spec === '~/.zcode/AGENTS.md'));
}

// ---------- 假时钟 / 假定时器（AC-12 ~ AC-14、AC-15、AC-22） ----------
function makeClock(startMs) {
  let t = startMs;
  let seq = 1;
  const timers = new Map();
  const now = () => t;
  const setTimer = (fn, ms) => {
    const id = seq++;
    timers.set(id, { id, fn, due: t + Math.max(0, ms || 0) });
    return id;
  };
  const clearTimer = (id) => { timers.delete(id); };
  const advance = (ms) => {
    const target = t + ms;
    let guard = 0;
    for (;;) {
      let next = null;
      for (const tm of timers.values()) {
        if (tm.due <= target && (!next || tm.due < next.due || (tm.due === next.due && tm.id < next.id))) next = tm;
      }
      if (!next) break;
      if (++guard > 2000) throw new Error('timer loop');
      t = next.due;
      timers.delete(next.id);
      next.fn();
    }
    t = target;
  };
  return { now, setTimer, clearTimer, advance, timers };
}

// ---------- AC-12 定时必须先选时间 ----------
console.log('== AC-12 定时必须先选时间 ==');
{
  const scheduler = require('../src/lib/scheduler');
  ok('AC-12 默认 schedule 未启用且 time 为空、freq=daily',
    cfgLib.DEFAULTS.schedule && cfgLib.DEFAULTS.schedule.enabled === false && cfgLib.DEFAULTS.schedule.time === null && cfgLib.DEFAULTS.schedule.freq === 'daily',
    JSON.stringify(cfgLib.DEFAULTS.schedule));
  const cfg = Object.assign({}, cfgLib.DEFAULTS, { schedule: { enabled: false, time: null, freq: 'daily' }, plan: 'free' });
  let r = scheduler.applySchedulePatch(cfg, { schedule: { enabled: true, time: null, freq: 'daily' } }, {});
  ok('AC-12 未选时间启用被拒绝并提示「请先选择时间」', r.ok === false && r.error.includes('请先选择时间') && cfg.schedule.enabled === false, JSON.stringify(r));
  r = scheduler.applySchedulePatch(cfg, { schedule: { enabled: true, time: '25:99', freq: 'daily' } }, {});
  ok('AC-12 非法时间被拒绝', r.ok === false && /时间/.test(r.error) && cfg.schedule.enabled === false, JSON.stringify(r));
  r = scheduler.applySchedulePatch(cfg, { schedule: { enabled: true, time: '05:00', freq: 'weekly' } }, {});
  ok('AC-12 选择时间后可保存并启用（支持每天/每周）', r.ok === true && cfg.schedule.enabled === true && cfg.schedule.time === '05:00' && cfg.schedule.freq === 'weekly', JSON.stringify(cfg.schedule));
  r = scheduler.applySchedulePatch(cfg, { schedule: { enabled: true, time: '05:00', freq: 'monthly' } }, {});
  ok('AC-12 非法频率被拒绝', r.ok === false && /频率/.test(r.error), JSON.stringify(r));

  const d = (y, mo, day, h, mi) => new Date(y, mo - 1, day, h, mi, 0, 0);
  ok('AC-12 nextRunAt 当天未到点返回当天', scheduler.nextRunAt(d(2026, 12, 17, 4, 0), { time: '05:00', freq: 'daily' }).getTime() === d(2026, 12, 17, 5, 0).getTime());
  ok('AC-12 nextRunAt 当天已过点顺延次日', scheduler.nextRunAt(d(2026, 12, 17, 6, 0), { time: '05:00', freq: 'daily' }).getTime() === d(2026, 12, 18, 5, 0).getTime());
  ok('AC-12 nextRunAt 每周：当天未到点返回当天、已过点顺延 7 天',
    scheduler.nextRunAt(d(2026, 12, 17, 4, 0), { time: '05:00', freq: 'weekly' }).getTime() === d(2026, 12, 17, 5, 0).getTime()
    && scheduler.nextRunAt(d(2026, 12, 17, 6, 0), { time: '05:00', freq: 'weekly' }).getTime() === d(2026, 12, 24, 5, 0).getTime());
  ok('AC-12 nextRunAt 无时间返回 null', scheduler.nextRunAt(d(2026, 12, 17, 4, 0), { time: null, freq: 'daily' }) === null);
}

// ---------- AC-13 定时到点自动整理 ----------
console.log('== AC-13 定时到点自动整理 ==');
{
  const scheduler = require('../src/lib/scheduler');
  const clock = makeClock(new Date(2026, 11, 17, 4, 59, 0).getTime());
  const s = scheduler.createScheduler({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, pollMs: 60000, debounceMs: 60000 });
  const home = mkHome();
  const { memoryDir, masterPath } = mkMaster(home);
  const fired = [];
  const notes = [];
  s.onDue(() => {
    fired.push(clock.now());
    history.writeWithHistory({ memoryDir, masterPath, content: doc('定时版'), scan: { agents: [] }, meta: baseMeta({ trigger: 'schedule', usedAI: false, model: 'local-merge' }) });
    notes.push('定时整理完成');
  });
  s.start({ schedule: { enabled: true, time: '05:00', freq: 'daily' }, watch: false });
  ok('AC-13 启动后 nextRunAt 指向当天 05:00', s.state().nextRunAt === new Date(2026, 11, 17, 5, 0, 0).getTime(), JSON.stringify(s.state()));
  clock.advance(59 * 1000);
  ok('AC-13 到点前不触发', fired.length === 0);
  clock.advance(61 * 1000);
  ok('AC-13 到 05:00 触发一次', fired.length === 1 && fired[0] === new Date(2026, 11, 17, 5, 0, 0).getTime(), JSON.stringify(fired));
  const v = history.listVersions(memoryDir)[0];
  ok('AC-13 产生 trigger=schedule 的新版本并发出通知', !!v && v.trigger === 'schedule' && notes.length === 1, JSON.stringify(v));
  ok('AC-13 下次运行顺延到次日 05:00', s.state().nextRunAt === new Date(2026, 11, 18, 5, 0, 0).getTime(), JSON.stringify(s.state()));
  s.stop();
  clock.advance(24 * 3600 * 1000);
  ok('AC-13 stop 后不再触发', fired.length === 1);
  fs.rmSync(home, { recursive: true, force: true });
}

// ---------- AC-14 自动整理免费可用 + 去抖触发（FR-63 / AC-14 改写） ----------
console.log('== AC-14 自动整理免费可用 + 去抖触发 ==');
{
  const scheduler = require('../src/lib/scheduler');
  const nowMs = new Date(2026, 11, 17, 12, 0, 0).getTime();
  const cfgFree = Object.assign({}, cfgLib.DEFAULTS, { autoConsolidate: { enabled: false } });
  let r = scheduler.applySchedulePatch(cfgFree, { autoConsolidate: { enabled: true } }, { now: nowMs });
  ok('AC-14 无需激活即可启用自动整理（完全免费）', r.ok === true && cfgFree.autoConsolidate.enabled === true, JSON.stringify(r));
  r = scheduler.applySchedulePatch(cfgFree, { autoConsolidate: { enabled: false } }, { now: nowMs });
  ok('AC-14 可随时关闭自动整理', r.ok === true && cfgFree.autoConsolidate.enabled === false, JSON.stringify(r));

  const clock = makeClock(nowMs);
  const s = scheduler.createScheduler({ now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer, pollMs: 60000, debounceMs: 60000 });
  const watches = [];
  s.onWatch(() => watches.push(clock.now()));
  s.start({ schedule: { enabled: false, time: null, freq: 'daily' }, watch: true });
  s.notifyChange('fp-A');
  ok('AC-14 首次指纹只记录基线不触发', watches.length === 0);
  clock.advance(60000);
  s.notifyChange('fp-B');
  clock.advance(30000);
  ok('AC-14 去抖期内未触发', watches.length === 0);
  s.notifyChange('fp-C');
  clock.advance(30000);
  ok('AC-14 再次变化重置去抖计时', watches.length === 0);
  clock.advance(31000);
  ok('AC-14 去抖结束后触发一次', watches.length === 1, JSON.stringify(watches));
  clock.advance(120000);
  s.notifyChange('fp-C');
  ok('AC-14 指纹未再变化不重复触发', watches.length === 1);
  s.stop();

  const f1 = scheduler.fingerprint([{ path: '/a', size: 1, mtimeMs: 10 }, { path: '/b', size: 2, mtimeMs: 20 }]);
  const f2 = scheduler.fingerprint([{ path: '/b', size: 2, mtimeMs: 20 }, { path: '/a', size: 1, mtimeMs: 10 }]);
  const f3 = scheduler.fingerprint([{ path: '/a', size: 1, mtimeMs: 11 }, { path: '/b', size: 2, mtimeMs: 20 }]);
  ok('AC-14 fingerprint 与顺序无关且变化可感知', f1 === f2 && f1 !== f3);
}

// ---------- AC-15 互斥锁与失败不写盘（异步） ----------
// ---------- AC-16 激活码校验 ----------
// ---------- AC-22 退出提醒 ----------
(async () => {
  console.log('== AC-15 互斥锁与失败不写盘 ==');
  {
    const consolidateLib = require('../src/lib/consolidate');
    const merger = require('../src/lib/merger');
    const home = mkHome();
    const { memoryDir, masterPath } = mkMaster(home, doc('旧版 U'));
    history.writeWithHistory({ memoryDir, masterPath, content: doc('旧版 U'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first' }) });
    const cfg = Object.assign({}, cfgLib.DEFAULTS, { memoryDir, apiKey: 'k' });
    const scanFn = () => ({
      agents: [{ id: 'claude', name: 'Claude Code', color: '#000', files: [{ path: path.join(home, '.claude', 'CLAUDE.md'), label: '用户级 CLAUDE.md', kind: 'global', size: 10, content: '# 记忆\n- 喜欢先结论后原因\n' }] }],
      totalFiles: 1, totalChars: 10, detected: ['claude']
    });
    let release; let calls = 0;
    const runner = consolidateLib.createConsolidator({
      scanMemories: scanFn, home, cfgLib, history, redactor, merger,
      getApiKey: () => 'k',
      callAI: async () => { calls++; await new Promise((r) => { release = r; }); return { body: '## 偏好\n- 喜欢先结论后原因', usage: null, model: 'mock-model' }; }
    });
    const p1 = runner.run({ cfg, trigger: 'schedule', allowFallback: false });
    const r2 = await runner.run({ cfg, trigger: 'manual', allowFallback: false });
    ok('AC-15 整理进行中再次触发被跳过并提示「已有整理在进行中」', r2.ok === false && r2.skipped === true && r2.error.includes('已有整理在进行中'), JSON.stringify(r2));
    release();
    const r1 = await p1;
    ok('AC-15 第一个整理正常完成并产生 trigger=schedule 版本', r1.ok === true && r1.version && r1.version.trigger === 'schedule' && calls === 1, JSON.stringify(r1.ok ? r1.version : r1));
    ok('AC-15 锁释放后可再次整理', runner.isBusy() === false);
    const countBefore = history.listVersions(memoryDir).length;
    const masterBefore = fs.readFileSync(masterPath, 'utf8');
    const failRunner = consolidateLib.createConsolidator({
      scanMemories: scanFn, home, cfgLib, history, redactor, merger,
      getApiKey: () => 'k',
      callAI: async () => { throw new Error('网络请求失败：mock'); }
    });
    const rf = await failRunner.run({ cfg, trigger: 'schedule', allowFallback: false });
    ok('AC-15 AI 失败返回错误且不写主文件、不产生新版本',
      rf.ok === false && /网络请求失败/.test(rf.error) && history.listVersions(memoryDir).length === countBefore && fs.readFileSync(masterPath, 'utf8') === masterBefore,
      JSON.stringify(rf));
    // 脱敏仍生效（模型只看到占位符）
    let seenPrompt = '';
    const spyRunner = consolidateLib.createConsolidator({
      scanMemories: () => ({ agents: [{ id: 'claude', name: 'Claude Code', color: '#000', files: [{ path: path.join(home, '.claude', 'CLAUDE.md'), label: '用户级 CLAUDE.md', kind: 'global', size: 10, content: '邮箱 ' + SECRETS.EMAIL + ' 电话 ' + SECRETS.PHONE + '\n' }] }], totalFiles: 1, totalChars: 20, detected: ['claude'] }),
      home, cfgLib, history, redactor, merger,
      getApiKey: () => 'k',
      callAI: async ({ scan }) => { seenPrompt = merger.buildMessages(scan).user; return { body: '## 联系\n- 邮箱 <EMAIL_1>', usage: null, model: 'mock-model' }; }
    });
    const rs = await spyRunner.run({ cfg, trigger: 'watch', allowFallback: false });
    ok('AC-15 整理链路仍先脱敏再发模型并写入占位符', rs.ok === true && !seenPrompt.includes(SECRETS.EMAIL) && !seenPrompt.includes(SECRETS.PHONE) && seenPrompt.includes('<EMAIL_1>') && rs.version.trigger === 'watch' && rs.version.redactions.total >= 2, JSON.stringify(rs.version));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-55 完全免费：移除付费与许可门控（FR-63） ==');
  {
    const root = path.join(__dirname, '..');
    const read = (rel) => readSrc(root, rel);
    const mainSrc = read('main.js'), preloadSrc = read('preload.js'), appSrc = read('renderer/app.js');
    const htmlSrc = read('renderer/index.html');
    const schedSrc = read('lib/scheduler.js'), readmeSrc = read('README.md');
    ok('AC-55 许可库与签发脚本已删除', !fs.existsSync(path.join(root, 'src', 'lib', 'license.js')) && !fs.existsSync(path.join(root, 'scripts', 'issue-license.js')));
    ok('AC-55 DEFAULTS 不含 plan / license', !('plan' in cfgLib.DEFAULTS) && !('license' in cfgLib.DEFAULTS));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-free-'));
    fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ provider: 'deepseek', plan: 'pro', license: { key: 'x', expiresAt: '2099-01-01' }, schedule: { enabled: false, time: null, freq: 'daily' } }), 'utf8');
    const loaded = cfgLib.loadConfig(tmp);
    ok('AC-55 loadConfig 清除旧配置里的 plan / license 字段', !('plan' in loaded) && !('license' in loaded));
    fs.rmSync(tmp, { recursive: true, force: true });
    ok('AC-55 scheduler 不再引用 license 且无 PRO_REQUIRED', !/require\('\.\/license'\)/.test(schedSrc) && !/PRO_REQUIRED/.test(schedSrc) && !/resolvePlan/.test(schedSrc));
    ok('AC-55 main/preload 不再有 license:activate / plan:get / licenseActivate / planGet', !/license:activate|plan:get|licenseActivate|planGet|resolvePlan/.test(mainSrc) && !/licenseActivate|planGet/.test(preloadSrc));
    ok('AC-55 main 不再按 plan 门控自动整理', !/plan === 'pro'|plan !== 'pro'|planInfo/.test(mainSrc) && /const watch = !!\(cfg\.autoConsolidate && cfg\.autoConsolidate\.enabled\)/.test(mainSrc));
    ok('AC-55 界面无付费 / 激活 / 方案弹窗元素与逻辑', !/planBadge|modalPlans|planLicenseKey|setLicenseKey|btnActivateLicense|licenseStatus|btnPlanActivate|plan-card/.test(htmlSrc) && !/planBadge|modalPlans|planLicenseKey|setLicenseKey|btnActivateLicense|updatePlanUi|refreshPlan|licenseActivate|planGet|openPlans|renderPlans|activateLicenseKey|PRO_REQUIRED|为 Pro 功能|Pro 已激活|当前版本：Free/.test(appSrc));
    ok('AC-55 设置弹窗保留定时整理 / 自动整理且自动整理复选框可用', /<label>定时整理<\/label>/.test(htmlSrc) && /<label>自动整理<\/label>/.test(htmlSrc) && /<input type="checkbox" id="setAutoEnabled">/.test(htmlSrc) && !/<input[^>]*id="setAutoEnabled"[^>]*disabled/.test(htmlSrc));
    ok('AC-55 README 标明完全免费且无 Pro 对比表 / 激活码说明', /完全免费/.test(readmeSrc) && !/免费版与 Pro 版/.test(readmeSrc) && !/激活码/.test(readmeSrc) && !/Pro 版/.test(readmeSrc));
  }

  console.log('== AC-22 退出提醒 ==');
  {
    const exitGuard = require('../src/lib/exit-guard');
    const agents = [{ id: 'claude', name: 'Claude Code' }, { id: 'qoder', name: 'Qoder' }];
    const quiet = exitGuard.buildExitPrompt(Object.assign({}, cfgLib.DEFAULTS), agents);
    ok('AC-22 无待整理且无定时/自动整理时不弹框', quiet.needed === false);
    const withDirty = Object.assign({}, cfgLib.DEFAULTS, { dirtyAgents: [{ id: 'claude', updatedAt: '2026-12-17T01:00:00Z' }] });
    const p1 = exitGuard.buildExitPrompt(withDirty, agents);
    ok('AC-22 有待整理变更时弹框并列出 Agent 名称与未合并提示',
      p1.needed === true && p1.message.includes('Claude Code') && p1.message.includes('尚未合并进通用版') && p1.actions.join(',') === 'cancel,consolidate-then-quit,quit' && p1.buttons.length === 3,
      JSON.stringify(p1));
    const withSched = Object.assign({}, cfgLib.DEFAULTS, { schedule: { enabled: true, time: '05:00', freq: 'daily' } });
    const p2 = exitGuard.buildExitPrompt(withSched, agents);
    ok('AC-22 仅启用定时整理也弹框并提示退出后定时整理将停止', p2.needed === true && /定时整理/.test(p2.detail) && /停止/.test(p2.detail), JSON.stringify(p2));
    const withAuto = Object.assign({}, cfgLib.DEFAULTS, { autoConsolidate: { enabled: true } });
    const p3 = exitGuard.buildExitPrompt(withAuto, agents);
    ok('AC-22 仅启用自动整理也弹框', p3.needed === true && /自动整理/.test(p3.detail));
    const r0 = exitGuard.resolveExitChoice(p1, 0), r1 = exitGuard.resolveExitChoice(p1, 1), r2 = exitGuard.resolveExitChoice(p1, 2);
    ok('AC-22 取消不退出 / 立即整理并退出 / 直接退出', r0.action === 'cancel' && r1.action === 'consolidate-then-quit' && r2.action === 'quit', JSON.stringify([r0, r1, r2]));
    ok('AC-22 立即整理失败时保留待整理标记并提示 EX-14 文案',
      exitGuard.EXIT_CONSOLIDATE_FAIL_NOTE.includes('整理失败') && exitGuard.EXIT_CONSOLIDATE_FAIL_NOTE.includes('已保留待整理标记')
      && exitGuard.afterConsolidateFail(withDirty).dirtyAgents.length === 1);
  }

  console.log('== AC-3 行级 diff ==');
  {
    const { diffLines } = require('../src/lib/diff');
    const oldText = ['# 标题', '- 喜欢先结论后原因', '- 常用 Vue 3', '- 旧条目 X'].join('\n') + '\n';
    const newText = ['# 标题', '- 喜欢先结论后原因', '- 常用 Vue 3 与 Python', '- 新条目 Y', '- 新条目 Z'].join('\n') + '\n';
    const rows = diffLines(oldText, newText);
    const types = rows.map((r) => r.type).join(',');
    ok('AC-3 返回 equal / mod / add 行级序列', types === 'equal,equal,mod,mod,add', types);
    ok('AC-3 每行含 type/oldNo/newNo/oldText/newText 字段', rows.every((r) => ['equal', 'add', 'del', 'mod'].includes(r.type) && 'oldNo' in r && 'newNo' in r && 'oldText' in r && 'newText' in r));
    ok('AC-3 两屏行号对齐（空位为 null）',
      rows[2].type === 'mod' && rows[2].oldNo === 3 && rows[2].newNo === 3
      && rows[3].type === 'mod' && rows[3].oldNo === 4 && rows[3].newNo === 4
      && rows[4].type === 'add' && rows[4].oldNo === null && rows[4].newNo === 5 && rows[4].oldText === null,
      JSON.stringify(rows));
    // 左屏行号连续（跳过 null）、右屏行号连续（跳过 null）
    const oldNos = rows.map((r) => r.oldNo).filter((n) => n !== null);
    const newNos = rows.map((r) => r.newNo).filter((n) => n !== null);
    ok('AC-3 左右两屏行号各自连续递增', oldNos.join(',') === '1,2,3,4' && newNos.join(',') === '1,2,3,4,5', oldNos.join(',') + ' | ' + newNos.join(','));
    ok('AC-3 两屏文本可还原原文', oldNos.length === 4 && rows.filter((r) => r.oldText !== null).map((r) => r.oldText).join('\n') === ['# 标题', '- 喜欢先结论后原因', '- 常用 Vue 3', '- 旧条目 X'].join('\n'));
    const del = diffLines('A\nB\nC', 'A\nC');
    ok('AC-3 删除行 newNo 为 null、oldText 保留', del.length === 3 && del[1].type === 'del' && del[1].oldNo === 2 && del[1].newNo === null && del[1].oldText === 'B' && del[1].newText === null, JSON.stringify(del));
    const same = diffLines('X\nY', 'X\nY');
    ok('AC-3 完全相同全部为 equal', same.every((r) => r.type === 'equal' && r.oldText === r.newText) && same.length === 2);
    const fromEmpty = diffLines('', 'A\nB');
    ok('AC-3 旧文为空时全部为 add', fromEmpty.length === 2 && fromEmpty.every((r) => r.type === 'add' && r.oldNo === null));
    const toEmpty = diffLines('A\nB', '');
    ok('AC-3 新文为空时全部为 del', toEmpty.length === 2 && toEmpty.every((r) => r.type === 'del' && r.newNo === null));
  }

  console.log('== AC-24 仅允许 API Key 整理（无本地拼接 / 无静默回退） ==');
  {
    const consolidateLib = require('../src/lib/consolidate');
    const merger = require('../src/lib/merger');
    const home = mkHome();
    const { memoryDir, masterPath } = mkMaster(home, doc('旧版 U'));
    history.writeWithHistory({ memoryDir, masterPath, content: doc('旧版 U'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first' }) });
    const cfg = Object.assign({}, cfgLib.DEFAULTS, { memoryDir, apiKey: 'k' });
    const scanFn = () => ({
      agents: [{ id: 'claude', name: 'Claude Code', color: '#000', files: [{ path: path.join(home, '.claude', 'CLAUDE.md'), label: '用户级 CLAUDE.md', kind: 'global', size: 10, content: '# 记忆\n- 喜欢先结论后原因\n' }] }],
      totalFiles: 1, totalChars: 10, detected: ['claude']
    });
    const before = { versions: history.listVersions(memoryDir).length, master: fs.readFileSync(masterPath, 'utf8') };
    const unchanged = () => history.listVersions(memoryDir).length === before.versions && fs.readFileSync(masterPath, 'utf8') === before.master;

    let aiCalls = 0;
    const failRunner = consolidateLib.createConsolidator({
      scanMemories: scanFn, home, cfgLib, history, redactor, merger,
      getApiKey: () => 'k',
      callAI: async () => { aiCalls++; throw new Error('网络请求失败：mock'); }
    });
    const rLocal = await failRunner.run({ cfg, trigger: 'manual', localOnly: true });
    ok('AC-24 传入 localOnly:true 被拒绝且不调用模型、不写盘',
      rLocal.ok === false && !rLocal.usedAI && !('content' in rLocal) && aiCalls === 0 && unchanged(), JSON.stringify(rLocal));
    const rFb = await failRunner.run({ cfg, trigger: 'manual', allowFallback: true });
    ok('AC-24 AI 失败即使 allowFallback:true 也不回退本地拼接、不写盘',
      rFb.ok === false && rFb.aiFailed === true && /网络请求失败/.test(rFb.error) && !('content' in rFb) && unchanged(), JSON.stringify(rFb));

    let keyCalls = 0;
    const noKeyRunner = consolidateLib.createConsolidator({
      scanMemories: scanFn, home, cfgLib, history, redactor, merger,
      getApiKey: () => '',
      callAI: async () => { keyCalls++; return { body: 'x', model: 'm', usage: null }; }
    });
    const rNoKey = await noKeyRunner.run({ cfg, trigger: 'manual' });
    ok('AC-24 未配置 API Key 直接报错且不调用模型、不写盘',
      rNoKey.ok === false && rNoKey.aiFailed === true && /API Key/.test(rNoKey.error) && keyCalls === 0 && unchanged(), JSON.stringify(rNoKey));

    const root = path.join(__dirname, '..');
    const read = (p) => readSrc(root, p);
    const mainSrc = read('main.js');
    const appSrc = read('renderer/app.js');
    const htmlSrc = read('renderer/index.html');
    const consSrc = read('lib/consolidate.js');
    ok('AC-24 main.js 不再引用 localMerge / localOnly / allowFallback',
      !/localMerge/.test(mainSrc) && !/localOnly/.test(mainSrc) && !/allowFallback/.test(mainSrc));
    ok('AC-24 渲染层无本地拼接按钮与文案、无 localOnly / allowFallback',
      !/本地拼接/.test(appSrc) && !/本地拼接/.test(htmlSrc)
      && !/btnSkipKey|btnStep3Local|localOnly|allowFallback/.test(appSrc)
      && !/btnSkipKey|btnStep3Local|localOnly|allowFallback/.test(htmlSrc));
    ok('AC-24 lib/consolidate.js 不再调用 localMerge', !/localMerge\s*\(/.test(consSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-25 文件内容指纹（FR-19 / FR-34） ==');
  {
    const scheduler = require('../src/lib/scheduler');
    const crypto = require('crypto');
    const home = mkHome();
    const f1 = path.join(home, 'a.md');
    const f2 = path.join(home, 'b.md');
    const sameTime = new Date(2026, 11, 18, 10, 0, 0);
    fs.writeFileSync(f1, '# 记忆\nAAAA\n', 'utf8');
    fs.writeFileSync(f2, '# 记忆\nBBBB\n', 'utf8');
    fs.utimesSync(f1, sameTime, sameTime);
    fs.utimesSync(f2, sameTime, sameTime);
    const scanOf = () => ({ agents: [{ id: 'claude', name: 'Claude Code', files: [{ path: f1 }, { path: f2 }] }] });
    const entries1 = scheduler.collectFingerprintFiles(scanOf());
    const fp1 = scheduler.fingerprint(entries1);
    const shaA = crypto.createHash('sha1').update(fs.readFileSync(f1)).digest('hex');
    ok('AC-25 采集条目含 hash 且等于文件内容 SHA-1',
      entries1.length === 2 && entries1.every((e) => typeof e.hash === 'string' && e.hash.length === 40)
      && entries1[0].hash === shaA, JSON.stringify(entries1));
    // 内容改为同长度不同文本，并把 mtime 改回同一时间（模拟大小与 mtime 都不变）
    fs.writeFileSync(f1, '# 记忆\nCCCC\n', 'utf8');
    fs.utimesSync(f1, sameTime, sameTime);
    const entries2 = scheduler.collectFingerprintFiles(scanOf());
    const fp2 = scheduler.fingerprint(entries2);
    ok('AC-25 同大小同 mtime 但内容变化时指纹不同',
      entries1[0].size === entries2[0].size && Math.round(entries1[0].mtimeMs) === Math.round(entries2[0].mtimeMs)
      && fp1 !== fp2, fp1 + ' vs ' + fp2);
    const scanNoContent = { agents: [{ id: 'claude', files: [{ path: path.join(home, 'missing.md') }] }] };
    ok('AC-25 文件不存在时跳过不抛错', Array.isArray(scheduler.collectFingerprintFiles(scanNoContent)) && scheduler.collectFingerprintFiles(scanNoContent).length === 0);
    const mainSrc = readSrc(path.join(__dirname, '..'), 'main.js');
    ok('AC-25 main.js 指纹采集调用 scheduler.collectFingerprintFiles', /scheduler\.collectFingerprintFiles\(/.test(mainSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-26 更换存放目录迁移版本历史（FR-35） ==');
  {
    const home = mkHome();
    const oldDir = path.join(home, 'old-memory');
    const newDir = path.join(home, 'new-memory');
    const oldMaster = path.join(oldDir, 'AGENTS.md');
    fs.mkdirSync(oldDir, { recursive: true });
    const v1 = history.writeWithHistory({ memoryDir: oldDir, masterPath: oldMaster, content: doc('旧目录 v1'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first', createdAt: '2026-12-17T01:00:00.000Z' }) });
    const v2 = history.writeWithHistory({ memoryDir: oldDir, masterPath: oldMaster, content: doc('旧目录 v2'), scan: { agents: [] }, meta: baseMeta({ createdAt: '2026-12-17T02:00:00.000Z' }) });

    const m1 = history.migrateHistory(oldDir, newDir);
    const listNew = history.listVersions(newDir);
    ok('AC-26 迁移成功并复制 2 个版本', m1.ok === true && m1.copied === 2 && listNew.length === 2, JSON.stringify(m1));
    ok('AC-26 新目录版本内容与顺序一致',
      listNew[0].id === v2.id && listNew[1].id === v1.id
      && history.readVersion(newDir, v1.id).content === doc('旧目录 v1')
      && history.readVersion(newDir, v2.id).content === doc('旧目录 v2'));
    ok('AC-26 旧目录历史保留不变', history.listVersions(oldDir).length === 2 && fs.existsSync(path.join(oldDir, 'bak', 'AGENTS-' + v1.id + '.md')));

    // 新目录已有 1 个不同版本：合并后 3 个，已有版本不被覆盖
    const home2 = mkHome();
    const dstDir = path.join(home2, 'dst');
    const dstMaster = path.join(dstDir, 'AGENTS.md');
    fs.mkdirSync(dstDir, { recursive: true });
    const vx = history.writeWithHistory({ memoryDir: dstDir, masterPath: dstMaster, content: doc('目标已有版'), scan: { agents: [] }, meta: baseMeta({ createdAt: '2026-12-18T01:00:00.000Z' }) });
    const m2 = history.migrateHistory(oldDir, dstDir);
    const listMerged = history.listVersions(dstDir);
    ok('AC-26 目标已有版本时合并为 3 个且不覆盖已有版本',
      m2.ok === true && m2.copied === 2 && listMerged.length === 3
      && listMerged.some((v) => v.id === vx.id) && history.readVersion(dstDir, vx.id).content === doc('目标已有版'),
      JSON.stringify({ m2, ids: listMerged.map((v) => v.id) }));

    const home3 = mkHome();
    const emptyOld = path.join(home3, 'no-history');
    const emptyNew = path.join(home3, 'no-history-new');
    fs.mkdirSync(emptyOld, { recursive: true });
    const m3 = history.migrateHistory(emptyOld, emptyNew);
    ok('AC-26 旧目录无历史时返回 ok:true、copied:0', m3.ok === true && m3.copied === 0 && history.listVersions(emptyNew).length === 0, JSON.stringify(m3));

    const mainSrc = readSrc(path.join(__dirname, '..'), 'main.js');
    ok('AC-26 main.js 更换目录调用 history.migrateHistory 且失败时返回错误',
      /history\.migrateHistory\(/.test(mainSrc) && /迁移版本历史失败/.test(mainSrc));
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(home2, { recursive: true, force: true });
    fs.rmSync(home3, { recursive: true, force: true });
  }

  console.log('== AC-27 卡片操作区统一 + 自带记忆编辑 Markdown 预览（FR-36） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-27 卡片按钮包在 .agent-actions 容器内且不再用内联 flex-wrap 挤压换行',
      /class="agent-actions"/.test(appSrc) && /class="note"/.test(appSrc)
      && !/display:inline-flex;gap:6px;flex-wrap:wrap;justify-content:flex-end/.test(appSrc));
    ok('AC-27 卡片操作区样式为纵向两行 + 按钮单行右对齐不换行',
      /\.agent \.row2\s*\{[^}]*flex-direction:\s*column/.test(cssSrc)
      && /\.agent \.agent-actions\s*\{[^}]*display:\s*flex[^}]*justify-content:\s*flex-end[^}]*flex-wrap:\s*nowrap/.test(cssSrc));
    ok('AC-27 编辑弹窗含 Markdown 预览容器与预览/编辑分段切换',
      /<div[^>]*id="nativePreview"[^>]*class="[^"]*md-body/.test(htmlSrc)
      && /data-native-tab="preview"/.test(htmlSrc) && /data-native-tab="edit"/.test(htmlSrc)
      && /<div[^>]*class="[^"]*hidden[^"]*"[^>]*id="nativeEditWrap"/.test(htmlSrc));
    ok('AC-27 打开编辑弹窗默认预览并调用 renderDocInto 渲染 Markdown',
      /function setNativeTab\(/.test(appSrc) && /renderDocInto\(\$\('#nativePreview'\)/.test(appSrc)
      && /setNativeTab\('preview'\)/.test(appSrc));
    ok('AC-27 保留保存按钮与脱敏两段式确认逻辑',
      /btnNativeSave/.test(htmlSrc) && /dryRun:\s*true/.test(appSrc) && /S\.native\.confirm/.test(appSrc));
  }

  console.log('== AC-28 定时默认时间可直接启用 + 频率分段控件（FR-37） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-28 时间输入框默认 05:00 且启用复选框初始不置灰',
      /id="setSchedTime"[^>]*value="05:00"/.test(htmlSrc)
      && /<input[^>]*id="setSchedEnabled"[^>]*>/.test(htmlSrc)
      && !/<input[^>]*id="setSchedEnabled"[^>]*\bdisabled\b/.test(htmlSrc));
    ok('AC-28 频率改为分段按钮且移除原生 select',
      /id="setSchedFreqSeg"/.test(htmlSrc) && /data-freq="daily"/.test(htmlSrc) && /data-freq="weekly"/.test(htmlSrc)
      && !/<select[^>]*id="setSchedFreq"/.test(htmlSrc) && !/setSchedFreq['"\)]/.test(appSrc));
    ok('AC-28 不再用 schedTimeChosen 门槛拦截默认时间，合法时间即可勾选',
      !/schedTimeChosen/.test(appSrc)
      && /const valid = \/\^\\d\{2\}:\\d\{2\}\$\//.test(appSrc)
      && /cb\.disabled = !valid/.test(appSrc));
    ok('AC-28 保存时直接提交当前合法时间与分段频率',
      /time:\s*valid\s*\?\s*timeVal\s*:\s*null/.test(appSrc)
      && /freq:\s*schedFreqOf\(\)/.test(appSrc)
      && /#setSchedFreqSeg/.test(appSrc));
    ok('AC-28 频率分段按钮样式复用 .seg 体系',
      /\.sched-freq\b/.test(cssSrc) && /\.seg button\.active/.test(cssSrc));
  }

  console.log('== AC-56 通用全局记忆应用内预览 + 编辑 + 保存（FR-64） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    ok('AC-56 记忆管理主卡片只保留一个打开入口（无「查看内容」按钮）',
      /id="btnOpenFile"/.test(htmlSrc) && !/id="btnViewContent"/.test(htmlSrc) && !/>查看内容</.test(htmlSrc));
    ok('AC-56 #modalPreview 含预览 / 编辑分段、文本域与「保存并立即生效」，无跳转外部应用按钮',
      /id="masterTabs"/.test(htmlSrc) && /data-master-tab="preview"/.test(htmlSrc) && /data-master-tab="edit"/.test(htmlSrc)
      && /id="previewBody"/.test(htmlSrc) && /id="masterEditBody"/.test(htmlSrc) && /id="btnMasterSave"/.test(htmlSrc)
      && /保存并立即生效/.test(htmlSrc) && !/btnPreviewOpenFile/.test(htmlSrc));
    ok('AC-56 main 注册 memory:save、preload 暴露 saveMaster，memory:read 缺失时返回 exists:false',
      /ipcMain\.handle\('memory:save'/.test(mainSrc) && /saveMaster:/.test(preloadSrc)
      && /exists: false, path: mp\.master, content: ''/.test(mainSrc) && /masterEdit\.saveMasterContent/.test(mainSrc));
    ok('AC-56 渲染层 openPreview / setMasterTab / saveMasterEdit 绑定，btnOpenFile 调用 openPreview',
      ['openPreview', 'setMasterTab', 'saveMasterEdit', 'updateMasterMissing', 'resetMasterConfirm'].every((fn) => new RegExp('(?:async )?function ' + fn + '\\(').test(appSrc))
      && /#btnOpenFile'\)\.addEventListener\('click', openPreview\)/.test(appSrc)
      && /#masterTabs'\)\.addEventListener/.test(appSrc) && /#btnMasterSave'\)\.addEventListener\('click', saveMasterEdit\)/.test(appSrc)
      && !/window\.api\.openFile\(/.test(appSrc));

    // 行为：lib/master-edit.js
    const masterEdit = require('../src/lib/master-edit');
    const home = mkHome();
    const { memoryDir, masterPath } = mkMaster(home, doc('旧内容'));
    history.writeWithHistory({ memoryDir, masterPath, content: doc('旧内容'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first' }) });
    const before = history.listVersions(memoryDir).length;
    const dry = masterEdit.saveMasterContent({ content: '## 新内容\n- 联系 13812345678 / a@b.com', dryRun: true, redact: {} });
    ok('AC-56 dryRun 只返回脱敏报告与脱敏后文本，不写文件',
      dry.ok === true && dry.dryRun === true && dry.redactions.total >= 2 && !dry.content.includes('13812345678')
      && fs.readFileSync(masterPath, 'utf8') === doc('旧内容') && history.listVersions(memoryDir).length === before, JSON.stringify(dry.redactions));
    const empty = masterEdit.saveMasterContent({ content: '   ', memoryDir, masterPath });
    ok('AC-56 空内容拒绝保存且主文件不变',
      empty.ok === false && /不能为空/.test(empty.error || '') && fs.readFileSync(masterPath, 'utf8') === doc('旧内容'));
    const saved = masterEdit.saveMasterContent({
      content: '## 新内容\n- 联系 <PHONE_1> / <EMAIL_1>', memoryDir, masterPath,
      scan: { agents: [{ id: 'claude' }], totalFiles: 2 }, redact: {}
    });
    ok('AC-56 保存写入 AGENTS.md、生成 trigger=manual 新版本并同步 sources.json',
      saved.ok === true && fs.readFileSync(masterPath, 'utf8') === '## 新内容\n- 联系 <PHONE_1> / <EMAIL_1>'
      && saved.version.trigger === 'manual' && saved.version.note === '应用内手动编辑' && saved.version.usedAI === false
      && history.listVersions(memoryDir).length === before + 1 && fs.existsSync(path.join(memoryDir, 'sources.json')), JSON.stringify(saved.version));
    const saved2 = masterEdit.saveMasterContent({ content: '## 再改一次\n- 含手机号 13900001111', memoryDir, masterPath, scan: { agents: [], totalFiles: 0 }, redact: {} });
    ok('AC-56 含敏感内容保存时自动脱敏为占位符，原文不写入主文件',
      saved2.ok === true && saved2.content.includes('<PHONE_1>') && !fs.readFileSync(masterPath, 'utf8').includes('13900001111') && saved2.redactions.total >= 1);
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-30 Agent 卡片会话记录（FR-39） ==');
  {
    const sessions = require('../src/lib/sessions');
    const zlib = require('zlib');
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const jl = (arr) => arr.map((o) => JSON.stringify(o)).join('\n') + '\n';

    // Claude Code
    const claudeSid = '11111111-2222-3333-4444-555555555555';
    w(path.join(home, '.claude', 'projects', '-tmp-proj', claudeSid + '.jsonl'), jl([
      { type: 'queue-operation', operation: 'enqueue', content: '忽略我' },
      { type: 'user', timestamp: '2026-12-18T01:00:00.000Z', cwd: '/tmp/proj', sessionId: claudeSid, message: { role: 'user', content: '帮我整理全局记忆' } },
      { type: 'assistant', timestamp: '2026-12-18T01:00:05.000Z', sessionId: claudeSid, message: { role: 'assistant', content: [{ type: 'thinking', thinking: '内部思考' }, { type: 'text', text: '好的，已整理。' }] } }
    ]));
    // Codex CLI（.jsonl.zst）
    const codexSid = '019e15a8-9471-7103-ba1d-d9fdaf39048f';
    const codexLines = jl([
      { timestamp: '2026-12-18T02:00:00.000Z', type: 'session_meta', payload: { session_id: codexSid, cwd: '/tmp/codexproj', timestamp: '2026-12-18T02:00:00.000Z' } },
      { timestamp: '2026-12-18T02:00:01.000Z', type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: '<permissions instructions>系统权限说明</permissions instructions>' }] } },
      { timestamp: '2026-12-18T02:00:02.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>环境上下文</environment_context>' }] } },
      { timestamp: '2026-12-18T02:00:03.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '检查 codex 记忆' }] } },
      { timestamp: '2026-12-18T02:00:04.000Z', type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '已检查 Codex 记忆。' }] } }
    ]);
    const codexDir = path.join(home, '.codex', 'sessions', '2026', '12', '18');
    fs.mkdirSync(codexDir, { recursive: true });
    if (typeof zlib.zstdCompressSync === 'function') {
      fs.writeFileSync(path.join(codexDir, 'rollout-2026-12-18T02-00-00-' + codexSid + '.jsonl.zst'), zlib.zstdCompressSync(Buffer.from(codexLines, 'utf8')));
    } else {
      fs.writeFileSync(path.join(codexDir, 'rollout-2026-12-18T02-00-00-' + codexSid + '.jsonl'), codexLines, 'utf8');
    }
    // Grok CLI
    const grokSid = '01a20bf7-9bb3-7d12-8eaa-fcf3f427baca';
    const grokDir = path.join(home, '.grok', 'sessions', '%2Ftmp', grokSid);
    w(path.join(grokDir, 'summary.json'), JSON.stringify({ info: { id: grokSid, cwd: '/tmp/grokproj' }, session_summary: 'Grok 升级讨论', updated_at: '2026-12-18T03:00:00.000Z', num_chat_messages: 2 }));
    w(path.join(grokDir, 'chat_history.jsonl'), jl([
      { type: 'system', content: '系统提示词' },
      { type: 'user', content: [{ type: 'text', text: '<user_info>用户信息</user_info><rules><user_rule>规则</user_rule></rules>你好 Grok' }] },
      { type: 'assistant', content: [{ type: 'text', text: '你好！有什么可以帮你？' }] }
    ]));
    // OpenCode
    const ocSid = 'ses_test123';
    const ocBase = path.join(home, '.local', 'share', 'opencode', 'storage');
    w(path.join(ocBase, 'session', 'global', ocSid + '.json'), JSON.stringify({ id: ocSid, title: 'OpenCode 会话标题', directory: '/tmp/ocproj', time: { created: 1766000000000, updated: 1766000005000 } }));
    w(path.join(ocBase, 'message', ocSid, 'msg_1.json'), JSON.stringify({ id: 'msg_1', sessionID: ocSid, role: 'user', time: { created: 1766000000000 } }));
    w(path.join(ocBase, 'part', 'msg_1', 'prt_1.json'), JSON.stringify({ id: 'prt_1', messageID: 'msg_1', type: 'text', text: '帮我看看 OpenCode' }));
    w(path.join(ocBase, 'message', ocSid, 'msg_2.json'), JSON.stringify({ id: 'msg_2', sessionID: ocSid, role: 'assistant', time: { created: 1766000001000 } }));
    w(path.join(ocBase, 'part', 'msg_2', 'prt_2.json'), JSON.stringify({ id: 'prt_2', messageID: 'msg_2', type: 'reasoning', text: '内部推理' }));
    w(path.join(ocBase, 'part', 'msg_2', 'prt_3.json'), JSON.stringify({ id: 'prt_3', messageID: 'msg_2', type: 'text', text: '看好了。' }));
    // WorkBuddy AI 与旧版
    const wbSid = '16f3baa7-ea9f-428a-b8f4-9f3cbeec8191';
    const wbLines = jl([
      { type: 'session-meta', sessionId: wbSid, timestamp: 1766000000000 },
      { type: 'ai-title', aiTitle: 'WorkBuddy 会话标题', cwd: '/tmp/wbproj', sessionId: wbSid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<system-reminder>上下文</system-reminder>\n<user_query>检查 WorkBuddy 记忆</user_query>' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '已检查 WorkBuddy 记忆。' }] }
    ]);
    w(path.join(home, '.workbuddy-ai', 'projects', 'proj', wbSid + '.jsonl'), wbLines);
    const wbOldSid = '38da3d33-2361-4714-a4da-71af35fa6f2c';
    w(path.join(home, '.workbuddy', 'projects', 'proj', wbOldSid + '.jsonl'), wbLines.replace(wbSid, wbOldSid).replace('WorkBuddy 会话标题', '旧版 WorkBuddy 会话'));

    const lc = sessions.listSessions('claude', { home });
    ok('AC-30 Claude 列表返回会话标题/项目/时间',
      lc.ok && lc.supported && lc.total === 1 && lc.sessions[0].id === claudeSid
      && lc.sessions[0].title === '帮我整理全局记忆' && lc.sessions[0].project === '/tmp/proj' && !!lc.sessions[0].updatedAt, JSON.stringify(lc));
    const rc = sessions.readSession('claude', claudeSid, { home });
    ok('AC-30 Claude 消息只保留用户/助手文本（跳过 thinking 与 queue-operation）',
      rc.ok && rc.messages.length === 2 && rc.messages[0].role === 'user' && rc.messages[0].text === '帮我整理全局记忆'
      && rc.messages[1].role === 'assistant' && rc.messages[1].text === '好的，已整理。', JSON.stringify(rc));

    const lx = sessions.listSessions('codex', { home });
    ok('AC-30 Codex 列表可读 .jsonl.zst 并提取标题/项目',
      lx.ok && lx.supported && lx.total === 1 && lx.sessions[0].id === codexSid
      && lx.sessions[0].title === '检查 codex 记忆' && lx.sessions[0].project === '/tmp/codexproj', JSON.stringify(lx));
    const rx = sessions.readSession('codex', codexSid, { home });
    ok('AC-30 Codex 消息过滤 developer 与 environment_context',
      rx.ok && rx.messages.length === 2 && rx.messages[0].text === '检查 codex 记忆' && rx.messages[1].text === '已检查 Codex 记忆。', JSON.stringify(rx));

    const lg = sessions.listSessions('grok', { home });
    ok('AC-30 Grok 列表读取 summary.json 标题与项目',
      lg.ok && lg.supported && lg.total === 1 && lg.sessions[0].title === 'Grok 升级讨论' && lg.sessions[0].project === '/tmp/grokproj', JSON.stringify(lg));
    const rg = sessions.readSession('grok', grokSid, { home });
    ok('AC-30 Grok 消息去除 user_info/rules 包装并跳过 system',
      rg.ok && rg.messages.length === 2 && rg.messages[0].text === '你好 Grok' && rg.messages[1].text === '你好！有什么可以帮你？', JSON.stringify(rg));

    const lo = sessions.listSessions('opencode', { home });
    ok('AC-30 OpenCode 列表读取 session 元数据与消息数',
      lo.ok && lo.supported && lo.total === 1 && lo.sessions[0].title === 'OpenCode 会话标题'
      && lo.sessions[0].project === '/tmp/ocproj' && lo.sessions[0].messageCount === 2, JSON.stringify(lo));
    const ro = sessions.readSession('opencode', ocSid, { home });
    ok('AC-30 OpenCode 消息只取 text part（跳过 reasoning）',
      ro.ok && ro.messages.length === 2 && ro.messages[0].text === '帮我看看 OpenCode' && ro.messages[1].text === '看好了。', JSON.stringify(ro));

    const lw = sessions.listSessions('workbuddy-ai', { home });
    ok('AC-30 WorkBuddy AI 列表读取 ai-title 标题与项目',
      lw.ok && lw.supported && lw.total === 1 && lw.sessions[0].title === 'WorkBuddy 会话标题' && lw.sessions[0].project === '/tmp/wbproj', JSON.stringify(lw));
    const rw = sessions.readSession('workbuddy-ai', wbSid, { home });
    ok('AC-30 WorkBuddy 用户消息提取 user_query 并去除 system-reminder',
      rw.ok && rw.messages.length === 2 && rw.messages[0].text === '检查 WorkBuddy 记忆' && rw.messages[1].text === '已检查 WorkBuddy 记忆。', JSON.stringify(rw));

    const lwo = sessions.listSessions('workbuddy', { home });
    ok('AC-30 WorkBuddy 旧版列表可读', lwo.ok && lwo.supported && lwo.total === 1 && lwo.sessions[0].title === '旧版 WorkBuddy 会话', JSON.stringify(lwo));

    const lu = sessions.listSessions('trae', { home });
    ok('AC-30 未支持/无会话目录的 Agent 返回 supported:false 空列表', lu.ok && lu.supported === false && lu.sessions.length === 0, JSON.stringify(lu));
    const lunk = sessions.listSessions('not-an-agent', { home });
    ok('AC-30 未知 Agent 返回 ok:false', lunk.ok === false, JSON.stringify(lunk));
    const rmiss = sessions.readSession('claude', 'no-such-session', { home });
    ok('AC-30 不存在的会话返回 ok:false', rmiss.ok === false && /不存在/.test(rmiss.error || ''), JSON.stringify(rmiss));

    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-30 主进程注册 sessions:list / sessions:read 且 preload 暴露',
      /ipcMain\.handle\('sessions:list'/.test(mainSrc) && /ipcMain\.handle\('sessions:read'/.test(mainSrc)
      && /sessionsList:/.test(preloadSrc) && /sessionsRead:/.test(preloadSrc));
    ok('AC-30 卡片带 data-agent-card 且点击调用 openSessions 弹出 #modalSessions',
      /data-agent-card=/.test(appSrc) && /openSessions\(/.test(appSrc) && /id="modalSessions"/.test(htmlSrc)
      && /id="sessionsSearch"/.test(htmlSrc) && /id="sessionsList"/.test(htmlSrc) && /id="sessionsMessages"/.test(htmlSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-31 左侧导航栏 + Skill / MCP 占位界面（FR-40） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-31 主界面外层为 app-shell（侧栏 + 主内容区）',
      /id="appShell"/.test(htmlSrc) && /class="sidebar"/.test(htmlSrc) && /class="app-shell/.test(htmlSrc)
      && /class="main-col"/.test(htmlSrc));
    ok('AC-31 侧栏包含记忆管理 / Skill 管理 / MCP 管理三个 data-view 导航',
      /data-view="memory"/.test(htmlSrc) && /data-view="skills"/.test(htmlSrc) && /data-view="mcp"/.test(htmlSrc)
      && /记忆管理/.test(htmlSrc) && /Skill 管理/.test(htmlSrc) && /MCP 管理/.test(htmlSrc));
    ok('AC-31 存在 Skill 管理视图与 MCP 管理视图（均为真实界面，不再是占位）',
      /id="viewSkills"/.test(htmlSrc) && /id="viewMcp"/.test(htmlSrc)
      && /id="mcpStatServers"/.test(htmlSrc) && /id="mcpList"/.test(htmlSrc)
      && !/即将上线/.test(htmlSrc));
    ok('AC-31 点击导航调用 switchView 切换激活态/标题/显隐',
      /function switchView\(/.test(appSrc)
      && /\.sidebar/.test(appSrc) && /data-view/.test(appSrc)
      && /switchView\(b\.dataset\.view\)/.test(appSrc) && /data-view="history"/.test(htmlSrc) && /data-view="settings"/.test(htmlSrc));
    ok('AC-31 showDash 显示 appShell 且 startWizard 隐藏 appShell',
      /#appShell'\)\.classList\.remove\('hidden'\)/.test(appSrc)
      && /#appShell'\)\.classList\.add\('hidden'\)/.test(appSrc));
    ok('AC-31 侧栏与占位界面样式符合复古像素风',
      /\.app-shell\s*\{[^}]*display:\s*flex/.test(cssSrc)
      && /\.sidebar\s*\{[^}]*border-right:\s*2px solid var\(--ink\)/.test(cssSrc)
      && /\.side-item\.active\s*\{/.test(cssSrc) && /\.placeholder-empty\s*\{/.test(cssSrc));
  }

  console.log('== AC-32 WorkBuddy 国内版 / 国际版改名（FR-41） ==');
  {
    const { AGENTS } = require('../src/lib/agents');
    const wb = AGENTS.find((a) => a.id === 'workbuddy');
    const wbAi = AGENTS.find((a) => a.id === 'workbuddy-ai');
    ok('AC-32 workbuddy 显示名为 WorkBuddy 国内版', !!wb && wb.name === 'WorkBuddy 国内版', wb && wb.name);
    ok('AC-32 workbuddy-ai 显示名为 WorkBuddy 国际版', !!wbAi && wbAi.name === 'WorkBuddy 国际版', wbAi && wbAi.name);
    const readme = readSrc(path.join(__dirname, '..'), 'README.md');
    ok('AC-32 README 不再出现旧显示名', !/WorkBuddy（旧版）/.test(readme) && !/WorkBuddy AI/.test(readme));
  }

  console.log('== AC-33 Skill 扫描与同名合并最新版本（FR-42） ==');
  let skillsHome = null;
  let skillsFixture = null;
  {
    const home = mkHome();
    skillsHome = home;
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const skillMd = (name, desc, body) => `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${body || name}\n\n正文内容 ${name}\n`;
    const OLD = new Date('2026-08-13T03:23:17Z');
    const NEW = new Date('2026-10-24T10:47:15Z');
    // 共享目录（kimi 为较新版本）
    w(path.join(home, '.agents', 'skills', 'find-skills', 'SKILL.md'), skillMd('find-skills', '发现并安装技能', 'Find Skills'));
    w(path.join(home, '.agents', 'skills', 'kimi-webbridge', 'SKILL.md'), skillMd('kimi-webbridge', '共享新版本', 'Kimi Shared New'));
    w(path.join(home, '.agents', 'skills', 'only-shared', 'SKILL.md'), skillMd('only-shared', '只在共享目录', 'Only Shared'));
    // Claude：软链 + 旧版 kimi + 无 frontmatter
    fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(path.join(home, '.agents', 'skills', 'find-skills'), path.join(home, '.claude', 'skills', 'find-skills'), 'dir');
    w(path.join(home, '.claude', 'skills', 'kimi-webbridge', 'SKILL.md'), skillMd('kimi-webbridge', 'Claude 旧版本', 'Kimi Claude Old'));
    fs.utimesSync(path.join(home, '.claude', 'skills', 'kimi-webbridge', 'SKILL.md'), OLD, OLD);
    w(path.join(home, '.claude', 'skills', 'frontend-design', 'SKILL.md'), skillMd('frontend-design', '前端设计', 'Frontend Design'));
    w(path.join(home, '.claude', 'skills', 'no-frontmatter', 'SKILL.md'), '# 没有 frontmatter\n\n纯正文\n');
    // Codex：目录副本 + 内置目录（排除）
    w(path.join(home, '.codex', 'skills', 'find-skills', 'SKILL.md'), skillMd('find-skills', '发现并安装技能', 'Find Skills'));
    w(path.join(home, '.codex', 'skills', 'kimi-webbridge', 'SKILL.md'), skillMd('kimi-webbridge', 'Claude 旧版本', 'Kimi Claude Old'));
    fs.utimesSync(path.join(home, '.codex', 'skills', 'kimi-webbridge', 'SKILL.md'), OLD, OLD);
    w(path.join(home, '.codex', 'skills', '.system', 'builtin-x', 'SKILL.md'), skillMd('builtin-x', '内置', 'Builtin'));
    // CodeBuddy：软链 + 市场目录（排除）
    fs.mkdirSync(path.join(home, '.codebuddy', 'skills'), { recursive: true });
    fs.symlinkSync(path.join(home, '.agents', 'skills', 'find-skills'), path.join(home, '.codebuddy', 'skills', 'find-skills'), 'dir');
    w(path.join(home, '.codebuddy', 'skills-marketplace', 'mkt-skill', 'SKILL.md'), skillMd('mkt-skill', '市场', 'Market'));
    // OpenCode：两个根目录同名同内容 + 嵌套插件 Skill
    w(path.join(home, '.config', 'opencode', 'skills', 'tabbit', 'SKILL.md'), skillMd('tabbit', '浏览器助手', 'Tabbit'));
    w(path.join(home, '.opencode', 'skills', 'tabbit', 'SKILL.md'), skillMd('tabbit', '浏览器助手', 'Tabbit'));
    w(path.join(home, '.opencode', 'skills', 'obsidian-skills', 'skills', 'obsidian-markdown', 'SKILL.md'), skillMd('obsidian-markdown', 'Obsidian Markdown', 'Obsidian'));
    // Grok：内置 bundled 排除
    w(path.join(home, '.grok', 'skills', 'grok-only', 'SKILL.md'), skillMd('grok-only', 'Grok 专属', 'Grok'));
    w(path.join(home, '.grok', 'bundled', 'skills', 'grok-builtin', 'SKILL.md'), skillMd('grok-builtin', '内置', 'Builtin'));
    // WorkBuddy 国际版 / 国内版
    w(path.join(home, '.workbuddy-ai', 'skills', 'wb-intl', 'SKILL.md'), skillMd('wb-intl', '国际版技能', 'WB Intl'));
    w(path.join(home, '.workbuddy', 'skills', 'wb-cn', 'SKILL.md'), skillMd('wb-cn', '国内版技能', 'WB CN'));
    // 候选 Agent：Cursor
    w(path.join(home, '.cursor', 'skills', 'cursor-skill', 'SKILL.md'), skillMd('cursor-skill', 'Cursor 技能', 'Cursor'));
    // 多行 description 的 frontmatter
    w(path.join(home, '.claude', 'skills', 'multi-desc', 'SKILL.md'), '---\nname: multi-desc\ndescription: >\n  第一行描述\n  第二行描述\n---\n\n# Multi\n');
    fs.utimesSync(path.join(home, '.agents', 'skills', 'kimi-webbridge', 'SKILL.md'), NEW, NEW);

    const skills = require('../src/lib/skills');
    const res = skills.listSkills({ home });
    skillsFixture = { home, res, skills };
    ok('AC-33 listSkills 返回 ok 与去重统计', res.ok === true && Array.isArray(res.skills) && res.skills.length === res.total, JSON.stringify({ total: res.total }));
    const find = res.skills.filter((s) => s.normalizedName === 'find-skills');
    ok('AC-33 同名同内容跨 Claude/Codex/CodeBuddy/共享目录只返回 1 条',
      find.length === 1 && find[0].agentIds.join(',') === 'claude,codex,codebuddy,shared' && find[0].installs === 4
      && find[0].latest && find[0].latest.agentId, JSON.stringify(find));
    const kimi = res.skills.filter((s) => s.normalizedName === 'kimi-webbridge');
    ok('AC-33 同名不同内容合并为 1 条且取 mtime 最新版本（共享目录新版）',
      kimi.length === 1 && kimi[0].description === '共享新版本' && kimi[0].latest.agentId === 'shared'
      && kimi[0].agentIds.join(',') === 'claude,codex,shared' && !('conflict' in kimi[0]),
      JSON.stringify(kimi));
    ok('AC-33 去重结果不再包含 conflict 字段/条目',
      res.skills.every((s) => !('conflict' in s)) && !('conflictEntries' in res) && !('conflictGroups' in res));
    const tab = res.skills.filter((s) => s.normalizedName === 'tabbit');
    ok('AC-33 同一 Agent 两个根目录同名合并为 1 条且保留 2 个路径',
      tab.length === 1 && tab[0].agentIds.join(',') === 'opencode' && tab[0].installs === 1 && tab[0].installPaths === 2, JSON.stringify(tab));
    ok('AC-33 嵌套插件目录中的 Skill 能被发现', res.skills.some((s) => s.normalizedName === 'obsidian-markdown'));
    ok('AC-33 内置 .system / bundled 与市场目录被排除',
      !res.skills.some((s) => ['builtin-x', 'grok-builtin', 'mkt-skill'].includes(s.normalizedName)));
    ok('AC-33 无 frontmatter 的 SKILL.md 回退目录名且不报错',
      res.skills.some((s) => s.normalizedName === 'no-frontmatter' && s.name === 'no-frontmatter'));
    ok('AC-33 多行 description 正确解析为一行文本',
      (res.skills.find((s) => s.normalizedName === 'multi-desc') || {}).descriptionText === '第一行描述 第二行描述',
      JSON.stringify((res.skills.find((s) => s.normalizedName === 'multi-desc') || {}).descriptionText));
    ok('AC-33 候选 Agent（Cursor）目录存在时可被发现', res.skills.some((s) => s.normalizedName === 'cursor-skill' && s.agentIds.includes('cursor')));
    ok('AC-33 只在共享目录的 Skill 也会展示', res.skills.some((s) => s.normalizedName === 'only-shared' && s.agentIds.join(',') === 'shared'));
    const findEntry = find[0];
    const rd = skills.readSkill(findEntry.key, { home });
    ok('AC-33 readSkill 返回 Markdown 正文、安装来源（软链/目录）与 latest',
      rd.ok === true && /# Find Skills/.test(rd.content) && rd.installs.length === 4
      && rd.installs.find((i) => i.agentId === 'claude').linkType === 'symlink'
      && rd.installs.find((i) => i.agentId === 'codex').linkType === 'directory'
      && rd.latest && rd.latest.agentId && !('conflictVersions' in rd), JSON.stringify({ ok: rd.ok, installs: rd.installs && rd.installs.length }));
    const rdK = skills.readSkill(kimi[0].key, { home });
    ok('AC-33 readSkill 对同名不同内容条目返回最新版本正文（共享新版）',
      rdK.ok === true && /Kimi Shared New/.test(rdK.content) && rdK.latest.agentId === 'shared'
      && rdK.installs.length === 3 && rdK.skill.description === '共享新版本', JSON.stringify({ latest: rdK.latest, desc: rdK.skill && rdK.skill.description }));
    ok('AC-33 readSkill 不存在的 key 返回 ok:false', skills.readSkill('nope', { home }).ok === false);
  }

  console.log('== AC-34 Skill IPC 与界面接线（FR-42/43） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    ok('AC-34 主进程注册 skills:list / skills:read / skills:register 且 preload 暴露',
      /ipcMain\.handle\('skills:list'/.test(mainSrc) && /ipcMain\.handle\('skills:read'/.test(mainSrc)
      && /ipcMain\.handle\('skills:register'/.test(mainSrc)
      && /skillsList:/.test(preloadSrc) && /skillsRead:/.test(preloadSrc) && /skillsRegister:/.test(preloadSrc));
    ok('AC-34 #viewSkills 为真实总览（统计卡为去重后 Skill 数 / 安装来源总数，无「覆盖 Agent 数」与「内容不一致」）',
      /id="skillsStatTotal"/.test(htmlSrc) && /id="skillsStatSources"/.test(htmlSrc)
      && /id="skillsSearch"/.test(htmlSrc) && /id="skillsAgentFilter"/.test(htmlSrc)
      && /id="btnSkillsRefresh"/.test(htmlSrc) && /id="btnSkillsRegister"/.test(htmlSrc)
      && /id="skillsList"/.test(htmlSrc) && /一键注册所有 Skill 到全局共享文件夹/.test(htmlSrc)
      && !/一键去重/.test(htmlSrc));
    const skillsSection = htmlSrc.slice(htmlSrc.indexOf('id="viewSkills"'), htmlSrc.indexOf('id="viewMcp"'));
    ok('AC-34 Skill 界面不出现「覆盖 Agent 数」与「内容不一致」', !/覆盖\s*Agent\s*数/.test(skillsSection) && !/内容不一致/.test(skillsSection));
    ok('AC-34 存在 Skill 详情弹窗与安装 Agent 行渲染（无冲突徽标/版本切换）',
      /id="modalSkill"/.test(htmlSrc) && /id="skillDetailBody"/.test(htmlSrc)
      && /安装的 Agent/.test(appSrc) && /openSkillDetail/.test(appSrc) && /loadSkills/.test(appSrc) && /registerSkills/.test(appSrc)
      && !/内容不一致/.test(appSrc) && !/conflictVersions/.test(appSrc) && !/skillVersions/.test(htmlSrc));
    ok('AC-34 Skill 列表/详情样式存在且含最新来源标注',
      /\.skill-item\b/.test(cssSrc) && /\.skill-agents\b/.test(cssSrc) && /\.skill-latest\b/.test(cssSrc)
      && /最新/.test(appSrc));
  }

  console.log('== AC-35 一键注册所有 Skill 到全局共享文件夹（FR-44） ==');
  {
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const skillMd = (name, body) => `---\nname: ${name}\ndescription: ${name} 描述\n---\n\n# ${body}\n`;
    const OLD = new Date('2026-08-13T03:23:17Z');
    const NEW = new Date('2026-10-24T10:47:15Z');
    const memoryDir = path.join(home, 'memory');
    fs.mkdirSync(memoryDir, { recursive: true });
    w(path.join(memoryDir, 'AGENTS.md'), '# master\n');
    // 总文件夹与全局目录预先存在旧版 frontend-design（用于验证备份并更新为最新）
    w(path.join(memoryDir, 'Skills', 'frontend-design', 'SKILL.md'), skillMd('frontend-design', 'Frontend Old'));
    w(path.join(home, '.agents', 'skills', 'frontend-design', 'SKILL.md'), skillMd('frontend-design', 'Frontend Old'));
    // 共享目录已有 find-skills、kimi(shared 新版)
    w(path.join(home, '.agents', 'skills', 'find-skills', 'SKILL.md'), skillMd('find-skills', 'Find'));
    w(path.join(home, '.agents', 'skills', 'kimi-webbridge', 'SKILL.md'), skillMd('kimi-webbridge', 'Kimi Shared New'));
    fs.utimesSync(path.join(home, '.agents', 'skills', 'kimi-webbridge', 'SKILL.md'), NEW, NEW);
    // Claude：find-skills 软链；kimi 旧版；frontend-design 新版
    fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(path.join(home, '.agents', 'skills', 'find-skills'), path.join(home, '.claude', 'skills', 'find-skills'), 'dir');
    w(path.join(home, '.claude', 'skills', 'kimi-webbridge', 'SKILL.md'), skillMd('kimi-webbridge', 'Kimi Claude Old'));
    fs.utimesSync(path.join(home, '.claude', 'skills', 'kimi-webbridge', 'SKILL.md'), OLD, OLD);
    w(path.join(home, '.claude', 'skills', 'frontend-design', 'SKILL.md'), skillMd('frontend-design', 'Frontend New'));
    // Codex 同名同内容 find-skills
    w(path.join(home, '.codex', 'skills', 'find-skills', 'SKILL.md'), skillMd('find-skills', 'Find'));

    const skills = require('../src/lib/skills');
    const res = skills.registerSkills({ home, memoryDir, platform: 'darwin' });
    const hubDir = path.join(memoryDir, 'Skills');
    const globalDir = path.join(home, '.agents', 'skills');
    ok('AC-35 registerSkills 返回 ok 与 hubDir/globalDir/统计',
      res.ok === true && res.hubDir === hubDir && res.globalDir === globalDir
      && typeof res.addedHub === 'number' && typeof res.updatedHub === 'number'
      && typeof res.addedGlobal === 'number' && typeof res.updatedGlobal === 'number'
      && Array.isArray(res.entries), JSON.stringify({ ok: res.ok, addedHub: res.addedHub, updatedHub: res.updatedHub, addedGlobal: res.addedGlobal, updatedGlobal: res.updatedGlobal }));
    ok('AC-35 Skills 总文件夹位于 AGENTS.md 同级且名称为 Skills',
      fs.existsSync(hubDir) && fs.statSync(hubDir).isDirectory());
    ok('AC-35 find-skills 同名同内容只汇总 1 份到总文件夹，已存在的全局同内容条目视为已注册',
      fs.existsSync(path.join(hubDir, 'find-skills', 'SKILL.md'))
      && res.entries.find((e) => e.name === 'find-skills').globalAction === 'already-registered'
      && fs.statSync(path.join(globalDir, 'find-skills')).isDirectory() && !fs.lstatSync(path.join(globalDir, 'find-skills')).isSymbolicLink());
    ok('AC-35 kimi-webbridge 合并为 1 个目录且内容为最新版本（共享新版）',
      fs.readdirSync(hubDir).filter((n) => n.startsWith('kimi-webbridge')).join(',') === 'kimi-webbridge'
      && fs.readFileSync(path.join(hubDir, 'kimi-webbridge', 'SKILL.md'), 'utf8').includes('Kimi Shared New')
      && res.entries.find((e) => e.name === 'kimi-webbridge').globalAction === 'already-registered');
    ok('AC-35 已有不同内容的 frontend-design 先备份到 .backups 再更新为最新版本并重建全局软链',
      fs.readFileSync(path.join(hubDir, 'frontend-design', 'SKILL.md'), 'utf8').includes('Frontend New')
      && fs.lstatSync(path.join(globalDir, 'frontend-design')).isSymbolicLink()
      && path.resolve(globalDir, fs.readlinkSync(path.join(globalDir, 'frontend-design'))) === path.join(hubDir, 'frontend-design')
      && fs.existsSync(path.join(hubDir, '.backups')) && fs.readdirSync(path.join(hubDir, '.backups')).some((n) => n.startsWith('frontend-design'))
      && fs.existsSync(path.join(globalDir, '.backups')) && fs.readdirSync(path.join(globalDir, '.backups')).some((n) => n.startsWith('frontend-design'))
      && res.updatedHub === 1 && res.updatedGlobal === 1, JSON.stringify({ updatedHub: res.updatedHub, updatedGlobal: res.updatedGlobal, entries: res.entries }));
    ok('AC-35 原 Agent 目录保持不变（未删除/未改写）',
      fs.readFileSync(path.join(home, '.claude', 'skills', 'kimi-webbridge', 'SKILL.md'), 'utf8').includes('Kimi Claude Old')
      && fs.readFileSync(path.join(home, '.claude', 'skills', 'frontend-design', 'SKILL.md'), 'utf8').includes('Frontend New')
      && fs.existsSync(path.join(home, '.agents', 'skills', 'kimi-webbridge', 'SKILL.md')));
    ok('AC-35 备份目录不参与 Skill 扫描（不产生额外同名条目）',
      skills.listSkills({ home }).skills.filter((x) => x.normalizedName === 'frontend-design').length === 1);
    const res2 = skills.registerSkills({ home, memoryDir, platform: 'darwin' });
    ok('AC-35 第二次执行幂等（added/updated 均为 0）',
      res2.ok === true && res2.addedHub === 0 && res2.updatedHub === 0 && res2.addedGlobal === 0 && res2.updatedGlobal === 0,
      JSON.stringify({ addedHub: res2.addedHub, updatedHub: res2.updatedHub, addedGlobal: res2.addedGlobal, updatedGlobal: res2.updatedGlobal, entries: res2.entries.map((e) => [e.name, e.hubAction, e.globalAction]) }));

    // Windows 复制模式
    const home2 = mkHome();
    const memoryDir2 = path.join(home2, 'memory');
    fs.mkdirSync(memoryDir2, { recursive: true });
    w(path.join(home2, '.claude', 'skills', 'win-skill', 'SKILL.md'), skillMd('win-skill', 'Win'));
    const resW = skills.registerSkills({ home: home2, memoryDir: memoryDir2, platform: 'win32' });
    const winLink = path.join(home2, '.agents', 'skills', 'win-skill');
    ok('AC-35 Windows 平台注册为目录复制而非软链',
      resW.ok === true && fs.existsSync(path.join(winLink, 'SKILL.md')) && !fs.lstatSync(winLink).isSymbolicLink(), JSON.stringify(resW.entries));
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(home2, { recursive: true, force: true });
  }

  console.log('== AC-36 记忆管理覆盖全球主流 Agent（默认隐藏，安装后自动展示） ==');
  {
    const { AGENTS } = require('../src/lib/agents');
    const switcher = require('../src/lib/switcher');
    const ids = AGENTS.map((a) => a.id);
    ok('AC-36 AGENTS 共 27 个且 id 唯一', AGENTS.length === 27 && new Set(ids).size === 27, String(AGENTS.length));
    const globalMust = ['cursor', 'windsurf', 'cline', 'roo', 'kilocode', 'continue', 'amp', 'kiro', 'warp', 'droid', 'augment', 'junie', 'zed'];
    ok('AC-36 包含 13 个全球主流新增 Agent', globalMust.every((id) => ids.includes(id)), globalMust.filter((id) => !ids.includes(id)).join(','));
    ok('AC-36 每个 Agent 都有 detect / 全局记忆 read / sw 切换定义',
      AGENTS.every((a) => Array.isArray(a.detect) && a.detect.length && a.read.some((f) => f.kind === 'global') && a.sw && (a.sw.target || a.sw.aux)));
    const home = mkHome(); // 仅含 .claude/CLAUDE.md
    const ctx = switcher.makeCtx({ home, masterPath: path.join(home, 'memory', 'AGENTS.md'), copyMode: false });
    const st1 = switcher.listStatus(ctx).map((s) => s.id);
    ok('AC-36 默认只展示已安装/有记忆的 Agent（未安装的 Cursor/Windsurf 等不出现）',
      st1.includes('claude') && !st1.includes('cursor') && !st1.includes('windsurf') && !st1.includes('cline'), st1.join(','));
    fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
    const st2 = switcher.listStatus(ctx).map((s) => s.id);
    ok('AC-36 创建 ~/.cursor 检测目录后 Cursor 自动出现在记忆管理', st2.includes('cursor'), st2.join(','));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-37 Agent 官方图标 + 安装检测细化（FR-46） ==');
  {
    const root = path.join(__dirname, '..');
    const { AGENTS } = require('../src/lib/agents');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    const iconDir = path.join(root, 'assets', 'agents');
    const missing = [];
    for (const a of AGENTS) {
      const okFile = ['.svg', '.png'].some((ext) => {
        const p = path.join(iconDir, a.id + ext);
        try { return fs.statSync(p).size > 50; } catch (e) { return false; }
      });
      if (!okFile) missing.push(a.id);
    }
    ok('AC-37 27 个 Agent 均有本地非空官方图标文件', missing.length === 0, missing.join(','));
    ok('AC-37 定义 AGENT_ICON_FILES / agentIconImg 并在记忆卡片使用图标（不再用纯色 dot）',
      /const AGENT_ICON_FILES = \{/.test(appSrc) && /function agentIconImg\(/.test(appSrc)
      && /<div class="name">\$\{agentIconImg\(a\.id, a\.name\)\}/.test(appSrc)
      && !/<div class="name"><span class="dot"/.test(appSrc));
    ok('AC-37 Skill 安装 Agent 行使用图标（共享目录保留文字），详情来源行带图标',
      /skill-agent-ico/.test(appSrc) && /skill-shared-tag">共享目录/.test(appSrc)
      && /const ico = i\.agentId === 'shared' \? '' : agentIconImg\(i\.agentId, i\.agentName\)/.test(appSrc)
      && /class="si-agent">\$\{ico\}/.test(appSrc));
    ok('AC-37 MCP 占位界面含 Agent 图标墙并由 renderMcpAgentIcons 填充',
      /id="mcpAgentIcons"/.test(htmlSrc) && /function renderMcpAgentIcons\(/.test(appSrc)
      && /mcp-agent-chip/.test(appSrc) && /renderMcpAgentIcons\(\);/.test(appSrc));
    ok('AC-37 图标样式存在', /\.agent-ico\s*\{/.test(cssSrc) && /\.skill-agent-ico\s*\{/.test(cssSrc) && /\.mcp-agent-chip\s*\{/.test(cssSrc));
  }

  console.log('== AC-38 编辑自带记忆：展示并编辑该 Agent 全部原始记忆文件（FR-47） ==');
  {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-v2-'));
    const { memoryDir, masterPath } = mkMaster(home, doc('通用版 U'));
    const ctx = switcher.makeCtx({ home, masterPath, copyMode: false });
    fs.mkdirSync(path.join(home, '.claude', 'projects', 'p1', 'memory'), { recursive: true });
    const autoIndex = path.join(home, '.claude', 'projects', 'p1', 'memory', 'MEMORY.md');
    const autoTopic = path.join(home, '.claude', 'projects', 'p1', 'memory', 'topic.md');
    fs.writeFileSync(autoIndex, '# 自动记忆索引\n- 索引条目一\n', 'utf8');
    fs.writeFileSync(autoTopic, '# 自动记忆主题\n- 主题内容二\n', 'utf8');
    const sw = switcher.setAll(ctx, 'global');
    ok('AC-38 夹具：Claude 处于 global 且无 .own', sw.ok !== false && fs.lstatSync(path.join(home, '.claude', 'CLAUDE.md')).isSymbolicLink()
      && !fs.existsSync(path.join(home, '.claude', 'CLAUDE.md.own')));
    const beforeMaster = fs.readFileSync(masterPath, 'utf8');
    const list = nativeMem.listNativeFiles('claude', ctx);
    ok('AC-38 listNativeFiles 第一项为入口 .own（exists:false）并包含自动记忆文件',
      list && list.ok && list.files[0].isEntry === true && list.files[0].path === path.join(home, '.claude', 'CLAUDE.md.own')
      && list.files[0].exists === false && list.files.some((f) => f.path === autoIndex)
      && list.files.some((f) => f.path === autoTopic) && list.files.every((f) => typeof f.label === 'string' && f.label),
      JSON.stringify(list && list.files));
    const rd = nativeMem.readNativeMemory('claude', ctx);
    ok('AC-38 .own 缺失时默认选中第一份存在的原始记忆文件并返回正文（不再空文件）',
      rd.ok === true && rd.selectedPath === autoIndex && rd.content.includes('索引条目一')
      && rd.entryPath === path.join(home, '.claude', 'CLAUDE.md.own') && rd.entryExists === false
      && Array.isArray(rd.files) && rd.files.length >= 3, JSON.stringify({ ok: rd.ok, selectedPath: rd.selectedPath, content: rd.content }));
    const rdTopic = nativeMem.readNativeMemory('claude', ctx, autoTopic);
    ok('AC-38 指定 filePath 读取对应原始记忆文件', rdTopic.ok === true && rdTopic.path === autoTopic && rdTopic.content.includes('主题内容二'));
    const rdBad = nativeMem.readNativeMemory('claude', ctx, '/etc/hosts');
    ok('AC-38 读取清单外路径返回 ok:false', rdBad.ok === false);
    const wAuto = nativeMem.writeNativeMemory('claude', ctx, '# 改过的自动记忆\n- 新内容\n', autoTopic);
    ok('AC-38 指定 filePath 写入该 Agent 的原始记忆文件，通用版逐字节不变',
      wAuto.ok === true && wAuto.path === autoTopic && fs.readFileSync(autoTopic, 'utf8').includes('新内容')
      && fs.readFileSync(masterPath, 'utf8') === beforeMaster);
    const outside = path.join(home, 'evil.md');
    const wBad = nativeMem.writeNativeMemory('claude', ctx, 'x', outside);
    ok('AC-38 写入清单外路径返回 ok:false 且不写文件', wBad.ok === false && !fs.existsSync(outside));
    const ownPath = path.join(home, '.claude', 'CLAUDE.md.own');
    fs.writeFileSync(ownPath, '# 切换前原始全局记忆\n- 原始内容\n', 'utf8');
    const rdOwn = nativeMem.readNativeMemory('claude', ctx);
    ok('AC-38 .own 存在且非空时默认选中 .own（兼容 AC-21）',
      rdOwn.ok === true && rdOwn.selectedPath === ownPath && rdOwn.content.includes('切换前原始全局记忆') && rdOwn.entryExists === true);
    const wOwn = nativeMem.writeNativeMemory('claude', ctx, '# 新 .own\n');
    ok('AC-38 不传 filePath 仍写入入口 .own（兼容 FR-30）',
      wOwn.ok === true && wOwn.path === ownPath && fs.readFileSync(ownPath, 'utf8') === '# 新 .own\n');

    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-38 main.js native:read / native:save 支持 filePath 且保存经 listNativeFiles 白名单校验',
      /ipcMain\.handle\('native:read', \(_e, \{ id, filePath \}/.test(mainSrc)
      && /ipcMain\.handle\('native:save', \(_e, \{ id, content, dryRun, filePath \}/.test(mainSrc)
      && /nativeMem\.listNativeFiles\(id, ctx\)/.test(mainSrc)
      && /writeNativeMemory\(id, ctx, fin\.text, filePath\)/.test(mainSrc));
    ok('AC-38 preload.nativeRead 支持 filePath 参数', /nativeRead: \(id, filePath\) => ipcRenderer\.invoke\('native:read', \{ id, filePath \}\)/.test(preloadSrc));
    ok('AC-38 弹窗含 #nativeFiles 文件切换条，前端渲染 files 并支持切换与带 filePath 保存',
      /id="nativeFiles"/.test(htmlSrc) && /renderNativeFiles/.test(appSrc)
      && /switchNativeFile/.test(appSrc) && /filePath = S\.native\.currentPath/.test(appSrc)
      && /原始全局记忆/.test(appSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-39 Skill 列表共享目录分隔线 + 共享目录不渲染图标（FR-48） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-39 agentIconImg 对 shared 返回空串（共享目录不渲染图标）',
      /function agentIconImg\(id, name, cls\) \{\s*if \(!id \|\| id === 'shared'\) return '';/.test(appSrc));
    ok('AC-39 Skill 列表在共享目录标签与 Agent 图标间输出 .skill-agents-sep 且仅在两者同时存在时',
      /sharedHtml/.test(appSrc) && /shared && others\.length/.test(appSrc)
      && /class="skill-agents-sep"/.test(appSrc) && /sharedHtml \+ sep \+ icons/.test(appSrc));
    ok('AC-39 Skill 详情来源表对 shared 不输出图标', /i\.agentId === 'shared' \? '' : agentIconImg/.test(appSrc));
    ok('AC-39 CSS 定义 .skill-agents-sep 细竖线样式', /\.skill-agents-sep\s*\{[^}]*width:\s*1px/.test(cssSrc));
    ok('AC-39 界面源码不再引用 shared.svg', !/shared\.svg/.test(appSrc) && !/shared\.svg/.test(readSrc(root, 'renderer/index.html')));
  }

  console.log('== AC-40 Skill 删除：按位置选择（共享目录 / 部分 Agent / 全部）+ 移入废纸篓（FR-49） ==');
  {
    const skills = require('../src/lib/skills');
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const skillMd = (name, body) => `---\nname: ${name}\ndescription: ${name} 描述\n---\n\n# ${body}\n`;
    const NEW = new Date('2026-10-24T10:47:15Z');
    // 共享目录（真实目录）+ Claude（软链指向共享目录）+ Codex（目录副本）+ CodeBuddy（目录副本）
    const sharedDir = path.join(home, '.agents', 'skills', 'find-skills');
    w(path.join(sharedDir, 'SKILL.md'), skillMd('find-skills', 'Find Shared'));
    fs.utimesSync(path.join(sharedDir, 'SKILL.md'), NEW, NEW);
    fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(sharedDir, path.join(home, '.claude', 'skills', 'find-skills'), 'dir');
    w(path.join(home, '.codex', 'skills', 'find-skills', 'SKILL.md'), skillMd('find-skills', 'Find Codex'));
    w(path.join(home, '.codebuddy', 'skills', 'find-skills', 'SKILL.md'), skillMd('find-skills', 'Find CodeBuddy'));
    // 仅共享目录的另一个 Skill
    w(path.join(home, '.agents', 'skills', 'solo-skill', 'SKILL.md'), skillMd('solo-skill', 'Solo'));

    const before = skills.listSkills({ home });
    const entry = before.skills.find((s) => s.key === 'find-skills');
    ok('AC-40 夹具：find-skills 同时存在于共享目录 / Claude / Codex / CodeBuddy',
      !!entry && ['claude', 'codex', 'codebuddy', 'shared'].every((id) => entry.agentIds.includes(id)), entry && entry.agentIds.join(','));

    ok('AC-40 导出 deleteSkill / writeSkill / skillRootOf', typeof skills.deleteSkill === 'function' && typeof skills.writeSkill === 'function' && typeof skills.skillRootOf === 'function');

    // ① 只删共享目录
    const r1 = typeof skills.deleteSkill === 'function' ? await skills.deleteSkill('find-skills', { home, targets: ['shared'] }) : { ok: false };
    const trashDir = path.join(home, '.Trash');
    ok('AC-40 只删共享目录：只移走共享目录条目，Agent 安装仍在，trashedTo 位于 ~/.Trash',
      r1.ok === true && r1.deleted.length === 1 && r1.deleted[0].agentId === 'shared'
      && String(r1.deleted[0].trashedTo || '').startsWith(trashDir)
      && !fs.existsSync(sharedDir) && fs.existsSync(path.join(home, '.codex', 'skills', 'find-skills', 'SKILL.md'))
      && fs.existsSync(path.join(home, '.codebuddy', 'skills', 'find-skills', 'SKILL.md'))
      && r1.remaining && r1.remaining.agentIds.includes('codex') && !r1.remaining.agentIds.includes('shared'),
      JSON.stringify({ ok: r1.ok, deleted: r1.deleted, remaining: r1.remaining, err: r1.error }));

    // ② 新夹具：只删 Claude（软链），共享目录真实目录保留
    const home2 = mkHome();
    const shared2 = path.join(home2, '.agents', 'skills', 'find-skills');
    fs.mkdirSync(shared2, { recursive: true });
    fs.writeFileSync(path.join(shared2, 'SKILL.md'), skillMd('find-skills', 'Find Shared 2'), 'utf8');
    fs.mkdirSync(path.join(home2, '.claude', 'skills'), { recursive: true });
    const claudeLink = path.join(home2, '.claude', 'skills', 'find-skills');
    fs.symlinkSync(shared2, claudeLink, 'dir');
    fs.mkdirSync(path.join(home2, '.codex', 'skills', 'find-skills'), { recursive: true });
    fs.writeFileSync(path.join(home2, '.codex', 'skills', 'find-skills', 'SKILL.md'), skillMd('find-skills', 'Find Codex 2'), 'utf8');
    const r2 = typeof skills.deleteSkill === 'function' ? await skills.deleteSkill('find-skills', { home: home2, targets: ['claude'] }) : { ok: false };
    ok('AC-40 只删 Claude：只移走软链本身，软链指向的共享目录保留',
      r2.ok === true && r2.deleted.length === 1 && r2.deleted[0].agentId === 'claude' && r2.deleted[0].linkType === 'symlink'
      && !fs.existsSync(claudeLink) && fs.existsSync(path.join(shared2, 'SKILL.md'))
      && fs.existsSync(path.join(home2, '.codex', 'skills', 'find-skills', 'SKILL.md')),
      JSON.stringify({ ok: r2.ok, deleted: r2.deleted, err: r2.error }));

    // ③ 删除全部位置
    const r3 = typeof skills.deleteSkill === 'function' ? await skills.deleteSkill('find-skills', { home: home2, targets: 'all' }) : { ok: false };
    const after3 = skills.listSkills({ home: home2 });
    const trash2 = fs.existsSync(path.join(home2, '.Trash')) ? fs.readdirSync(path.join(home2, '.Trash')) : [];
    ok('AC-40 删除全部位置：remaining 为 null，listSkills 不再包含该 Skill，目录被移入废纸篓',
      r3.ok === true && r3.deleted.length === 2 && r3.remaining === null
      && !after3.skills.some((s) => s.key === 'find-skills')
      && !fs.existsSync(shared2)
      && trash2.some((n) => n.startsWith('find-skills') && fs.existsSync(path.join(home2, '.Trash', n, 'SKILL.md'))),
      JSON.stringify({ ok: r3.ok, deleted: r3.deleted, remaining: r3.remaining, trash2, err: r3.error }));

    // ④ 未安装的 target / 不存在的 key
    const home4 = mkHome();
    w(path.join(home4, '.agents', 'skills', 'x-skill', 'SKILL.md'), skillMd('x-skill', 'X'));
    const r4 = typeof skills.deleteSkill === 'function' ? await skills.deleteSkill('x-skill', { home: home4, targets: ['cursor'] }) : { ok: false };
    ok('AC-40 传入未安装的 target 返回 ok:false 且不删除任何文件',
      r4.ok === false && /未安装|没有安装|不存在/.test(r4.error || '') && fs.existsSync(path.join(home4, '.agents', 'skills', 'x-skill', 'SKILL.md')), JSON.stringify(r4));
    const r5 = typeof skills.deleteSkill === 'function' ? await skills.deleteSkill('no-such-skill', { home: home4, targets: 'all' }) : { ok: false };
    ok('AC-40 不存在的 key 返回 ok:false', r5.ok === false && /不存在/.test(r5.error || ''), JSON.stringify(r5));
    const r6 = typeof skills.deleteSkill === 'function' ? await skills.deleteSkill('x-skill', { home: home4, targets: [] }) : { ok: false };
    ok('AC-40 未选择任何位置返回 ok:false', r6.ok === false && fs.existsSync(path.join(home4, '.agents', 'skills', 'x-skill', 'SKILL.md')), JSON.stringify(r6));

    // ⑤ 废纸篓重名自动加序号
    const home5 = mkHome();
    w(path.join(home5, '.agents', 'skills', 'dup-skill', 'SKILL.md'), skillMd('dup-skill', 'Dup 1'));
    await (typeof skills.deleteSkill === 'function' ? skills.deleteSkill('dup-skill', { home: home5, targets: 'all' }) : Promise.resolve());
    w(path.join(home5, '.agents', 'skills', 'dup-skill', 'SKILL.md'), skillMd('dup-skill', 'Dup 2'));
    const r7 = typeof skills.deleteSkill === 'function' ? await skills.deleteSkill('dup-skill', { home: home5, targets: 'all' }) : { ok: false };
    ok('AC-40 废纸篓已有同名条目时自动改名（不覆盖已回收文件）',
      r7.ok === true && r7.deleted[0].trashedTo !== path.join(home5, '.Trash', 'dup-skill')
      && fs.existsSync(path.join(home5, '.Trash', 'dup-skill', 'SKILL.md')) && fs.existsSync(r7.deleted[0].trashedTo), JSON.stringify(r7.deleted));

    // ⑥ 源码接线
    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-40 主进程注册 skills:delete 且 preload 暴露 skillsDelete',
      /ipcMain\.handle\('skills:delete'/.test(mainSrc) && /skillsDelete:/.test(preloadSrc));
    ok('AC-40 界面含删除位置弹窗与「仅共享目录 / 全选（所有位置）」快捷选择',
      /id="modalSkillDelete"/.test(htmlSrc) && /id="btnSkillDelete"/.test(htmlSrc)
      && /仅共享目录/.test(htmlSrc) && /全选（所有位置）/.test(htmlSrc) && /data-skill-del-target/.test(appSrc)
      && /skillsDelete\(/.test(appSrc) && /openSkillDelete/.test(appSrc) && /confirmSkillDelete/.test(appSrc));

    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(home2, { recursive: true, force: true });
    fs.rmSync(home4, { recursive: true, force: true });
    fs.rmSync(home5, { recursive: true, force: true });
  }

  console.log('== AC-41 Skill 市场：在线搜索 + 下载安装到 Agent / 共享目录（FR-50，注入假 fetch） ==');
  {
    let market = null;
    try { market = require('../src/lib/skill-market'); } catch (e) { market = null; }
    const home = mkHome();
    const calls = [];
    const pkgFiles = (body) => ([
      { path: 'SKILL.md', contents: `---\nname: pdf-tools\ndescription: 处理 PDF 文件\n---\n\n# PDF Tools\n\n${body}\n` },
      { path: 'scripts/run.py', contents: 'print(1)\n' }
    ]);
    const mkFetch = (over) => async (url, init) => {
      calls.push(String(url));
      const u = String(url);
      if (over && over[u]) return over[u];
      if (u.includes('/api/search')) {
        return { ok: true, status: 200, json: async () => ({ skills: [
          { id: 'anthropics/skills/pdf', source: 'anthropics/skills', skillId: 'pdf', name: 'pdf', installs: 254093 },
          { id: 'anthropics/skills/pdf', source: 'anthropics/skills', skillId: 'pdf', name: 'pdf', installs: 254093 },
          { id: 'vercel-labs/agent-skills/react-best-practices', source: 'vercel-labs/agent-skills', skillId: 'react-best-practices', name: 'react-best-practices', installs: 1200 }
        ] }) };
      }
      if (u.includes('/api/download/')) {
        return { ok: true, status: 200, json: async () => ({ hash: 'abc123', files: pkgFiles('BODY') }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const base = 'https://market.test';

    const s1 = market ? await market.searchMarket('react', { fetch: mkFetch(), baseUrl: base, limit: 30 }) : { ok: false, skills: [] };
    ok('AC-41 searchMarket 请求 /api/search?q=&limit= 并解析去重',
      s1.ok === true && s1.skills.length === 2
      && s1.skills[0].id === 'anthropics/skills/pdf' && s1.skills[0].source === 'anthropics/skills'
      && s1.skills[0].owner === 'anthropics' && s1.skills[0].repo === 'skills' && s1.skills[0].skillId === 'pdf'
      && s1.skills[0].installs === 254093 && s1.skills[1].skillId === 'react-best-practices'
      && calls[0] === base + '/api/search?q=react&limit=30', JSON.stringify({ calls, s1 }));
    const s2 = market ? await market.searchMarket('   ', { fetch: mkFetch(), baseUrl: base }) : { ok: true };
    ok('AC-41 空关键词返回 ok:false', s2.ok === false && Array.isArray(s2.skills) && s2.skills.length === 0);
    const sErr = market ? await market.searchMarket('react', { fetch: async () => { throw new Error('offline'); }, baseUrl: base }) : { ok: true };
    ok('AC-41 网络异常返回明确错误且不抛异常', sErr.ok === false && /无法连接|网络|失败/.test(sErr.error || '') && Array.isArray(sErr.skills) && sErr.skills.length === 0, JSON.stringify(sErr));
    const s500 = market ? await market.searchMarket('react', { fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }), baseUrl: base }) : { ok: true };
    ok('AC-41 非 2xx 返回 HTTP 错误', s500.ok === false && /HTTP 500/.test(s500.error || ''), JSON.stringify(s500));
    const sBad = market ? await market.searchMarket('react', { fetch: async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }), baseUrl: base }) : { ok: true };
    ok('AC-41 非 JSON 返回格式错误', sBad.ok === false && /无法解析|格式/.test(sBad.error || ''), JSON.stringify(sBad));

    const item = { id: 'anthropics/skills/pdf', source: 'anthropics/skills', skillId: 'pdf', name: 'pdf', installs: 254093 };
    const detail = market ? await market.fetchMarketSkill(item, { fetch: mkFetch(), baseUrl: base }) : { ok: false };
    ok('AC-41 fetchMarketSkill 请求 /api/download/<owner>/<repo>/<skillId> 并解析 frontmatter 与文件',
      detail.ok === true && detail.name === 'pdf-tools' && detail.description === '处理 PDF 文件'
      && detail.files.length === 2 && /PDF Tools/.test(detail.skillMd || '') && detail.hash === 'abc123'
      && calls.includes(base + '/api/download/anthropics/skills/pdf'), JSON.stringify({ calls, detail: detail.ok && { name: detail.name, desc: detail.description } }));
    const noMd = market ? await market.fetchMarketSkill(item, { fetch: async () => ({ ok: true, status: 200, json: async () => ({ files: [{ path: 'README.md', contents: 'x' }] }) }), baseUrl: base }) : { ok: true };
    ok('AC-41 下载包缺少 SKILL.md 返回 ok:false', noMd.ok === false && /SKILL\.md/.test(noMd.error || ''), JSON.stringify(noMd));
    const badPath = market ? await market.fetchMarketSkill(item, { fetch: async () => ({ ok: true, status: 200, json: async () => ({ files: [{ path: 'SKILL.md', contents: 'x' }, { path: '../evil.sh', contents: 'rm -rf' }] }) }), baseUrl: base }) : { ok: true };
    ok('AC-41 下载包含 ../ 非法路径返回 ok:false', badPath.ok === false && /非法|路径/.test(badPath.error || ''), JSON.stringify(badPath));

    const i1 = market ? await market.installMarketSkill({ home, platform: 'darwin', pkg: detail, targets: ['shared', 'claude'] }) : { ok: false };
    const sharedMd = path.join(home, '.agents', 'skills', 'pdf-tools', 'SKILL.md');
    const claudeMd = path.join(home, '.claude', 'skills', 'pdf-tools', 'SKILL.md');
    ok('AC-41 installMarketSkill 写入共享目录与指定 Agent 根目录（含子目录文件）',
      i1.ok === true && i1.installed.length === 2 && i1.installed.every((x) => x.action === 'installed')
      && fs.existsSync(sharedMd) && fs.existsSync(path.join(home, '.agents', 'skills', 'pdf-tools', 'scripts', 'run.py'))
      && fs.existsSync(claudeMd) && /PDF Tools/.test(fs.readFileSync(sharedMd, 'utf8')), JSON.stringify(i1));
    const listed = require('../src/lib/skills').listSkills({ home }).skills.find((s) => s.key === 'pdf-tools');
    ok('AC-41 安装后可被 Skill 扫描发现（shared + claude）',
      !!listed && listed.agentIds.includes('shared') && listed.agentIds.includes('claude'), listed && listed.agentIds.join(','));

    const i2 = market ? await market.installMarketSkill({ home, platform: 'darwin', pkg: detail, targets: ['shared', 'claude'] }) : { ok: false };
    ok('AC-41 相同内容再次安装为 skipped（幂等）',
      i2.ok === true && i2.installed.length === 2 && i2.installed.every((x) => x.action === 'skipped'), JSON.stringify(i2));

    const detailNew = { name: 'pdf-tools', files: pkgFiles('BODY NEW') };
    const i3 = market ? await market.installMarketSkill({ home, platform: 'darwin', pkg: detailNew, targets: ['shared'] }) : { ok: false };
    const backups = fs.existsSync(path.join(home, '.agents', 'skills', '.backups')) ? fs.readdirSync(path.join(home, '.agents', 'skills', '.backups')) : [];
    ok('AC-41 内容不同时先备份到 .backups 再更新为 updated',
      i3.ok === true && i3.installed[0].action === 'updated' && !!i3.installed[0].backedUpTo
      && backups.some((n) => n.startsWith('pdf-tools-'))
      && /BODY NEW/.test(fs.readFileSync(sharedMd, 'utf8'))
      && /BODY/.test(fs.readFileSync(path.join(i3.installed[0].backedUpTo, 'SKILL.md'), 'utf8')), JSON.stringify({ i3, backups }));

    const i4 = market ? await market.installMarketSkill({ home, platform: 'darwin', pkg: detail, targets: ['not-an-agent'] }) : { ok: true };
    ok('AC-41 未知安装位置记入 failed 且 ok:false', i4.ok === false && i4.failed.length === 1 && i4.failed[0].targetId === 'not-an-agent', JSON.stringify(i4));
    const i5 = market ? await market.installMarketSkill({ home, platform: 'darwin', pkg: detail, targets: [] }) : { ok: true };
    ok('AC-41 未选择安装位置返回 ok:false', i5.ok === false && /安装位置/.test(i5.error || ''), JSON.stringify(i5));

    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-41 主进程注册 skills:marketSearch / skills:marketDetail / skills:marketInstall 且 preload 暴露',
      /ipcMain\.handle\('skills:marketSearch'/.test(mainSrc) && /ipcMain\.handle\('skills:marketDetail'/.test(mainSrc)
      && /ipcMain\.handle\('skills:marketInstall'/.test(mainSrc)
      && /marketSearch:/.test(preloadSrc) && /marketDetail:/.test(preloadSrc) && /marketInstall:/.test(preloadSrc));
    ok('AC-41 界面含「Skill 市场」分段页、搜索框、结果列表与市场详情 / 安装弹窗',
      /id="skillViewTabs"/.test(htmlSrc) && /id="skillPaneInstalled"/.test(htmlSrc) && /id="skillPaneMarket"/.test(htmlSrc)
      && /id="marketSearch"/.test(htmlSrc) && /id="btnMarketSearch"/.test(htmlSrc) && /id="marketList"/.test(htmlSrc)
      && /id="modalMarketSkill"/.test(htmlSrc) && /id="marketTargets"/.test(htmlSrc) && /id="btnMarketInstall"/.test(htmlSrc)
      && /Skill 市场/.test(htmlSrc) && /switchSkillTab/.test(appSrc) && /marketSearch/.test(appSrc) && /openMarketSkill/.test(appSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-42 Skill 预览 / 实时编辑 / 保存即生效（FR-51） ==');
  {
    const skills = require('../src/lib/skills');
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const OLD = new Date('2026-08-13T03:23:17Z');
    const NEW = new Date('2026-10-24T10:47:15Z');
    const sharedMd = path.join(home, '.agents', 'skills', 'alpha', 'SKILL.md');
    w(sharedMd, '---\nname: alpha\ndescription: 新版\n---\n\n# Alpha Shared New\n');
    fs.utimesSync(sharedMd, NEW, NEW);
    fs.mkdirSync(path.join(home, '.claude', 'skills'), { recursive: true });
    const claudeLink = path.join(home, '.claude', 'skills', 'alpha');
    fs.symlinkSync(path.join(home, '.agents', 'skills', 'alpha'), claudeLink, 'dir');
    const codexMd = path.join(home, '.codex', 'skills', 'alpha', 'SKILL.md');
    w(codexMd, '---\nname: alpha\ndescription: 旧版\n---\n\n# Alpha Codex Old\n');
    fs.utimesSync(codexMd, OLD, OLD);

    const before = skills.readSkill('alpha', { home });
    ok('AC-42 夹具：alpha 最新版本指向共享目录同一真实文件（Claude 软链与共享目录同 mtime，按注册表顺序取 Claude 软链路径）',
      before.ok === true && before.latest.agentId === 'claude' && before.installs.length === 3
      && fs.realpathSync(path.join(before.latest.path, 'SKILL.md')) === fs.realpathSync(sharedMd), JSON.stringify(before.latest));

    const NEW_CONTENT = '---\nname: alpha\ndescription: 实时编辑\n---\n\n# Alpha Edited Latest\n';
    const w1 = typeof skills.writeSkill === 'function' ? skills.writeSkill('alpha', NEW_CONTENT, { home }) : { ok: false };
    ok('AC-42 writeSkill 默认只写最新版本 SKILL.md（经软链写真实文件，软链保持），其它副本不变',
      w1.ok === true && w1.written.length === 1 && w1.written[0].realPath === fs.realpathSync(sharedMd)
      && fs.readFileSync(sharedMd, 'utf8') === NEW_CONTENT && fs.lstatSync(claudeLink).isSymbolicLink()
      && /Alpha Codex Old/.test(fs.readFileSync(codexMd, 'utf8'))
      && w1.hash8 === require('crypto').createHash('sha256').update(NEW_CONTENT, 'utf8').digest('hex').slice(0, 8), JSON.stringify(w1));

    const ALL_CONTENT = '---\nname: alpha\ndescription: 全部同步\n---\n\n# Alpha Edited All\n';
    const w2 = typeof skills.writeSkill === 'function' ? skills.writeSkill('alpha', ALL_CONTENT, { home, scope: 'all' }) : { ok: false };
    ok('AC-42 scope=all 写入全部安装位置：软链真实文件只写一次且软链保持为软链',
      w2.ok === true && w2.written.length === 2
      && fs.readFileSync(sharedMd, 'utf8') === ALL_CONTENT && fs.readFileSync(codexMd, 'utf8') === ALL_CONTENT
      && fs.lstatSync(claudeLink).isSymbolicLink()
      && fs.realpathSync(claudeLink) === fs.realpathSync(path.join(home, '.agents', 'skills', 'alpha')),
      JSON.stringify(w2));

    const wEmpty = typeof skills.writeSkill === 'function' ? skills.writeSkill('alpha', '   \n', { home }) : { ok: true };
    ok('AC-42 空内容拒绝保存且原文件不变', wEmpty.ok === false && fs.readFileSync(sharedMd, 'utf8') === ALL_CONTENT, JSON.stringify(wEmpty));
    const wMissing = typeof skills.writeSkill === 'function' ? skills.writeSkill('no-such', 'x', { home }) : { ok: true };
    ok('AC-42 不存在的 key 返回 ok:false', wMissing.ok === false && /不存在/.test(wMissing.error || ''), JSON.stringify(wMissing));

    const after = skills.readSkill('alpha', { home });
    const listed = skills.listSkills({ home }).skills.find((s) => s.key === 'alpha');
    ok('AC-42 保存后 readSkill / listSkills 立即返回新内容与新 hash',
      after.ok === true && after.content === ALL_CONTENT && listed && listed.hash === require('crypto').createHash('sha256').update(ALL_CONTENT, 'utf8').digest('hex'), JSON.stringify({ h: listed && listed.hash }));

    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-42 主进程注册 skills:write 且 preload 暴露 skillsWrite',
      /ipcMain\.handle\('skills:write'/.test(mainSrc) && /skillsWrite:/.test(preloadSrc));
    ok('AC-42 Skill 详情弹窗含预览 / 编辑分段切换、编辑文本域与「保存并立即生效」按钮',
      /id="skillTabs"/.test(htmlSrc) && /data-skill-tab-mode="preview"/.test(htmlSrc) && /data-skill-tab-mode="edit"/.test(htmlSrc)
      && /id="skillEditBody"/.test(htmlSrc) && /id="skillEditAll"/.test(htmlSrc) && /id="btnSkillSave"/.test(htmlSrc)
      && /保存并立即生效/.test(htmlSrc) && /function setSkillTab\(/.test(appSrc) && /async function saveSkillEdit\(/.test(appSrc)
      && /skillsWrite\(/.test(appSrc) && /renderDocInto\(\$\('#skillDetailBody'\)/.test(appSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-43 会话记录删除：移入废纸篓并提示去向（FR-52） ==');
  {
    const sessions = require('../src/lib/sessions');
    const zlib = require('zlib');
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const jl = (arr) => arr.map((o) => JSON.stringify(o)).join('\n') + '\n';
    const trashDir = path.join(home, '.Trash');

    // Claude（两个会话，用于验证只删目标、不误删其它）
    const claudeSid = '11111111-2222-3333-4444-555555555555';
    const claudeSid2 = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const claudeFile = path.join(home, '.claude', 'projects', '-tmp-proj', claudeSid + '.jsonl');
    const claudeFile2 = path.join(home, '.claude', 'projects', '-tmp-proj', claudeSid2 + '.jsonl');
    const claudeBody = (sid, text) => jl([
      { type: 'user', timestamp: '2026-12-18T01:00:00.000Z', cwd: '/tmp/proj', sessionId: sid, message: { role: 'user', content: text } },
      { type: 'assistant', timestamp: '2026-12-18T01:00:05.000Z', sessionId: sid, message: { role: 'assistant', content: [{ type: 'text', text: '收到' }] } }
    ]);
    w(claudeFile, claudeBody(claudeSid, '要删除的 Claude 会话'));
    w(claudeFile2, claudeBody(claudeSid2, '保留的 Claude 会话'));

    // Codex（.jsonl）
    const codexSid = '019e15a8-9471-7103-ba1d-d9fdaf39048f';
    const codexFile = path.join(home, '.codex', 'sessions', '2026', '12', '18', 'rollout-2026-12-18T02-00-00-' + codexSid + '.jsonl');
    w(codexFile, jl([
      { timestamp: '2026-12-18T02:00:00.000Z', type: 'session_meta', payload: { session_id: codexSid, cwd: '/tmp/codexproj', timestamp: '2026-12-18T02:00:00.000Z' } },
      { timestamp: '2026-12-18T02:00:03.000Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '检查 codex 记忆' }] } }
    ]));

    // Grok（整个会话目录）
    const grokSid = '01a20bf7-9bb3-7d12-8eaa-fcf3f427baca';
    const grokDir = path.join(home, '.grok', 'sessions', '%2Ftmp', grokSid);
    w(path.join(grokDir, 'summary.json'), JSON.stringify({ info: { id: grokSid, cwd: '/tmp/grokproj' }, session_summary: 'Grok 升级讨论', updated_at: '2026-12-18T03:00:00.000Z', num_chat_messages: 2 }));
    w(path.join(grokDir, 'chat_history.jsonl'), jl([{ type: 'user', content: [{ type: 'text', text: '你好 Grok' }] }]));
    w(path.join(grokDir, 'system_prompt.txt'), 'sys');

    // OpenCode（session JSON + message 目录 + part 目录）
    const ocSid = 'ses_test123';
    const ocBase = path.join(home, '.local', 'share', 'opencode', 'storage');
    const ocSessionFile = path.join(ocBase, 'session', 'global', ocSid + '.json');
    w(ocSessionFile, JSON.stringify({ id: ocSid, title: 'OpenCode 会话标题', directory: '/tmp/ocproj', time: { created: 1766000000000, updated: 1766000005000 } }));
    w(path.join(ocBase, 'message', ocSid, 'msg_1.json'), JSON.stringify({ id: 'msg_1', sessionID: ocSid, role: 'user', time: { created: 1766000000000 } }));
    w(path.join(ocBase, 'message', ocSid, 'msg_2.json'), JSON.stringify({ id: 'msg_2', sessionID: ocSid, role: 'assistant', time: { created: 1766000001000 } }));
    w(path.join(ocBase, 'part', 'msg_1', 'prt_1.json'), JSON.stringify({ id: 'prt_1', messageID: 'msg_1', type: 'text', text: '帮我看看 OpenCode' }));
    w(path.join(ocBase, 'part', 'msg_2', 'prt_2.json'), JSON.stringify({ id: 'prt_2', messageID: 'msg_2', type: 'text', text: '看好了。' }));
    w(path.join(ocBase, 'part', 'msg_other', 'prt_x.json'), JSON.stringify({ id: 'prt_x', messageID: 'msg_other', type: 'text', text: '别的会话' }));

    // WorkBuddy 国内版
    const wbSid = '38da3d33-2361-4714-a4da-71af35fa6f2c';
    const wbFile = path.join(home, '.workbuddy', 'projects', 'proj', wbSid + '.jsonl');
    w(wbFile, jl([
      { type: 'ai-title', aiTitle: 'WorkBuddy 会话标题', cwd: '/tmp/wbproj', sessionId: wbSid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>检查 WorkBuddy 记忆</user_query>' }] }
    ]));

    // ① Claude：删除后原文件进入 ~/.Trash，列表不再出现，其它会话不受影响
    const d1 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('claude', claudeSid, { home }) : { ok: false };
    ok('AC-43 删除 Claude 会话：原文件消失并出现在 ~/.Trash，返回 trashedTo 与 trashDir，其它会话保留',
      d1.ok === true && d1.trashed.length === 1 && d1.trashed[0].from === claudeFile
      && d1.trashed[0].to === path.join(trashDir, claudeSid + '.jsonl') && d1.trashDir === trashDir
      && !fs.existsSync(claudeFile) && fs.existsSync(path.join(trashDir, claudeSid + '.jsonl'))
      && fs.existsSync(claudeFile2)
      && sessions.listSessions('claude', { home }).total === 1, JSON.stringify({ d1, left: sessions.listSessions('claude', { home }).total }));

    // ② Codex
    const d2 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('codex', codexSid, { home }) : { ok: false };
    ok('AC-43 删除 Codex 会话：.jsonl 移入废纸篓',
      d2.ok === true && d2.trashed.length === 1 && !fs.existsSync(codexFile)
      && fs.existsSync(path.join(trashDir, path.basename(codexFile))) && sessions.listSessions('codex', { home }).total === 0, JSON.stringify(d2));

    // ③ Grok：整个会话目录
    const d3 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('grok', grokSid, { home }) : { ok: false };
    ok('AC-43 删除 Grok 会话：整个会话目录移入废纸篓（summary.json / chat_history.jsonl 一起）',
      d3.ok === true && d3.trashed.length === 1 && d3.trashed[0].from === grokDir && !fs.existsSync(grokDir)
      && fs.existsSync(path.join(trashDir, grokSid, 'summary.json')) && fs.existsSync(path.join(trashDir, grokSid, 'chat_history.jsonl'))
      && sessions.listSessions('grok', { home }).total === 0, JSON.stringify(d3));

    // ④ OpenCode：session JSON + message 目录 + part 目录
    const d4 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('opencode', ocSid, { home }) : { ok: false };
    ok('AC-43 删除 OpenCode 会话：session JSON、message/<id>/ 与对应 part/<msgId>/ 全部移入废纸篓，其它会话 part 不受影响',
      d4.ok === true && d4.trashed.length === 4 && !fs.existsSync(ocSessionFile)
      && !fs.existsSync(path.join(ocBase, 'message', ocSid)) && !fs.existsSync(path.join(ocBase, 'part', 'msg_1'))
      && !fs.existsSync(path.join(ocBase, 'part', 'msg_2')) && fs.existsSync(path.join(ocBase, 'part', 'msg_other', 'prt_x.json'))
      && fs.existsSync(path.join(trashDir, 'ses_test123.json')) && fs.existsSync(path.join(trashDir, 'ses_test123'))
      && sessions.listSessions('opencode', { home }).total === 0, JSON.stringify(d4));

    // ⑤ WorkBuddy
    const d5 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('workbuddy', wbSid, { home }) : { ok: false };
    ok('AC-43 删除 WorkBuddy 会话：.jsonl 移入废纸篓', d5.ok === true && d5.trashed.length === 1 && !fs.existsSync(wbFile), JSON.stringify(d5));

    // ⑥ 未知 Agent / 不存在的会话 / 文件已被移走
    const d6 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('trae', 'x', { home }) : { ok: true };
    ok('AC-43 不支持的 Agent 返回 ok:false', d6.ok === false && /不支持/.test(d6.error || ''), JSON.stringify(d6));
    const d7 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('claude', 'no-such-session', { home }) : { ok: true };
    ok('AC-43 不存在的会话返回 ok:false 且不移动任何文件', d7.ok === false && /不存在/.test(d7.error || '') && fs.existsSync(claudeFile2), JSON.stringify(d7));
    fs.unlinkSync(claudeFile2);
    const d8 = typeof sessions.deleteSession === 'function' ? await sessions.deleteSession('claude', claudeSid2, { home }) : { ok: true };
    ok('AC-43 目标文件已被移走时返回 ok:false（不误删其它文件）', d8.ok === false, JSON.stringify(d8));

    // ⑦ 源码接线
    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-43 主进程注册 sessions:delete / trash:open 且 preload 暴露 sessionsDelete / openTrash',
      /ipcMain\.handle\('sessions:delete'/.test(mainSrc) && /ipcMain\.handle\('trash:open'/.test(mainSrc)
      && /sessionsDelete:/.test(preloadSrc) && /openTrash:/.test(preloadSrc));
    ok('AC-43 会话弹窗含行内删除图标（data-del-session）、详情删除键、废纸篓去向提示条与「打开废纸篓」按钮（FR-84 统一删除样式）',
      /data-del-session=/.test(appSrc) && !/data-swipe-del="session"/.test(appSrc) && /id="btnSessionDeleteDetail"/.test(htmlSrc) && !/id="modalConfirm"/.test(htmlSrc)
      && /id="sessionsNotice"/.test(htmlSrc) && /id="btnOpenTrash"/.test(htmlSrc)
      && /sessionsDelete\(/.test(appSrc) && /openTrash\(/.test(appSrc) && /移入废纸篓/.test(appSrc) && /移入废纸篓/.test(htmlSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-44 全界面弹窗：滚动锁定 + 可拖拽调整大小（FR-53） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-44 CSS：弹窗打开时锁定 body 滚动（modal-open → overflow hidden）',
      /(?:html|body)\.modal-open[^{]*\{[^}]*overflow:\s*hidden/.test(cssSrc) && /body\.modal-open[^{]*\{[^}]*overflow:\s*hidden/.test(cssSrc));
    ok('AC-44 CSS：.overlay 与 .modal-body 禁止滚动链穿透（overscroll-behavior: contain）',
      /\.overlay\s*\{[^}]*overscroll-behavior:\s*contain/.test(cssSrc) && /\.modal-body\s*\{[^}]*overscroll-behavior:\s*contain/.test(cssSrc));
    ok('AC-44 CSS：.modal 不再自身滚动（overflow: hidden），滚动交给 .modal-body',
      /\.modal\s*\{[^}]*overflow:\s*hidden/.test(cssSrc) && /\.modal-body\s*\{[^}]*overflow:\s*auto/.test(cssSrc));
    const dirs = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
    ok('AC-44 CSS：定义 .modal-resize-handle 与 8 个方向的把手样式与光标',
      /\.modal-resize-handle\s*\{/.test(cssSrc) && dirs.every((d) => new RegExp('\\.modal-resize-handle\\.dir-' + d + '\\s*\\{').test(cssSrc))
      && /cursor:\s*ns-resize/.test(cssSrc) && /cursor:\s*ew-resize/.test(cssSrc) && /cursor:\s*nwse-resize/.test(cssSrc) && /cursor:\s*nesw-resize/.test(cssSrc));
    ok('AC-44 CSS：.modal.resized 下内容区随弹窗伸展、底部按钮行贴底',
      /\.modal\.resized[^{]*\.modal-body\s*\{[^}]*display:\s*flex/.test(cssSrc)
      && /\.modal\.resized[^{]*\.md-body\s*\{[^}]*flex:\s*1/.test(cssSrc)
      && /\.modal\.resized[^{]*\.close-row\s*\{[^}]*margin-top:\s*auto/.test(cssSrc));
    ok('AC-44 JS：syncModalOpenState 通过 MutationObserver 监听全部 .overlay 并切换 body.modal-open',
      /function syncModalOpenState\(/.test(appSrc) && /new MutationObserver\(syncModalOpenState\)/.test(appSrc)
      && /classList\.toggle\('modal-open'/.test(appSrc) && /attributeFilter:\s*\['class'\]/.test(appSrc));
    ok('AC-44 JS：wheel 兜底监听为非 passive，无法继续滚动时 preventDefault（不带动外部页面）',
      /addEventListener\('wheel'/.test(appSrc) && /\{\s*passive:\s*false\s*\}/.test(appSrc)
      && /if\s*\(!canScroll\)\s*e\.preventDefault\(\)/.test(appSrc));
    ok('AC-44 JS：decorateModal 包裹 .modal-body 并创建 8 个方向把手，所有 .modal 均被初始化',
      /function decorateModal\(/.test(appSrc) && /modal-body/.test(appSrc) && /RESIZE_DIRS/.test(appSrc)
      && /\$\$\('\.modal'\)\.forEach\(decorateModal\)/.test(appSrc) && /function initModalBehavior\(/.test(appSrc)
      && /initModalBehavior\(\)/.test(appSrc));
    ok('AC-44 JS：拖拽调整大小（startModalResize）、尺寸持久化到 localStorage、双击复位、窗口缩放收敛',
      /function startModalResize\(/.test(appSrc) && /function applySavedModalGeometry\(/.test(appSrc) && /function resetModalGeometry\(/.test(appSrc)
      && /MODAL_SIZE_PREFIX = 'amh\.modalSize\.'/.test(appSrc) && /localStorage\.setItem\(modalStorageKey\(modal\)/.test(appSrc)
      && /localStorage\.removeItem\(modalStorageKey\(modal\)\)/.test(appSrc) && /dblclick/.test(appSrc)
      && /addEventListener\('resize'/.test(appSrc) && /MODAL_MIN_W/.test(appSrc) && /MODAL_MIN_H/.test(appSrc));
    ok('AC-44 JS：弹窗可按住标题 / 头部区域随意拖动（startModalDrag + isModalDragTarget），松手持久化位置与尺寸，双击标题复位',
      /function isModalDragTarget\(/.test(appSrc) && /function startModalDrag\(/.test(appSrc)
      && /modal\.addEventListener\('pointerdown', \(e\) => \{ if \(isModalDragTarget\(e\)\) startModalDrag\(e, modal\); \}\)/.test(appSrc)
      && /h2, \.sess-head/.test(appSrc) && /modal-dragging/.test(appSrc)
      && /modal\.style\.left = Math\.round\(left\) \+ 'px'/.test(appSrc) && /modal\.style\.top = Math\.round\(top\) \+ 'px'/.test(appSrc));
    ok('AC-44 CSS：标题 / 头部显示可拖动光标，拖动时禁止选中',
      /\.modal h2, \.modal \.sess-head\s*\{[^}]*cursor:\s*move/.test(cssSrc) && /body\.modal-dragging\s*\{[^}]*user-select:\s*none/.test(cssSrc));
    ok('AC-44 修复编辑态遮挡：.modal-body 子元素不收缩（flex-shrink: 0），Skill 编辑态隐藏安装来源区',
      /\.modal-body > \*\s*\{[^}]*flex-shrink:\s*0/.test(cssSrc) && /#modalSkill\.skill-editing #skillInstalls\s*\{[^}]*display:\s*none/.test(cssSrc)
      && /\$\('#modalSkill'\)\.classList\.toggle\('skill-editing', editing\)/.test(appSrc));
  }

  console.log('== AC-45 MCP 管理沿用「预览 + 实时编辑 + 保存即生效」约定（FR-54） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const readme = readSrc(root, 'README.md');
    const mcpSection = htmlSrc.slice(htmlSrc.indexOf('id="viewMcp"'), htmlSrc.indexOf('</section>', htmlSrc.indexOf('id="viewMcp"')));
    ok('AC-45 #viewMcp 占位界面文案标注交互约定「预览 + 实时编辑 + 保存即生效」',
      /预览 \+ 实时编辑 \+ 保存即生效/.test(mcpSection), mcpSection.slice(-260));
    ok('AC-45 Skill 详情与编辑自带记忆使用同一 .seg 分段控件模式与 renderDocInto 预览',
      /class="seg native-tabs" id="nativeTabs"/.test(htmlSrc) && /class="seg native-tabs" id="skillTabs"/.test(htmlSrc)
      && /renderDocInto\(\$\('#nativePreview'\)/.test(appSrc) && /renderDocInto\(\$\('#skillDetailBody'\)/.test(appSrc)
      && /function setNativeTab\(/.test(appSrc) && /function setSkillTab\(/.test(appSrc));
    ok('AC-45 README 记录「预览 + 实时编辑 + 保存即生效」约定（含后续 MCP 管理）',
      /预览 \+ 实时编辑 \+ 保存即生效/.test(readme) && /MCP/.test(readme));
  }

  console.log('== AC-46 一键部署脚本 npm run deploy（FR-55） ==');
  {
    const root = path.join(__dirname, '..');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const deployPath = path.join(root, 'scripts', 'deploy-local.js');
    const deploySrc = fs.existsSync(deployPath) ? fs.readFileSync(deployPath, 'utf8') : '';
    const agentsSrc = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    const readme = readSrc(root, 'README.md');
    ok('AC-46 package.json 定义 deploy 脚本指向 scripts/deploy-local.js',
      !!pkg.scripts && pkg.scripts.deploy === 'node scripts/deploy-local.js' && fs.existsSync(deployPath));
    let deploy = null;
    try { deploy = require(deployPath); } catch (e) { deploy = null; }
    ok('AC-46 deploy-local 导出 parseArgs 并支持 --dry-run / --no-open / --skip-build / --app=',
      !!deploy && typeof deploy.parseArgs === 'function'
      && deploy.parseArgs(['--dry-run']).dryRun === true && deploy.parseArgs(['--no-open']).open === false
      && deploy.parseArgs(['--skip-build']).skipBuild === true
      && deploy.parseArgs(['--app=/tmp/MyApp.app']).target === '/tmp/MyApp.app'
      && deploy.parseArgs([]).target === '/Applications/AgentNexus.app'
      && /--help/.test(deploy.usage()));
    ok('AC-46 脚本包含退出旧版（pgrep/kill）→ 构建（npm run build）→ 替换（cpSync）→ 启动（open）完整流程',
      /pgrep/.test(deploySrc) && /SIGTERM/.test(deploySrc) && /SIGKILL/.test(deploySrc)
      && /\['run', 'build'\]/.test(deploySrc) && /fs\.cpSync\(built, target/.test(deploySrc)
      && /spawn\('open'/.test(deploySrc) && /ELECTRON_RUN_AS_NODE/.test(deploySrc));
    if (REAL_PLATFORM === 'darwin') {
      const r = spawnSync(process.execPath, [deployPath, '--dry-run'], { cwd: root, encoding: 'utf8', timeout: 15000 });
      const out = String(r.stdout || '') + String(r.stderr || '');
      ok('AC-46 --dry-run 正常退出并打印 退出旧版 / 构建 / 替换 / 启动 四步',
        r.status === 0 && /退出旧版/.test(out) && /npm run build/.test(out) && /替换安装版/.test(out) && /启动/.test(out), out.slice(0, 300));
    }
    ok('AC-46 AGENTS.md 与 README 记录一键部署约定（npm run deploy）',
      /npm run deploy/.test(agentsSrc) && /scripts\/deploy-local\.js/.test(agentsSrc) && /npm run deploy/.test(readme) && /--dry-run/.test(readme));
  }

  // ---------- MCP 管理（Task 22 / 23，FR-56 ~ FR-62） ----------
  const mkMcpFixture = () => {
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    w(path.join(home, '.claude.json'), JSON.stringify({
      theme: 'dark',
      projects: { '/tmp/proj': { mcpServers: {} } },
      mcpServers: {
        filesystem: { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'], env: { FS_TOKEN: 'claude-secret-123', ROOT: '/tmp' } },
        'remote-http': { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer claude-header-secret' } }
      }
    }, null, 2) + '\n');
    w(path.join(home, '.codex', 'config.toml'), [
      'model = "gpt-6-astra"',
      'notify = ["/usr/bin/true", "turn-ended"]',
      '',
      '# 内置 MCP（保留注释）',
      '[mcp_servers.node_repl]',
      'args = []',
      'command = "/Applications/ChatGPT.app/node_repl"',
      'startup_timeout_sec = 120',
      '',
      '[mcp_servers.node_repl.env]',
      'NODE_REPL_NODE_PATH = "/Applications/ChatGPT.app/node"',
      'CODEX_HOME = "/tmp/.codex"',
      '',
      '[mcp_servers.filesystem]',
      'command = "npx"',
      'args = ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"]',
      'enabled = true',
      '',
      '[mcp_servers.filesystem.env]',
      'FS_TOKEN = "codex-secret-456"',
      ''
    ].join('\n'));
    w(path.join(home, '.config', 'opencode', 'opencode.json'), JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      model: 'deepseek/x',
      mcp: {
        filesystem: { type: 'local', command: ['npx', '-y', '@modelcontextprotocol/server-filesystem', '/tmp'], environment: { FS_TOKEN: 'opencode-secret-789' }, enabled: true },
        'opencode-remote': { type: 'remote', url: 'https://remote.example.com/mcp', headers: { 'X-Api-Key': 'opencode-header-secret' }, enabled: false }
      }
    }, null, 2) + '\n');
    w(path.join(home, '.copilot', 'mcp-config.json'), JSON.stringify({
      mcpServers: { filesystem: { type: 'local', command: 'bunx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'], env: { FS_TOKEN: 'copilot-secret-000' }, tools: ['*'] } }
    }, null, 2) + '\n');
    w(path.join(home, '.workbuddy-ai', 'mcp.json'), JSON.stringify({
      mcpServers: {
        designkit: { type: 'http', url: 'https://designkitmcp.designkit.com/mcp/workbuddy', timeout: 180000, disabled: false },
        filesystem: { type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'], env: { FS_TOKEN: 'wb-secret-111' }, disabled: true }
      }
    }, null, 2) + '\n');
    w(path.join(home, '.workbuddy', 'mcp.json'), JSON.stringify({
      mcpServers: { designkit: { type: 'http', url: 'https://designkitmcp.designkit.com/mcp/workbuddy', timeout: 180000, disabled: false } }
    }, null, 2) + '\n');
    w(path.join(home, '.codebuddy', 'mcp.json'), '{\n  "mcpServers": {}\n}\n');
    return home;
  };
  const mkMemoryDir = (home) => { const d = path.join(home, 'memory'); fs.mkdirSync(d, { recursive: true }); return d; };

  console.log('== AC-47 MCP 扫描与同名合并（FR-56） ==');
  {
    let mcp = null;
    try { mcp = require('../src/lib/mcp'); } catch (e) { mcp = null; }
    const home = mkMcpFixture();
    const res = mcp ? mcp.listMcpServers({ home }) : { ok: false, servers: [], agents: [] };
    const byKey = (k) => (res.servers || []).find((s) => s.key === k);
    const fs1 = byKey('filesystem');
    ok('AC-47 listMcpServers 扫描 7 个已核对 Agent 配置并按名称合并',
      res.ok === true && res.total === 5 && res.sourceTotal === 10 && res.enabledCount === 4
      && ['claude', 'codex', 'opencode', 'copilot', 'workbuddy-ai', 'workbuddy'].every((id) => (res.agents || []).some((a) => a.id === id)),
      JSON.stringify({ ok: res.ok, total: res.total, sourceTotal: res.sourceTotal, enabledCount: res.enabledCount, agents: (res.agents || []).map((a) => a.id) }));
    ok('AC-47 filesystem 跨 5 个 Agent 合并为一条，transport=stdio、command=npx、envKeys 只含键名',
      !!fs1 && fs1.installs.length === 5 && fs1.transport === 'stdio' && fs1.command === 'npx'
      && fs1.envKeys.includes('FS_TOKEN') && fs1.envKeys.includes('ROOT')
      && fs1.installs.some((i) => i.agentId === 'claude') && fs1.installs.some((i) => i.agentId === 'workbuddy-ai' && i.enabled === false),
      JSON.stringify(fs1 && { installs: fs1.installs.length, transport: fs1.transport, command: fs1.command, envKeys: fs1.envKeys }));
    ok('AC-47 返回结果（含 JSON 字符串）不出现任何 env / header 的密钥值',
      !/claude-secret-123|codex-secret-456|opencode-secret-789|copilot-secret-000|wb-secret-111|claude-header-secret|opencode-header-secret/.test(JSON.stringify(res)));
    ok('AC-47 同名但命令不同（copilot 用 bunx）标 conflict:true；配置一致的不标',
      !!fs1 && fs1.conflict === true && byKey('designkit') && byKey('designkit').conflict === false, JSON.stringify({ fs: fs1 && fs1.conflict }));
    const dk = byKey('designkit');
    ok('AC-47 designkit（http 远程）合并 workbuddy-ai 与 workbuddy 两个来源',
      !!dk && dk.transport === 'http' && dk.installs.length === 2 && dk.url === 'https://designkitmcp.designkit.com/mcp/workbuddy'
      && dk.agents.map((a) => a.id).sort().join(',') === 'workbuddy,workbuddy-ai', JSON.stringify(dk && { t: dk.transport, n: dk.installs.length, url: dk.url }));
    const nr = byKey('node_repl');
    ok('AC-47 Codex 内置 node_repl 标记 builtin:true；designkit 为 builtin:false',
      !!nr && nr.builtin === true && nr.installs.length === 1 && nr.installs[0].agentId === 'codex' && dk && dk.builtin === false, JSON.stringify(nr && { builtin: nr.builtin }));
    const rh = byKey('remote-http');
    const or = byKey('opencode-remote');
    ok('AC-47 远程 http 条目识别 transport/url/headerKeys；OpenCode enabled:false 正确读出',
      !!rh && rh.transport === 'http' && rh.headerKeys.includes('Authorization') && rh.installs[0].enabled === true
      && !!or && or.transport === 'http' && or.headerKeys.includes('X-Api-Key') && or.installs[0].enabled === false,
      JSON.stringify({ rh: rh && rh.headerKeys, or: or && or.installs.map((i) => i.enabled) }));
    ok('AC-47 MCP_AGENTS 含 7 个已核对 Agent 且每条有 file/format/rootKey/shape',
      !!mcp && Array.isArray(mcp.MCP_AGENTS) && mcp.MCP_AGENTS.length >= 15
      && ['claude', 'codex', 'opencode', 'copilot', 'codebuddy', 'workbuddy-ai', 'workbuddy'].every((id) => {
        const a = mcp.MCP_AGENTS.find((x) => x.id === id);
        return a && a.verified === true && a.file && a.format && a.rootKey && a.shape;
      })
      && mcp.MCP_AGENTS.every((a) => a.id && a.name && a.file && a.format && a.rootKey && a.shape));
    // 损坏的配置不抛异常
    const homeBad = mkHome();
    fs.mkdirSync(path.join(homeBad, '.kiro', 'settings'), { recursive: true });
    fs.writeFileSync(path.join(homeBad, '.kiro', 'settings', 'mcp.json'), '{broken', 'utf8');
    const resBad = mcp ? mcp.listMcpServers({ home: homeBad }) : { ok: false };
    ok('AC-47 非法 JSON 配置不抛异常：ok 仍为 true 并记入 errors',
      resBad.ok === true && Array.isArray(resBad.errors) && resBad.errors.some((e) => e.agentId === 'kiro'), JSON.stringify(resBad.errors));
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(homeBad, { recursive: true, force: true });
  }

  console.log('== AC-48 MCP 详情预览与实时编辑写回（FR-57） ==');
  {
    const mcp = require('../src/lib/mcp');
    const home = mkMcpFixture();
    const memoryDir = mkMemoryDir(home);
    const rd = mcp.readMcpServer('filesystem', { home });
    const instOf = (r, id) => (r.installs || []).find((i) => i.agentId === id);
    const claudeInst = instOf(rd, 'claude');
    const codexInst = instOf(rd, 'codex');
    ok('AC-48 readMcpServer 返回每个来源的原文 text 与打码 maskedText',
      rd.ok === true && rd.installs.length === 5
      && claudeInst.text.includes('claude-secret-123') && claudeInst.maskedText.includes('FS_TOKEN')
      && !claudeInst.maskedText.includes('claude-secret-123') && claudeInst.maskedText.includes('••••••')
      && codexInst.text.includes('[mcp_servers.filesystem]') && codexInst.text.includes('codex-secret-456')
      && !codexInst.maskedText.includes('codex-secret-456') && codexInst.maskedText.includes('FS_TOKEN'),
      JSON.stringify({ claudeMasked: claudeInst && claudeInst.maskedText.slice(0, 200), codexMasked: codexInst && codexInst.maskedText.slice(0, 200) }));

    const newClaudeRaw = JSON.stringify({ type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp', '--ro'], env: { FS_TOKEN: 'new-secret' } }, null, 2);
    const w1 = mcp.writeMcpServer('filesystem', { agentId: 'claude', rawText: newClaudeRaw }, { home, memoryDir });
    const claudeJson = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    ok('AC-48 编辑 Claude JSON 条目写回：目标条目更新，同文件其它键与其它 MCP 条目不变，写前备份',
      w1.ok === true && w1.written.length === 1 && w1.written[0].agentId === 'claude'
      && claudeJson.theme === 'dark' && claudeJson.projects['/tmp/proj'].mcpServers
      && claudeJson.mcpServers['remote-http'].url === 'https://mcp.example.com/mcp'
      && claudeJson.mcpServers.filesystem.args.includes('--ro') && claudeJson.mcpServers.filesystem.env.FS_TOKEN === 'new-secret'
      && fs.existsSync(path.join(memoryDir, 'MCP', '.backups', 'claude')) && fs.readdirSync(path.join(memoryDir, 'MCP', '.backups', 'claude')).length >= 1,
      JSON.stringify(w1));

    const newCodexFrag = [
      '[mcp_servers.filesystem]',
      'command = "npx"',
      'args = ["-y", "@modelcontextprotocol/server-filesystem", "/tmp", "--codex"]',
      '',
      '[mcp_servers.filesystem.env]',
      'FS_TOKEN = "codex-new"',
      ''
    ].join('\n');
    const w2 = mcp.writeMcpServer('filesystem', { agentId: 'codex', rawText: newCodexFrag }, { home, memoryDir });
    const tomlText = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    ok('AC-48 编辑 Codex TOML 片段写回：其它段落 / 注释 / node_repl 原样保留，目标块被替换',
      w2.ok === true && tomlText.includes('model = "gpt-6-astra"') && tomlText.includes('notify = ["/usr/bin/true", "turn-ended"]')
      && tomlText.includes('# 内置 MCP（保留注释）') && tomlText.includes('[mcp_servers.node_repl]')
      && tomlText.includes('NODE_REPL_NODE_PATH = "/Applications/ChatGPT.app/node"')
      && tomlText.includes('--codex') && tomlText.includes('FS_TOKEN = "codex-new"') && !tomlText.includes('codex-secret-456')
      && tomlText.split('[mcp_servers.filesystem]').length === 2, JSON.stringify({ ok: w2.ok, err: w2.error }));

    const beforeJson = fs.readFileSync(path.join(home, '.claude.json'), 'utf8');
    const beforeToml = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    const wBad1 = mcp.writeMcpServer('filesystem', { agentId: 'claude', rawText: '{bad json' }, { home, memoryDir });
    const wBad2 = mcp.writeMcpServer('filesystem', { agentId: 'codex', rawText: '[mcp_servers.filesystem]\ncommand = ' }, { home, memoryDir });
    ok('AC-48 非法 JSON / 非法 TOML 拒绝保存且原文件不变',
      wBad1.ok === false && wBad2.ok === false && fs.readFileSync(path.join(home, '.claude.json'), 'utf8') === beforeJson
      && fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8') === beforeToml, JSON.stringify({ wBad1: wBad1.error, wBad2: wBad2.error }));

    const allRaw = JSON.stringify({ type: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp', '--all'], env: { FS_TOKEN: 'all-secret' } }, null, 2);
    const wAll = mcp.writeMcpServer('filesystem', { agentId: 'claude', rawText: allRaw, scope: 'all' }, { home, memoryDir });
    const claude2 = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    const opencode2 = JSON.parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.json'), 'utf8'));
    const copilot2 = JSON.parse(fs.readFileSync(path.join(home, '.copilot', 'mcp-config.json'), 'utf8'));
    const wbAi2 = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    const toml2 = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    ok('AC-48 scope=all：各来源按原生格式同步更新（JSON / TOML / OpenCode local / Copilot），原禁用状态保留',
      wAll.ok === true && wAll.written.length === 5
      && claude2.mcpServers.filesystem.args.includes('--all')
      && toml2.includes('--all') && toml2.includes('all-secret')
      && opencode2.mcp.filesystem.command.includes('--all') && opencode2.mcp.filesystem.environment.FS_TOKEN === 'all-secret'
      && copilot2.mcpServers.filesystem.args.includes('--all')
      && wbAi2.mcpServers.filesystem.args.includes('--all') && wbAi2.mcpServers.filesystem.disabled === true,
      JSON.stringify({ ok: wAll.ok, n: wAll.written && wAll.written.length, wb: wbAi2.mcpServers.filesystem, err: wAll.error }));

    const rd2 = mcp.readMcpServer('filesystem', { home });
    ok('AC-48 保存后 readMcpServer / listMcpServers 立即返回新内容',
      rd2.ok === true && rd2.installs.find((i) => i.agentId === 'claude').text.includes('--all')
      && mcp.listMcpServers({ home }).servers.find((s) => s.key === 'filesystem').installs.length === 5);
    ok('AC-48 不存在 key / 未知 agent 返回 ok:false',
      mcp.readMcpServer('no-such', { home }).ok === false
      && mcp.writeMcpServer('filesystem', { agentId: 'not-agent', rawText: allRaw }, { home, memoryDir }).ok === false
      && mcp.writeMcpServer('no-such', { agentId: 'claude', rawText: allRaw }, { home, memoryDir }).ok === false);
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-49 MCP 启停（按 Agent 原生字段，FR-58） ==');
  {
    const mcp = require('../src/lib/mcp');
    const home = mkMcpFixture();
    const memoryDir = mkMemoryDir(home);
    const t1 = mcp.setMcpEnabled('filesystem', 'codex', false, { home, memoryDir });
    const toml1 = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    const codexBlock = (toml1.match(/\[mcp_servers\.filesystem\]([\s\S]*?)(?=\n\[|$)/) || ['', ''])[1];
    ok('AC-49 Codex 停用：在 [mcp_servers.filesystem] 写入 enabled = false，其它内容不变',
      t1.ok === true && /enabled = false/.test(codexBlock) && toml1.includes('[mcp_servers.node_repl]') && toml1.includes('model = "gpt-6-astra"'),
      JSON.stringify({ t1, codexBlock }));
    ok('AC-49 listMcpServers 立即反映 Codex 已停用',
      mcp.listMcpServers({ home }).servers.find((s) => s.key === 'filesystem').installs.find((i) => i.agentId === 'codex').enabled === false);
    const t2 = mcp.setMcpEnabled('filesystem', 'codex', true, { home, memoryDir });
    const toml2 = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    ok('AC-49 Codex 重新启用：移除 enabled = false，恢复为启用',
      t2.ok === true && !/enabled = false/.test((toml2.match(/\[mcp_servers\.filesystem\]([\s\S]*?)(?=\n\[|$)/) || ['', ''])[1])
      && mcp.listMcpServers({ home }).servers.find((s) => s.key === 'filesystem').installs.find((i) => i.agentId === 'codex').enabled === true);

    const t3 = mcp.setMcpEnabled('filesystem', 'opencode', false, { home, memoryDir });
    const oc = JSON.parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.json'), 'utf8'));
    ok('AC-49 OpenCode 停用：enabled=false，其它键不变',
      t3.ok === true && oc.mcp.filesystem.enabled === false && oc.model === 'deepseek/x' && oc.mcp['opencode-remote'].url === 'https://remote.example.com/mcp', JSON.stringify(t3));
    const t4 = mcp.setMcpEnabled('filesystem', 'opencode', true, { home, memoryDir });
    ok('AC-49 OpenCode 启用：enabled=true', t4.ok === true && JSON.parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.json'), 'utf8')).mcp.filesystem.enabled === true);

    const t5 = mcp.setMcpEnabled('filesystem', 'workbuddy-ai', true, { home, memoryDir });
    const wb1 = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    const t6 = mcp.setMcpEnabled('filesystem', 'workbuddy-ai', false, { home, memoryDir });
    const wb2 = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    ok('AC-49 WorkBuddy 国际版启用 → disabled:false，停用 → disabled:true，designkit 不受影响',
      t5.ok === true && wb1.mcpServers.filesystem.disabled === false && t6.ok === true && wb2.mcpServers.filesystem.disabled === true
      && wb2.mcpServers.designkit.url === 'https://designkitmcp.designkit.com/mcp/workbuddy', JSON.stringify({ t5, t6 }));

    const beforeClaude = fs.readFileSync(path.join(home, '.claude.json'), 'utf8');
    const t7 = mcp.setMcpEnabled('filesystem', 'claude', false, { home, memoryDir });
    ok('AC-49 Claude Code 无原生启停字段：返回 ok:false 且不改文件',
      t7.ok === false && /不支持/.test(t7.error || '') && fs.readFileSync(path.join(home, '.claude.json'), 'utf8') === beforeClaude, JSON.stringify(t7));
    ok('AC-49 未知 key / 未知 agent 返回 ok:false',
      mcp.setMcpEnabled('no-such', 'codex', false, { home, memoryDir }).ok === false
      && mcp.setMcpEnabled('filesystem', 'not-agent', false, { home, memoryDir }).ok === false);
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-50 新增 MCP 服务器 + 总库 + 分发到多个 Agent（FR-59） ==');
  {
    const mcp = require('../src/lib/mcp');
    const home = mkMcpFixture();
    const memoryDir = mkMemoryDir(home);
    const def = { transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_TOKEN: 'ghp_test_secret_value' } };
    const r1 = mcp.saveMcpServer({ name: 'github', definition: def, targets: ['claude', 'codex', 'opencode', 'workbuddy-ai'] }, { home, memoryDir });
    const hub = JSON.parse(fs.readFileSync(path.join(memoryDir, 'MCP', 'servers.json'), 'utf8'));
    const claude = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    const toml = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    const oc = JSON.parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.json'), 'utf8'));
    const wbAi = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    ok('AC-50 saveMcpServer 保存到 MCP 总库 <memoryDir>/MCP/servers.json',
      r1.ok === true && hub.version === 1 && hub.servers.github.transport === 'stdio' && hub.servers.github.command === 'npx'
      && hub.servers.github.env.GITHUB_TOKEN === 'ghp_test_secret_value' && r1.hubPath === path.join(memoryDir, 'MCP', 'servers.json'), JSON.stringify({ ok: r1.ok, hubPath: r1.hubPath }));
    ok('AC-50 写入 Claude JSON（type/command/args/env）且原有条目与设置不变',
      claude.mcpServers.github && claude.mcpServers.github.type === 'stdio' && claude.mcpServers.github.command === 'npx'
      && claude.mcpServers.github.env.GITHUB_TOKEN === 'ghp_test_secret_value'
      && claude.theme === 'dark' && claude.mcpServers['remote-http'].url === 'https://mcp.example.com/mcp');
    ok('AC-50 写入 Codex TOML（[mcp_servers.github] + [mcp_servers.github.env]）且原段落保留',
      /\[mcp_servers\.github\]/.test(toml) && /command = "npx"/.test(toml) && /@modelcontextprotocol\/server-github/.test(toml)
      && /\[mcp_servers\.github\.env\]/.test(toml) && /GITHUB_TOKEN = "ghp_test_secret_value"/.test(toml)
      && toml.includes('[mcp_servers.node_repl]') && toml.includes('model = "gpt-6-astra"'), toml.slice(-400));
    ok('AC-50 写入 OpenCode（type:local, command 数组, environment）与 WorkBuddy（type:stdio）',
      oc.mcp.github && oc.mcp.github.type === 'local' && Array.isArray(oc.mcp.github.command)
      && oc.mcp.github.command[0] === 'npx' && oc.mcp.github.command.includes('@modelcontextprotocol/server-github')
      && oc.mcp.github.environment.GITHUB_TOKEN === 'ghp_test_secret_value'
      && wbAi.mcpServers.github && wbAi.mcpServers.github.type === 'stdio' && wbAi.mcpServers.github.args.includes('@modelcontextprotocol/server-github'),
      JSON.stringify({ oc: oc.mcp.github, wb: wbAi.mcpServers.github }));
    ok('AC-50 写前备份到 <memoryDir>/MCP/.backups/<agentId>/',
      ['claude', 'codex', 'opencode', 'workbuddy-ai'].every((id) => fs.existsSync(path.join(memoryDir, 'MCP', '.backups', id)) && fs.readdirSync(path.join(memoryDir, 'MCP', '.backups', id)).length >= 1));

    const rRemote = mcp.saveMcpServer({ name: 'notion', definition: { transport: 'http', url: 'https://mcp.notion.com/mcp', headers: { Authorization: 'Bearer notion-secret' } }, targets: ['workbuddy-ai', 'codex', 'opencode'] }, { home, memoryDir });
    const wbAi2 = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    const toml2 = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    const oc2 = JSON.parse(fs.readFileSync(path.join(home, '.config', 'opencode', 'opencode.json'), 'utf8'));
    ok('AC-50 远程 http 定义写入：WorkBuddy（type:http,url,headers）、Codex（url + http_headers）、OpenCode（type:remote）',
      rRemote.ok === true && wbAi2.mcpServers.notion.type === 'http' && wbAi2.mcpServers.notion.url === 'https://mcp.notion.com/mcp'
      && wbAi2.mcpServers.notion.headers.Authorization === 'Bearer notion-secret'
      && /\[mcp_servers\.notion\]/.test(toml2) && /url = "https:\/\/mcp\.notion\.com\/mcp"/.test(toml2) && /\[mcp_servers\.notion\.http_headers\]/.test(toml2)
      && oc2.mcp.notion.type === 'remote' && oc2.mcp.notion.url === 'https://mcp.notion.com/mcp' && oc2.mcp.notion.headers.Authorization === 'Bearer notion-secret',
      JSON.stringify({ wb: wbAi2.mcpServers.notion, err: rRemote.error }));

    const r2 = mcp.saveMcpServer({ name: 'github', definition: def, targets: ['claude', 'codex', 'opencode', 'workbuddy-ai'] }, { home, memoryDir });
    ok('AC-50 相同定义再次保存幂等：全部 skipped',
      r2.ok === true && r2.installed.length === 4 && r2.installed.every((x) => x.action === 'skipped'), JSON.stringify(r2.installed));
    const defV2 = { transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github', '--v2'], env: { GITHUB_TOKEN: 'ghp_test_secret_value' } };
    const r3 = mcp.saveMcpServer({ name: 'github', definition: defV2, targets: ['claude'] }, { home, memoryDir });
    const claude3 = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    ok('AC-50 定义变更后保存：备份旧文件并更新为 updated',
      r3.ok === true && r3.installed[0].action === 'updated' && !!r3.installed[0].backedUpTo
      && claude3.mcpServers.github.args.includes('--v2'), JSON.stringify(r3.installed));

    const beforeCopilot = fs.readFileSync(path.join(home, '.copilot', 'mcp-config.json'), 'utf8');
    const r4 = mcp.saveMcpServer({ name: 'hub-only', definition: { transport: 'sse', url: 'https://sse.example.com/mcp' }, targets: [] }, { home, memoryDir });
    ok('AC-50 targets 为空时只写总库，不改任何 Agent 配置',
      r4.ok === true && r4.installed.length === 0 && fs.readFileSync(path.join(home, '.copilot', 'mcp-config.json'), 'utf8') === beforeCopilot
      && JSON.parse(fs.readFileSync(path.join(memoryDir, 'MCP', 'servers.json'), 'utf8')).servers['hub-only'].transport === 'sse', JSON.stringify(r4));
    ok('AC-50 非法名称 / stdio 缺命令 / 远程缺 URL / 未知目标 被拒绝',
      mcp.saveMcpServer({ name: 'bad name/x', definition: def, targets: ['claude'] }, { home, memoryDir }).ok === false
      && mcp.saveMcpServer({ name: 'nocmd', definition: { transport: 'stdio', args: [] }, targets: ['claude'] }, { home, memoryDir }).ok === false
      && mcp.saveMcpServer({ name: 'nourl', definition: { transport: 'http' }, targets: ['claude'] }, { home, memoryDir }).ok === false
      && mcp.saveMcpServer({ name: 'bad-target', definition: def, targets: ['not-agent'] }, { home, memoryDir }).ok === false);
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-51 MCP 同步到其他 Agent（FR-59） ==');
  {
    const mcp = require('../src/lib/mcp');
    const home = mkMcpFixture();
    const memoryDir = mkMemoryDir(home);
    const def = { transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: { GITHUB_TOKEN: 'ghp_test_secret_value' } };
    mcp.saveMcpServer({ name: 'github', definition: def, targets: ['claude'] }, { home, memoryDir });
    const s1 = mcp.syncMcpServer('github', ['copilot', 'codebuddy'], { home, memoryDir });
    const copilot = JSON.parse(fs.readFileSync(path.join(home, '.copilot', 'mcp-config.json'), 'utf8'));
    const cbuddy = JSON.parse(fs.readFileSync(path.join(home, '.codebuddy', 'mcp.json'), 'utf8'));
    const listed = mcp.listMcpServers({ home }).servers.find((s) => s.key === 'github');
    ok('AC-51 syncMcpServer 把总库定义同步到新 Agent（Copilot local / CodeBuddy stdio），来源数增加',
      s1.ok === true && s1.installed.length === 2 && s1.installed.every((x) => x.action === 'installed')
      && copilot.mcpServers.github && copilot.mcpServers.github.type === 'local' && copilot.mcpServers.github.command === 'npx'
      && copilot.mcpServers.filesystem.command === 'bunx'
      && cbuddy.mcpServers.github && cbuddy.mcpServers.github.type === 'stdio' && cbuddy.mcpServers.github.env.GITHUB_TOKEN === 'ghp_test_secret_value'
      && listed && listed.installs.length === 3, JSON.stringify({ s1, n: listed && listed.installs.length }));
    const s2 = mcp.syncMcpServer('github', ['copilot', 'codebuddy'], { home, memoryDir });
    ok('AC-51 再次同步幂等（全部 skipped）', s2.ok === true && s2.installed.every((x) => x.action === 'skipped'), JSON.stringify(s2.installed));
    mcp.saveMcpServer({ name: 'github', definition: { transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github', '--sync'], env: { GITHUB_TOKEN: 'ghp_test_secret_value' } }, targets: [] }, { home, memoryDir });
    const s3 = mcp.syncMcpServer('github', ['claude'], { home, memoryDir });
    const claude = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    ok('AC-51 总库定义更新后同步：目标不同则备份并更新为 updated',
      s3.ok === true && s3.installed[0].action === 'updated' && !!s3.installed[0].backedUpTo && claude.mcpServers.github.args.includes('--sync'), JSON.stringify(s3.installed));
    const s4 = mcp.syncMcpServer('designkit', ['claude'], { home, memoryDir });
    const claude2 = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    ok('AC-51 总库没有的条目（designkit）按已扫描到的定义同步到新 Agent',
      s4.ok === true && claude2.mcpServers.designkit && claude2.mcpServers.designkit.type === 'http'
      && claude2.mcpServers.designkit.url === 'https://designkitmcp.designkit.com/mcp/workbuddy', JSON.stringify({ s4, dk: claude2.mcpServers.designkit }));
    ok('AC-51 不存在的 key / 未选目标返回 ok:false',
      mcp.syncMcpServer('no-such', ['claude'], { home, memoryDir }).ok === false && mcp.syncMcpServer('github', [], { home, memoryDir }).ok === false);
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-52 MCP 按位置删除：条目直接移入废纸篓（FR-60） ==');
  {
    const mcp = require('../src/lib/mcp');
    const home = mkMcpFixture();
    const memoryDir = mkMemoryDir(home);
    const trashDir = path.join(home, '.Trash');
    const d1 = await mcp.deleteMcpServer('designkit', { home, memoryDir, targets: ['workbuddy-ai'] });
    const wbAi = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    const wb = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy', 'mcp.json'), 'utf8'));
    let snap = null;
    try { snap = JSON.parse(fs.readFileSync(d1.deleted[0].trashedTo, 'utf8')); } catch (e) { snap = null; }
    ok('AC-52 只删 workbuddy-ai：配置移除该条目、同文件其它条目保留、另一来源保留、remaining 指向 workbuddy',
      d1.ok === true && d1.deleted.length === 1 && d1.deleted[0].agentId === 'workbuddy-ai'
      && String(d1.deleted[0].trashedTo).startsWith(trashDir) && fs.existsSync(d1.deleted[0].trashedTo)
      && !wbAi.mcpServers.designkit && wbAi.mcpServers.filesystem && wb.mcpServers.designkit
      && d1.remaining && d1.remaining.agentIds.join(',') === 'workbuddy' && d1.trashDir === trashDir, JSON.stringify({ d1, wbAi: Object.keys(wbAi.mcpServers) }));
    ok('AC-52 回收文件是 mcp-<name>@<agentId>.json，只含被删条目 + 所在文件 / 格式 / 删除时间（不含整个配置文件）',
      !!snap && snap.kind === 'agent-memory-hub.mcp-trash' && snap.name === 'designkit' && snap.agentId === 'workbuddy-ai'
      && snap.format === 'json' && snap.rootKey === 'mcpServers' && !!snap.deletedAt
      && String(snap.configPath).endsWith(path.join('.workbuddy-ai', 'mcp.json'))
      && snap.raw && snap.raw.url === 'https://designkitmcp.designkit.com/mcp/workbuddy' && snap.raw.timeout === 180000
      && !('filesystem' in snap.raw) && !('mcpServers' in snap.raw) && path.basename(d1.deleted[0].trashedTo) === 'mcp-designkit@workbuddy-ai.json',
      JSON.stringify(snap));
    ok('AC-52 删除前安全备份到 <memoryDir>/MCP/.backups/workbuddy-ai/',
      fs.existsSync(path.join(memoryDir, 'MCP', '.backups', 'workbuddy-ai')) && fs.readdirSync(path.join(memoryDir, 'MCP', '.backups', 'workbuddy-ai')).length >= 1);

    const d2 = await mcp.deleteMcpServer('designkit', { home, memoryDir, targets: 'all' });
    ok('AC-52 删除全部位置：remaining 为 null，listMcpServers 不再包含 designkit，废纸篓有回收文件',
      d2.ok === true && d2.deleted.length === 1 && d2.remaining === null
      && !mcp.listMcpServers({ home }).servers.some((s) => s.key === 'designkit')
      && fs.readdirSync(trashDir).some((n) => n.startsWith('mcp-designkit@workbuddy')), JSON.stringify(d2));

    const d3 = await mcp.deleteMcpServer('filesystem', { home, memoryDir, targets: ['codex'] });
    const tomlAfter = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    let snap3 = null;
    try { snap3 = JSON.parse(fs.readFileSync(d3.deleted[0].trashedTo, 'utf8')); } catch (e) { snap3 = null; }
    ok('AC-52 删除 Codex TOML 条目：回收文件 format=toml 且 raw 为原始片段；配置文件其它段落保留',
      d3.ok === true && d3.deleted[0].agentId === 'codex' && !!snap3 && snap3.format === 'toml'
      && typeof snap3.raw === 'string' && snap3.raw.includes('[mcp_servers.filesystem]') && snap3.raw.includes('codex-secret-456')
      && !tomlAfter.includes('[mcp_servers.filesystem]') && tomlAfter.includes('[mcp_servers.node_repl]')
      && tomlAfter.includes('model = "gpt-6-astra"') && tomlAfter.includes('# 内置 MCP（保留注释）'), JSON.stringify({ snap3: snap3 && snap3.raw && snap3.raw.slice(0, 80), err: d3.error }));

    const before = fs.readFileSync(path.join(home, '.claude.json'), 'utf8');
    const trashBefore = fs.readdirSync(trashDir).sort().join(',');
    const d4 = await mcp.deleteMcpServer('filesystem', { home, memoryDir, targets: ['trae'] });
    const d5 = await mcp.deleteMcpServer('no-such', { home, memoryDir, targets: 'all' });
    const d6 = await mcp.deleteMcpServer('filesystem', { home, memoryDir, targets: [] });
    ok('AC-52 未安装 target / 不存在 key / 未选位置：ok:false 且不改文件、不产生回收文件',
      d4.ok === false && d5.ok === false && d6.ok === false
      && fs.readFileSync(path.join(home, '.claude.json'), 'utf8') === before
      && fs.readdirSync(trashDir).sort().join(',') === trashBefore, JSON.stringify({ d4: d4.error, d5: d5.error, d6: d6.error }));

    // 写回失败：撤回回收文件 + 配置回滚
    const beforeClaude = fs.readFileSync(path.join(home, '.claude.json'), 'utf8');
    const trashBefore2 = fs.readdirSync(trashDir).sort().join(',');
    const d7 = await mcp.deleteMcpServer('remote-http', { home, memoryDir, targets: ['claude'], writeText: () => { throw new Error('disk full'); } });
    ok('AC-52 配置写回失败：回收文件被撤回、配置文件回滚、记入 failed',
      d7.ok === false && d7.failed && d7.failed.length === 1 && /disk full/.test(d7.failed[0].error || '')
      && fs.readFileSync(path.join(home, '.claude.json'), 'utf8') === beforeClaude
      && fs.readdirSync(trashDir).sort().join(',') === trashBefore2, JSON.stringify(d7));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-54 MCP 废纸篓还原（FR-60） ==');
  {
    const mcp = require('../src/lib/mcp');
    const home = mkMcpFixture();
    const memoryDir = mkMemoryDir(home);
    const d1 = await mcp.deleteMcpServer('designkit', { home, memoryDir, targets: ['workbuddy-ai'] });
    const trashPath = d1.deleted[0].trashedTo;
    const list1 = mcp.listMcpTrash({ home });
    ok('AC-54 listMcpTrash 列出废纸篓中的 MCP 回收文件（name / agentId / configPath / format / raw / trashPath）',
      list1.ok === true && list1.items.length === 1 && list1.items[0].trashPath === trashPath
      && list1.items[0].name === 'designkit' && list1.items[0].agentId === 'workbuddy-ai'
      && String(list1.items[0].configPath).endsWith(path.join('.workbuddy-ai', 'mcp.json'))
      && list1.items[0].format === 'json' && list1.items[0].raw.url === 'https://designkitmcp.designkit.com/mcp/workbuddy'
      && !!list1.items[0].deletedAt, JSON.stringify(list1.items.map((x) => ({ n: x.name, a: x.agentId }))));

    const r1 = mcp.restoreMcpFromTrash(trashPath, { home, memoryDir });
    const wbAi = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    ok('AC-54 restoreMcpFromTrash 把条目按原格式插回原配置文件，其它条目不变，还原后移除回收文件',
      r1.ok === true && wbAi.mcpServers.designkit && wbAi.mcpServers.designkit.url === 'https://designkitmcp.designkit.com/mcp/workbuddy'
      && wbAi.mcpServers.designkit.timeout === 180000 && wbAi.mcpServers.designkit.disabled === false
      && wbAi.mcpServers.filesystem && !fs.existsSync(trashPath)
      && mcp.listMcpServers({ home }).servers.find((s) => s.key === 'designkit').installs.length === 2, JSON.stringify({ r1, wbAi: Object.keys(wbAi.mcpServers) }));

    // 同名冲突：默认拒绝，overwrite 才先备份再替换
    const d2 = await mcp.deleteMcpServer('designkit', { home, memoryDir, targets: ['workbuddy-ai'] });
    const trashPath2 = d2.deleted[0].trashedTo;
    const wbPath = path.join(home, '.workbuddy-ai', 'mcp.json');
    const cur = JSON.parse(fs.readFileSync(wbPath, 'utf8'));
    cur.mcpServers.designkit = { type: 'http', url: 'https://changed.example.com/mcp' };
    fs.writeFileSync(wbPath, JSON.stringify(cur, null, 2) + '\n', 'utf8');
    const r2 = mcp.restoreMcpFromTrash(trashPath2, { home, memoryDir });
    ok('AC-54 原文件已有同名条目且未 overwrite：ok:false 且不改文件、回收文件保留',
      r2.ok === false && /已存在/.test(r2.error || '') && JSON.parse(fs.readFileSync(wbPath, 'utf8')).mcpServers.designkit.url === 'https://changed.example.com/mcp'
      && fs.existsSync(trashPath2), JSON.stringify(r2));
    const r3 = mcp.restoreMcpFromTrash(trashPath2, { home, memoryDir, overwrite: true });
    ok('AC-54 overwrite:true：先备份再替换为回收文件里的原条目，回收文件移除',
      r3.ok === true && JSON.parse(fs.readFileSync(wbPath, 'utf8')).mcpServers.designkit.url === 'https://designkitmcp.designkit.com/mcp/workbuddy'
      && !fs.existsSync(trashPath2) && fs.existsSync(path.join(memoryDir, 'MCP', '.backups', 'workbuddy-ai')), JSON.stringify(r3));

    // TOML 还原
    const d3 = await mcp.deleteMcpServer('filesystem', { home, memoryDir, targets: ['codex'] });
    const r4 = mcp.restoreMcpFromTrash(d3.deleted[0].trashedTo, { home, memoryDir });
    const tomlBack = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
    ok('AC-54 TOML 回收文件还原：重新写回 [mcp_servers.filesystem] 块，其它内容不变',
      r4.ok === true && /\[mcp_servers\.filesystem\]/.test(tomlBack) && tomlBack.includes('codex-secret-456')
      && tomlBack.includes('[mcp_servers.node_repl]') && tomlBack.includes('model = "gpt-6-astra"')
      && mcp.listMcpServers({ home }).servers.find((s) => s.key === 'filesystem').installs.some((i) => i.agentId === 'codex'), JSON.stringify({ r4, err: r4.error }));

    const outside = path.join(home, 'outside.json');
    fs.writeFileSync(outside, JSON.stringify({ kind: 'agent-memory-hub.mcp-trash', name: 'x', agentId: 'claude', configPath: path.join(home, '.claude.json'), format: 'json', raw: { command: 'x' } }), 'utf8');
    ok('AC-54 废纸篓之外的路径 / 非回收文件被拒绝',
      mcp.restoreMcpFromTrash(outside, { home, memoryDir }).ok === false
      && mcp.restoreMcpFromTrash(path.join(home, '.Trash', 'not-exist.json'), { home, memoryDir }).ok === false);
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-53 MCP 界面与 IPC 接线（FR-56 ~ FR-60） ==');
  {
    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const mcpSection = htmlSrc.slice(htmlSrc.indexOf('id="viewMcp"'), htmlSrc.indexOf('</section>', htmlSrc.indexOf('id="viewMcp"')));
    ok('AC-53 主进程注册 mcp:list/read/write/toggle/save/sync/delete/trashList/restore 且 preload 暴露',
      ['mcp:list', 'mcp:read', 'mcp:write', 'mcp:toggle', 'mcp:save', 'mcp:sync', 'mcp:delete', 'mcp:trashList', 'mcp:restore'].every((c) => new RegExp("ipcMain\\.handle\\('" + c + "'").test(mainSrc))
      && ['mcpList:', 'mcpRead:', 'mcpWrite:', 'mcpToggle:', 'mcpSave:', 'mcpSync:', 'mcpDelete:', 'mcpTrashList:', 'mcpRestore:'].every((k) => new RegExp(k).test(preloadSrc)));
    ok('AC-53 #viewMcp 为真实总览（统计卡 / 搜索 / 筛选 / 刷新 / 新增 / 废纸篓回收 / 列表），不再是占位界面',
      /id="mcpStatServers"/.test(mcpSection) && /id="mcpStatSources"/.test(mcpSection) && /id="mcpStatEnabled"/.test(mcpSection)
      && /id="mcpSearch"/.test(mcpSection) && /id="mcpAgentFilter"/.test(mcpSection) && /id="btnMcpRefresh"/.test(mcpSection)
      && /id="btnMcpAdd"/.test(mcpSection) && /id="btnMcpTrash"/.test(mcpSection) && /id="mcpList"/.test(mcpSection)
      && /预览 \+ 实时编辑 \+ 保存即生效/.test(mcpSection)
      && !/规划中/.test(mcpSection) && !/即将上线/.test(mcpSection));
    ok('AC-53 详情弹窗 #modalMcp 含预览 / 编辑分段、原文文本域、保存并立即生效、来源区、密钥显示切换、同步 / 删除',
      /id="modalMcp"/.test(htmlSrc) && /id="mcpTabs"/.test(htmlSrc) && /data-mcp-tab="preview"/.test(htmlSrc) && /data-mcp-tab="edit"/.test(htmlSrc)
      && /id="mcpEditBody"/.test(htmlSrc) && /id="btnMcpSave"/.test(htmlSrc) && /保存并立即生效/.test(htmlSrc)
      && /id="mcpSources"/.test(htmlSrc) && /id="btnMcpReveal"/.test(htmlSrc) && /id="btnMcpDelete"/.test(htmlSrc) && /id="btnMcpSync"/.test(htmlSrc));
    ok('AC-53 新增 / 同步 / 删除 / 废纸篓还原弹窗与前端函数齐全',
      /id="modalMcpAdd"/.test(htmlSrc) && /id="modalMcpSync"/.test(htmlSrc) && /id="modalMcpDelete"/.test(htmlSrc) && /id="modalMcpTrash"/.test(htmlSrc)
      && /id="mcpTrashList"/.test(htmlSrc) && /id="mcpAddTargets"/.test(htmlSrc) && /id="mcpSyncTargets"/.test(htmlSrc) && /id="mcpDeleteList"/.test(htmlSrc)
      && ['loadMcp', 'renderMcpList', 'openMcpDetail', 'setMcpTab', 'saveMcpEdit', 'toggleMcpSource', 'openMcpAdd', 'submitMcpAdd', 'openMcpSync', 'confirmMcpSync', 'openMcpDelete', 'confirmMcpDelete', 'openMcpTrash', 'restoreMcpFromTrash'].every((fn) => new RegExp('(?:async )?function ' + fn + '\\(').test(appSrc))
      && /switchView\(b\.dataset\.view\)/.test(appSrc) && /loadMcp\(\)/.test(appSrc) && /mcpList\(/.test(appSrc) && /mcpWrite\(/.test(appSrc) && /mcpDelete\(/.test(appSrc) && /mcpRestore\(/.test(appSrc));
  }


  console.log('== AC-57 全局统一删除入口：行内垃圾桶图标按钮 + 统一确认弹窗（FR-84） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-57 会话 / Skill / MCP / 版本时间线列表均渲染 .icon-del 图标删除按钮（data-del-*），不再左滑删除',
      /data-del-session=/.test(appSrc) && /data-del-skill=/.test(appSrc) && /data-del-mcp=/.test(appSrc) && /data-del-version=/.test(appSrc)
      && !/data-swipe-del="session"/.test(appSrc) && !/data-swipe-del="skill"/.test(appSrc) && !/data-swipe-del="mcp"/.test(appSrc) && !/data-swipe-del="history"/.test(appSrc)
      && /class="icon-del"/.test(appSrc) && /const ICON_TRASH = /.test(appSrc)
      && /title="移入废纸篓（可恢复）"/.test(appSrc) && /title="移入\$\{trashWord\(\)\}（可恢复）"/.test(appSrc));
    ok('AC-57 统一确认弹窗 HTML：#modalConfirmTrash / 标题 / 说明 / 取消 / 移入废纸篓（btn danger），并加载 confirm-trash.js',
      /id="modalConfirmTrash"/.test(htmlSrc) && /id="trashConfirmTitle"/.test(htmlSrc) && /id="trashConfirmDesc"/.test(htmlSrc)
      && /id="btnTrashConfirmCancel"[^>]*>取消</.test(htmlSrc) && /class="btn danger" id="btnTrashConfirmOk"[^>]*>移入废纸篓</.test(htmlSrc)
      && /<script src="js\/ui\/confirm-trash\.js"><\/script>/.test(htmlSrc) && /bindTrashConfirm\(\)/.test(appSrc));
    ok('AC-57 confirm-trash.js 定义 confirmTrash / closeTrashConfirm / bindTrashConfirm，confirmTrash 返回 Promise 且默认标题「移入废纸篓？」',
      /function confirmTrash\(opts\)/.test(appSrc) && /function closeTrashConfirm\(result\)/.test(appSrc) && /function bindTrashConfirm\(\)/.test(appSrc)
      && /return new Promise\(\(resolve\) => \{ trashConfirmResolve = resolve; \}\)/.test(appSrc)
      && /o\.title \|\| '移入废纸篓？'/.test(appSrc) && /o\.confirmLabel \|\| '移入废纸篓'/.test(appSrc));
    ok('AC-57 CSS 定义 .icon-del（26×26、圆角 8px、hover 红底白图标）与 .modal-sm',
      /\.icon-del\s*\{[^}]*width:\s*26px[^}]*height:\s*26px/.test(cssSrc)
      && /\.icon-del\s*\{[^}]*border-radius:\s*8px/.test(cssSrc)
      && /\.icon-del:hover:not\(:disabled\)\s*\{[^}]*background:\s*var\(--red\)[^}]*color:\s*#fff/.test(cssSrc)
      && /\.modal-sm\s*\{[^}]*max-width:\s*440px/.test(cssSrc));
    ok('AC-57 swipe.js 不再包含左滑删除逻辑，只保留提示条左滑关闭',
      !/function handleSwipeDeleteClick/.test(appSrc) && !/function armSwipeConfirm/.test(appSrc) && !/function resetSwipeConfirm/.test(appSrc)
      && /function closeResultNotice/.test(appSrc) && /data-swipe-del="notice"/.test(htmlSrc)
      && /\.swipe-del\.confirm/.test(cssSrc) === false);
    ok('AC-57 详情按钮与位置勾选弹窗文案统一：会话「移入废纸篓」，Skill / MCP「移入废纸篓…」，弹窗标题「移入废纸篓？」',
      /id="btnSessionDeleteDetail"[^>]*>移入废纸篓</.test(htmlSrc)
      && /id="btnSkillDelete"[^>]*>移入废纸篓…</.test(htmlSrc) && /id="btnMcpDelete"[^>]*>移入废纸篓…</.test(htmlSrc)
      && /id="skillDeleteTitle">移入废纸篓？</.test(htmlSrc) && /id="mcpDeleteTitle">移入废纸篓？</.test(htmlSrc)
      && /移入废纸篓（\$\{checked\.length\} 处）/.test(appSrc) && /btnSkillDeleteConfirm/.test(htmlSrc) && /btnMcpDeleteConfirm/.test(htmlSrc));
  }

  console.log('== AC-58 删除函数接线与提示（FR-84） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const preloadSrc = readSrc(root, 'preload.js');
    ok('AC-58 deleteSessionFromList / deleteSessionFromDetail 先 confirmTrash，成功后记录删除结果、渲染恢复提示并刷新会话列表',
      /async function deleteSessionFromList\([\s\S]*?await confirmTrash\([\s\S]*?window\.api\.sessionsDelete\(st\.agentId, sessionId\)[\s\S]*?setSessionLastDeleted\(item\.title \|\| sessionId, r\)[\s\S]*?renderSessionDeleteNotice\(\)[\s\S]*?loadSessionList\(st\.agentId\)/.test(appSrc)
      && /async function deleteSessionFromDetail\([\s\S]*?await confirmTrash\([\s\S]*?window\.api\.sessionsDelete\(st\.agentId, sessionId\)[\s\S]*?showSessionsView\(false\)[\s\S]*?loadSessionList\(st\.agentId\)/.test(appSrc));
    ok('AC-58 deleteMcpAll / deleteSkillAll 先 confirmTrash，成功后记录删除结果并刷新列表',
      /async function deleteMcpAll\([\s\S]*?await confirmTrash\([\s\S]*?window\.api\.mcpDelete\(key, targets\)[\s\S]*?setMcpLastDeleted\(s\.name, key, r\)[\s\S]*?renderMcpDeleteResult\(\)[\s\S]*?await loadMcp\(\)[\s\S]*?refreshMcpTrashCount\(\)/.test(appSrc)
      && /async function deleteSkillAll\([\s\S]*?await confirmTrash\([\s\S]*?window\.api\.skillsDelete\(key, 'all'\)[\s\S]*?S\.skills\.lastDel = \{[\s\S]*?renderSkillDeleteResult\(\)[\s\S]*?await loadSkills\(\)/.test(appSrc));
    ok('AC-58 会话 / Skill / MCP 列表点击先判断 data-del-* 图标按钮，不触发打开详情',
      /#sessionsList'\)\.addEventListener\('click'[\s\S]*?closest\('\[data-del-session\]'\)[\s\S]*?deleteSessionFromList\(del\.dataset\.delSession\)/.test(appSrc)
      && /#skillsList'\)\.addEventListener\('click'[\s\S]*?closest\('\[data-del-skill\]'\)[\s\S]*?deleteSkillAll\(del\.dataset\.delSkill\)/.test(appSrc)
      && /#mcpList'\)\.addEventListener\('click'[\s\S]*?closest\('\[data-del-mcp\]'\)[\s\S]*?deleteMcpAll\(del\.dataset\.delMcp\)/.test(appSrc));
    ok('AC-58 界面提示不再提「向左轻扫」删除，preload 仍暴露 sessionsDelete / mcpDelete / skillsDelete / openTrash',
      (htmlSrc.match(/向左轻扫/g) || []).length === 0 && /废纸篓/.test(htmlSrc) && /sessionsDelete:/.test(preloadSrc) && /mcpDelete:/.test(preloadSrc) && /skillsDelete:/.test(preloadSrc) && /openTrash:/.test(preloadSrc));
    ok('AC-58 Agent 卡片列表不做删除（无 data-agent-del / 卡片删除按钮）', !/data-agent-del/.test(appSrc) && !/data-agent-del/.test(htmlSrc));
  }

  console.log('== AC-59 废纸篓与界面实时同步（按具体回收文件，FR-66） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    ok('AC-59 主进程 fs.watch 监听废纸篓并通过 trash:changed 推送，preload 暴露 onTrashChanged',
      /function startTrashWatcher\(/.test(mainSrc) && /fs\.watch\(root/.test(mainSrc)
      && /webContents\.send\('trash:changed'\)/.test(mainSrc) && /startTrashWatcher\(\);/.test(mainSrc)
      && /onTrashChanged:/.test(preloadSrc) && /ipcRenderer\.on\('trash:changed'/.test(preloadSrc));
    ok('AC-59 主进程注册 trash:status：只认系统废纸篓内路径并按具体路径返回是否存在',
      /ipcMain\.handle\('trash:status'/.test(mainSrc) && /trashLib\.isInTrash\(p, trashOpts\) && trashLib\.existsL\(p\)/.test(mainSrc)
      && /trashStatus:/.test(preloadSrc));
    ok('AC-59 渲染层 startTrashSync 绑定 focus / visibilitychange / onTrashChanged 与 1.5 秒轮询',
      /function startTrashSync\(/.test(appSrc) && /window\.addEventListener\('focus', refreshOnWindowActive\)/.test(appSrc)
      && /document\.addEventListener\('visibilitychange', refreshOnWindowActive\)/.test(appSrc)
      && /window\.api\.onTrashChanged\(\(\) => \{ syncTrashState\(\); \}\)/.test(appSrc)
      && /setInterval\(\(\) => \{ if \(!document\.hidden\) syncTrashState\(\); \}, 1500\)/.test(appSrc)
      && /startTrashSync\(\);/.test(appSrc));
    ok('AC-59 syncTrashState 按具体回收文件路径判断（trashStatus），不再用废纸篓总数 n===0 猜删除结果',
      /function trackedTrashPaths\(/.test(appSrc) && /window\.api\.trashStatus\(paths\)/.test(appSrc)
      && /apply\(S\.mcp\.lastDel, 'trashPath'\)/.test(appSrc) && /apply\(S\.skills\.lastDel, 'trashPath'\)/.test(appSrc)
      && /apply\(S\.sessions\.lastDel, 'to'\)/.test(appSrc)
      && /if \(changedMcp\) renderMcpDeleteResult\(\)/.test(appSrc) && /if \(changedSkill\) renderSkillDeleteResult\(\)/.test(appSrc)
      && /if \(changedSess\) renderSessionDeleteNotice\(\)/.test(appSrc)
      && !/n === 0/.test(appSrc) && !/box\.querySelector\('\[data-open-trash\]'\)/.test(appSrc));
    ok('AC-59 syncTrashState 同步 MCP 回收计数与已打开的回收弹窗列表，窗口回到前台刷新 MCP / Skill 列表',
      /if \(items\.length !== S\.mcp\.trashCount\) \{ S\.mcp\.trashCount = items\.length; syncMcpTrashUi\(items\.length\); \}/.test(appSrc)
      && /if \(sig !== S\.mcp\.trashSig\) await renderMcpTrashList\(\)/.test(appSrc)
      && /function refreshOnWindowActive\(\)[\s\S]*?loadMcp\(\)[\s\S]*?loadSkills\(\)[\s\S]*?syncTrashState\(\)/.test(appSrc));
  }

  console.log('== AC-60 删除后一键恢复行为（FR-67，纯 Node 夹具） ==');
  {
    const trash = require('../src/lib/trash');
    const sessions = require('../src/lib/sessions');
    const skills = require('../src/lib/skills');
    const home = mkHome();
    const trashDir = path.join(home, '.Trash');
    fs.mkdirSync(trashDir, { recursive: true });

    // ① trash.restoreFromTrash
    const trashed = path.join(trashDir, 'restore-demo.txt');
    fs.writeFileSync(trashed, 'hello', 'utf8');
    const original = path.join(home, 'deep', 'dir', 'restore-demo.txt');
    const r1 = trash.restoreFromTrash(trashed, original, { home, platform: 'darwin' });
    ok('AC-60 restoreFromTrash 移回原位置并自动重建缺失父目录',
      r1.ok === true && fs.readFileSync(original, 'utf8') === 'hello' && !fs.existsSync(trashed), JSON.stringify(r1));
    const r2 = trash.restoreFromTrash(trashed, original, { home, platform: 'darwin' });
    ok('AC-60 回收文件已不存在时返回 ok:false 并提示已不存在', r2.ok === false && /已不存在/.test(r2.error || ''), JSON.stringify(r2));
    const outside = path.join(home, 'not-in-trash.txt');
    fs.writeFileSync(outside, 'x', 'utf8');
    const r3 = trash.restoreFromTrash(outside, path.join(home, 'x.txt'), { home, platform: 'darwin' });
    ok('AC-60 不在废纸篓内的路径被拒绝且原文件不动',
      r3.ok === false && /只能恢复废纸篓/.test(r3.error || '') && fs.existsSync(outside), JSON.stringify(r3));
    const trashed2 = path.join(trashDir, 'exists.txt');
    fs.writeFileSync(trashed2, 'new', 'utf8');
    const orig2 = path.join(home, 'exists.txt');
    fs.writeFileSync(orig2, 'old', 'utf8');
    const r4 = trash.restoreFromTrash(trashed2, orig2, { home, platform: 'darwin' });
    ok('AC-60 原位置已存在同名文件时不覆盖，回收文件保留',
      r4.ok === false && /已存在/.test(r4.error || '') && fs.readFileSync(orig2, 'utf8') === 'old' && fs.existsSync(trashed2), JSON.stringify(r4));

    // ② sessions.restoreSession
    const h2 = mkHome();
    const sid = '22222222-3333-4444-5555-666666666666';
    const sfile = path.join(h2, '.claude', 'projects', '-tmp-proj', sid + '.jsonl');
    fs.mkdirSync(path.dirname(sfile), { recursive: true });
    fs.writeFileSync(sfile, [
      JSON.stringify({ type: 'user', timestamp: '2026-12-19T01:00:00.000Z', cwd: '/tmp/proj', sessionId: sid, message: { role: 'user', content: '你好' } }),
      JSON.stringify({ type: 'assistant', timestamp: '2026-12-19T01:00:05.000Z', sessionId: sid, message: { role: 'assistant', content: [{ type: 'text', text: '收到' }] } })
    ].join('\n') + '\n', 'utf8');
    const beforeSess = sessions.listSessions('claude', { home: h2 }).total;
    const d1 = await sessions.deleteSession('claude', sid, { home: h2 });
    ok('AC-60 夹具：会话删除前可列出，删除后原文件进入废纸篓', beforeSess === 1 && d1.ok === true && !fs.existsSync(sfile) && !!d1.trashed[0].to && fs.existsSync(d1.trashed[0].to), JSON.stringify({ beforeSess, d1 }));
    const rr1 = await sessions.restoreSession(d1.trashed, { home: h2 });
    ok('AC-60 sessions.restoreSession 把会话文件恢复回原路径并可重新列出',
      rr1.ok === true && fs.existsSync(sfile) && sessions.listSessions('claude', { home: h2 }).total === 1, JSON.stringify(rr1));
    const d2 = await sessions.deleteSession('claude', sid, { home: h2 });
    fs.rmSync(d2.trashed[0].to, { force: true });
    const rr2 = await sessions.restoreSession(d2.trashed, { home: h2 });
    ok('AC-60 会话回收文件已被清空时恢复返回 ok:false 且提示已不存在',
      rr2.ok === false && /已不存在/.test(rr2.error || '') && !fs.existsSync(sfile), JSON.stringify(rr2));
    fs.rmSync(h2, { recursive: true, force: true });

    // ③ skills.restoreDeletedSkill
    const h3 = mkHome();
    const w3 = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c, 'utf8'); };
    const md = (name, body) => `---\nname: ${name}\ndescription: ${name} 描述\n---\n\n# ${body}\n`;
    const sharedDir = path.join(h3, '.agents', 'skills', 'restore-skill');
    w3(path.join(sharedDir, 'SKILL.md'), md('restore-skill', 'Restore Me'));
    w3(path.join(sharedDir, 'scripts', 'run.py'), 'print(1)\n');
    fs.mkdirSync(path.join(h3, '.claude', 'skills'), { recursive: true });
    fs.symlinkSync(sharedDir, path.join(h3, '.claude', 'skills', 'restore-skill'), 'dir');
    const beforeSkill = skills.listSkills({ home: h3 }).skills.find((s) => s.key === 'restore-skill');
    const delAll = await skills.deleteSkill('restore-skill', { home: h3, targets: 'all' });
    const items = (delAll.deleted || []).map((x) => ({ agentId: x.agentId, agentName: x.agentName, path: x.path, trashPath: x.trashedTo }));
    ok('AC-60 夹具：Skill 删除全部位置后从列表消失', !!beforeSkill && delAll.ok === true && items.length >= 2 && items.every((i) => i.trashPath)
      && !skills.listSkills({ home: h3 }).skills.some((s) => s.key === 'restore-skill'), JSON.stringify(items));
    const rs1 = skills.restoreDeletedSkill(items, { home: h3 });
    const afterSkill = skills.listSkills({ home: h3 }).skills.find((s) => s.key === 'restore-skill');
    ok('AC-60 skills.restoreDeletedSkill 恢复目录与软链，Skill 重新出现在列表中',
      rs1.ok === true && rs1.restored.length === items.length && !!afterSkill
      && fs.existsSync(path.join(sharedDir, 'SKILL.md')) && fs.existsSync(path.join(sharedDir, 'scripts', 'run.py'))
      && fs.lstatSync(path.join(h3, '.claude', 'skills', 'restore-skill')).isSymbolicLink(), JSON.stringify(rs1));
    const delShared = await skills.deleteSkill('restore-skill', { home: h3, targets: ['shared'] });
    const items2 = (delShared.deleted || []).map((x) => ({ agentId: x.agentId, agentName: x.agentName, path: x.path, trashPath: x.trashedTo }));
    fs.mkdirSync(sharedDir, { recursive: true });
    fs.writeFileSync(path.join(sharedDir, 'SKILL.md'), 'other', 'utf8');
    const rs2 = skills.restoreDeletedSkill(items2, { home: h3 });
    ok('AC-60 原位置已有同名目录时不覆盖并记入 failed',
      rs2.ok === false && rs2.failed.length === 1 && /已存在/.test(rs2.failed[0].error || '') && fs.readFileSync(path.join(sharedDir, 'SKILL.md'), 'utf8') === 'other', JSON.stringify(rs2));
    fs.rmSync(h3, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-61 恢复按钮界面接线（FR-67） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    ok('AC-61 渲染层定义三类删除结果状态 / 渲染 / 恢复函数',
      ['setMcpLastDeleted', 'renderMcpDeleteResult', 'restoreMcpDeletion', 'renderSkillDeleteResult', 'restoreSkillDeletion', 'setSessionLastDeleted', 'renderSessionDeleteNotice', 'restoreSessionDeletion'].every((fn) => new RegExp('(?:async )?function ' + fn + '\\(').test(appSrc)));
    ok('AC-61 仅在存在待恢复项时渲染「恢复」按钮（MCP / Skill / 会话）',
      /if \(pending\.length\) html \+= `<div class="result-actions"><button class="btn sm primary" data-restore-mcp type="button">恢复<\/button>/.test(appSrc)
      && /if \(pending\.length\) html \+= `<div class="result-actions"><button class="btn sm primary" data-restore-skill type="button">恢复<\/button>/.test(appSrc)
      && /rb\.classList\.toggle\('hidden', !pending\.length\)/.test(appSrc));
    ok('AC-61 恢复按钮事件绑定到恢复函数，并调用 mcpRestore / skillsRestore / sessionsRestore',
      /#mcpResult'\)\.addEventListener\('click'[\s\S]*?closest\('\[data-restore-mcp\]'\)[\s\S]*?restoreMcpDeletion\(\)/.test(appSrc)
      && /#skillsResult'\)\.addEventListener\('click'[\s\S]*?closest\('\[data-restore-skill\]'\)[\s\S]*?restoreSkillDeletion\(\)/.test(appSrc)
      && /#btnSessionRestore'\)\.addEventListener\('click', restoreSessionDeletion\)/.test(appSrc)
      && /window\.api\.mcpRestore\(it\.trashPath, false\)/.test(appSrc) && /window\.api\.skillsRestore\(/.test(appSrc) && /window\.api\.sessionsRestore\(/.test(appSrc));
    ok('AC-61 恢复成功后刷新对应列表，恢复结果 / 清空状态逐项更新',
      /async function restoreMcpDeletion\([\s\S]*?await loadMcp\(\)/.test(appSrc)
      && /async function restoreSkillDeletion\([\s\S]*?await loadSkills\(\)/.test(appSrc)
      && /async function restoreSessionDeletion\([\s\S]*?await loadSessionList\(d\.agentId \|\| S\.sessions\.agentId\)/.test(appSrc)
      && /已从\$\{trashWord\(\)\}清除，不可恢复/.test(appSrc) && /已恢复到原位置/.test(appSrc));
    ok('AC-61 index.html 会话提示条含恢复按钮（默认隐藏）与打开废纸篓按钮',
      /id="btnSessionRestore"[^>]*class="[^"]*hidden|class="[^"]*hidden[^"]*"[^>]*id="btnSessionRestore"/.test(htmlSrc) && /id="btnOpenTrash"/.test(htmlSrc));
    ok('AC-61 主进程注册 sessions:restore / skills:restore，preload 暴露 sessionsRestore / skillsRestore',
      /ipcMain\.handle\('sessions:restore'/.test(mainSrc) && /ipcMain\.handle\('skills:restore'/.test(mainSrc)
      && /sessionsRestore:/.test(preloadSrc) && /skillsRestore:/.test(preloadSrc));
  }

  console.log('== AC-63 会话删除清理会话文件夹与附属文件 + 废纸篓清空后移除提示框（FR-52 / FR-66 修订） ==');
  {
    const sessions = require('../src/lib/sessions');
    const root = path.join(__dirname, '..');
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const jl = (arr) => arr.map((o) => JSON.stringify(o)).join('\n') + '\n';
    const trashDir = path.join(home, '.Trash');

    // ① Claude：<sid>.jsonl + <sid>/ 文件夹（subagents / workflows）+ 另一个保留会话及其文件夹
    const sid = '33333333-4444-5555-6666-777777777777';
    const keepSid = '44444444-5555-6666-7777-888888888888';
    const projDir = path.join(home, '.claude', 'projects', '-tmp-proj');
    const cFile = path.join(projDir, sid + '.jsonl');
    const cDir = path.join(projDir, sid);
    const keepFile = path.join(projDir, keepSid + '.jsonl');
    const keepDir = path.join(projDir, keepSid);
    const body = (id, text) => jl([
      { type: 'user', timestamp: '2026-12-19T01:00:00.000Z', cwd: '/tmp/proj', sessionId: id, message: { role: 'user', content: text } },
      { type: 'assistant', timestamp: '2026-12-19T01:00:05.000Z', sessionId: id, message: { role: 'assistant', content: [{ type: 'text', text: '收到' }] } }
    ]);
    w(cFile, body(sid, '要删除的 Claude 会话'));
    w(path.join(cDir, 'subagents', 'agent-1.json'), '{"agent":"sub"}');
    w(path.join(cDir, 'workflows', 'w.json'), '{}');
    w(keepFile, body(keepSid, '保留的 Claude 会话'));
    w(path.join(keepDir, 'subagents', 'agent-2.json'), '{"agent":"keep"}');

    const d1 = await sessions.deleteSession('claude', sid, { home });
    ok('AC-63 删除 Claude 会话：.jsonl 与整个 <sid>/ 文件夹一并移入废纸篓，原位置无残留，其它会话及文件夹不受影响',
      d1.ok === true && d1.trashed.length === 2 && d1.trashed[0].from === cFile
      && !fs.existsSync(cFile) && !fs.existsSync(cDir)
      && fs.existsSync(path.join(trashDir, sid + '.jsonl')) && fs.existsSync(path.join(trashDir, sid, 'subagents', 'agent-1.json'))
      && fs.existsSync(keepFile) && fs.existsSync(path.join(keepDir, 'subagents', 'agent-2.json'))
      && sessions.listSessions('claude', { home }).total === 1, JSON.stringify(d1));
    const r1 = await sessions.restoreSession(d1.trashed, { home });
    ok('AC-63 恢复会话时 .jsonl 与 <sid>/ 文件夹一起还原，列表重新列出',
      r1.ok === true && r1.restored.length === 2 && fs.existsSync(cFile)
      && fs.existsSync(path.join(cDir, 'subagents', 'agent-1.json')) && fs.existsSync(path.join(cDir, 'workflows', 'w.json'))
      && sessions.listSessions('claude', { home }).total === 2, JSON.stringify(r1));

    // ② WorkBuddy 国内版：<sid>.jsonl + <sid>/tool-results + .acp-session.json + .file-rollback.ndjson
    const wbSid = '55555555-6666-7777-8888-999999999999';
    const wbKeepSid = '66666666-7777-8888-9999-aaaaaaaaaaaa';
    const wbDir = path.join(home, '.workbuddy', 'projects', 'proj');
    const wbFile = path.join(wbDir, wbSid + '.jsonl');
    const wbAcp = path.join(wbDir, wbSid + '.acp-session.json');
    const wbRoll = path.join(wbDir, wbSid + '.file-rollback.ndjson');
    const wbKeep = path.join(wbDir, wbKeepSid + '.jsonl');
    const wbKeepDir = path.join(wbDir, wbKeepSid, 'tool-results', 'keep.txt');
    w(wbFile, jl([
      { type: 'ai-title', aiTitle: '要删除的 WorkBuddy 会话', cwd: '/tmp/wb', sessionId: wbSid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>你好</user_query>' }] }
    ]));
    w(path.join(wbDir, wbSid, 'tool-results', 'r1.txt'), 'tool result');
    w(wbAcp, '{"sessionId":"' + wbSid + '"}');
    w(wbRoll, '{"path":"a"}\n');
    w(wbKeep, jl([
      { type: 'ai-title', aiTitle: '保留的 WorkBuddy 会话', cwd: '/tmp/wb', sessionId: wbKeepSid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>保留</user_query>' }] }
    ]));
    w(wbKeepDir, 'keep');

    const d2 = await sessions.deleteSession('workbuddy', wbSid, { home });
    const leftovers = fs.readdirSync(wbDir).filter((n) => n === wbSid || n.startsWith(wbSid + '.'));
    ok('AC-63 删除 WorkBuddy 会话：.jsonl、<sid>/tool-results 文件夹、.acp-session.json、.file-rollback.ndjson 全部移入废纸篓，原目录无残留',
      d2.ok === true && d2.trashed.length === 4 && d2.trashed[0].from === wbFile && leftovers.length === 0
      && !fs.existsSync(wbFile) && !fs.existsSync(path.join(wbDir, wbSid)) && !fs.existsSync(wbAcp) && !fs.existsSync(wbRoll)
      && fs.existsSync(path.join(trashDir, wbSid + '.jsonl')) && fs.existsSync(path.join(trashDir, wbSid, 'tool-results', 'r1.txt'))
      && fs.existsSync(path.join(trashDir, wbSid + '.acp-session.json')) && fs.existsSync(path.join(trashDir, wbSid + '.file-rollback.ndjson'))
      && fs.existsSync(wbKeep) && fs.existsSync(wbKeepDir)
      && sessions.listSessions('workbuddy', { home }).total === 1, JSON.stringify({ d2, leftovers }));

    // ③ OpenCode：session_diff / todo 也按会话 id 存放，一并移入废纸篓
    const ocSid = 'ses_sidecar_1';
    const ocBase = path.join(home, '.local', 'share', 'opencode', 'storage');
    const ocSession = path.join(ocBase, 'session', 'global', ocSid + '.json');
    w(ocSession, JSON.stringify({ id: ocSid, title: 'OpenCode 附带数据会话', directory: '/tmp/oc', time: { created: 1766000000000, updated: 1766000005000 } }));
    w(path.join(ocBase, 'message', ocSid, 'msg_a.json'), JSON.stringify({ id: 'msg_a', sessionID: ocSid, role: 'user', time: { created: 1766000000000 } }));
    w(path.join(ocBase, 'part', 'msg_a', 'prt_a.json'), JSON.stringify({ id: 'prt_a', messageID: 'msg_a', type: 'text', text: '你好' }));
    w(path.join(ocBase, 'session_diff', ocSid + '.json'), '[]');
    w(path.join(ocBase, 'todo', ocSid + '.json'), '[]');
    const d3 = await sessions.deleteSession('opencode', ocSid, { home });
    ok('AC-63 删除 OpenCode 会话：session JSON、message / part 目录以及 session_diff / todo 一并移入废纸篓',
      d3.ok === true && d3.trashed.length === 5 && !fs.existsSync(ocSession)
      && !fs.existsSync(path.join(ocBase, 'message', ocSid)) && !fs.existsSync(path.join(ocBase, 'part', 'msg_a'))
      && !fs.existsSync(path.join(ocBase, 'session_diff', ocSid + '.json')) && !fs.existsSync(path.join(ocBase, 'todo', ocSid + '.json'))
      && fs.existsSync(path.join(trashDir, ocSid + '.json')), JSON.stringify(d3));

    // ④ 渲染层：废纸篓清空后隐藏并清空提示框，不再停留「已彻底删除」文案
    const sessUi = readSrc(root, 'src/renderer/js/features/sessions.js');
    ok('AC-63 会话提示框：没有 pending / restored / failed 项时隐藏 #sessionsNotice、清空文本并置 S.sessions.lastDel = null',
      /if \(!pending\.length && !restored\.length && !\(d\.failed && d\.failed\.length\) && !listErr\) \{[\s\S]*?S\.sessions\.lastDel = null;[\s\S]*?\$\('#sessionsNoticeText'\)\.innerHTML = '';[\s\S]*?hideNoticeBox\('sessionsNotice'\);[\s\S]*?return;/.test(sessUi)
      && !/已清空：该会话记录已被彻底删除/.test(sessUi) && !/该会话记录已被彻底删除（不可再恢复）/.test(sessUi));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-64 WorkBuddy 会话彻底删除（最近列表同步移除）+ 提示条序号单行列表（FR-68 / FR-52 修订） ==');
  {
    const sessions = require('../src/lib/sessions');
    const { DatabaseSync } = require('node:sqlite');
    const root = path.join(__dirname, '..');
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const jl = (arr) => arr.map((o) => JSON.stringify(o)).join('\n') + '\n';
    const trashDir = path.join(home, '.Trash');
    const sid = '88888888-9999-aaaa-bbbb-cccccccccccc';
    const keepSid = '99999999-aaaa-bbbb-cccc-dddddddddddd';
    const wbRoot = path.join(home, '.workbuddy');
    const proj = path.join(wbRoot, 'projects', 'proj');
    w(path.join(proj, sid + '.jsonl'), jl([
      { type: 'ai-title', aiTitle: '打招呼', cwd: '/tmp/wb', sessionId: sid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>你好</user_query>' }] }
    ]));
    w(path.join(proj, sid, 'tool-results', 'r1.txt'), 'r');
    w(path.join(proj, sid + '.acp-session.json'), '{}');
    w(path.join(proj, sid + '.file-rollback.ndjson'), '{}\n');
    w(path.join(proj, keepSid + '.jsonl'), jl([
      { type: 'ai-title', aiTitle: '保留会话', cwd: '/tmp/wb', sessionId: keepSid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>保留</user_query>' }] }
    ]));

    // WorkBuddy 数据库（sessions 表）+ 侧栏启动快照
    const dbPath = path.join(wbRoot, 'workbuddy.db');
    fs.mkdirSync(wbRoot, { recursive: true });
    {
      const db = new DatabaseSync(dbPath);
      db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, updated_at INTEGER, deleted_at INTEGER, unread INTEGER)');
      const ins = db.prepare('INSERT INTO sessions (id, updated_at, deleted_at, unread) VALUES (?,?,?,?)');
      ins.run(sid, 111, null, 2);
      ins.run(keepSid, 222, null, 1);
      db.close();
    }
    const snapPath = path.join(wbRoot, 'uid-demo', 'sidebar-list-snapshot.json');
    w(snapPath, JSON.stringify({ version: 3, savedAt: 123, items: [{ id: sid, title: '打招呼' }, { id: keepSid, title: '保留会话' }, { id: 'third', title: '其它' }] }));
    const readRow = (p, id) => { const db = new DatabaseSync(p, { readOnly: true }); const r = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id); db.close(); return r; };

    const d1 = await sessions.deleteSession('workbuddy', sid, { home });
    const row1 = readRow(dbPath, sid);
    const keepRow = readRow(dbPath, keepSid);
    const snap1 = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    ok('AC-64 删除 WorkBuddy 会话：返回 listSync，数据库 sessions 行被软删除（deleted_at/updated_at/unread），保留行不变',
      d1.ok === true && !!d1.listSync && d1.listSync.ok === true && d1.listSync.dbUpdated === 1
      && typeof row1.deleted_at === 'number' && row1.deleted_at > 0 && row1.updated_at === row1.deleted_at && row1.unread === 0
      && keepRow.deleted_at === null && keepRow.updated_at === 222 && keepRow.unread === 1, JSON.stringify({ d1, row1 }));
    ok('AC-64 删除 WorkBuddy 会话：侧栏快照移除目标会话，其它条目与顺序不变；文件全部移入废纸篓',
      snap1.items.length === 2 && snap1.items[0].id === keepSid && snap1.items[1].id === 'third'
      && !fs.existsSync(path.join(proj, sid + '.jsonl')) && !fs.existsSync(path.join(proj, sid))
      && fs.existsSync(path.join(trashDir, sid + '.jsonl')), JSON.stringify(snap1));

    const r1 = await sessions.restoreSession(d1.trashed, { home, listSync: d1.listSync });
    const row2 = readRow(dbPath, sid);
    const snap2 = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    ok('AC-64 恢复 WorkBuddy 会话：数据库行还原 deleted_at=NULL / 原 updated_at / 原 unread，快照条目按原下标插回，文件还原',
      r1.ok === true && r1.listSync && r1.listSync.ok === true && r1.listSync.dbRestored === 1
      && row2.deleted_at === null && row2.updated_at === 111 && row2.unread === 2
      && snap2.items.length === 3 && snap2.items[0].id === sid && snap2.items[0].title === '打招呼'
      && snap2.items[1].id === keepSid && snap2.items[2].id === 'third'
      && fs.existsSync(path.join(proj, sid + '.jsonl')) && fs.existsSync(path.join(proj, sid, 'tool-results', 'r1.txt')), JSON.stringify({ r1, row2, snap2 }));

    // ④ WorkBuddy 国际版
    const aiSid = 'aaaaaaaa-1111-2222-3333-444444444444';
    const aiRoot = path.join(home, '.workbuddy-ai');
    const aiProj = path.join(aiRoot, 'projects', 'proj');
    w(path.join(aiProj, aiSid + '.jsonl'), jl([
      { type: 'ai-title', aiTitle: 'AI 会话', cwd: '/tmp/wbai', sessionId: aiSid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>hi</user_query>' }] }
    ]));
    w(path.join(aiProj, aiSid + '.acp-session.json'), '{}');
    const aiDb = path.join(aiRoot, 'workbuddy.db');
    fs.mkdirSync(aiRoot, { recursive: true });
    {
      const db = new DatabaseSync(aiDb);
      db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, updated_at INTEGER, deleted_at INTEGER, unread INTEGER)');
      db.prepare('INSERT INTO sessions (id, updated_at, deleted_at, unread) VALUES (?,?,?,?)').run(aiSid, 333, null, 0);
      db.close();
    }
    const aiSnap = path.join(aiRoot, 'uid-ai', 'sidebar-list-snapshot.json');
    w(aiSnap, JSON.stringify({ version: 3, items: [{ id: aiSid, title: 'AI 会话' }, { id: 'other', title: '其它' }] }));
    const d2 = await sessions.deleteSession('workbuddy-ai', aiSid, { home });
    const aiRow = readRow(aiDb, aiSid);
    const aiSnapObj = JSON.parse(fs.readFileSync(aiSnap, 'utf8'));
    ok('AC-64 删除 WorkBuddy 国际版会话：同样软删除 workbuddy.db 行并从侧栏快照移除，.jsonl 与附属文件进入废纸篓',
      d2.ok === true && d2.listSync && d2.listSync.ok === true && d2.listSync.dbUpdated === 1
      && typeof aiRow.deleted_at === 'number' && aiRow.deleted_at > 0
      && aiSnapObj.items.length === 1 && aiSnapObj.items[0].id === 'other'
      && !fs.existsSync(path.join(aiProj, aiSid + '.jsonl')) && !fs.existsSync(path.join(aiProj, aiSid + '.acp-session.json'))
      && fs.existsSync(path.join(trashDir, aiSid + '.jsonl')), JSON.stringify({ d2, aiRow, aiSnapObj }));

    // ⑤ 缺少数据库文件：文件照常删除，listSync 返回明确错误且不抛异常
    const h2 = mkHome();
    const noDbSid = 'bbbbbbbb-1111-2222-3333-444444444444';
    const noDbProj = path.join(h2, '.workbuddy', 'projects', 'proj');
    w(path.join(noDbProj, noDbSid + '.jsonl'), jl([
      { type: 'ai-title', aiTitle: '无数据库会话', cwd: '/tmp/wb', sessionId: noDbSid },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>hi</user_query>' }] }
    ]));
    const d3 = await sessions.deleteSession('workbuddy', noDbSid, { home: h2 });
    ok('AC-64 缺少 workbuddy.db 时：文件照常移入废纸篓，listSync.ok=false 且 error 说明未找到数据库',
      d3.ok === true && d3.listSync && d3.listSync.ok === false && /未找到|数据库/.test(d3.listSync.error || '')
      && !fs.existsSync(path.join(noDbProj, noDbSid + '.jsonl')), JSON.stringify(d3));
    fs.rmSync(h2, { recursive: true, force: true });

    // ⑥ 渲染层 / 接线 / CSS
    const sessUi = readSrc(root, 'src/renderer/js/features/sessions.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const mainSrc = readSrc(root, 'main.js');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-64 渲染层：记录 trashDir / listSync / agentName，提示条渲染序号列表与缩短名，恢复时把 listSync 传给 sessionsRestore',
      /trashDir: \(res && res\.trashDir\) \|\| ''/.test(sessUi) && /listSync: \(res && res\.listSync\) \|\| null/.test(sessUi)
      && /function shortEntryName\(/.test(sessUi) && /function shortHomePath\(/.test(sessUi)
      && /<ol class="sess-notice-list">/.test(sessUi) && /shortEntryName\(it\.from\)/.test(sessUi)
      && /window\.api\.sessionsRestore\(pending\.map\(\(i\) => \(\{ from: i\.from, to: i\.to \}\)\), d\.listSync \|\| null\)/.test(sessUi)
      && /未能从 \$\{esc\(d\.agentName \|\| 'Agent'\)\} 最近会话列表移除/.test(sessUi));
    ok('AC-64 preload / main 透传 listSync 给 restoreSession',
      /sessionsRestore: \(items, listSync\) => ipcRenderer\.invoke\('sessions:restore', \{ items: items \|\| \[\], listSync: listSync \|\| null \}\)/.test(preloadSrc)
      && /sessionsLib\.restoreSession\(o\.items, \{ home: HOME, platform: process\.platform, listSync: o\.listSync \|\| null \}\)/.test(mainSrc));
    ok('AC-64 CSS：提示条列表项单行省略（nowrap + ellipsis），提示文本不再 break-all',
      /\.sess-notice-path\s*\{[^}]*white-space:\s*nowrap[^}]*text-overflow:\s*ellipsis/.test(cssSrc)
      && !/\.sess-notice-text\s*\{[^}]*word-break:\s*break-all/.test(cssSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-65 会话记录推广到更多 Agent（Gemini / Qwen / iFlow / Cline 系列 / Continue / Amp / Droid / Copilot / CodeBuddy） ==');
  {
    const sessions = require('../src/lib/sessions');
    const { DatabaseSync } = require('node:sqlite');
    const home = mkHome();
    const w = (p, content) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); };
    const jl = (arr) => arr.map((o) => JSON.stringify(o)).join('\n') + '\n';

    // Gemini CLI（JSON 会话文件）
    w(path.join(home, '.gemini', 'tmp', 'proj-hash', 'chats', 'session-g1.json'), JSON.stringify({
      sessionId: 'gem-1', projectHash: 'proj-hash', startTime: '2026-12-20T01:00:00.000Z', lastUpdated: '2026-12-20T02:00:00.000Z',
      messages: [
        { id: 'm1', timestamp: '2026-12-20T01:00:00.000Z', type: 'user', content: '你好 Gemini' },
        { id: 'm2', timestamp: '2026-12-20T01:01:00.000Z', type: 'gemini', content: '收到' }
      ]
    }));
    // Qwen Code / iFlow CLI（JSONL 会话文件）
    w(path.join(home, '.qwen', 'projects', 'proj', 'chats', 'q1.jsonl'), jl([
      { sessionId: 'q-1', startTime: '2026-12-20T01:00:00.000Z' },
      { role: 'user', content: '你好 Qwen' }, { role: 'assistant', content: '收到' }
    ]));
    w(path.join(home, '.iflow', 'tmp', 'proj', 'chats', 'i1.jsonl'), jl([
      { sessionId: 'i-1' }, { type: 'user', content: '你好 iFlow' }, { type: 'gemini', content: '收到' }
    ]));
    // Cline / Roo Code / Kilo Code（任务目录）
    for (const [agent, ext, prefix] of [
      ['cline', 'saoudrizwan.claude-dev', 'task-1'],
      ['roo', 'rooveterinaryinc.roo-cline', 'roo-1'],
      ['kilocode', 'kilocode.kilo-code', 'kilo-1']
    ]) {
      const dir = agent === 'cline'
        ? path.join(home, '.cline', 'data', 'tasks', prefix)
        : path.join(home, 'Library', 'Application Support', 'Code', 'User', 'globalStorage', ext, 'tasks', prefix);
      w(path.join(dir, 'api_conversation_history.json'), JSON.stringify([
        { role: 'user', content: prefix + ' 你好' }, { role: 'assistant', content: [{ type: 'text', text: '收到' }] }
      ]));
      w(path.join(dir, 'ui_messages.json'), '[]');
      w(path.join(dir, 'history_item.json'), JSON.stringify({ task: prefix + ' 任务标题' }));
    }
    // Continue / Amp / Droid / Copilot
    w(path.join(home, '.continue', 'sessions', 'c1.json'), JSON.stringify({
      sessionId: 'c-1', title: 'Continue 会话', workspaceDirectory: '/tmp/ws',
      history: [{ message: { role: 'user', content: '你好 Continue' } }, { message: { role: 'assistant', content: '收到' } }]
    }));
    w(path.join(home, '.local', 'share', 'amp', 'threads', 'a1.json'), JSON.stringify({
      id: 'a-1', messages: [{ role: 'user', content: '你好 Amp' }, { role: 'assistant', content: '收到' }]
    }));
    w(path.join(home, '.factory', 'sessions', '2026', 'd1.jsonl'), jl([
      { settings: { cwd: '/tmp/droid' } }, { type: 'user', content: '你好 Droid' }, { type: 'assistant', content: '收到' }
    ]));
    w(path.join(home, '.copilot', 'session-state', 'cp-1', 'events.jsonl'), jl([
      { type: 'user.message', data: { content: '你好 Copilot' } }, { type: 'assistant.message', data: { content: '收到' } }
    ]));
    // CodeBuddy（与 WorkBuddy 同族的 projects/*.jsonl + conversations 表）
    w(path.join(home, '.codebuddy', 'projects', 'proj', 'cb1.jsonl'), jl([
      { type: 'ai-title', aiTitle: 'CodeBuddy 会话', cwd: '/tmp/cb', sessionId: 'cb-1' },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<user_query>你好 CodeBuddy</user_query>' }] }
    ]));
    const cbDb = path.join(home, '.codebuddy', 'codebuddy.db');
    fs.mkdirSync(path.dirname(cbDb), { recursive: true });
    {
      const db = new DatabaseSync(cbDb);
      db.exec('CREATE TABLE conversations (id TEXT PRIMARY KEY, deleted_at INTEGER, last_message_at INTEGER)');
      db.prepare('INSERT INTO conversations (id, deleted_at, last_message_at) VALUES (?,?,?)').run('cb-1', null, 123);
      db.close();
    }

    const checkAdapter = async (agentId, sid, title, msgCount) => {
      const before = sessions.listSessions(agentId, { home });
      const read = await sessions.readSession(agentId, sid, { home });
      const d = await sessions.deleteSession(agentId, sid, { home });
      const after = sessions.listSessions(agentId, { home });
      const r = await sessions.restoreSession(d.trashed, { home, listSync: d.listSync });
      const final = sessions.listSessions(agentId, { home });
      ok('AC-65 ' + agentId + '：会话列表 / 详情 / 删除到废纸篓 / 恢复全链路',
        before.ok === true && before.supported === true && before.total === 1 && before.sessions[0].title === title
        && read.ok === true && read.messages.length === msgCount
        && d.ok === true && after.total === 0 && r.ok === true && final.total === 1,
        JSON.stringify({ before, read: read.messages && read.messages.length, d: d.ok, after: after.total, r: r.ok, final: final.total }));
    };
    await checkAdapter('gemini', 'proj-hash/session-g1', '你好 Gemini', 2);
    await checkAdapter('qwen', 'proj/q1', '你好 Qwen', 2);
    await checkAdapter('iflow', 'proj/i1', '你好 iFlow', 2);
    await checkAdapter('cline', 'task-1', 'task-1 任务标题', 2);
    await checkAdapter('roo', 'roo-1', 'roo-1 任务标题', 2);
    await checkAdapter('kilocode', 'kilo-1', 'kilo-1 任务标题', 2);
    await checkAdapter('continue', 'c-1', 'Continue 会话', 2);
    await checkAdapter('amp', 'a-1', '你好 Amp', 2);
    await checkAdapter('droid', 'd1', '你好 Droid', 2);
    await checkAdapter('copilot', 'cp-1', '你好 Copilot', 2);
    await checkAdapter('codebuddy', 'cb1', 'CodeBuddy 会话', 1);
    const cbCon = new DatabaseSync(cbDb, { readOnly: true });
    const cbRow = cbCon.prepare('SELECT deleted_at FROM conversations WHERE id = ?').get('cb-1');
    cbCon.close();
    ok('AC-65 CodeBuddy 删除会话后 conversations.deleted_at 已还原为 NULL（软删除可恢复）',
      cbRow && cbRow.deleted_at === null, JSON.stringify(cbRow));
    const unsupported = sessions.listSessions('cursor', { home });
    ok('AC-65 未适配的 Agent 返回 supported:false 并列出当前支持的 Agent',
      unsupported.ok === true && unsupported.supported === false && /Antigravity/.test(unsupported.note || ''), JSON.stringify(unsupported));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-66 MCP 市场（官方 Registry 搜索 + 下载量降序 + 安装）与 Skill 市场排序 ==');
  {
    const mcpMarket = require('../src/lib/mcp-market');
    const skillMarket = require('../src/lib/skill-market');
    const root = path.join(__dirname, '..');
    const home = mkHome();
    const memoryDir = path.join(home, 'memory');
    fs.mkdirSync(memoryDir, { recursive: true });
    const regUrl = 'https://mcp-reg.test/v0/servers';
    const mkFetch = () => async (url) => {
      const u = String(url);
      if (u.startsWith(regUrl)) {
        return { ok: true, status: 200, json: async () => ({ servers: [
          { server: { name: 'io.demo/small', title: 'Small', description: '小下载量', version: '1.0.0', packages: [{ registryType: 'npm', identifier: 'small-mcp', runtimeHint: 'npx', transport: { type: 'stdio' }, environmentVariables: [{ name: 'TOKEN', isRequired: true, isSecret: true, description: '令牌' }] }] }, _meta: { 'io.modelcontextprotocol.registry/official': { isLatest: true } } },
          { server: { name: 'io.demo/big', title: 'Big', description: '大下载量', version: '2.0.0', packages: [{ registryType: 'npm', identifier: 'big-mcp', runtimeHint: 'npx', transport: { type: 'stdio' } }] }, _meta: { 'io.modelcontextprotocol.registry/official': { isLatest: true } } },
          { server: { name: 'io.demo/old', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://old.example.com/mcp' }] }, _meta: { 'io.modelcontextprotocol.registry/official': { isLatest: false } } },
          { server: { name: 'io.demo/remote', title: 'Remote', description: '远程', version: '1.0.0', remotes: [{ type: 'streamable-http', url: 'https://remote.example.com/mcp' }] }, _meta: { 'io.modelcontextprotocol.registry/official': { isLatest: true } } }
        ] }) };
      }
      if (u.includes('/downloads/point/last-month/big-mcp')) return { ok: true, status: 200, json: async () => ({ downloads: 900000 }) };
      if (u.includes('/downloads/point/last-month/small-mcp')) return { ok: true, status: 200, json: async () => ({ downloads: 12 }) };
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const r = await mcpMarket.searchMcpMarket('mcp', { fetch: mkFetch(), baseUrl: 'https://mcp-reg.test', npmBase: 'https://npm.test', limit: 10 });
    ok('AC-66 MCP 市场：搜索官方 Registry、过滤非最新版本、按下载量降序（大 > 小 > 远程）',
      r.ok === true && r.servers.length === 3 && r.servers[0].id === 'io.demo/big' && r.servers[0].downloads === 900000
      && r.servers[1].id === 'io.demo/small' && r.servers[1].downloads === 12 && r.servers[2].id === 'io.demo/remote'
      && !r.servers.some((s) => s.id === 'io.demo/old'), JSON.stringify(r.servers && r.servers.map((s) => [s.id, s.downloads])));
    const big = r.servers[0];
    ok('AC-66 MCP 市场条目转为规范定义：npm → npx -y <pkg>，远程 → http url',
      JSON.stringify(mcpMarket.marketDefinition(big)) === JSON.stringify({ transport: 'stdio', command: 'npx', args: ['-y', 'big-mcp'], env: {} })
      && mcpMarket.marketDefinition(r.servers[2]).url === 'https://remote.example.com/mcp');
    const inst = mcpMarket.installMarketMcp({ home, memoryDir, item: big, targets: ['workbuddy-ai', 'claude'] });
    const cfg = JSON.parse(fs.readFileSync(path.join(home, '.workbuddy-ai', 'mcp.json'), 'utf8'));
    const hub = JSON.parse(fs.readFileSync(path.join(memoryDir, 'MCP', 'servers.json'), 'utf8'));
    ok('AC-66 MCP 市场安装：写入 MCP 总库并按各 Agent 原生格式写入所选 Agent',
      inst.ok === true && (inst.installed || []).length === 2
      && cfg.mcpServers.big && cfg.mcpServers.big.command === 'npx'
      && hub.servers.big && hub.servers.big.args[1] === 'big-mcp', JSON.stringify({ inst: inst.installed, cfg, hub }));
    const skillR = await skillMarket.searchMarket('x', {
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ skills: [
        { id: 'a/b', source: 'a/b', skillId: 'b', name: 'b', installs: 10 },
        { id: 'c/d', source: 'c/d', skillId: 'd', name: 'd', installs: 500 },
        { id: 'e/f', source: 'e/f', skillId: 'f', name: 'f', installs: 100 }
      ] }) }),
      baseUrl: 'https://skill.test'
    });
    ok('AC-66 Skill 市场搜索结果默认按安装量降序（500 > 100 > 10）',
      skillR.ok === true && skillR.skills.map((s) => s.installs).join(',') === '500,100,10', JSON.stringify(skillR.skills));
    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const marketSrc = readSrc(root, 'src/renderer/js/features/mcp-market.js');
    ok('AC-66 MCP 市场源码接线：IPC / preload / 分段页 / 市场列表 / 详情安装弹窗 / 渲染函数',
      /ipcMain\.handle\('mcp:marketSearch'/.test(mainSrc) && /ipcMain\.handle\('mcp:marketInstall'/.test(mainSrc)
      && /mcpMarketSearch:/.test(preloadSrc) && /mcpMarketInstall:/.test(preloadSrc)
      && /id="mcpViewTabs"/.test(htmlSrc) && /id="mcpPaneMarket"/.test(htmlSrc) && /id="mcpMarketList"/.test(htmlSrc)
      && /id="modalMarketMcp"/.test(htmlSrc) && /js\/features\/mcp-market\.js/.test(htmlSrc)
      && /function switchMcpViewTab\(/.test(marketSrc) && /function mcpMarketSearch\(/.test(marketSrc)
      && /function renderMcpMarketList\(/.test(marketSrc) && /function installFromMcpMarket\(/.test(marketSrc));
    fs.rmSync(home, { recursive: true, force: true });
  }

  console.log('== AC-67 弹窗 ESC 关闭 / 删除结果提示框可关闭 / MCP 详情头部精简 ==');
  {
    const root = path.join(__dirname, '..');
    const modalSrc = readSrc(root, 'src/renderer/js/ui/modal.js');
    const skillsSrc = readSrc(root, 'src/renderer/js/features/skills.js');
    const mcpSrc = readSrc(root, 'src/renderer/js/features/mcp.js');
    const bindingsSrc = readSrc(root, 'src/renderer/js/bindings/module-bindings.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-67 ESC 关闭最上层弹窗：全局 keydown 监听 + 跳过 data-no-esc 的进度弹窗',
      /function closeTopModalOnEsc\(/.test(modalSrc) && /document\.addEventListener\('keydown', closeTopModalOnEsc\)/.test(modalSrc)
      && /o\.dataset\.noEsc !== '1'/.test(modalSrc)
      && /id="modalBusy" data-no-esc="1"/.test(htmlSrc));
    ok('AC-67 Skill / MCP 删除结果框有关闭按钮，点击后隐藏结果框并清空 lastDel',
      /data-close-result="skill"/.test(skillsSrc) && /data-close-result="mcp"/.test(mcpSrc)
      && /closeResultNotice\('skillsResult'\)/.test(bindingsSrc) && /closeResultNotice\('mcpResult'\)/.test(bindingsSrc)
      && /\.result-close\s*\{[^}]*position:\s*absolute/.test(cssSrc));
    ok('AC-67 MCP 详情头部精简：命令只显示文件名、环境变量 / 请求头只显示项数，完整信息放 title',
      /function mcpLeadBrief\(/.test(mcpSrc) && /function mcpLeadFull\(/.test(mcpSrc)
      && /'环境变量 ' \+ s\.envKeys\.length \+ ' 项'/.test(mcpSrc) && /'请求头 ' \+ s\.headerKeys\.length \+ ' 项'/.test(mcpSrc)
      && /\$\('#mcpDetailLead'\)\.title = mcpLeadFull\(s\)/.test(mcpSrc)
      && !/env: ' \+ s\.envKeys\.join/.test(mcpSrc));
  }


  console.log('== AC-68 提示框左滑关闭 / 叉号居中 / 顶部快捷按钮移除 / 按钮改名 ==');
  {
    const root = path.join(__dirname, '..');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const swipeSrc = readSrc(root, 'src/renderer/js/ui/swipe.js');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-68 三处结果提示框统一为左滑关闭结构（露出关闭按钮再点，不套两次确认）',
      (htmlSrc.match(/data-swipe-del="notice"/g) || []).length === 4
      && /id="skillsResultRow"[\s\S]*?data-target="skillsResult"/.test(htmlSrc)
      && /id="mcpResultRow"[\s\S]*?data-target="mcpResult"/.test(htmlSrc)
      && /id="sessionsNoticeRow"[\s\S]*?data-target="sessionsNotice"/.test(htmlSrc)
      && /id="historyNoticeRow"[\s\S]*?data-target="historyNotice"/.test(htmlSrc)
      && /function closeResultNotice\(/.test(swipeSrc) && /closest\('\.swipe-del\[data-swipe-del="notice"\]'\)/.test(swipeSrc) && /closeResultNotice\(btn\.dataset\.target\)/.test(swipeSrc));
    ok('AC-68 叉号垂直居中；「打开记忆文件」改名为「查看全局通用记忆」；顶部两个快捷按钮已删除',
      /\.result-close\s*\{[^}]*top:\s*50%[^}]*translateY\(-50%\)/.test(cssSrc)
      && /\.notice-swipe \.swipe-del/.test(cssSrc)
      && /查看全局通用记忆/.test(htmlSrc) && !/打开记忆文件/.test(htmlSrc)
      && !/id="btnOpenSettings"/.test(htmlSrc) && !/id="btnHistory"/.test(htmlSrc));
  }

  console.log('== AC-69 市场分页器（默认 10 条、点击切换页码、无无限滚动）/ MCP 去掉空搜索 ==');
  {
    const root = path.join(__dirname, '..');
    const mcpMarket = require('../src/lib/mcp-market');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const skillsSrc = readSrc(root, 'src/renderer/js/features/skills.js');
    const marketSrc = readSrc(root, 'src/renderer/js/features/mcp-market.js');
    const bindingsSrc = readSrc(root, 'src/renderer/js/bindings/module-bindings.js');
    const stateSrc = readSrc(root, 'src/renderer/js/core/state.js');
    const utilsSrc = readSrc(root, 'src/renderer/js/core/utils.js');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    const empty = await mcpMarket.searchMcpMarket('', { fetch: async () => ({ ok: true, status: 200, json: async () => ({ servers: [] }) }) });
    ok('AC-69 MCP 市场空关键词返回明确错误（与 Skill 市场一致）',
      empty.ok === false && /至少 2 个字符/.test(empty.error || '') && empty.servers.length === 0, JSON.stringify(empty));
    ok('AC-69 两市场分页器 UI：每页默认 10、可选 10/20/30/50、页码容器（无加载更多 / 哨兵）',
      /id="marketPageSize"[\s\S]*?<option value="10" selected>/.test(htmlSrc)
      && /id="mcpMarketPageSize"[\s\S]*?<option value="10" selected>/.test(htmlSrc)
      && /id="marketPager"/.test(htmlSrc) && /id="mcpMarketPager"/.test(htmlSrc)
      && !/btnMarketLoadMore/.test(htmlSrc) && !/btnMcpMarketLoadMore/.test(htmlSrc)
      && !/marketSentinel/.test(htmlSrc) && !/mcpMarketSentinel/.test(htmlSrc)
      && (stateSrc.match(/pageSize: 10/g) || []).length >= 2);
    ok('AC-69 分页器点击切换页码：pagerHtml 页码按钮 + marketGoPage / mcpMarketGoPage 切片，无无限滚动',
      /function pagerHtml\(/.test(utilsSrc) && /data-page="\$\{n - 1\}"/.test(utilsSrc)
      && /function marketGoPage\(/.test(skillsSrc) && /m\.results\.slice\(m\.page \* size/.test(skillsSrc)
      && /function mcpMarketGoPage\(/.test(marketSrc) && /m\.results\.slice\(m\.page \* size/.test(marketSrc)
      && /q\.length < 2/.test(skillsSrc) && /q\.length < 2/.test(marketSrc)
      && /#marketPager'\)\.addEventListener\('click'/.test(bindingsSrc) && /marketGoPage\(Number\(b\.dataset\.page\)\)/.test(bindingsSrc)
      && /#mcpMarketPager'\)\.addEventListener\('click'/.test(bindingsSrc) && /mcpMarketGoPage\(Number\(b\.dataset\.page\)\)/.test(bindingsSrc)
      && !/bindLazyMore/.test(bindingsSrc) && !/IntersectionObserver/.test(bindingsSrc)
      && /\.market-pager\s*\{/.test(cssSrc) && /\.pager-btn\s*\{/.test(cssSrc));
    ok('AC-69 分页器按钮文案：显示「第 X / Y 页 · 共 M 条」，上一页 / 下一页禁用态',
      /第 \$\{m\.page \+ 1\} \/ \$\{pages\} 页 · 共 \$\{total\} 条/.test(skillsSrc)
      && /第 \$\{m\.page \+ 1\} \/ \$\{pages\} 页 · 共 \$\{total\} 条/.test(marketSrc)
      && /上一页/.test(utilsSrc) && /下一页/.test(utilsSrc));
  }

  console.log('== AC-70 设置 / 版本历史独立视图 + AgentNexus 改名 ==');
  {
    const root = path.join(__dirname, '..');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const stateSrc = readSrc(root, 'src/renderer/js/core/state.js');
    const viewSrc = readSrc(root, 'src/renderer/js/features/memory-view.js');
    const bindingsSrc = readSrc(root, 'src/renderer/js/bindings/module-bindings.js');
    const dashBindingsSrc = readSrc(root, 'src/renderer/js/bindings/dashboard-bindings.js');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const mainSrc = readSrc(root, 'main.js');
    const deploySrc = fs.readFileSync(path.join(root, 'scripts', 'deploy-local.js'), 'utf8');
    ok('AC-70 设置 / 版本历史改为左侧导航独立视图，顶部快捷按钮已移除',
      /id="viewHistory"/.test(htmlSrc) && /id="viewSettings"/.test(htmlSrc)
      && /data-view="history"/.test(htmlSrc) && /data-view="settings"/.test(htmlSrc)
      && !/id="modalHistory"/.test(htmlSrc) && !/id="modalSettings"/.test(htmlSrc)
      && /switchView\(b\.dataset\.view\)/.test(dashBindingsSrc)
      && htmlSrc.indexOf('id="viewSettings"') > htmlSrc.indexOf('<main class="main-col">') && htmlSrc.indexOf('id="viewSettings"') < htmlSrc.indexOf('</main>')
      && htmlSrc.indexOf('id="viewHistory"') > htmlSrc.indexOf('<main class="main-col">') && htmlSrc.indexOf('id="viewHistory"') < htmlSrc.indexOf('</main>')
      && /history:\s*\{\s*title:/.test(stateSrc) && /settings:\s*\{\s*title:/.test(stateSrc)
      && /#viewHistory'\)\.classList\.toggle/.test(viewSrc) && /#viewSettings'\)\.classList\.toggle/.test(viewSrc)
      && /loadHistory\(\)/.test(viewSrc) && /openSettings\(\)/.test(viewSrc));
    ok('AC-70 软件改名 AgentNexus（显示名 / 安装包 / bundle id / 标题 / User-Agent），数据目录同步为 AgentNexus（FR-80）',
      pkg.productName === 'AgentNexus' && /electron-packager \. AgentNexus/.test(pkg.scripts.build)
      && /com\.agentnexus\.app/.test(pkg.scripts.build) && /const APP_NAME = 'AgentNexus'/.test(deploySrc)
      && /app\.setName\('AgentNexus'\)/.test(mainSrc) && /<title>AgentNexus<\/title>/.test(htmlSrc)
      && /side-name">AgentNexus/.test(htmlSrc)
      && /AgentNexus\/2\.0/.test(readSrc(root, 'src/lib/skill-market.js')) && /AgentNexus\/2\.0/.test(readSrc(root, 'src/lib/mcp-market.js'))
      && /path\.join\(home, 'AgentNexus'\)/.test(readSrc(root, 'src/lib/config.js'))
      && /'AgentNexus'\)/.test(mainSrc));
  }

  console.log('== AC-71 结果提示框高度匹配（外层留边距、内层零边距、外层隐藏不占位） ==');
  {
    const root = path.join(__dirname, '..');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    const utilsSrc = readSrc(root, 'src/renderer/js/core/utils.js');
    const skillsSrc = readSrc(root, 'src/renderer/js/features/skills.js');
    const mcpSrc = readSrc(root, 'src/renderer/js/features/mcp.js');
    const sessionsSrc = readSrc(root, 'src/renderer/js/features/sessions.js');
    ok('AC-71 提示框外层 .notice-swipe 承担边距、内层 margin:0，滑出按钮高度与提示框一致',
      /\.notice-swipe\s*\{[^}]*margin:\s*0 0 12px/.test(cssSrc)
      && /\.notice-swipe \.swipe-content\.skill-result[\s\S]*?margin:\s*0;/.test(cssSrc)
      && /\.notice-swipe \.swipe-content\.sess-notice[\s\S]*?margin:\s*0;/.test(cssSrc)
      && /\.notice-swipe \.swipe-actions\s*\{[^}]*padding:\s*0 0 0 8px/.test(cssSrc)
      && /\.notice-swipe \.swipe-del\s*\{[^}]*border-radius:\s*11px/.test(cssSrc));
    ok('AC-71 提示框隐藏时连同外层 swipe-row 一起隐藏（不残留空白），显示时一起显示',
      /function showNoticeBox\(/.test(utilsSrc) && /function hideNoticeBox\(/.test(utilsSrc)
      && /showNoticeBox\('skillsResult'\)/.test(skillsSrc) && /showNoticeBox\('mcpResult'\)/.test(mcpSrc)
      && /showNoticeBox\('sessionsNotice'\)/.test(sessionsSrc) && /hideNoticeBox\('sessionsNotice'\)/.test(sessionsSrc)
      && (htmlSrc.match(/class="swipe-row notice-swipe hidden"/g) || []).length === 4);
  }

  console.log('== AC-72 页面布局统一：内容区铺满居中 + 设置/版本历史新排布 ==');
  {
    const root = path.join(__dirname, '..');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-72 右侧主区域固定视口高度、各页面铺满剩余高度并居中（最大宽度 1360）',
      /\.main-col\s*\{[^}]*height:\s*100vh[^}]*overflow:\s*hidden/.test(cssSrc)
      && /\.app-shell \.wrap\s*\{[^}]*flex:\s*1 1 auto[^}]*max-width:\s*1360px[^}]*margin:\s*0 auto[^}]*display:\s*flex/.test(cssSrc)
      && /#viewSkills \.skill-list, #viewMcp \.skill-list\s*\{[^}]*flex:\s*1 1 auto[^}]*overflow:\s*auto/.test(cssSrc)
      && /\.mcp-agent-strip\s*\{[^}]*display:\s*grid[^}]*justify-items:\s*center/.test(cssSrc));
    ok('AC-72 设置页卡片居中占满可用宽度；版本历史改为头部操作 + 左时间线卡片 + 右 diff 卡片铺满高度',
      /id="viewSettings"[\s\S]*?class="card settings-card"/.test(htmlSrc)
      && /class="view-head"/.test(htmlSrc) && /class="view-head-actions"/.test(htmlSrc)
      && /id="viewHistory"[\s\S]*?class="history-side-title"/.test(htmlSrc)
      && /id="btnHistoryToggle"/.test(htmlSrc) && /class="history-layout history-collapsed" id="historyLayout"/.test(htmlSrc)
      && /function toggleHistorySide\(/.test(readSrc(root, 'src/renderer/js/features/history.js'))
      && /#btnHistoryToggle'\)\.addEventListener\('click', toggleHistorySide\)/.test(readSrc(root, 'src/renderer/js/bindings/module-bindings.js'))
      && /\.settings-card\s*\{[^}]*max-width:\s*none[^}]*flex:\s*1 1 auto[^}]*display:\s*flex/.test(cssSrc)
      && /#viewSettings \.settings-card \.close-row\s*\{[^}]*margin-top:\s*auto/.test(cssSrc)
      && /\.mcp-agent-strip\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(9, minmax\(0, 1fr\)\)/.test(cssSrc)
      && /#viewHistory \.history-layout\s*\{[^}]*grid-template-columns:\s*300px minmax\(0, 1fr\)/.test(cssSrc)
      && /#viewHistory \.history-side, #viewHistory \.history-main\s*\{[^}]*border:\s*2px solid var\(--ink\)[^}]*border-radius:\s*16px/.test(cssSrc)
      && /#viewHistory \.diff-wrap\s*\{[^}]*flex:\s*1 1 auto[^}]*max-height:\s*none/.test(cssSrc)
      && /#viewHistory \.history-layout\.history-collapsed\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/.test(cssSrc)
      && /#viewHistory \.history-layout\.history-collapsed \.history-side\s*\{[^}]*display:\s*none/.test(cssSrc)
      && /#viewHistory \.tl-actions\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/.test(cssSrc));
  }

  console.log('== AC-73 Codex 合并条目（CLI + 桌面版共用 ~/.codex） ==');
  {
    const root = path.join(__dirname, '..');
    const agentsLib = require('../src/lib/agents');
    const skillsLib = require('../src/lib/skills');
    const mcpLib = require('../src/lib/mcp');
    const utilsSrc = readSrc(root, 'src/renderer/js/core/utils.js');
    const memoryViewSrc = readSrc(root, 'src/renderer/js/features/memory-view.js');
    const codexAgent = agentsLib.AGENTS.find((a) => a.id === 'codex');
    const srcAll = walkSourceFiles(path.join(root, 'src'), ['.js', '.html', '.css']).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    ok('AC-73 codex 条目 id 不变、名称统一为 Codex，Skill / MCP / 图标名称表同步且源码不再出现 Codex CLI',
      !!codexAgent && codexAgent.name === 'Codex'
      && skillsLib.SKILL_AGENTS.find((a) => a.id === 'codex').name === 'Codex'
      && mcpLib.MCP_AGENTS.find((a) => a.id === 'codex').name === 'Codex'
      && /codex:\s*'Codex'/.test(utilsSrc)
      && !/Codex CLI/.test(srcAll),
      JSON.stringify({ name: codexAgent && codexAgent.name, skill: skillsLib.SKILL_AGENTS.find((a) => a.id === 'codex').name, mcp: mcpLib.MCP_AGENTS.find((a) => a.id === 'codex').name }));

    // ② 安装形态探测（只做卡片徽标，不拆卡片）
    const h = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-codex-surface-'));
    const wf = (home, rel, content) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content || 'x', 'utf8'); return p; };
    const sOpts = { platform: 'darwin', pathEnv: '', binDirs: ['~/.local/bin', '~/bin'], appDirs: ['~/Applications'] };
    const sNone = agentsLib.detectSurfaces(codexAgent, h, sOpts);
    const cliBin = wf(h, '.local/bin/codex', '#!/bin/sh\n'); fs.chmodSync(cliBin, 0o755);
    const sCli = agentsLib.detectSurfaces(codexAgent, h, sOpts);
    wf(h, 'Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex', 'x');
    const sBoth = agentsLib.detectSurfaces(codexAgent, h, sOpts);
    fs.rmSync(cliBin);
    const sDesk = agentsLib.detectSurfaces(codexAgent, h, sOpts);
    ok('AC-73 detectSurfaces 识别 CLI / 桌面版并生成徽标文案（CLI + 桌面版 / 仅 CLI / 仅桌面版）',
      sNone && sNone.cli === false && sNone.desktop === false && sNone.label === ''
      && sCli.cli === true && sCli.desktop === false && sCli.label === '仅 CLI'
      && sBoth.cli === true && sBoth.desktop === true && sBoth.label === 'CLI + 桌面版'
      && sDesk.cli === false && sDesk.desktop === true && sDesk.label === '仅桌面版'
      && agentsLib.detectSurfaces(agentsLib.AGENTS.find((a) => a.id === 'windsurf'), h, sOpts) === null,
      JSON.stringify({ sNone, sCli, sBoth, sDesk }));
    wf(h, '.codex/AGENTS.md', '# Codex 原记忆\n- 偏好中文');
    wf(h, 'Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex', 'x');
    const sCtx = switcher.makeCtx({ home: h, masterPath: path.join(h, 'memory', 'AGENTS.md'), copyMode: false, platform: 'darwin', pathEnv: '', binDirs: ['~/.local/bin', '~/bin'], appDirs: ['~/Applications'] });
    const sSt = switcher.listStatus(sCtx).filter((a) => a.id === 'codex');
    ok('AC-73 listStatus 的 codex 条目带 surface.label 且仍只有 1 条 codex',
      sSt.length === 1 && sSt[0].surface && sSt[0].surface.label === '仅桌面版' && sSt[0].name === 'Codex',
      JSON.stringify(sSt.map((x) => ({ id: x.id, name: x.name, surface: x.surface }))));

    // ③ 扫描夹具：真实 memories_v2 布局 + 排除项
    const sh = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-codex-scan-'));
    wf(sh, '.codex/AGENTS.md', '# Codex 全局\n- 偏好中文');
    wf(sh, '.codex/memories_v2/extensions/ad_hoc/note.md', '# Ad-hoc note\n- 记住：周五交作业');
    wf(sh, '.codex/memories_v2/extensions/ad_hoc/instructions.md', '# Ad-hoc notes\n## Instructions\n系统说明，不是用户记忆');
    wf(sh, '.codex/memories_v2/rollout_summaries/s1.md', '# 摘要\n- 讨论了部署方案');
    wf(sh, '.codex/memories_v2/phase2_workspace_diff.md', 'diff --git a/x b/x\n临时 diff');
    wf(sh, '.codex/memories_v2/.codex-baseline/old.md', '# baseline 旧快照');
    wf(sh, '.codex/memories_v2/.git/HEAD.md', 'ref: refs/heads/main');
    const sMaster = path.join(sh, 'memory', 'AGENTS.md');
    const scan1 = scanMemories({ home: sh, masterPath: sMaster });
    const cx1 = scan1.agents.find((a) => a.id === 'codex');
    ok('AC-73 Codex 扫描读取 AGENTS.md + ad-hoc 笔记 + rollout 摘要，排除系统说明 / 临时 diff / .git / baseline',
      !!cx1 && cx1.name === 'Codex'
      && cx1.files.some((f) => /\.codex\/AGENTS\.md$/.test(f.path))
      && cx1.files.some((f) => /ad_hoc\/note\.md$/.test(f.path) && f.content.includes('周五交作业'))
      && cx1.files.some((f) => /rollout_summaries\/s1\.md$/.test(f.path) && f.content.includes('部署方案'))
      && !cx1.files.some((f) => /instructions\.md$|phase2_workspace_diff\.md$|\.codex-baseline|\.git\//.test(f.path))
      && !cx1.files.some((f) => /系统说明|临时 diff|baseline 旧快照/.test(f.content)),
      cx1 ? cx1.files.map((f) => f.label + ' :: ' + f.path.replace(sh, '~')).join(' ; ') : 'no codex');

    // ④ stage1_outputs 只读 DB 导出（有行导出 / 空表无条目 / 不进入编辑自带记忆列表）
    const { DatabaseSync } = require('node:sqlite');
    const dbPath = path.join(sh, '.codex', 'memories_v2_1.sqlite');
    const db = new DatabaseSync(dbPath);
    db.exec('CREATE TABLE stage1_outputs (thread_id TEXT PRIMARY KEY, source_updated_at INTEGER NOT NULL, raw_memory TEXT NOT NULL, rollout_summary TEXT NOT NULL, rollout_slug TEXT, generated_at INTEGER NOT NULL, usage_count INTEGER, last_usage INTEGER, selected_for_phase2 INTEGER NOT NULL DEFAULT 0, selected_for_phase2_source_updated_at INTEGER)');
    const ins = db.prepare('INSERT INTO stage1_outputs (thread_id, source_updated_at, raw_memory, rollout_summary, rollout_slug, generated_at) VALUES (?, ?, ?, ?, ?, ?)');
    ins.run('t-001', 100, '原始记忆：用户在学 FastAPI 部署', '摘要：完成服务器部署练习', 'deploy-notes', 200);
    db.close();
    const scan2 = scanMemories({ home: sh, masterPath: sMaster });
    const cx2 = scan2.agents.find((a) => a.id === 'codex');
    const dbFile = cx2 && cx2.files.find((f) => f.label === '自动记忆（DB）');
    ok('AC-73 stage1_outputs 有行时只读导出为「自动记忆（DB）」来源，内容含 raw_memory 与摘要',
      !!dbFile && dbFile.readOnly === true && dbFile.kind === 'auto'
      && dbFile.content.includes('用户在学 FastAPI 部署') && dbFile.content.includes('完成服务器部署练习')
      && dbFile.path === dbPath,
      JSON.stringify(dbFile && { path: dbFile.path, readOnly: dbFile.readOnly, head: dbFile.content.slice(0, 80) }));
    const eh = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-codex-emptydb-'));
    wf(eh, '.codex/AGENTS.md', '# Codex 空库测试');
    const edb = new DatabaseSync(path.join(eh, '.codex', 'memories_v2_1.sqlite'));
    edb.exec('CREATE TABLE stage1_outputs (thread_id TEXT PRIMARY KEY, source_updated_at INTEGER NOT NULL, raw_memory TEXT NOT NULL, rollout_summary TEXT NOT NULL, rollout_slug TEXT, generated_at INTEGER NOT NULL)');
    edb.close();
    let emptyErr = '';
    let ecx = null;
    try { ecx = scanMemories({ home: eh, masterPath: path.join(eh, 'memory', 'AGENTS.md') }).agents.find((a) => a.id === 'codex'); } catch (e) { emptyErr = String(e && e.message); }
    ok('AC-73 空表 / 无 DB 不报错且不产生「自动记忆（DB）」条目',
      !emptyErr && !!ecx && ecx.files.length === 1 && !ecx.files.some((f) => f.label === '自动记忆（DB）'),
      emptyErr || (ecx ? ecx.files.map((f) => f.label).join(',') : 'no codex'));
    const nCtx = switcher.makeCtx({ home: sh, masterPath: sMaster, copyMode: false, platform: 'darwin', pathEnv: '', binDirs: [], appDirs: [] });
    const nl = nativeMem.listNativeFiles('codex', nCtx);
    ok('AC-73 只读 DB 来源不进入「编辑自带记忆」文件列表（ad-hoc 笔记仍在）',
      !!nl && nl.ok === true
      && !nl.files.some((f) => f.label === '自动记忆（DB）' || f.readOnly)
      && nl.files.some((f) => /ad_hoc\/note\.md$/.test(f.path)),
      JSON.stringify(nl && nl.files.map((f) => f.label + ' :: ' + f.path.replace(sh, '~'))));

    // ⑤ 渲染层：卡片名称旁渲染安装形态徽标
    ok('AC-73 记忆管理卡片名称旁渲染安装形态徽标（surface.label，不拆卡片）',
      /a\.surface\s*&&\s*a\.surface\.label/.test(memoryViewSrc) && /surface-badge/.test(memoryViewSrc));
  }

  console.log('== AC-74 2026 改名 / 路径变更 + 安装形态徽标推广 ==');
  {
    const root = path.join(__dirname, '..');
    const agentsLib = require('../src/lib/agents');
    const skillsLib = require('../src/lib/skills');
    const mcpLib = require('../src/lib/mcp');
    const utilsSrc = readSrc(root, 'src/renderer/js/core/utils.js');
    const memoryViewSrc = readSrc(root, 'src/renderer/js/features/memory-view.js');
    const RENAMED = {
      cursor: 'Grok Build 桌面版', grok: 'Grok Build TUI', windsurf: 'Devin Desktop',
      codebuddy: 'WorkBuddy Code', gemini: 'Antigravity', trae: 'TRAE', qoder: 'Qoder IDE'
    };
    const nameOf = (list, id) => (list.find((a) => a.id === id) || {}).name;
    const okNames = Object.keys(RENAMED).every((id) =>
      nameOf(agentsLib.AGENTS, id) === RENAMED[id] && nameOf(skillsLib.SKILL_AGENTS, id) === RENAMED[id] && nameOf(mcpLib.MCP_AGENTS, id) === RENAMED[id]);
    ok('AC-74 7 个条目在 AGENTS / SKILL_AGENTS / MCP_AGENTS 同步改名，id 不变，kiro 名称不变',
      okNames && nameOf(agentsLib.AGENTS, 'kiro') === 'Kiro' && nameOf(agentsLib.AGENTS, 'codex') === 'Codex'
      && agentsLib.AGENTS.length === 27
      && Object.keys(RENAMED).every((id) => skillsLib.SKILL_AGENTS.some((a) => a.id === id) && mcpLib.MCP_AGENTS.some((a) => a.id === id)),
      JSON.stringify(Object.keys(RENAMED).map((id) => [id, nameOf(agentsLib.AGENTS, id), nameOf(skillsLib.SKILL_AGENTS, id), nameOf(mcpLib.MCP_AGENTS, id)])));
    const iconChecks = [
      [/cursor:\s*'Grok Build 桌面版'/, 'cursor'], [/grok:\s*'Grok Build TUI'/, 'grok'], [/windsurf:\s*'Devin Desktop'/, 'windsurf'],
      [/codebuddy:\s*'WorkBuddy Code'/, 'codebuddy'], [/gemini:\s*'Antigravity'/, 'gemini'], [/trae:\s*'TRAE'/, 'trae'], [/qoder:\s*'Qoder IDE'/, 'qoder']
    ];
    ok('AC-74 utils.js 的 AGENT_ICON_NAMES 同步为新名称', iconChecks.every(([re]) => re.test(utilsSrc)),
      iconChecks.filter(([re]) => !re.test(utilsSrc)).map(([, id]) => id).join(','));

    const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-antigravity-'));
    const wg = (rel, content) => { const p = path.join(gh, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); return p; };
    wg('.gemini/GEMINI.md', '# Gemini 全局规则\n- 回答简洁');
    wg('.gemini/config/GEMINI.md', '# Antigravity 全局 GEMINI.md\n- 偏好 TypeScript');
    wg('.gemini/config/AGENTS.md', '# Antigravity 全局 AGENTS.md\n- 先写测试');
    wg('.gemini/config/rules/team.md', '# 团队规则\n- 提交前跑测试');
    const gScan = scanMemories({ home: gh, masterPath: path.join(gh, 'memory', 'AGENTS.md') });
    const gAgent = gScan.agents.find((a) => a.id === 'gemini');
    const gPaths = gAgent ? gAgent.files.map((f) => f.path.replace(gh, '~')) : [];
    ok('AC-74 Antigravity 扫描 ~/.gemini/GEMINI.md 与全局发现层 ~/.gemini/config/（GEMINI.md / AGENTS.md / rules/*.md）',
      !!gAgent && gAgent.name === 'Antigravity'
      && ['.gemini/GEMINI.md', '.gemini/config/GEMINI.md', '.gemini/config/AGENTS.md', '.gemini/config/rules/team.md']
        .every((rel) => gPaths.includes('~/' + rel)),
      gPaths.join(' ; '));

    const gMcpAgent = mcpLib.MCP_AGENTS.find((a) => a.id === 'gemini');
    ok('AC-74 MCP_AGENTS 的 gemini 条目改读 ~/.gemini/config/mcp_config.json', !!gMcpAgent && gMcpAgent.file === '~/.gemini/config/mcp_config.json' && gMcpAgent.name === 'Antigravity',
      gMcpAgent && gMcpAgent.file);
    wg('.gemini/config/mcp_config.json', JSON.stringify({
      mcpServers: {
        fs: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'] },
        remote1: { serverUrl: 'https://mcp.example.com/sse' }
      }
    }));
    wg('.gemini/settings.json', JSON.stringify({ mcpServers: { legacyOnly: { command: 'node', args: ['legacy.js'] } } }));
    const gMcp = mcpLib.listMcpServers({ home: gh });
    const fsSrv = gMcp.servers.find((s) => s.key === 'fs');
    const rmSrv = gMcp.servers.find((s) => s.key === 'remote1');
    ok('AC-74 Antigravity MCP 扫描新文件（stdio + serverUrl 远程），旧 settings.json 不再扫描',
      !!fsSrv && fsSrv.transport === 'stdio' && fsSrv.installs.some((i) => i.agentId === 'gemini')
      && !!rmSrv && rmSrv.transport === 'http' && rmSrv.url === 'https://mcp.example.com/sse'
      && !gMcp.servers.some((s) => s.key === 'legacyonly'),
      JSON.stringify(gMcp.servers.map((s) => [s.key, s.transport, s.url])));

    const gSkillAgent = skillsLib.SKILL_AGENTS.find((a) => a.id === 'gemini');
    wg('.gemini/antigravity-cli/skills/demo-skill/SKILL.md', '---\nname: demo-skill\ndescription: Antigravity 全局技能\n---\n\n# Demo\n');
    wg('.gemini/config/skills/cfg-skill/SKILL.md', '---\nname: cfg-skill\ndescription: 全局发现层技能\n---\n\n# Cfg\n');
    const gSkillList = skillsLib.listSkills({ home: gh }).skills || [];
    ok('AC-74 Antigravity Skill 根目录含 ~/.gemini/skills、~/.gemini/antigravity-cli/skills、~/.gemini/config/skills 且可扫描',
      !!gSkillAgent && ['~/.gemini/skills', '~/.gemini/antigravity-cli/skills', '~/.gemini/config/skills'].every((r) => (gSkillAgent.roots || []).includes(r))
      && gSkillList.some((s) => s.key === 'demo-skill') && gSkillList.some((s) => s.key === 'cfg-skill'),
      JSON.stringify(gSkillAgent && gSkillAgent.roots) + ' | ' + JSON.stringify(gSkillList.map((s) => s.key)));

    const sh = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-surface2-'));
    const ws = (rel, content) => { const p = path.join(sh, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content || 'x', 'utf8'); return p; };
    const so = { platform: 'darwin', pathEnv: '', binDirs: ['~/.local/bin'], appDirs: ['~/Applications'] };
    const claudeAgent = agentsLib.AGENTS.find((a) => a.id === 'claude');
    const copilotAgent = agentsLib.AGENTS.find((a) => a.id === 'copilot');
    const clBin = ws('.local/bin/claude', '#!/bin/sh\n'); fs.chmodSync(clBin, 0o755);
    ws('Applications/Claude.app/Contents/Info.plist', 'plist');
    const coBin = ws('.local/bin/copilot', '#!/bin/sh\n'); fs.chmodSync(coBin, 0o755);
    const sClaude = agentsLib.detectSurfaces(claudeAgent, sh, so);
    const sCopilot = agentsLib.detectSurfaces(copilotAgent, sh, so);
    ok('AC-74 detectSurfaces 支持 Claude Code（CLI + 桌面版 Claude.app）与 GitHub Copilot（仅 CLI），其余 Agent 返回 null',
      sClaude && sClaude.cli === true && sClaude.desktop === true && sClaude.label === 'CLI + 桌面版'
      && sCopilot && sCopilot.cli === true && sCopilot.desktop === false && sCopilot.label === '仅 CLI'
      && agentsLib.detectSurfaces(agentsLib.AGENTS.find((a) => a.id === 'windsurf'), sh, so) === null,
      JSON.stringify({ sClaude, sCopilot }));
    ws('.claude/CLAUDE.md', '# Claude 原记忆');
    ws('.copilot/copilot-instructions.md', '# Copilot 原记忆');
    const sCtx2 = switcher.makeCtx({ home: sh, masterPath: path.join(sh, 'memory', 'AGENTS.md'), copyMode: false, platform: 'darwin', pathEnv: '', binDirs: ['~/.local/bin'], appDirs: ['~/Applications'] });
    const st2 = switcher.listStatus(sCtx2);
    const clSt = st2.find((a) => a.id === 'claude');
    const coSt = st2.find((a) => a.id === 'copilot');
    ok('AC-74 listStatus 的 claude / copilot 条目带 surface.label 且各自仍只有 1 条',
      st2.filter((a) => a.id === 'claude').length === 1 && clSt.surface && clSt.surface.label === 'CLI + 桌面版'
      && st2.filter((a) => a.id === 'copilot').length === 1 && coSt.surface && coSt.surface.label === '仅 CLI'
      && /共用同一份全局记忆/.test(memoryViewSrc),
      JSON.stringify([clSt && clSt.surface, coSt && coSt.surface]));
  }

  console.log('== AC-75 记忆目录布局统一：bak/ 只放带修改时间的 AGENTS 历次版本 + 自动迁移 ==');
  {
    const root = path.join(__dirname, '..');
    const layout = require('../src/lib/layout');
    const cfgDefaults = require('../src/lib/config').DEFAULTS;
    const home = mkHome();
    const { memoryDir, masterPath } = mkMaster(home);
    const v1 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第一版'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first', createdAt: '2026-12-17T01:00:00.000Z' }) });
    const v2 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第二版'), scan: { agents: [] }, meta: baseMeta({ createdAt: '2026-12-17T02:00:00.000Z' }) });
    const bakEntries = fs.readdirSync(path.join(memoryDir, 'bak')).sort();
    ok('AC-75 版本快照写入 <memoryDir>/bak/AGENTS-<YYYY-MM-DD_HHmmss>.md，bak/ 里只有 AGENTS 文件，元数据在隐藏索引 .history-index.json',
      history.historyDir(memoryDir) === path.join(memoryDir, 'bak')
      && /^\d{4}-\d{2}-\d{2}_\d{6}$/.test(v1.id) && /^\d{4}-\d{2}-\d{2}_\d{6}$/.test(v2.id)
      && fs.existsSync(path.join(memoryDir, 'bak', `AGENTS-${v1.id}.md`))
      && fs.readFileSync(path.join(memoryDir, 'bak', `AGENTS-${v1.id}.md`), 'utf8') === doc('第一版')
      && history.readVersion(memoryDir, v2.id).content === doc('第二版')
      && fs.existsSync(path.join(memoryDir, '.history-index.json'))
      && !fs.existsSync(path.join(memoryDir, 'bak', 'meta')) && !fs.existsSync(path.join(memoryDir, 'bak', 'index.json'))
      && !fs.existsSync(path.join(memoryDir, 'history')) && !fs.existsSync(path.join(memoryDir, '.history'))
      && bakEntries.length === 2 && bakEntries.every((n) => /^AGENTS-\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?\.md$/.test(n)),
      JSON.stringify(bakEntries));
    ok('AC-75 历次版本一直累积不自动清理（historyKeep 默认 0，pruneVersions 不删除）',
      cfgDefaults.historyKeep === 0 && history.pruneVersions(memoryDir, 0).removed.length === 0 && history.listVersions(memoryDir).length === 2,
      JSON.stringify({ keep: cfgDefaults.historyKeep, versions: history.listVersions(memoryDir).map((v) => v.id) }));
    fs.rmSync(path.join(memoryDir, '.history-index.json'));
    const rebuilt = history.listVersions(memoryDir);
    ok('AC-75 隐藏索引丢失时按 bak/ 文件名重建版本列表（时间取自文件名）',
      rebuilt.length === 2 && rebuilt[0].id === v2.id && rebuilt[1].id === v1.id && fs.existsSync(path.join(memoryDir, '.history-index.json')),
      JSON.stringify(rebuilt.map((v) => v.id)));

    const mh = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-layout-'));
    const wf = (rel, content) => { const p = path.join(mh, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); return p; };
    wf('AGENTS.md', '# 当前全局记忆\n- 不要动');
    wf('history/old-v1/AGENTS.md', '# 旧版 v1');
    wf('history/old-v1/meta.json', JSON.stringify({ id: 'old-v1', createdAt: '2026-12-17T01:00:00.000Z', trigger: 'first', usedAI: true, model: 'm', agentCount: 1, fileCount: 1 }));
    wf('history/index.json', JSON.stringify([{ id: 'old-v1', createdAt: '2026-12-17T01:00:00.000Z', trigger: 'first', usedAI: true, model: 'm', agentCount: 1, fileCount: 1 }]));
    wf('bak/AGENTS-20261218-203747-7873.md', '# 旧 v122 版本');
    wf('bak/meta/20261218-203747-7873.json', JSON.stringify({ id: '20261218-203747-7873', createdAt: '2026-12-18T12:37:47.095Z', trigger: 'manual', usedAI: true, model: 'm', agentCount: 2, fileCount: 3 }));
    wf('bak/index.json', JSON.stringify([{ id: '20261218-203747-7873', createdAt: '2026-12-18T12:37:47.095Z', trigger: 'manual', usedAI: true, model: 'm', agentCount: 2, fileCount: 3 }]));
    wf('bak/AGENTS.md.bak-20261218-1955', '# 旧备份 1');
    wf('AGENTS-20261217-manual.snapshot.md', '# 手动快照');
    wf('bak/mcp/claude/a.json', '{}');
    wf('bak/skills/demo-1/SKILL.md', '---\nname: demo\n---\n');
    wf('README.txt', 'AgentMemoryHub · 通用全局记忆文件夹\n\nAGENTS.md    通用全局记忆主文件\nhistory/     本地版本快照\nbak/         备份文件\n');
    const m1 = layout.migrateMemoryLayout(mh);
    const lv = history.listVersions(mh);
    const bakTop = fs.readdirSync(path.join(mh, 'bak')).sort();
    ok('AC-75 迁移：旧 history / 旧命名版本 / 旧备份统一转成 bak/AGENTS-<修改时间>.md，bak/mcp|skills 移回原位，README 刷新',
      m1.ok === true && m1.versions === 2 && m1.legacy === 2
      && fs.existsSync(path.join(mh, 'bak', 'AGENTS-2026-12-17_090000.md'))
      && fs.existsSync(path.join(mh, 'bak', 'AGENTS-2026-12-18_203747.md'))
      && fs.existsSync(path.join(mh, 'bak', 'AGENTS-2026-12-18_195500.md'))
      && fs.existsSync(path.join(mh, 'bak', 'AGENTS-2026-12-17_000000.md'))
      && !fs.existsSync(path.join(mh, 'history')) && !fs.existsSync(path.join(mh, 'bak', 'mcp')) && !fs.existsSync(path.join(mh, 'bak', 'skills'))
      && !fs.existsSync(path.join(mh, 'bak', 'meta')) && !fs.existsSync(path.join(mh, 'bak', 'index.json'))
      && fs.existsSync(path.join(mh, '.history-index.json'))
      && fs.existsSync(path.join(mh, 'MCP', '.backups', 'claude', 'a.json')) && fs.existsSync(path.join(mh, 'Skills', '.backups', 'demo-1', 'SKILL.md'))
      && fs.readFileSync(path.join(mh, 'AGENTS.md'), 'utf8') === '# 当前全局记忆\n- 不要动'
      && lv.length === 4 && lv.some((v) => v.id === '2026-12-17_090000' && v.trigger === 'first' && v.model === 'm')
      && lv.some((v) => v.id === '2026-12-18_203747' && v.agentCount === 2)
      && lv.some((v) => v.id === '2026-12-18_195500' && v.trigger === 'legacy')
      && history.readVersion(mh, '2026-12-18_195500').content === '# 旧备份 1'
      && bakTop.length === 4 && bakTop.every((n) => /^AGENTS-\d{4}-\d{2}-\d{2}_\d{6}(-\d+)?\.md$/.test(n))
      && /AgentNexus · 通用全局记忆文件夹/.test(fs.readFileSync(path.join(mh, 'README.txt'), 'utf8')) && /本地版本备份/.test(fs.readFileSync(path.join(mh, 'README.txt'), 'utf8')) && !/history\//.test(fs.readFileSync(path.join(mh, 'README.txt'), 'utf8')),
      JSON.stringify({ m1, bakTop, ids: lv.map((v) => v.id + '|' + v.trigger) }));
    const m2 = layout.migrateMemoryLayout(mh);
    ok('AC-75 再次迁移幂等', m2.ok === true && m2.versions === 0 && m2.mcpBackups === 0 && m2.skillBackups === 0 && m2.legacy === 0, JSON.stringify(m2));

    const mcpSrc = readSrc(root, 'lib/mcp.js');
    const skillsSrc = readSrc(root, 'lib/skills.js');
    const mainSrc = readSrc(root, 'main.js');
    const cfgSrc = readSrc(root, 'lib/config.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-75 MCP 备份回 MCP/.backups/<agentId>，Skills 备份回 Skills/.backups，main.js 调用迁移，README / 界面文案同步',
      /path\.join\(memoryDir, 'MCP', '\.backups', agentId\)/.test(mcpSrc)
      && /backupEntry\(hubDir, folder\)/.test(skillsSrc) && !/backupRoot/.test(skillsSrc)
      && /layoutLib\.migrateMemoryLayout/.test(mainSrc)
      && /bak\/\s+本地版本备份/.test(cfgSrc) && !/history\/\s+本地版本快照/.test(cfgSrc)
      && /bak\//.test(htmlSrc) && !/\.history\//.test(htmlSrc));
  }

  console.log('== AC-76 用户数据目录改名 AgentNexus ==');
  {
    const root = path.join(__dirname, '..');
    const mainSrc = readSrc(root, 'main.js');
    ok('AC-76 main.js userData 目录为 AgentNexus，并在 setPath 前把旧 AgentMemoryHub 用户数据目录改名过来',
      /path\.join\(app\.getPath\('appData'\), 'AgentNexus'\)/.test(mainSrc)
      && /renameSync\(OLD_UD, NEW_UD\)/.test(mainSrc) && mainSrc.indexOf('renameSync(OLD_UD, NEW_UD)') < mainSrc.indexOf("app.setPath('userData'"));
  }

  console.log('== AC-78 默认记忆目录 ~/AgentNexus + 旧默认位置自动迁移 ==');
  {
    const root = path.join(__dirname, '..');
    const layout = require('../src/lib/layout');
    const cfgLib = require('../src/lib/config');
    const mainSrc = readSrc(root, 'main.js');
    const wizardSrc = readSrc(root, 'src/renderer/js/features/wizard.js');
    ok('AC-78 defaultMemoryDir 默认目录为 ~/AgentNexus（不再用 Documents）',
      cfgLib.defaultMemoryDir({ platform: 'darwin', home: '/tmp/h', documentsDir: '/tmp/docs', isPackaged: true, projectDir: '/tmp/p' }) === path.join('/tmp/h', 'AgentNexus')
      && cfgLib.defaultMemoryDir({ platform: 'win32', home: 'C:\\Users\\x', documentsDir: 'C:\\Users\\x\\Documents', isPackaged: true, projectDir: 'C:\\p' }) === path.join('C:\\Users\\x', 'AgentNexus'),
      cfgLib.defaultMemoryDir({ platform: 'darwin', home: '/tmp/h', documentsDir: '/tmp/docs', isPackaged: true, projectDir: '/tmp/p' }));
    ok('AC-78 main.js getConfig 调用 migrateMemoryDirLocation(cfg.memoryDir, HOME) 并 repoint，wizard 文案为 ~/AgentNexus',
      /layoutLib\.migrateMemoryDirLocation\(cfg\.memoryDir, HOME\)/.test(mainSrc)
      && /repoint\(ctxOf\(cfg\)\)/.test(mainSrc)
      && /~\/AgentNexus/.test(wizardSrc) && !/Documents\/AgentNexus/.test(wizardSrc) && !/AgentMemoryHub/.test(wizardSrc));

    const mk = (home, rel, content) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, content, 'utf8'); return p; };
    const h1 = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-home1-'));
    const old1 = path.join(h1, 'Documents', 'AgentNexus');
    mk(h1, 'Documents/AgentNexus/AGENTS.md', '# 当前\n');
    mk(h1, 'Documents/AgentNexus/bak/AGENTS-2026-12-18_203747.md', '# v\n');
    const r1 = layout.migrateMemoryDirLocation(old1, h1);
    const t1 = path.join(h1, 'AgentNexus');
    ok('AC-78 migrateMemoryDirLocation 把 ~/Documents/AgentNexus 改名为 ~/AgentNexus，内容完整',
      r1.ok === true && r1.moved === true && r1.dir === t1 && !fs.existsSync(old1)
      && fs.readFileSync(path.join(t1, 'AGENTS.md'), 'utf8') === '# 当前\n'
      && fs.existsSync(path.join(t1, 'bak', 'AGENTS-2026-12-18_203747.md')),
      JSON.stringify(r1));
    const r1b = layout.migrateMemoryDirLocation(t1, h1);
    ok('AC-78 已是 ~/AgentNexus 时幂等', r1b.moved === false && r1b.merged === false && r1b.dir === t1, JSON.stringify(r1b));

    const h2 = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-home2-'));
    const old2 = path.join(h2, 'Documents', 'AgentMemoryHub');
    mk(h2, 'Documents/AgentMemoryHub/AGENTS.md', '# 旧名\n');
    const r2 = layout.migrateMemoryDirLocation(old2, h2);
    ok('AC-78 ~/Documents/AgentMemoryHub 同样迁移到 ~/AgentNexus',
      r2.moved === true && r2.dir === path.join(h2, 'AgentNexus') && fs.existsSync(path.join(h2, 'AgentNexus', 'AGENTS.md')) && !fs.existsSync(old2),
      JSON.stringify(r2));

    const h3 = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-home3-'));
    const old3 = path.join(h3, 'Documents', 'AgentNexus');
    mk(h3, 'Documents/AgentNexus/AGENTS.md', '# 旧\n'); mk(h3, 'Documents/AgentNexus/only-old.txt', 'x');
    mk(h3, 'AgentNexus/AGENTS.md', '# 新\n');
    const r3 = layout.migrateMemoryDirLocation(old3, h3);
    ok('AC-78 ~/AgentNexus 已存在时合并旧目录：目标文件不被覆盖，旧独有文件并入',
      r3.merged === true && r3.dir === path.join(h3, 'AgentNexus')
      && fs.readFileSync(path.join(h3, 'AgentNexus', 'AGENTS.md'), 'utf8') === '# 新\n'
      && fs.existsSync(path.join(h3, 'AgentNexus', 'only-old.txt')) && !fs.existsSync(old3),
      JSON.stringify(r3));

    const h4 = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-home4-'));
    const o4 = path.join(h4, 'Documents', 'AgentNexus');
    mk(h4, 'Documents/AgentNexus/AGENTS.md', MARKER + '\n# 通用版\n');
    fs.mkdirSync(path.join(h4, '.claude'), { recursive: true });
    fs.symlinkSync(path.join(o4, 'AGENTS.md'), path.join(h4, '.claude', 'CLAUDE.md'));
    const r4 = layout.migrateMemoryDirLocation(o4, h4);
    const ctx4 = switcher.makeCtx({ home: h4, masterPath: path.join(r4.dir, 'AGENTS.md'), copyMode: false });
    const rep = switcher.repoint(ctx4);
    ok('AC-78 默认位置迁移后旧软链被 repoint 修复到 ~/AgentNexus/AGENTS.md',
      r4.moved === true && fs.readlinkSync(path.join(h4, '.claude', 'CLAUDE.md')) === path.join(h4, 'AgentNexus', 'AGENTS.md')
      && rep.some((x) => x.id === 'claude' && x.ok),
      JSON.stringify(rep));
  }

  console.log('== AC-79 版本删除进废纸篓 + 恢复 ==');
  {
    const root = path.join(__dirname, '..');
    const home = mkHome();
    const { memoryDir, masterPath } = mkMaster(home);
    const v1 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第一版'), scan: { agents: [] }, meta: baseMeta({ trigger: 'first', usedAI: true, model: 'm1', createdAt: '2026-12-17T01:00:00.000Z' }) });
    const v2 = history.writeWithHistory({ memoryDir, masterPath, content: doc('第二版'), scan: { agents: [] }, meta: baseMeta({ createdAt: '2026-12-17T02:00:00.000Z' }) });
    const trashHome = path.join(home, 'trashhome');
    fs.mkdirSync(trashHome, { recursive: true });
    const r = await history.deleteVersion({ memoryDir, id: v1.id, trashOpts: { platform: 'darwin', home: trashHome } });
    ok('AC-79 deleteVersion 把 bak/AGENTS-<id>.md 移入系统废纸篓并从索引移除，其它版本与 AGENTS.md 不受影响',
      r.ok === true && !!r.trash && String(r.trash.to).startsWith(path.join(trashHome, '.Trash')) && fs.existsSync(r.trash.to)
      && !fs.existsSync(path.join(memoryDir, 'bak', `AGENTS-${v1.id}.md`))
      && !JSON.parse(fs.readFileSync(path.join(memoryDir, '.history-index.json'), 'utf8')).some((m) => m.id === v1.id)
      && history.listVersions(memoryDir).length === 1 && history.listVersions(memoryDir)[0].id === v2.id
      && fs.readFileSync(masterPath, 'utf8') === doc('第二版')
      && fs.existsSync(path.join(memoryDir, 'bak', `AGENTS-${v2.id}.md`)),
      JSON.stringify(r));
    const rr = await history.restoreVersion({ memoryDir, id: v1.id, trashPath: r.trash.to, meta: { trigger: 'first', usedAI: true, model: 'm1', createdAt: '2026-12-17T01:00:00.000Z' }, trashOpts: { platform: 'darwin', home: trashHome } });
    const lv = history.listVersions(memoryDir);
    ok('AC-79 restoreVersion 从废纸篓还原回 bak/ 并恢复元数据',
      rr.ok === true && fs.existsSync(path.join(memoryDir, 'bak', `AGENTS-${v1.id}.md`))
      && lv.length === 2 && lv.some((v) => v.id === v1.id && v.trigger === 'first' && v.model === 'm1')
      && !fs.existsSync(r.trash.to),
      JSON.stringify({ rr, ids: lv.map((v) => v.id + '|' + v.trigger) }));
    const rGone = await history.restoreVersion({ memoryDir, id: v1.id, trashPath: path.join(trashHome, '.Trash', 'not-exist.md'), trashOpts: { platform: 'darwin', home: trashHome } });
    ok('AC-79 废纸篓里文件已不存在时恢复返回失败', rGone.ok === false && !!rGone.error, JSON.stringify(rGone));

    const mainSrc = readSrc(root, 'main.js');
    const preloadSrc = readSrc(root, 'preload.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const histSrc = readSrc(root, 'src/renderer/js/features/history.js');
    const swipeSrc = readSrc(root, 'src/renderer/js/ui/swipe.js');
    const bindSrc = readSrc(root, 'src/renderer/js/bindings/module-bindings.js');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-79 源码接线：IPC / preload / 提示条 / 行内垃圾桶图标按钮 + 统一确认弹窗 / 3 列按钮 / 左滑关闭',
      /ipcMain\.handle\('history:delete'/.test(mainSrc) && /ipcMain\.handle\('history:restore'/.test(mainSrc)
      && /trashItem: \(p\) => shell\.trashItem\(p\)/.test(mainSrc)
      && /historyDelete: \(id\) => ipcRenderer\.invoke\('history:delete', id\)/.test(preloadSrc)
      && /historyRestore:/.test(preloadSrc)
      && /id="historyNotice"/.test(htmlSrc) && /data-target="historyNotice"/.test(htmlSrc)
      && /data-close-result="history"/.test(histSrc) && /data-restore-version/.test(histSrc) && /data-open-trash/.test(histSrc)
      && /async function deleteVersion\(id\)/.test(histSrc) && /await confirmTrash\(/.test(histSrc)
      && /function restoreVersionDeletion\(/.test(histSrc) && /function renderHistoryNotice\(/.test(histSrc)
      && /class="icon-del" data-del-version=/.test(histSrc) && /class="tl-top-right"/.test(histSrc)
      && !/data-swipe-del="history"/.test(histSrc) && !/deleteVersionBySwipe/.test(histSrc)
      && /closest\('\[data-del-version\]'\)/.test(bindSrc) && /deleteVersion\(dv\.dataset\.delVersion\)/.test(bindSrc) && /restoreVersionDeletion\(\)/.test(bindSrc)
      && /#viewHistory \.tl-actions\s*\{[^}]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/.test(cssSrc)
      && /legacy:/.test(histSrc));
  }

  console.log('== AC-80 全局删除样式与交互统一（FR-84） ==');
  {
    const root = path.join(__dirname, '..');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    ok('AC-80 统一删除图标按钮 .icon-del 出现在四个列表，且删除函数全部走 confirmTrash',
      /data-del-session=/.test(appSrc) && /data-del-skill=/.test(appSrc) && /data-del-mcp=/.test(appSrc) && /data-del-version=/.test(appSrc)
      && /await confirmTrash\(/.test(appSrc) && /title: '移入废纸篓？'/.test(appSrc)
      && /可在\$\{trashWord\(\)\}中恢复/.test(appSrc));
    ok('AC-80 旧左滑删除代码已清除（无 data-swipe-del 删除按钮 / handleSwipeDeleteClick / 确认删除态）',
      !/data-swipe-del="(session|skill|mcp|history)"/.test(appSrc) && !/data-swipe-del="(session|skill|mcp|history)"/.test(htmlSrc)
      && !/handleSwipeDeleteClick/.test(appSrc) && !/armSwipeConfirm/.test(appSrc) && !/确认删除（移入废纸篓）/.test(appSrc)
      && !/dataset\.confirm !== '1'/.test(appSrc) && !/data-confirm-label="确认删除"/.test(appSrc));
    ok('AC-80 统一确认弹窗 DOM 位于所有弹窗最后且 z-index 更高（不会被会话记录等弹窗遮住）', 
      htmlSrc.indexOf('id="modalConfirmTrash"') > htmlSrc.indexOf('id="modalSessions"')
      && htmlSrc.indexOf('id="modalConfirmTrash"') > htmlSrc.indexOf('id="modalBusy"')
      && /#modalConfirmTrash\s*\{[^}]*z-index:\s*70/.test(cssSrc));
    ok('AC-80 提示条左滑关闭保留（notice 四个提示条 + swipe.js closeResultNotice）',
      (htmlSrc.match(/data-swipe-del="notice"/g) || []).length === 4 && /function closeResultNotice/.test(appSrc)
      && /\.notice-swipe \.swipe-del/.test(cssSrc));
  }

  console.log('== AC-81 版本历史时间线点击选中两条版本对比（FR-85） ==');
  {
    const root = path.join(__dirname, '..');
    const vm = require('vm');
    const histSrc = readSrc(root, 'src/renderer/js/features/history.js');
    const bindSrc = readSrc(root, 'src/renderer/js/bindings/module-bindings.js');
    const stateSrc = readSrc(root, 'src/renderer/js/core/state.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const cssSrc = readSrc(root, 'renderer/styles.css');
    const sb = {};
    vm.runInNewContext(histSrc + '\n;globalThis.__out = { TRIGGER_LABEL, nextHistorySelection: typeof nextHistorySelection === "function" ? nextHistorySelection : null, orderHistoryPair: typeof orderHistoryPair === "function" ? orderHistoryPair : null };', sb);
    const h = sb.__out || {};
    const n1 = h.nextHistorySelection ? h.nextHistorySelection([], 'a') : null;
    const n2 = h.nextHistorySelection ? h.nextHistorySelection(['a'], 'b') : null;
    const n3 = h.nextHistorySelection ? h.nextHistorySelection(['a', 'b'], 'c') : null;
    const n4 = h.nextHistorySelection ? h.nextHistorySelection(['a', 'b'], 'a') : null;
    ok('AC-81 nextHistorySelection 选中 / 选满替换最早 / 再点取消',
      JSON.stringify(n1) === '["a"]' && JSON.stringify(n2) === '["a","b"]' && JSON.stringify(n3) === '["b","c"]' && JSON.stringify(n4) === '["b"]',
      JSON.stringify({ n1, n2, n3, n4 }));
    const versions = [{ id: 'newer' }, { id: 'older' }];
    const p1 = h.orderHistoryPair ? h.orderHistoryPair(versions, ['newer', 'older']) : null;
    const p2 = h.orderHistoryPair ? h.orderHistoryPair(versions, ['older', 'newer']) : null;
    const p3 = h.orderHistoryPair ? h.orderHistoryPair(versions, ['older', 'missing']) : null;
    ok('AC-81 orderHistoryPair 按旧→新排序，不足 / 失效返回 null',
      p1 && p1.fromId === 'older' && p1.toId === 'newer' && p2 && p2.fromId === 'older' && p2.toId === 'newer' && p3 === null,
      JSON.stringify({ p1, p2, p3 }));
    ok('AC-81 渲染层：sel 状态 / 卡片 data-version-id + selected 类 + 旧版新版徽标 / 不足两个提示',
      /history:\s*\{[^}]*sel:\s*\[\]/.test(stateSrc)
      && /function toggleHistoryVersion\(/.test(histSrc) && /function applyHistorySelection\(/.test(histSrc)
      && /data-version-id=/.test(histSrc) && /selected/.test(histSrc)
      && /旧版/.test(histSrc) && /新版/.test(histSrc) && /已选中/.test(histSrc)
      && /再点击时间线中的另一个版本|再选一个版本/.test(histSrc)
      && /role="button"/.test(histSrc) && /aria-pressed/.test(histSrc));
    ok('AC-81 事件接线：点击 .tl-item 切换选中、键盘 Enter / 空格可选中、下拉框与选中同步',
      /closest\('\.tl-item'\)/.test(bindSrc) && /toggleHistoryVersion\(/.test(bindSrc)
      && /keydown/.test(bindSrc) && /data-version-id|\.tl-item/.test(bindSrc)
      && /#diffFrom'\)\.addEventListener\('change'/.test(bindSrc) && /#diffTo'\)\.addEventListener\('change'/.test(bindSrc)
      && /#historyList'\)\.addEventListener\('keydown'/.test(bindSrc));
    ok('AC-81 样式与文案：.tl-item 可点击、.tl-sel-badge 徽标、页面说明提示点击卡片选择',
      /\.tl-item\s*\{[^}]*cursor:\s*pointer/.test(cssSrc) && /\.tl-sel-badge/.test(cssSrc)
      && /点击[^<]*版本卡片[^<]*选中两个版本/.test(htmlSrc));
    ok('AC-81 diff 左右两栏标注「旧版 / 新版」与各自版本时间，滚动时吸顶且与表格两栏对齐',
      /function historyVersionTitle\(/.test(histSrc)
      && /class="diff-panes-head"/.test(histSrc) && /旧版/.test(histSrc) && /新版/.test(histSrc)
      && /diff-pane-head \$\{cls\}/.test(histSrc) && /paneHead\('旧版', 'from', S\.history\.fromId\)/.test(histSrc) && /paneHead\('新版', 'to', S\.history\.toId\)/.test(histSrc) && /historyVersionTitle\(id\)/.test(histSrc)
      && /\.diff-panes-head\s*\{[^}]*position:\s*sticky[^}]*top:\s*0[^}]*grid-template-columns:\s*minmax\(0, 1fr\) 10px minmax\(0, 1fr\)/.test(cssSrc)
      && /\.diff-pane-head\s*\{/.test(cssSrc) && /\.diff-panes-gap\s*\{/.test(cssSrc));
  }

  console.log('== AC-82 设置 / 向导服务商新增与流行度排序（FR-86） ==');
  {
    const root = path.join(__dirname, '..');
    const merger = require('../src/lib/merger');
    const { PROVIDERS, PROVIDER_ORDER, callChat } = merger;
    const newIds = ['gemini', 'anthropic', 'xai', 'mistral', 'groq', 'openrouter'];
    ok('AC-82 新增 6 家国外服务商预设完整（baseUrl / keyUrl / shortName / models / 默认模型在列表中）',
      newIds.every((id) => {
        const p = PROVIDERS[id];
        return !!p && p.id === id && /^https:\/\//.test(p.baseUrl) && /^https:\/\//.test(p.keyUrl)
          && !!p.shortName && Array.isArray(p.models) && p.models.length >= 1
          && p.models.some((m) => m.id === p.model);
      }),
      JSON.stringify(newIds.map((id) => ({ id, ok: !!(PROVIDERS[id] && PROVIDERS[id].models && PROVIDERS[id].models.some((m) => m.id === PROVIDERS[id].model)) }))));
    ok('AC-82 Anthropic 标记原生协议，Gemini 使用 OpenAI 兼容端点，默认服务商仍为 deepseek',
      (PROVIDERS.anthropic || {}).api === 'anthropic' && (PROVIDERS.gemini || {}).baseUrl === 'https://generativelanguage.googleapis.com/v1beta/openai/'
      && cfgLib.DEFAULTS.provider === 'deepseek');
    const keys = Object.keys(PROVIDERS);
    ok('AC-82 PROVIDER_ORDER 覆盖全部服务商且无重复，最流行在前（openai / gemini / anthropic），自定义最后',
      Array.isArray(PROVIDER_ORDER) && PROVIDER_ORDER.length === keys.length
      && keys.every((k) => PROVIDER_ORDER.includes(k))
      && new Set(PROVIDER_ORDER).size === PROVIDER_ORDER.length
      && PROVIDER_ORDER.slice(0, 3).join() === 'openai,gemini,anthropic'
      && PROVIDER_ORDER[PROVIDER_ORDER.length - 1] === 'custom',
      JSON.stringify(PROVIDER_ORDER));

    const mainSrc = readSrc(root, 'main.js');
    const consSrc = readSrc(root, 'src/lib/consolidate.js');
    const wizSrc = readSrc(root, 'src/renderer/js/features/wizard.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    ok('AC-82 接线：app:info 返回 providerOrder；向导 / 设置按 providerOrder 与 shortName 生成按钮；consolidate / main 透传 provider',
      /providerOrder:\s*PROVIDER_ORDER/.test(mainSrc)
      && /S\.info\.providerOrder/.test(wizSrc) && /shortName/.test(wizSrc)
      && !/const order = \['deepseek', 'qwen', 'moonshot'/.test(wizSrc)
      && /provider:\s*cfg\.provider/.test(consSrc)
      && /consolidateWithAI\(\{ apiKey, baseUrl, model, scan, provider/.test(mainSrc)
      && /consolidateWithAI\(\{[^}]*provider[^}]*\}\s*=>|function consolidateWithAI\(\{[^}]*provider/.test(merger.consolidateWithAI.toString()));
    const segOrder = (segId) => {
      const m = htmlSrc.match(new RegExp('id="' + segId + '"[\\s\\S]*?</div>'));
      return m ? (m[0].match(/data-provider="([^"]+)"/g) || []).map((x) => x.slice(15, -1)) : [];
    };
    const seg1 = segOrder('providerSeg');
    const seg2 = segOrder('setProviderSeg');
    ok('AC-82 静态 HTML 服务商按钮含新服务商且按流行度顺序（openai 在 deepseek 前、custom 在最后）',
      ['gemini', 'anthropic', 'xai', 'mistral', 'groq', 'openrouter'].every((id) => seg1.includes(id) && seg2.includes(id))
      && seg1.indexOf('openai') < seg1.indexOf('deepseek') && seg1.indexOf('deepseek') < seg1.indexOf('qwen')
      && seg1[seg1.length - 1] === 'custom' && seg2[seg2.length - 1] === 'custom',
      JSON.stringify({ seg1, seg2 }));

    const origFetch = global.fetch;
    const calls = [];
    try {
      global.fetch = async (url, init) => {
        calls.push({ url: String(url), init: init || {} });
        if (String(url).includes('/v1/messages')) {
          return { ok: true, status: 200, text: async () => JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 2 }, model: 'claude-sonnet-5-6' }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'compat-ok' } }], model: 'gemini-helium' }) };
      };
      const ra = await callChat({ provider: 'anthropic', apiKey: 'k-anth', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-6', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }] });
      const c0 = calls[0] || { url: '', init: {} };
      const hdr0 = c0.init.headers || {};
      const body0 = c0.init.body ? JSON.parse(c0.init.body) : {};
      ok('AC-82 Anthropic 走原生 /v1/messages：x-api-key + anthropic-version、system 顶层、解析 content[].text',
        ra.content === 'ok' && c0.url === 'https://api.anthropic.com/v1/messages'
        && hdr0['x-api-key'] === 'k-anth' && !!hdr0['anthropic-version']
        && body0.system === 'S' && Array.isArray(body0.messages) && body0.messages.length === 1 && body0.messages[0].role === 'user' && body0.messages[0].content === 'U'
        && !(c0.init.headers || {}).Authorization,
        JSON.stringify({ ra, url: c0.url, hdr0, body0 }));
      const rg = await callChat({ provider: 'gemini', apiKey: 'k-gem', baseUrl: (PROVIDERS.gemini || {}).baseUrl || 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-helium', messages: [{ role: 'user', content: 'hi' }] });
      const c1 = calls[1] || { url: '', init: {} };
      const hdr1 = c1.init.headers || {};
      ok('AC-82 其他服务商仍走 OpenAI 兼容 /chat/completions（Bearer 鉴权）',
        rg.content === 'compat-ok' && c1.url === 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
        && hdr1.Authorization === 'Bearer k-gem',
        JSON.stringify({ rg, url: c1.url, hdr1 }));
    } finally {
      global.fetch = origFetch;
    }
  }

  console.log('== AC-83 MCP 底部「支持的 Agent」图标墙按流行度排序（FR-87） ==');
  {
    const root = path.join(__dirname, '..');
    const vm = require('vm');
    const utilsSrc = readSrc(root, 'src/renderer/js/core/utils.js');
    const mcpSrc = readSrc(root, 'src/renderer/js/features/mcp.js');
    const sb = {};
    vm.runInNewContext(utilsSrc + '\n;globalThis.__out = { AGENT_ICON_FILES, AGENT_WALL_ORDER: typeof AGENT_WALL_ORDER !== "undefined" ? AGENT_WALL_ORDER : null, orderedAgentWallIds: typeof orderedAgentWallIds === "function" ? orderedAgentWallIds : null };', sb);
    const u = sb.__out || {};
    const keys = Object.keys(u.AGENT_ICON_FILES || {});
    const order = u.AGENT_WALL_ORDER || [];
    ok('AC-83 AGENT_WALL_ORDER 覆盖全部 27 个 Agent 且无重复，最流行在前（claude / codex / copilot / gemini / cursor）',
      order.length === keys.length && keys.every((k) => order.includes(k)) && new Set(order).size === order.length
      && order.slice(0, 5).join() === 'claude,codex,copilot,gemini,cursor',
      JSON.stringify({ order, keys: keys.length }));
    const got = u.orderedAgentWallIds ? u.orderedAgentWallIds(['zed', 'claude', 'unknown', 'codex']) : null;
    ok('AC-83 orderedAgentWallIds 按流行度在前，未列出的排最后保持原顺序',
      JSON.stringify(got) === '["claude","codex","zed","unknown"]', JSON.stringify(got));
    ok('AC-83 renderMcpAgentIcons 使用 orderedAgentWallIds 渲染；renderMcpTargets 按同一顺序排列',
      /orderedAgentWallIds\(Object\.keys\(AGENT_ICON_FILES\)\)/.test(utilsSrc)
      && /orderedAgentWallIds\(/.test(mcpSrc) && /function renderMcpTargets\(/.test(mcpSrc));
  }

  console.log('== AC-84 去掉「快照」措辞，改为「整理前版本」（FR-88） ==');
  {
    const root = path.join(__dirname, '..');
    const vm = require('vm');
    const histSrc = readSrc(root, 'src/renderer/js/features/history.js');
    const appSrc = readSrc(root, 'renderer/app.js');
    const htmlSrc = readSrc(root, 'renderer/index.html');
    const stateSrc = readSrc(root, 'src/renderer/js/core/state.js');
    const sb = {};
    vm.runInNewContext(histSrc + '\n;globalThis.__out = { TRIGGER_LABEL };', sb);
    const tl = (sb.__out && sb.__out.TRIGGER_LABEL) || {};
    ok('AC-84 TRIGGER_LABEL.snapshot 显示为「整理前版本」', tl.snapshot === '整理前版本', JSON.stringify(tl));
    ok('AC-84 渲染层 JS 与 index.html 不再出现「快照」；版本历史副标题改为「版本记录」',
      !/快照/.test(appSrc) && !/快照/.test(htmlSrc) && /sub:\s*'本地版本记录/.test(stateSrc));
  }

  console.log(`\n全部通过：${passed} 项`);
})();
