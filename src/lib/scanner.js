'use strict';
// 扫描各 Agent 的全局记忆文件：只读、去重、跳过本工具生成的通用记忆
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { AGENTS, MARKER, expandFiles, detectAgents } = require('./agents');
const { isOurs, legacyMaster, exists } = require('./switcher');
const { readCodexMemoriesDb } = require('./codex-memories');

// read 规格里的 db 字段 → 只读导出器（FR-76：Codex stage1_outputs）
const DB_LOADERS = { 'codex-memories': readCodexMemoriesDb };

function sha1(s) { return crypto.createHash('sha1').update(s).digest('hex'); }

function scanMemories({ home, masterPath }) {
  const ctx = { home, masterPath, copyMode: false };
  const legacy = legacyMaster(home);
  const seenHashes = new Set();
  const agentsOut = [];
  let totalFiles = 0, totalChars = 0;

  for (const agent of AGENTS) {
    const files = [];
    for (const spec of agent.read || []) {
      // db 规格：只读导出数据库里的自动记忆（伪文件，带 readOnly 标记，不进入「编辑自带记忆」可写列表）
      if (spec.db) {
        const loader = DB_LOADERS[spec.db];
        let items = [];
        if (loader) { try { items = loader(home) || []; } catch (e) { items = []; } }
        for (const it of items) {
          const content = String(it && it.content != null ? it.content : '').replace(/\r\n/g, '\n').trim();
          if (!content) continue;
          if (content.includes(MARKER)) continue;
          const h = sha1(content.replace(/\s+/g, ' '));
          if (seenHashes.has(h)) continue;
          seenHashes.add(h);
          files.push({
            path: it.path,
            label: it.label || spec.label || '自动记忆（DB）',
            kind: it.kind || spec.kind || 'auto',
            size: Buffer.byteLength(content, 'utf8'),
            content,
            readOnly: true
          });
          totalFiles++;
          totalChars += content.length;
        }
        continue;
      }
      const candidates = expandFiles(spec.spec, home);
      for (let file of candidates) {
        const base = path.basename(file);
        if (spec.exclude && spec.exclude.includes(base)) continue;

        // 跳过通用记忆本身（软链/复制件）
        let real = file;
        try { real = fs.realpathSync(file); } catch (e) { /* ignore */ }
        if (real === masterPath || real === legacy) {
          const own = file + '.own';
          if (exists(own)) file = own; else continue;
        } else if (isOurs(file, ctx)) {
          const own = file + '.own';
          if (exists(own)) file = own; else continue;
        }

        let content;
        try { content = fs.readFileSync(file, 'utf8'); } catch (e) { continue; }
        content = content.replace(/\r\n/g, '\n').trim();
        if (!content) continue;
        if (content.includes(MARKER)) continue; // 通用记忆副本，跳过

        const h = sha1(content.replace(/\s+/g, ' '));
        if (seenHashes.has(h)) continue;
        seenHashes.add(h);

        files.push({
          path: file,
          label: spec.label,
          kind: spec.kind || 'global',
          size: Buffer.byteLength(content, 'utf8'),
          content
        });
        totalFiles++;
        totalChars += content.length;
      }
    }
    if (files.length) {
      agentsOut.push({ id: agent.id, name: agent.name, color: agent.color, files });
    }
  }

  return {
    agents: agentsOut,
    totalFiles,
    totalChars,
    detected: detectAgents(home)
  };
}

module.exports = { scanMemories };
