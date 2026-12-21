'use strict';
// Codex（CLI + 桌面版共用 ~/.codex）自动记忆数据库只读导出（FR-76）
// 只读打开 memories_v2_1.sqlite / memories_1.sqlite 的 stage1_outputs 表，把 raw_memory / rollout_summary 拼成一个伪文件；
// 不写库、不改任何文件；0 行 / 无表 / 无 DB / 被锁 / 运行环境不支持 SQLite 时一律返回空数组，不抛错。
const fs = require('fs');
const path = require('path');

// v2 优先；v2 没有可用行时再回退旧版 v1
const DB_FILES = ['memories_v2_1.sqlite', 'memories_1.sqlite'];

function readCodexMemoriesDb(home) {
  const out = [];
  if (!home) return out;
  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); } catch (e) { return out; }
  for (const name of DB_FILES) {
    const dbPath = path.join(home, '.codex', name);
    let st = null;
    try { st = fs.statSync(dbPath); } catch (e) { continue; }
    if (!st || !st.isFile()) continue;
    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true, timeout: 1500 });
      const rows = db.prepare(
        'SELECT thread_id, raw_memory, rollout_summary, rollout_slug, generated_at FROM stage1_outputs ' +
        "WHERE (raw_memory IS NOT NULL AND TRIM(raw_memory) <> '') OR (rollout_summary IS NOT NULL AND TRIM(rollout_summary) <> '') " +
        'ORDER BY generated_at DESC'
      ).all();
      if (!rows || !rows.length) continue;
      const blocks = rows.map((r) => {
        const title = r.rollout_slug ? String(r.rollout_slug) : String(r.thread_id || '');
        const parts = ['## ' + title];
        const sum = r.rollout_summary == null ? '' : String(r.rollout_summary).trim();
        const raw = r.raw_memory == null ? '' : String(r.raw_memory).trim();
        if (sum) parts.push('### 摘要\n' + sum);
        if (raw) parts.push('### 原始记忆\n' + raw);
        return parts.join('\n\n');
      });
      out.push({
        path: dbPath,
        label: '自动记忆（DB）',
        kind: 'auto',
        readOnly: true,
        content: blocks.join('\n\n---\n\n')
      });
      break;
    } catch (e) {
      // 表不存在 / 被锁 / 损坏：跳过该库，不影响其它记忆文件扫描
    } finally {
      try { if (db) db.close(); } catch (e) { /* ignore */ }
    }
  }
  return out;
}

module.exports = { readCodexMemoriesDb, DB_FILES };
