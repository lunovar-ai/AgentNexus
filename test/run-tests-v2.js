'use strict';
// v2 单测：版本历史 / 单 Agent 原生记忆 / 公开仓库检查（测试名带 AC 编号）
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { MARKER } = require('../lib/agents');
const cfgLib = require('../lib/config');
const switcher = require('../lib/switcher');
const history = require('../lib/history');
const nativeMem = require('../lib/native');
const redactor = require('../lib/redactor');
const { scanMemories } = require('../lib/scanner');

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
  const rootEntries = fs.readdirSync(memoryDir).filter((n) => n !== '.history');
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
  fs.writeFileSync(path.join(memoryDir, '.history', 'index.json'), '{broken', 'utf8');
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
  ok('AC-5 被清理版本目录已删除', !fs.existsSync(path.join(memoryDir, '.history', ids[0])) && !fs.existsSync(path.join(memoryDir, '.history', ids[1])));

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
  const msgs = require('../lib/merger').buildMessages(red.scan);
  ok('AC-6 发往模型的 prompt 不含敏感原文', rawValues.every((v) => !msgs.user.includes(v)));
  const composed = require('../lib/merger').composeDocument(safeText, { usedAI: true, model: 'm', agentCount: 1, fileCount: 1 });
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
  const metaRaw = fs.readFileSync(path.join(memoryDir, '.history', w.id, 'meta.json'), 'utf8');
  ok('AC-9 meta.json 含类型统计与打码预览且不含任何原始敏感值',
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
  const secretsLib = require('../lib/secrets');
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
  const secretsLib = require('../lib/secrets');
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
}

// ---------- AC-17 国产模型预设 ----------
console.log('== AC-17 国产模型预设 ==');
{
  const { PROVIDERS, migrateModel } = require('../lib/merger');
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
  const { AGENTS } = require('../lib/agents');
  const ids = AGENTS.map((a) => a.id);
  ok('AC-23 共 14 个 Agent', AGENTS.length === 14, ids.join(','));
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

console.log(`\n全部通过：${passed} 项`);
