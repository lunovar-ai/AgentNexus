'use strict';
// 整理编排（纯 Node，可单测）：扫描 → 脱敏 → AI/本地 → 兜底脱敏 → 写版本与主文件 → 清 dirtyAgents
// 互斥锁：同一时刻只允许一个整理任务（EX-4）；AI 失败不写主文件、不产生新版本（EX-5）
const LOCKED_ERROR = '已有整理在进行中';

function redactOptsOf(cfg) {
  const r = (cfg && cfg.redact) || {};
  return {
    customNames: Array.isArray(r.customNames) ? r.customNames : [],
    customRegex: Array.isArray(r.customRegex) ? r.customRegex : []
  };
}

function mergeCounts(a, b) {
  const out = Object.assign({}, a || {});
  for (const k of Object.keys(b || {})) out[k] = (out[k] || 0) + b[k];
  return out;
}

function previewOf(report) {
  return ((report && report.findings) || []).map((f) => ({
    type: f.type, line: f.line, masked: f.masked, placeholder: f.placeholder
  }));
}

function combineRedactions(scanReport, finalReport) {
  const findings = previewOf(scanReport).concat(previewOf(finalReport));
  return {
    redactions: {
      total: ((scanReport && scanReport.total) || 0) + ((finalReport && finalReport.total) || 0),
      counts: mergeCounts(scanReport && scanReport.counts, finalReport && finalReport.counts)
    },
    redactionPreview: findings.slice(0, 200)
  };
}

function summarizeScan(scan) {
  return {
    agents: ((scan && scan.agents) || []).map((a) => ({
      id: a.id, name: a.name, color: a.color,
      files: a.files.map((f) => ({ path: f.path, label: f.label, kind: f.kind, size: f.size }))
    })),
    totalFiles: scan ? scan.totalFiles : 0,
    totalChars: scan ? scan.totalChars : 0,
    detected: scan ? scan.detected : []
  };
}

function createConsolidator(deps) {
  const d = deps || {};
  const scanMemories = d.scanMemories;
  const history = d.history || require('./history');
  const cfgLib = d.cfgLib || require('./config');
  const redactor = d.redactor || require('./redactor');
  const merger = d.merger || require('./merger');
  const now = typeof d.now === 'function' ? d.now : () => Date.now();
  let busy = false;

  async function run(opts) {
    const o = opts || {};
    if (busy) return { ok: false, skipped: true, error: LOCKED_ERROR };
    busy = true;
    try {
      const cfg = o.cfg;
      if (!cfg || !cfg.memoryDir) return { ok: false, error: '缺少记忆存放目录' };
      const masterPath = cfgLib.memoryPaths(cfg.memoryDir).master;
      const scan0 = scanMemories({ home: d.home, masterPath });
      if (!scan0.agents.length) {
        return { ok: false, error: '没有扫描到任何可用的 Agent 记忆文件。请先确认至少安装并使用过一个 Agent。' };
      }
      const ro = redactOptsOf(cfg);
      // 发往模型前先脱敏（FR-7 出口①）
      const redScan = redactor.redactScan(scan0, ro);
      const scan = redScan.scan;
      let body, usedAI = false, model = null, aiError = null, usage = null;
      if (o.localOnly) {
        const r = merger.localMerge(scan);
        body = r.body; model = 'local-merge';
      } else {
        try {
          const apiKey = o.apiKey !== undefined
            ? o.apiKey
            : (typeof d.getApiKey === 'function' ? d.getApiKey(cfg) : (cfg.apiKey || ''));
          const r = await d.callAI({ apiKey, baseUrl: cfg.baseUrl, model: cfg.model, scan });
          body = r.body; usedAI = true; model = r.model; usage = r.usage;
        } catch (e) {
          aiError = (e && e.message) || String(e);
          if (!o.allowFallback) {
            return { ok: false, error: aiError, aiFailed: true, scan: summarizeScan(scan0) };
          }
          const r = merger.localMerge(scan);
          body = r.body; model = 'local-merge';
        }
      }
      const composed = merger.composeDocument(body, {
        usedAI, model, agentCount: scan.agents.length, fileCount: scan.totalFiles
      });
      // 落盘前兜底脱敏（FR-7 出口②，防模型复述原文）
      const finalRed = redactor.redactText(composed, ro);
      const content = finalRed.text;
      const red = combineRedactions(redScan, finalRed);
      const meta = {
        usedAI, model, agentCount: scan.agents.length, fileCount: scan.totalFiles,
        trigger: o.trigger || 'manual',
        redactions: red.redactions,
        redactionPreview: red.redactionPreview
      };
      const snap = history.writeWithHistory({
        memoryDir: cfg.memoryDir, masterPath, content, scan, meta, keep: cfg.historyKeep
      });
      cfgLib.writeMaster(cfg.memoryDir, content, scan, meta); // 更新 sources.json 与 README.txt
      cfg.lastConsolidatedAt = new Date(now()).toISOString();
      cfg.lastAgentCount = scan.agents.length;
      cfg.lastFileCount = scan.totalFiles;
      cfg.lastUsedAI = usedAI;
      cfgLib.clearDirtyAgents(cfg); // 整理成功后清空待整理标记
      return {
        ok: true, usedAI, model, aiError, usage, trigger: meta.trigger,
        masterPath, memoryDir: cfg.memoryDir,
        agentCount: scan.agents.length, fileCount: scan.totalFiles,
        content, redactions: red.redactions, redactionPreview: red.redactionPreview,
        scan: summarizeScan(scan0), version: snap.meta
      };
    } catch (e) {
      return { ok: false, error: '整理失败：' + ((e && e.message) || String(e)) };
    } finally {
      busy = false;
    }
  }

  return { run, isBusy: () => busy };
}

module.exports = { LOCKED_ERROR, createConsolidator, summarizeScan, combineRedactions, previewOf, mergeCounts, redactOptsOf };
