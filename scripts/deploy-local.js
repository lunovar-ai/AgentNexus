#!/usr/bin/env node
'use strict';
// 一键部署到本机安装版（macOS）：退出旧版 → 构建 → 替换 /Applications/AgentMemoryHub.app → 重新启动
// 用法：
//   npm run deploy                 完整流程（退出旧版 → 打包 → 替换安装版 → 启动）
//   npm run deploy -- --no-open    不自动启动
//   npm run deploy -- --skip-build 跳过打包，直接用已有 dist 产物替换
//   npm run deploy -- --dry-run    只打印将执行的步骤，不做任何改动
//   npm run deploy -- --app=/path/to/AgentMemoryHub.app  自定义安装位置
// 开发时若只想快速预览源码改动，直接 `npm start` 即可（无需打包）。
const { spawnSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const APP_NAME = 'AgentMemoryHub';
const BUNDLE = APP_NAME + '.app';
const BUILT = path.join(ROOT, 'dist', APP_NAME + '-darwin-arm64', BUNDLE);
const DEFAULT_TARGET = path.join('/Applications', BUNDLE);

function parseArgs(argv) {
  const o = { open: true, dryRun: false, skipBuild: false, target: DEFAULT_TARGET, help: false };
  for (const a of argv || []) {
    if (a === '--no-open') o.open = false;
    else if (a === '--dry-run') o.dryRun = true;
    else if (a === '--skip-build') o.skipBuild = true;
    else if (a === '--help' || a === '-h') o.help = true;
    else if (a.startsWith('--app=')) {
      const p = a.slice('--app='.length).trim();
      if (p) o.target = path.resolve(p);
    }
  }
  return o;
}

function usage() {
  return [
    '用法：npm run deploy [-- 选项]',
    '  --no-open       替换后不自动启动',
    '  --skip-build    跳过 npm run build，直接用 dist 里已有的产物',
    '  --dry-run       只打印步骤，不执行',
    '  --app=<路径>    自定义安装位置（默认 /Applications/AgentMemoryHub.app）',
    '  --help          显示本帮助',
    '开发预览：直接 npm start（源码运行，无需打包）'
  ].join('\n');
}

// 子进程环境去掉 ELECTRON_RUN_AS_NODE，避免 electron / npm 被当成普通 node 运行
function cleanEnv() {
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, Object.assign({ stdio: 'inherit', env: cleanEnv() }, opts || {}));
  if (r.error) throw new Error(`${cmd} 执行失败：${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} 失败（exit ${r.status}）`);
  return r;
}

function runningPids(execPath) {
  if (process.platform === 'win32') return [];
  const r = spawnSync('pgrep', ['-f', execPath], { encoding: 'utf8' });
  return String(r.stdout || '').split(/\s+/).filter(Boolean).map(Number).filter((n) => n && n !== process.pid);
}

function sleepMs(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { spawnSync('sleep', ['0.2']); } catch (e) { /* ignore */ }
  }
}

// 退出正在运行的旧版（先 SIGTERM，2.5 秒内没退再 SIGKILL）
function quitRunning(execPath, opts) {
  const pids = runningPids(execPath);
  if (!pids.length) return 0;
  if (opts && opts.dryRun) {
    console.log(`[dry-run] 退出正在运行的旧版：${pids.join(', ')}`);
    return pids.length;
  }
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch (e) { /* ignore */ } }
  const deadline = Date.now() + 2500;
  while (Date.now() < deadline && runningPids(execPath).length) sleepMs(200);
  for (const pid of runningPids(execPath)) { try { process.kill(pid, 'SIGKILL'); } catch (e) { /* ignore */ } }
  sleepMs(200);
  return pids.length;
}

function replaceApp(built, target, opts) {
  if (opts && opts.dryRun) {
    console.log(`[dry-run] 替换安装版：${built} → ${target}`);
    return;
  }
  if (!fs.existsSync(built)) throw new Error('找不到构建产物：' + built + '（请先执行 npm run build，或去掉 --skip-build）');
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(built, target, { recursive: true, verbatimSymlinks: true });
}

function openApp(target, opts) {
  if (opts && opts.dryRun) { console.log(`[dry-run] 启动：${target}`); return; }
  const child = spawn('open', [target], { detached: true, stdio: 'ignore', env: cleanEnv() });
  child.unref();
}

function main(argv) {
  const o = parseArgs(argv);
  if (o.help) { console.log(usage()); return 0; }
  if (process.platform !== 'darwin') {
    console.error('deploy-local 目前只支持 macOS；Windows / Linux 请手动替换安装目录，或直接用 npm start 运行源码。');
    return 1;
  }
  const execPath = path.join(o.target, 'Contents', 'MacOS', APP_NAME);
  console.log(`==> 1/4 退出旧版（${o.target}）`);
  quitRunning(execPath, o);
  console.log('==> 2/4 构建（npm run build）');
  if (o.skipBuild) console.log('    已跳过（--skip-build）');
  else if (o.dryRun) console.log('[dry-run] npm run build');
  else run('npm', ['run', 'build'], { cwd: ROOT });
  console.log('==> 3/4 替换安装版');
  replaceApp(BUILT, o.target, o);
  console.log('==> 4/4 ' + (o.open ? '启动' : '完成（未启动）'));
  if (o.open) openApp(o.target, o);
  console.log('完成：' + o.target);
  return 0;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) { console.error('部署失败：' + ((e && e.message) || e)); process.exitCode = 1; }
}

module.exports = { parseArgs, usage, DEFAULT_TARGET, BUILT, BUNDLE, APP_NAME };
