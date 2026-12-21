'use strict';
// 跨平台切换引擎：在「通用全局记忆」与「各 Agent 自带全局记忆」之间切换
// macOS / Linux：软链（symlink）；Windows：复制文件（copy，免管理员权限）
// 原文件永不删除：direct 通道就地改名为 <原文件>.own；aux 通道原文件根本不动
const fs = require('fs');
const path = require('path');
const { AGENTS, MARKER, resolveSwitch, detectSurfaces } = require('./agents');

function legacyMaster(home) { return path.join(home, '.agent-memory', 'AGENTS.md'); }

function samePath(a, b) {
  if (!a || !b) return false;
  try { return path.resolve(a) === path.resolve(b); } catch (e) { return false; }
}

function readSafe(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; }
}

function isOursLinkTarget(linkPath, ctx) {
  let target;
  try { target = fs.readlinkSync(linkPath); } catch (e) { return false; }
  let resolved = target;
  if (!path.isAbsolute(resolved)) resolved = path.resolve(path.dirname(linkPath), resolved);
  if (samePath(resolved, ctx.masterPath)) return true;
  if (samePath(resolved, legacyMaster(ctx.home))) return true;
  // FR-80 / FR-82：记忆目录改名或默认位置迁移后，旧软链仍指向旧路径（已不存在）；把旧路径换算到新位置后能对上主文件也算本工具入口，便于 repoint 修复
  const renamed = String(resolved).replace(/(^|[\\/])AgentMemoryHub([\\/]|$)/, '$1AgentNexus$2');
  if (renamed !== resolved && samePath(renamed, ctx.masterPath)) return true;
  if (ctx.home) {
    const home = ctx.home;
    const legacyBases = [path.join(home, 'Documents', 'AgentMemoryHub'), path.join(home, 'Documents', 'AgentNexus')];
    for (const base of legacyBases) {
      const prefix = base + path.sep;
      if (String(resolved).startsWith(prefix)) {
        const alt = path.join(home, 'AgentNexus', String(resolved).slice(prefix.length));
        if (samePath(alt, ctx.masterPath)) return true;
      }
    }
  }
  const c = readSafe(resolved);
  if (c && c.includes(MARKER)) return true;
  return false;
}

// 判断某个路径是否是「本工具放的通用记忆」（软链或复制件）
function isOurs(p, ctx) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { return false; }
  if (st.isSymbolicLink()) return isOursLinkTarget(p, ctx);
  if (st.isFile()) {
    const c = readSafe(p);
    return !!(c && c.includes(MARKER));
  }
  return false;
}

function linkPointsToMaster(p, ctx) {
  try {
    if (!fs.lstatSync(p).isSymbolicLink()) return false;
    const t = fs.readlinkSync(p);
    const resolved = path.isAbsolute(t) ? t : path.resolve(path.dirname(p), t);
    return samePath(resolved, ctx.masterPath);
  } catch (e) { return false; }
}

function exists(p) {
  try { fs.lstatSync(p); return true; } catch (e) { return false; }
}

function statusOf(agent, ctx) {
  const sw = resolveSwitch(agent, ctx.home);
  if (!sw) return null;
  // FR-76：Codex 卡片标注安装形态（CLI + 桌面版 / 仅 CLI / 仅桌面版），其余 Agent 为 null
  const surface = detectSurfaces(agent, ctx.home, { platform: ctx.platform, pathEnv: ctx.pathEnv, binDirs: ctx.binDirs, appDirs: ctx.appDirs });
  if (sw.channel === 'aux') {
    const auxOurs = isOurs(sw.aux, ctx);
    const mode = auxOurs ? 'global' : 'native';
    return {
      id: agent.id, name: agent.name, color: agent.color, channel: 'aux',
      mode, stale: auxOurs && ctx.copyMode === false && !linkPointsToMaster(sw.aux, ctx),
      target: sw.original, aux: sw.aux, original: sw.original && exists(sw.original) ? 'present' : 'none',
      relevant: true, surface
    };
  }
  const t = sw.target;
  if (!t) return null;
  const own = t + '.own';
  const ours = isOurs(t, ctx);
  let mode = 'native-empty';
  let original = 'none';
  if (ours) {
    mode = 'global';
    original = exists(own) ? 'own' : 'none';
  } else if (exists(t) || exists(own)) {
    mode = 'native';
    original = exists(t) ? 'present' : 'own';
  }
  return {
    id: agent.id, name: agent.name, color: agent.color, channel: 'direct',
    mode, stale: ours && ctx.copyMode === false && !linkPointsToMaster(t, ctx),
    target: t, aux: null, original, relevant: true, surface
  };
}

function isRelevant(agent, ctx, st) {
  if (st && (st.mode === 'global' || st.original !== 'none')) return true;
  const dirs = (agent.detect || []).map((d) => path.join(ctx.home, d.replace(/^~\/?/, '')));
  return dirs.some((d) => exists(d));
}

function putUniversal(dest, ctx) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (ctx.copyMode) {
    fs.copyFileSync(ctx.masterPath, dest);
  } else {
    fs.symlinkSync(ctx.masterPath, dest, 'file');
  }
}

function removeFile(p) {
  try { fs.unlinkSync(p); } catch (e) { /* ignore */ }
}

function useGlobal(agent, ctx) {
  const sw = resolveSwitch(agent, ctx.home);
  if (!sw) return { ok: false, error: '找不到该 Agent 的全局记忆路径' };
  if (sw.channel === 'aux') {
    if (exists(sw.aux)) {
      if (!isOurs(sw.aux, ctx)) return { ok: false, error: `入口文件已存在且不是本工具创建：${sw.aux}` };
      if (ctx.copyMode ? readSafe(sw.aux) === readSafe(ctx.masterPath) : linkPointsToMaster(sw.aux, ctx)) {
        return { ok: true, already: true };
      }
      removeFile(sw.aux);
    }
    putUniversal(sw.aux, ctx);
    return { ok: true, mode: 'global', target: sw.aux };
  }
  const t = sw.target, own = t + '.own';
  if (isOurs(t, ctx)) {
    if (ctx.copyMode) {
      const cur = readSafe(t), mas = readSafe(ctx.masterPath);
      if (cur !== mas) fs.copyFileSync(ctx.masterPath, t);
    } else if (!linkPointsToMaster(t, ctx)) {
      removeFile(t);
      putUniversal(t, ctx);
    }
    return { ok: true, already: true, target: t };
  }
  if (exists(t)) {
    if (exists(own)) return { ok: false, error: `原文件与 .own 同时存在，未改动：${t}` };
    fs.renameSync(t, own);
  }
  putUniversal(t, ctx);
  return { ok: true, mode: 'global', target: t };
}

function useNative(agent, ctx) {
  const sw = resolveSwitch(agent, ctx.home);
  if (!sw) return { ok: false, error: '找不到该 Agent 的全局记忆路径' };
  if (sw.channel === 'aux') {
    if (!exists(sw.aux)) return { ok: true, already: true };
    if (!isOurs(sw.aux, ctx)) return { ok: false, error: `入口文件不是本工具创建，未改动：${sw.aux}` };
    removeFile(sw.aux);
    return { ok: true, mode: 'native', target: sw.aux };
  }
  const t = sw.target, own = t + '.own';
  if (isOurs(t, ctx)) {
    removeFile(t);
    if (exists(own)) fs.renameSync(own, t);
    return { ok: true, mode: 'native', target: t };
  }
  if (exists(t)) return { ok: true, already: true, target: t };
  if (exists(own)) { fs.renameSync(own, t); return { ok: true, mode: 'native', target: t }; }
  return { ok: true, already: true, target: t };
}

function makeCtx({ home, masterPath, copyMode, platform, pathEnv, binDirs, appDirs }) {
  return {
    home,
    masterPath,
    copyMode: copyMode === undefined ? process.platform === 'win32' : !!copyMode,
    // 以下为可选的安装形态探测注入（FR-76，测试用）；不传时 detectSurfaces 用真实环境
    platform, pathEnv, binDirs, appDirs
  };
}

function listStatus(ctx) {
  const out = [];
  for (const a of AGENTS) {
    const st = statusOf(a, ctx);
    if (!st) continue;
    if (!isRelevant(a, ctx, st)) continue;
    out.push(st);
  }
  return out;
}

function setMode(id, ctx, mode) {
  const agent = AGENTS.find((a) => a.id === id);
  if (!agent) return { ok: false, error: `未知 Agent：${id}` };
  return mode === 'global' ? useGlobal(agent, ctx) : useNative(agent, ctx);
}

function setAll(ctx, mode) {
  const results = [];
  for (const a of AGENTS) {
    const st = statusOf(a, ctx);
    if (!st) continue;
    if (!isRelevant(a, ctx, st)) continue;
    const r = mode === 'global' ? useGlobal(a, ctx) : useNative(a, ctx);
    results.push(Object.assign({ id: a.id, name: a.name }, r));
  }
  return results;
}

// 通用记忆文件移动/改名后，把已处于通用模式的 Agent 入口重新指向新位置
function repoint(ctx) {
  const results = [];
  for (const a of AGENTS) {
    const sw = resolveSwitch(a, ctx.home);
    if (!sw) continue;
    const probe = sw.channel === 'aux' ? sw.aux : sw.target;
    if (!probe || !exists(probe)) continue;
    if (!isOurs(probe, ctx)) continue;
    const r = useGlobal(a, ctx);
    results.push(Object.assign({ id: a.id, name: a.name }, r));
  }
  return results;
}

module.exports = { makeCtx, isOurs, statusOf, listStatus, setMode, setAll, repoint, linkPointsToMaster, legacyMaster, exists, readSafe };
