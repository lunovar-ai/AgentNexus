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

console.log(`\n全部通过：${passed} 项`);
