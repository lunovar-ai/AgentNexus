'use strict';
// 离线许可校验（FR-22 / FR-23）：Ed25519 签名载荷，不联网
// 激活码格式：base64url(payloadJson) + '.' + base64url(signature)
// payload: { plan: 'pro', email, expiresAt: ISO 时间 }
// 公钥内置代码；私钥离线保管，不进仓库
const crypto = require('crypto');

// 对应私钥保存在仓库外（见 docs/sdd/implement-v2.0.md 的 Task 4 记录）
const BUILTIN_PUBLIC_KEY = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEARUssr8rPXqFaLvahwgg3j1b0/IUvWkGp3j0prOzFXWw=',
  '-----END PUBLIC KEY-----',
  ''
].join('\n');

function toNowMs(now) {
  if (now == null) return Date.now();
  if (now instanceof Date) return now.getTime();
  const n = Number(now);
  return Number.isFinite(n) ? n : Date.now();
}

function publicKeyObject(publicKey) {
  const k = publicKey || BUILTIN_PUBLIC_KEY;
  if (typeof k === 'string') return crypto.createPublicKey(k);
  return k;
}

function verifyLicense(key, opts) {
  const o = opts || {};
  const nowMs = toNowMs(o.now);
  const raw = typeof key === 'string' ? key.trim() : '';
  if (!raw) return { ok: false, plan: 'free', expiresAt: null, reason: '激活码为空' };
  const parts = raw.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, plan: 'free', expiresAt: null, reason: '激活码格式无效' };
  }
  const [payloadB64, sigB64] = parts;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch (e) {
    return { ok: false, plan: 'free', expiresAt: null, reason: '激活码格式无效' };
  }
  if (!payload || typeof payload !== 'object') {
    return { ok: false, plan: 'free', expiresAt: null, reason: '激活码格式无效' };
  }
  let sigOk = false;
  try {
    const pub = publicKeyObject(o.publicKey);
    const sig = Buffer.from(sigB64, 'base64url');
    sigOk = crypto.verify(null, Buffer.from(payloadB64, 'utf8'), pub, sig);
  } catch (e) { sigOk = false; }
  if (!sigOk) {
    return { ok: false, plan: 'free', expiresAt: payload.expiresAt || null, reason: '签名无效（激活码无效或已被篡改）' };
  }
  if (payload.plan !== 'pro') {
    return { ok: false, plan: 'free', expiresAt: payload.expiresAt || null, reason: '许可类型无效' };
  }
  const expMs = Date.parse(payload.expiresAt);
  if (!payload.expiresAt || !Number.isFinite(expMs)) {
    return { ok: false, plan: 'free', expiresAt: null, reason: '到期时间无效' };
  }
  if (expMs <= nowMs) {
    return { ok: false, plan: 'free', expiresAt: payload.expiresAt, reason: '激活码已过期（' + payload.expiresAt + '）' };
  }
  return { ok: true, plan: 'pro', expiresAt: payload.expiresAt, email: payload.email || '', reason: null };
}

// 校验通过 -> { ok:true, plan:'pro', expiresAt, email }；失败 -> { ok:false, reason }
function activate(key, opts) {
  const o = opts || {};
  const v = verifyLicense(key, {
    publicKey: o.publicKey || BUILTIN_PUBLIC_KEY,
    now: o.now
  });
  if (!v.ok) return { ok: false, plan: 'free', expiresAt: v.expiresAt || null, reason: v.reason };
  return { ok: true, plan: 'pro', expiresAt: v.expiresAt, email: v.email || '' };
}

// 根据配置中的 license.key 计算当前生效 plan（每次调用重新验签，过期自动回落 free）
function resolvePlan(cfg, opts) {
  const o = opts || {};
  const lic = cfg && cfg.license;
  if (!lic || !lic.key) return { plan: 'free', expiresAt: null, reason: '未激活' };
  const v = verifyLicense(lic.key, {
    publicKey: o.publicKey || BUILTIN_PUBLIC_KEY,
    now: o.now
  });
  if (!v.ok) return { plan: 'free', expiresAt: v.expiresAt || null, reason: v.reason };
  return { plan: 'pro', expiresAt: v.expiresAt, email: v.email || '', reason: null };
}

module.exports = { BUILTIN_PUBLIC_KEY, verifyLicense, activate, resolvePlan };
