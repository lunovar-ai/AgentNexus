'use strict';
// 密钥安全存储：API Key 加密后存为 apiKeyEnc，不写明文
// - enc:v2: 本机密钥文件 AES-256-GCM（默认；密钥文件仅当前用户可读，不依赖系统钥匙串 / 代码签名，重建 App 后仍可解密）
// - enc:v1: 旧版 Electron safeStorage（仅用于兼容读取旧配置，读到后会迁移为 v2）
// 不降级为明文写 config.json（EX-8）；adapter 通过依赖注入，便于纯 Node 单测
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const PREFIX = 'enc:v1:';
const PREFIX_V2 = 'enc:v2:';

// 本地密钥文件路径（放在应用 userData 目录，随配置一起保留，重建 / 更新 App 不会丢）
function localKeyPath(userDataDir) {
  return path.join(userDataDir, 'api-key.key');
}

function readLocalKey(keyFilePath) {
  try {
    const raw = fs.readFileSync(keyFilePath, 'utf8').trim();
    const buf = Buffer.from(raw, 'base64');
    return buf.length === 32 ? buf : null;
  } catch (e) { return null; }
}

function loadOrCreateLocalKey(keyFilePath) {
  const existing = readLocalKey(keyFilePath);
  if (existing) return existing;
  const key = crypto.randomBytes(32);
  fs.mkdirSync(path.dirname(keyFilePath), { recursive: true });
  fs.writeFileSync(keyFilePath, key.toString('base64') + '\n', { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(keyFilePath, 0o600); } catch (e) { /* windows ignore */ }
  return key;
}

// 本机密钥文件加密（AES-256-GCM，随机 IV）：同一明文每次加密结果不同
function createLocalSecrets(opts) {
  const o = opts || {};
  const keyFilePath = o.keyFilePath;
  let key = null;
  if (keyFilePath) {
    try { key = loadOrCreateLocalKey(keyFilePath); } catch (e) { key = null; }
  }
  const available = !!key;

  function seal(plain) {
    if (!available) throw new Error('本地密钥文件不可用，无法加密保存 API Key');
    const s = String(plain == null ? '' : plain);
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const enc = Buffer.concat([cipher.update(s, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX_V2 + Buffer.concat([iv, tag, enc]).toString('base64');
  }

  function unseal(enc) {
    const s = String(enc == null ? '' : enc);
    if (!s.startsWith(PREFIX_V2)) throw new Error('不支持的密钥存储格式');
    if (!available) throw new Error('本地密钥文件缺失或损坏，无法解密 API Key');
    const buf = Buffer.from(s.slice(PREFIX_V2.length), 'base64');
    if (buf.length < 28) throw new Error('密钥数据损坏');
    const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), data = buf.subarray(28);
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  }

  return { available, backend: 'local-aes-256-gcm', seal, unseal, keyFilePath: keyFilePath || '' };
}

function createSecrets(adapter) {
  let available = false;
  let backend = 'unavailable';
  try {
    available = !!(adapter
      && typeof adapter.isAvailable === 'function' && adapter.isAvailable()
      && typeof adapter.encrypt === 'function'
      && typeof adapter.decrypt === 'function');
  } catch (e) { available = false; }
  if (available) backend = adapter.backend || 'safeStorage';

  function seal(plain) {
    const s = String(plain == null ? '' : plain);
    if (!available) throw new Error('系统安全存储不可用，无法加密保存 API Key');
    const buf = adapter.encrypt(s);
    const b64 = Buffer.isBuffer(buf) ? buf.toString('base64') : Buffer.from(String(buf), 'utf8').toString('base64');
    return PREFIX + b64;
  }

  function unseal(enc) {
    const s = String(enc == null ? '' : enc);
    if (!s.startsWith(PREFIX)) throw new Error('不支持的密钥存储格式');
    if (!available) throw new Error('系统安全存储不可用，无法解密 API Key');
    const buf = Buffer.from(s.slice(PREFIX.length), 'base64');
    const out = adapter.decrypt(buf);
    return typeof out === 'string' ? out : String(out);
  }

  return { available, backend, seal, unseal };
}

// 旧明文 apiKey 迁移：成功才写 apiKeyEnc 并删除明文；失败保留原字段并返回错误（不丢 Key）
function migratePlaintextKey(cfg, secrets) {
  if (!cfg || typeof cfg !== 'object') return { migrated: false };
  const plain = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : '';
  if (!plain) {
    if ('apiKey' in cfg) delete cfg.apiKey;
    return { migrated: false };
  }
  if (!secrets || !secrets.available) {
    return { migrated: false, error: '系统安全存储不可用，API Key 暂未加密迁移（不会写入明文配置，仅保留在本次会话内存中）' };
  }
  try {
    cfg.apiKeyEnc = secrets.seal(plain);
    delete cfg.apiKey;
    return { migrated: true };
  } catch (e) {
    return { migrated: false, error: '迁移失败：' + ((e && e.message) || String(e)) };
  }
}

// 打码：只保留末 4 位，短 Key 全部打码
function maskKey(key) {
  const s = String(key == null ? '' : key);
  if (!s) return '';
  if (s.length <= 4) return '****';
  return '****' + s.slice(-4);
}

// 返回给渲染进程的配置视图：不含明文 apiKey 与密文 apiKeyEnc，只给 hasApiKey 与末 4 位打码（FR-15）
function publicConfig(cfg, apiKey) {
  const out = Object.assign({}, cfg || {});
  delete out.apiKey;
  delete out.apiKeyEnc;
  const k = typeof apiKey === 'string' ? apiKey : '';
  out.hasApiKey = !!k;
  out.apiKeyMasked = k ? maskKey(k) : '';
  return out;
}

module.exports = { PREFIX, PREFIX_V2, localKeyPath, readLocalKey, loadOrCreateLocalKey, createLocalSecrets, createSecrets, migratePlaintextKey, maskKey, publicConfig };
