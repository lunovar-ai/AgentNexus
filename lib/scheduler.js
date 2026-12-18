'use strict';
// 定时 / 变更整理调度（纯 Node，可注入时钟与定时器）与定时配置校验
const crypto = require('crypto');
const fs = require('fs');
const license = require('./license');

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const LOCK_MSG = '已有整理在进行中';

function parseTime(time) {
  const m = TIME_RE.exec(String(time == null ? '' : time).trim());
  if (!m) return null;
  return { h: Number(m[1]), m: Number(m[2]) };
}

// 下一次执行时间：当天已过则顺延次日（daily）/ 下周同一天（weekly）；无有效时间返回 null
function nextRunAt(now, schedule) {
  const d = now instanceof Date ? now : new Date(now);
  if (!schedule || !schedule.time) return null;
  const t = parseTime(schedule.time);
  if (!t) return null;
  const freq = schedule.freq === 'weekly' ? 'weekly' : 'daily';
  const cand = new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.h, t.m, 0, 0);
  if (cand.getTime() <= d.getTime()) {
    if (freq === 'weekly') cand.setDate(cand.getDate() + 7);
    else cand.setDate(cand.getDate() + 1);
  }
  return cand;
}

// 最近一次「应执行但未执行」的计划时间（用于启动时补跑提示 EX-9）
function missedRun(now, schedule, lastRunAt) {
  const d = now instanceof Date ? now : new Date(now);
  if (!schedule || !schedule.enabled || !schedule.time) return null;
  const t = parseTime(schedule.time);
  if (!t) return null;
  const freq = schedule.freq === 'weekly' ? 'weekly' : 'daily';
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate(), t.h, t.m, 0, 0);
  let cand;
  if (today.getTime() <= d.getTime()) cand = today;
  else if (freq === 'weekly') cand = new Date(today.getTime() - 7 * 86400000);
  else cand = new Date(today.getTime() - 86400000);
  const last = lastRunAt ? new Date(lastRunAt).getTime() : 0;
  if (cand.getTime() <= last) return null;
  return cand;
}

// 采集文件指纹输入（FR-19 / FR-34）：对扫描到的每个记忆文件读取内容计算 SHA-1
// scan: scanMemories 返回值；deps.fs 可注入（测试用）；文件消失跳过，读取失败 hash 为空串
function collectFingerprintFiles(scan, deps) {
  const fsImpl = (deps && deps.fs) || fs;
  const out = [];
  const agents = scan && Array.isArray(scan.agents) ? scan.agents : [];
  for (const a of agents) {
    const files = a && Array.isArray(a.files) ? a.files : [];
    for (const f of files) {
      try {
        const st = fsImpl.statSync(f.path);
        let hash = '';
        try { hash = crypto.createHash('sha1').update(fsImpl.readFileSync(f.path)).digest('hex'); }
        catch (e) { hash = ''; }
        out.push({ path: f.path, size: st.size, mtimeMs: st.mtimeMs, hash });
      } catch (e) { /* 文件消失忽略 */ }
    }
  }
  return out;
}

// 文件指纹：与输入顺序无关的稳定字符串（路径 + 大小 + mtime + 内容 hash）
function fingerprint(files) {
  const arr = Array.isArray(files) ? files.slice() : [];
  arr.sort((a, b) => String(a.path).localeCompare(String(b.path)));
  const s = arr.map((f) => [f.path, f.size || 0, Math.round(f.mtimeMs || 0), f.hash || ''].join('|')).join('\n');
  return crypto.createHash('sha1').update(s).digest('hex');
}

function normalizeSchedule(s) {
  const x = s && typeof s === 'object' ? s : {};
  return {
    enabled: !!x.enabled,
    time: x.time == null || x.time === '' ? null : String(x.time).trim(),
    freq: x.freq === 'weekly' ? 'weekly' : 'daily'
  };
}

// 定时 / 自动整理设置校验（AC-12 / AC-14）：
//  - 未选时间不可启用；非法时间/频率拒绝
//  - 自动整理仅 Pro 可启用（按 cfg.license 实时验签）
function applySchedulePatch(cfg, patch, ctx) {
  const c = ctx || {};
  const p = patch || {};
  const next = normalizeSchedule(cfg.schedule);
  let touchedSchedule = false;
  if (p.schedule && typeof p.schedule === 'object') {
    touchedSchedule = true;
    if ('time' in p.schedule) next.time = p.schedule.time == null || p.schedule.time === '' ? null : String(p.schedule.time).trim();
    if ('freq' in p.schedule) {
      if (p.schedule.freq !== 'daily' && p.schedule.freq !== 'weekly') {
        return { ok: false, code: 'FREQ_INVALID', error: '频率无效，仅支持每天（daily）或每周（weekly）' };
      }
      next.freq = p.schedule.freq;
    }
    if ('enabled' in p.schedule) next.enabled = !!p.schedule.enabled;
    if (next.enabled) {
      if (!next.time) return { ok: false, code: 'TIME_REQUIRED', error: '请先选择时间，再启用定时整理' };
      if (!parseTime(next.time)) return { ok: false, code: 'TIME_INVALID', error: '时间格式无效，请使用 HH:mm（如 05:00）' };
    }
  }
  const nextAuto = { enabled: !!(cfg.autoConsolidate && cfg.autoConsolidate.enabled) };
  if (p.autoConsolidate && typeof p.autoConsolidate === 'object') {
    if ('enabled' in p.autoConsolidate) nextAuto.enabled = !!p.autoConsolidate.enabled;
    if (nextAuto.enabled) {
      const plan = license.resolvePlan(cfg, { now: c.now, publicKey: c.publicKey });
      if (plan.plan !== 'pro') {
        return { ok: false, code: 'PRO_REQUIRED', error: '自动整理为 Pro 功能，请先激活 Pro' };
      }
    }
  }
  if (touchedSchedule) cfg.schedule = next;
  cfg.autoConsolidate = nextAuto;
  return { ok: true, schedule: cfg.schedule, autoConsolidate: cfg.autoConsolidate };
}

// 调度器：定时到点回调 onDue；文件指纹变化去抖后回调 onWatch（是否 Pro 由调用方判定）
function createScheduler(opts) {
  const o = opts || {};
  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const setTimer = typeof o.setTimer === 'function' ? o.setTimer : (fn, ms) => setTimeout(fn, ms);
  const clearTimer = typeof o.clearTimer === 'function' ? o.clearTimer : (h) => clearTimeout(h);
  const pollMs = o.pollMs || 60000;
  const debounceMs = o.debounceMs || 60000;
  const getFingerprint = typeof o.getFingerprint === 'function' ? o.getFingerprint : null;

  let running = false;
  let schedule = { enabled: false, time: null, freq: 'daily' };
  let watchEnabled = false;
  let dueCb = null, watchCb = null;
  let dueHandle = null, pollHandle = null, debounceHandle = null;
  let lastFp = null, pendingFp = null;
  let nextRunAtMs = null, lastRunAtMs = null, lastWatchAtMs = null;

  function clearDue() { if (dueHandle != null) { clearTimer(dueHandle); dueHandle = null; } }
  function clearPoll() { if (pollHandle != null) { clearTimer(pollHandle); pollHandle = null; } }
  function clearDebounce() { if (debounceHandle != null) { clearTimer(debounceHandle); debounceHandle = null; } }

  function armDue() {
    clearDue();
    nextRunAtMs = null;
    if (!running || !schedule.enabled || !schedule.time) return;
    const next = nextRunAt(new Date(now()), schedule);
    if (!next) return;
    nextRunAtMs = next.getTime();
    const delay = Math.max(0, nextRunAtMs - now());
    dueHandle = setTimer(() => {
      dueHandle = null;
      if (!running) return;
      nextRunAtMs = null;
      lastRunAtMs = now();
      try { if (dueCb) dueCb(); } finally { if (running) armDue(); }
    }, delay);
  }

  function armPoll() {
    clearPoll();
    if (!running || !watchEnabled) return;
    pollHandle = setTimer(() => {
      pollHandle = null;
      if (!running) return;
      if (getFingerprint) {
        try { notifyChange(getFingerprint()); } catch (e) { /* 轮询失败忽略 */ }
      }
      armPoll();
    }, pollMs);
  }

  function notifyChange(fp) {
    if (!running || !watchEnabled) return;
    if (fp == null || fp === '') return;
    if (lastFp === null) { lastFp = fp; return; } // 首次只记录基线
    if (fp === lastFp) {
      clearDebounce();
      pendingFp = null;
      return;
    }
    pendingFp = fp;
    clearDebounce();
    debounceHandle = setTimer(() => {
      debounceHandle = null;
      if (!running || !watchEnabled) return;
      if (pendingFp === null || pendingFp === lastFp) return;
      lastFp = pendingFp;
      pendingFp = null;
      lastWatchAtMs = now();
      if (watchCb) watchCb();
    }, debounceMs);
  }

  const api = {
    onDue(cb) { dueCb = typeof cb === 'function' ? cb : null; return api; },
    onWatch(cb) { watchCb = typeof cb === 'function' ? cb : null; return api; },
    start(cfg) {
      if (cfg) {
        if (cfg.schedule) schedule = normalizeSchedule(cfg.schedule);
        if (cfg.watch !== undefined) watchEnabled = !!cfg.watch;
      }
      running = true;
      clearDue(); clearPoll(); clearDebounce();
      lastFp = null; pendingFp = null; // 重新建立基线，避免启动时误触发
      armDue();
      armPoll();
      return api;
    },
    stop() {
      running = false;
      clearDue(); clearPoll(); clearDebounce();
      nextRunAtMs = null;
      return api;
    },
    setWatch(enabled) {
      const next = !!enabled;
      if (next === watchEnabled) return api;
      watchEnabled = next;
      clearDebounce(); clearPoll();
      lastFp = null; pendingFp = null;
      if (running && watchEnabled) armPoll();
      return api;
    },
    notifyChange,
    state() {
      return {
        running, watchEnabled,
        schedule: { enabled: schedule.enabled, time: schedule.time, freq: schedule.freq },
        nextRunAt: nextRunAtMs,
        lastRunAt: lastRunAtMs,
        lastWatchAt: lastWatchAtMs,
        lastFp
      };
    }
  };
  return api;
}

module.exports = { parseTime, nextRunAt, missedRun, fingerprint, collectFingerprintFiles, normalizeSchedule, applySchedulePatch, createScheduler, LOCK_MSG };
