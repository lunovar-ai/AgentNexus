'use strict';
// 密钥安全存储：API Key 经系统安全存储（macOS Keychain / Windows DPAPI，由 main.js 注入 Electron safeStorage）加密后存为 apiKeyEnc
// 不降级为明文写 config.json（EX-8）；adapter 通过依赖注入，便于纯 Node 单测
const PREFIX = 'enc:v1:';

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

module.exports = { PREFIX, createSecrets, migratePlaintextKey, maskKey, publicConfig };
