'use strict';
// 应用内编辑通用全局记忆（FR-64）：脱敏 → 先写 .history/ 版本快照 → 原子写主文件 → 更新 sources.json / README.txt
// 纯 Node、可单测；主文件为空时拒绝保存；dryRun 只做脱敏检查，不写任何文件。
const history = require('./history');
const cfgLib = require('./config');
const redactor = require('./redactor');

function summarizeRedaction(fin) {
  return {
    redactions: { total: (fin && fin.total) || 0, counts: (fin && fin.counts) || {} },
    redactionPreview: ((fin && fin.findings) || []).map((f) => ({
      type: f.type, line: f.line, masked: f.masked, placeholder: f.placeholder
    })).slice(0, 200)
  };
}

function saveMasterContent(opts) {
  const o = opts || {};
  const content = typeof o.content === 'string' ? o.content : '';
  if (!content.trim()) return { ok: false, error: '内容不能为空' };
  const r = o.redact || {};
  const fin = redactor.redactText(content, {
    customNames: Array.isArray(r.customNames) ? r.customNames : [],
    customRegex: Array.isArray(r.customRegex) ? r.customRegex : []
  });
  const summary = summarizeRedaction(fin);
  if (o.dryRun) {
    return {
      ok: true, dryRun: true,
      redactions: summary.redactions, redactionPreview: summary.redactionPreview,
      content: fin.text
    };
  }
  if (!o.memoryDir) return { ok: false, error: '缺少记忆存放目录' };
  const masterPath = o.masterPath || cfgLib.memoryPaths(o.memoryDir).master;
  const rawScan = (o.scan && typeof o.scan === 'object') ? o.scan : {};
  const scan = {
    agents: (Array.isArray(rawScan.agents) ? rawScan.agents : []).map((a) => Object.assign({}, a, { files: Array.isArray(a && a.files) ? a.files : [] })),
    totalFiles: rawScan.totalFiles || 0
  };
  const meta = {
    usedAI: false, model: null,
    agentCount: scan.agents.length,
    fileCount: scan.totalFiles,
    trigger: 'manual', note: '应用内手动编辑',
    redactions: summary.redactions, redactionPreview: summary.redactionPreview
  };
  try {
    const snap = history.writeWithHistory({
      memoryDir: o.memoryDir, masterPath, content: fin.text, scan, meta, keep: o.keep
    });
    cfgLib.writeMaster(o.memoryDir, fin.text, scan, meta); // 同步 sources.json 与 README.txt
    return {
      ok: true, path: masterPath, content: fin.text, version: snap.meta,
      redactions: summary.redactions, redactionPreview: summary.redactionPreview
    };
  } catch (e) {
    return { ok: false, error: '保存失败：' + ((e && e.message) || String(e)) };
  }
}

module.exports = { saveMasterContent };
