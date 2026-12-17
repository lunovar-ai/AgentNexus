'use strict';
// 离线签发 Pro 激活码（私钥不在仓库内，需通过 --key 指定）
// 用法：node scripts/issue-license.js --key /path/to/private.pem --email buyer@example.com --days 365
// 输出：可直接粘贴到应用「激活 Pro」输入框的激活码
const fs = require('fs');
const crypto = require('crypto');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
      out[k] = v;
    }
  }
  return out;
}

function issue({ privateKeyPem, email, days, plan, now }) {
  const priv = crypto.createPrivateKey(privateKeyPem);
  const nowMs = now == null ? Date.now() : (now instanceof Date ? now.getTime() : Number(now));
  const payload = {
    plan: plan || 'pro',
    email: String(email || ''),
    expiresAt: new Date(nowMs + Number(days || 365) * 86400000).toISOString()
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), priv).toString('base64url');
  return { key: payloadB64 + '.' + sig, payload };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.key || !fs.existsSync(args.key)) {
    console.error('用法：node scripts/issue-license.js --key <ed25519-private.pem> [--email a@b.com] [--days 365] [--plan pro]');
    process.exit(1);
  }
  const pem = fs.readFileSync(args.key, 'utf8');
  const r = issue({ privateKeyPem: pem, email: args.email || '', days: args.days || 365, plan: args.plan || 'pro' });
  console.log(r.key);
  console.error('payload:', JSON.stringify(r.payload));
}

module.exports = { issue, parseArgs };
