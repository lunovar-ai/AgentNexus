'use strict';
// 安全移入系统废纸篓 / 回收站（绝不永久删除）：纯 Node、可单测，不依赖 Electron
// - macOS：移入 ~/.Trash（重名自动加序号，跨设备 EXDEV 时复制后删除原路径）
// - Linux：按 freedesktop Trash 规范移入 ~/.local/share/Trash/files 并写 info/*.trashinfo
// - Windows：调用注入的 shell.trashItem(target)（主进程传入，移入系统回收站）
// 软链只移动软链本身，不触碰它指向的目录 / 文件。
const fs = require('fs');
const os = require('os');
const path = require('path');

function existsL(p) {
  try { fs.lstatSync(p); return true; } catch (e) { return false; }
}

function uniqueDest(dir, name) {
  let dest = path.join(dir, name);
  if (!existsL(dest)) return dest;
  const ext = path.extname(name);
  const base = ext && ext !== name ? name.slice(0, -ext.length) : name;
  let i = 2;
  while (i < 10000) {
    dest = path.join(dir, `${base} ${i}${ext}`);
    if (!existsL(dest)) return dest;
    i++;
  }
  return path.join(dir, `${base} ${Date.now()}`);
}

function movePath(src, dest) {
  try {
    fs.renameSync(src, dest);
    return;
  } catch (e) {
    if (!e || e.code !== 'EXDEV') throw e;
  }
  // 跨设备：复制后删除原路径（软链按软链复制，不跟随目标）
  const st = fs.lstatSync(src);
  if (st.isSymbolicLink()) {
    fs.symlinkSync(fs.readlinkSync(src), dest);
  } else if (st.isDirectory()) {
    fs.cpSync(src, dest, { recursive: true, dereference: false, verbatimSymlinks: true });
  } else {
    fs.copyFileSync(src, dest);
  }
  fs.rmSync(src, { recursive: true, force: true });
}

function writeLinuxTrashInfo(trashRoot, destBaseName, originalPath, now) {
  const infoDir = path.join(trashRoot, 'info');
  fs.mkdirSync(infoDir, { recursive: true });
  const d = now ? new Date(now) : new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const body = `[Trash Info]\nPath=${encodeURI(originalPath)}\nDeletionDate=${stamp}\n`;
  fs.writeFileSync(path.join(infoDir, destBaseName + '.trashinfo'), body, 'utf8');
}

// 返回给界面展示的废纸篓目录
function trashDirOf(opts) {
  const o = opts || {};
  const platform = o.platform || process.platform;
  const home = o.home || os.homedir();
  if (platform === 'win32') return '回收站';
  if (platform === 'darwin') return path.join(home, '.Trash');
  return path.join(home, '.local', 'share', 'Trash', 'files');
}

// 废纸篓根目录（Windows 回收站无法用文件路径访问，返回 null）
function trashRootOf(opts) {
  const o = opts || {};
  const platform = o.platform || process.platform;
  if (platform === 'win32') return null;
  const home = o.home || os.homedir();
  return platform === 'darwin' ? path.join(home, '.Trash') : path.join(home, '.local', 'share', 'Trash', 'files');
}

// 路径是否位于系统废纸篓内（恢复前校验，防止任意路径被移来移去）
function isInTrash(targetPath, opts) {
  const root = trashRootOf(opts);
  if (!root || !targetPath) return false;
  const rel = path.relative(path.resolve(root), path.resolve(String(targetPath)));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// 从系统废纸篓恢复到原位置（不覆盖已有文件；自动重建缺失的父目录）
// 返回 { ok, from, to, error? }；from 为废纸篓中的路径，to 为恢复后的原路径
function restoreFromTrash(trashPath, originalPath, opts) {
  const o = opts || {};
  const platform = o.platform || process.platform;
  if (!trashPath || !originalPath) return { ok: false, error: '缺少恢复路径' };
  if (platform === 'win32') return { ok: false, error: 'Windows 回收站暂不支持应用内恢复，请在回收站中右键还原' };
  if (!isInTrash(trashPath, o)) return { ok: false, error: '只能恢复废纸篓中的文件：' + trashPath };
  if (!existsL(trashPath)) return { ok: false, error: '废纸篓中的文件已不存在（可能已被清空或已恢复）' };
  if (existsL(originalPath)) return { ok: false, error: '原位置已存在同名文件或目录，未覆盖：' + originalPath };
  try {
    fs.mkdirSync(path.dirname(originalPath), { recursive: true });
    movePath(trashPath, originalPath);
    if (platform !== 'darwin') {
      try {
        const info = path.join(path.dirname(path.dirname(trashPath)), 'info', path.basename(trashPath) + '.trashinfo');
        fs.rmSync(info, { force: true });
      } catch (e) { /* ignore */ }
    }
    return { ok: true, from: trashPath, to: originalPath };
  } catch (e) {
    return { ok: false, error: '恢复失败：' + ((e && e.message) || String(e)) };
  }
}

// 把 targetPath 移入系统废纸篓 / 回收站
// 返回 { ok, from, to, trashDir, platform, error? }；to 在 Windows 下为 null（系统回收站不暴露路径）
async function moveToTrash(targetPath, opts) {
  const o = opts || {};
  const platform = o.platform || process.platform;
  const home = o.home || os.homedir();
  if (!targetPath || typeof targetPath !== 'string') return { ok: false, error: '无效的路径' };
  let st;
  try { st = fs.lstatSync(targetPath); } catch (e) { return { ok: false, error: '文件不存在：' + targetPath }; }
  try {
    if (platform === 'win32') {
      if (typeof o.trashItem !== 'function') return { ok: false, error: '当前环境不支持回收站操作' };
      await o.trashItem(targetPath);
      return { ok: true, from: targetPath, to: null, trashDir: '回收站', platform, isDir: st.isDirectory() };
    }
    let trashRoot;
    let filesDir;
    if (platform === 'darwin') {
      trashRoot = path.join(home, '.Trash');
      filesDir = trashRoot;
    } else {
      trashRoot = path.join(home, '.local', 'share', 'Trash');
      filesDir = path.join(trashRoot, 'files');
    }
    fs.mkdirSync(filesDir, { recursive: true });
    const dest = uniqueDest(filesDir, path.basename(targetPath));
    movePath(targetPath, dest);
    if (platform !== 'darwin') writeLinuxTrashInfo(trashRoot, path.basename(dest), targetPath, o.now);
    return { ok: true, from: targetPath, to: dest, trashDir: filesDir, platform, isDir: st.isDirectory() };
  } catch (e) {
    return { ok: false, error: '移入废纸篓失败：' + ((e && e.message) || String(e)) };
  }
}

module.exports = { moveToTrash, restoreFromTrash, trashDirOf, trashRootOf, isInTrash, existsL, uniqueDest };
