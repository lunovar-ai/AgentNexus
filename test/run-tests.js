'use strict';
// 核心库自测：用临时 HOME 模拟各 Agent 记忆文件，验证扫描 / 合并 / 跨平台切换
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { scanMemories } = require('../src/lib/scanner');
const { localMerge, composeDocument, buildMessages } = require('../src/lib/merger');
const switcher = require('../src/lib/switcher');
const { MARKER } = require('../src/lib/agents');

function mk(home, rel, content) {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content, 'utf8');
  return p;
}

function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'amh-test-'));
  mk(home, '.codex/AGENTS.md', '# Codex 原记忆\n- 偏好中文');
  mk(home, '.grok/AGENTS.md', '# Grok 原记忆\n- 语言偏好中文');
  mk(home, '.config/opencode/AGENTS.md', '');
  mk(home, '.claude/CLAUDE.md', '# Claude 原记忆\n- 喜欢先结论后原因');
  mk(home, '.claude/rules/style.md', '规则：回答简洁');
  mk(home, '.codebuddy/CODEBUDDY.md', '# CodeBuddy 记忆\n- 技术栈 Vue3');
  mk(home, '.copilot/copilot-instructions.md', '# Copilot 记忆\n- 用 pnpm');
  mk(home, '.workbuddy-ai/user-abc-personal/MEMORY.md', '# WorkBuddy AI 记忆\n- 项目：作业批改系统');
  mk(home, '.workbuddy-ai/user-abc-personal/SOUL.md', '---\ntitle: template\n---\n默认模板');
  mk(home, '.workbuddy/user-xyz-personal/MEMORY.md', '# 旧版 WorkBuddy 记忆\n- 六级翻译规则');
  mk(home, '.codex/AGENTS.md.dup', 'x');
  return home;
}

let passed = 0;
function ok(name, cond, extra) {
  if (!cond) { console.error('FAIL:', name, extra || ''); process.exitCode = 1; }
  else { passed++; console.log('  ok  ' + name); }
}

// ---------- 1. 扫描 ----------
console.log('== 扫描 ==');
const home = setup();
const master = path.join(home, 'memory', 'AGENTS.md');
fs.mkdirSync(path.dirname(master), { recursive: true });
fs.writeFileSync(master, MARKER + '\n# 全局记忆（通用版）\n- 通用内容', 'utf8');
const scan = scanMemories({ home, masterPath: master });
ok('扫描到 7 个有内容的 Agent（opencode 为空被跳过）', scan.agents.length === 7, scan.agents.map((a) => a.id).join(','));
ok('空文件被跳过（opencode）', !scan.agents.find((a) => a.id === 'opencode'));
ok('跳过通用记忆本身（无 .own 时不读软链）', scan.agents.every((a) => a.files.every((f) => !f.content.includes('通用内容'))));
ok('总文件数 >= 9', scan.totalFiles >= 9, 'files=' + scan.totalFiles);
const msgs = buildMessages(scan);
ok('合并 prompt 含来源与要求', msgs.system.includes('个人记忆整理助手') && msgs.user.includes('Codex 原记忆'));

// ---------- 2. 本地合并 + 文档 ----------
console.log('== 合并 ==');
const lm = localMerge(scan);
ok('本地拼接包含各 Agent 标题', lm.body.includes('## Claude Code') && lm.body.includes('## Codex CLI'));
const doc = composeDocument(lm.body, { usedAI: false, model: 'local-merge', agentCount: scan.agents.length, fileCount: scan.totalFiles });
ok('文档带 MARKER 与标题', doc.startsWith(MARKER) && doc.includes('# 全局记忆（通用版）'));
ok('文档带来源统计', doc.includes(`来源：${scan.agents.length} 个 Agent`));

// ---------- 3. 软链模式（macOS/Linux） ----------
console.log('== 切换（软链模式）==');
const ctx = switcher.makeCtx({ home, masterPath: master, copyMode: false });
let st = switcher.listStatus(ctx);
ok('初始全部为 native', st.every((s) => s.mode === 'native' || s.mode === 'native-empty'), JSON.stringify(st.map((s) => [s.id, s.mode])));
let res = switcher.setAll(ctx, 'global');
ok('setAll global 无失败', res.every((r) => r.ok), JSON.stringify(res.filter((r) => !r.ok)));
st = switcher.listStatus(ctx);
ok('全部变为 global', st.every((s) => s.mode === 'global'), JSON.stringify(st.map((s) => [s.id, s.mode])));
ok('codex 原 AGENTS.md 未被改动', fs.readFileSync(path.join(home, '.codex/AGENTS.md'), 'utf8').includes('Codex 原记忆'));
ok('codex 使用 override 入口软链', fs.readlinkSync(path.join(home, '.codex/AGENTS.override.md')) === master);
ok('grok 原 AGENTS.md 未被改动', fs.readFileSync(path.join(home, '.grok/AGENTS.md'), 'utf8').includes('Grok 原记忆'));
ok('grok 使用 rules 入口软链', fs.readlinkSync(path.join(home, '.grok/rules/universal-memory.md')) === master);
ok('claude 原文件保留为 .own', fs.existsSync(path.join(home, '.claude/CLAUDE.md.own')));
ok('claude 原路径为软链', fs.readlinkSync(path.join(home, '.claude/CLAUDE.md')) === master);
ok('workbuddy-ai 原文件保留为 .own', fs.existsSync(path.join(home, '.workbuddy-ai/user-abc-personal/MEMORY.md.own')));
ok('workbuddy 旧版原文件保留为 .own', fs.existsSync(path.join(home, '.workbuddy/user-xyz-personal/MEMORY.md.own')));
// 扫描在 global 模式下仍能读到原记忆（.own）
const scan2 = scanMemories({ home, masterPath: master });
ok('global 模式下扫描仍读到原记忆', scan2.agents.some((a) => a.id === 'claude' && a.files.some((f) => f.content.includes('喜欢先结论后原因'))));
ok('global 模式下扫描不读通用记忆', scan2.agents.every((a) => a.files.every((f) => !f.content.includes(MARKER))));

// 换主文件位置 → repoint
const master2 = path.join(home, 'moved', 'AGENTS.md');
fs.mkdirSync(path.dirname(master2), { recursive: true });
fs.writeFileSync(master2, MARKER + '\n# moved', 'utf8');
const ctx2 = switcher.makeCtx({ home, masterPath: master2, copyMode: false });
switcher.repoint(ctx2);
ok('repoint 后 claude 指向新主文件', fs.readlinkSync(path.join(home, '.claude/CLAUDE.md')) === master2);
ok('repoint 后 codex override 指向新主文件', fs.readlinkSync(path.join(home, '.codex/AGENTS.override.md')) === master2);

// 切回 native
res = switcher.setAll(ctx2, 'native');
ok('setAll native 无失败', res.every((r) => r.ok));
st = switcher.listStatus(ctx2);
ok('全部恢复 native', st.every((s) => s.mode === 'native' || s.mode === 'native-empty'), JSON.stringify(st.map((s) => [s.id, s.mode])));
ok('claude 原文件已还原', fs.readFileSync(path.join(home, '.claude/CLAUDE.md'), 'utf8').includes('喜欢先结论后原因'));
ok('claude .own 已清理', !fs.existsSync(path.join(home, '.claude/CLAUDE.md.own')));
ok('codex override 已移除', !fs.existsSync(path.join(home, '.codex/AGENTS.override.md')));
ok('grok 入口已移除', !fs.existsSync(path.join(home, '.grok/rules/universal-memory.md')));
ok('opencode 空文件已还原', fs.existsSync(path.join(home, '.config/opencode/AGENTS.md')) && fs.statSync(path.join(home, '.config/opencode/AGENTS.md')).size === 0);
ok('workbuddy 原文件已还原', fs.readFileSync(path.join(home, '.workbuddy/user-xyz-personal/MEMORY.md'), 'utf8').includes('六级翻译规则'));

// ---------- 4. 复制模式（Windows 策略） ----------
console.log('== 切换（复制模式 / Windows 策略）==');
const homeW = setup();
const masterW = path.join(homeW, 'memory', 'AGENTS.md');
fs.mkdirSync(path.dirname(masterW), { recursive: true });
fs.writeFileSync(masterW, MARKER + '\n# 通用记忆 Windows', 'utf8');
const ctxW = switcher.makeCtx({ home: homeW, masterPath: masterW, copyMode: true });
res = switcher.setAll(ctxW, 'global');
ok('复制模式 setAll global 无失败', res.every((r) => r.ok), JSON.stringify(res.filter((r) => !r.ok)));
st = switcher.listStatus(ctxW);
ok('复制模式全部 global', st.every((s) => s.mode === 'global'));
ok('复制模式 claude 为普通文件副本', !fs.lstatSync(path.join(homeW, '.claude/CLAUDE.md')).isSymbolicLink() && fs.readFileSync(path.join(homeW, '.claude/CLAUDE.md'), 'utf8').includes(MARKER));
ok('复制模式 codex override 为副本', fs.readFileSync(path.join(homeW, '.codex/AGENTS.override.md'), 'utf8').includes(MARKER));
res = switcher.setAll(ctxW, 'native');
ok('复制模式切回 native 成功', res.every((r) => r.ok));
ok('复制模式 claude 原文件还原', fs.readFileSync(path.join(homeW, '.claude/CLAUDE.md'), 'utf8').includes('喜欢先结论后原因'));
ok('复制模式 codex override 已删', !fs.existsSync(path.join(homeW, '.codex/AGENTS.override.md')));

// 清理
fs.rmSync(home, { recursive: true, force: true });
fs.rmSync(homeW, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 项`);
