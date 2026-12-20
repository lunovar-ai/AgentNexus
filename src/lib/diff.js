'use strict';
// 行级 diff（FR-4 / AC-3）：基于 LCS；相邻 del+add 合并为 mod；两屏行号对齐（空位为 null）

function splitLines(text) {
  if (text == null || text === '') return [];
  const s = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = s.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function lcsOps(a, b) {
  const n = a.length, m = b.length;
  const dp = new Array(n + 1);
  for (let i = 0; i <= n; i++) dp[i] = new Uint32Array(m + 1);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ t: 'equal', oi: i, ni: j }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: 'del', oi: i }); i++; }
    else { ops.push({ t: 'add', ni: j }); j++; }
  }
  while (i < n) { ops.push({ t: 'del', oi: i }); i++; }
  while (j < m) { ops.push({ t: 'add', ni: j }); j++; }
  return ops;
}

// 返回 [{ type:'equal'|'add'|'del'|'mod', oldNo:number|null, newNo:number|null, oldText:string|null, newText:string|null }]
function diffLines(oldText, newText) {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const ops = lcsOps(a, b);
  const rows = [];
  let i = 0;
  while (i < ops.length) {
    const op = ops[i];
    if (op.t === 'equal') {
      rows.push({ type: 'equal', oldNo: op.oi + 1, newNo: op.ni + 1, oldText: a[op.oi], newText: b[op.ni] });
      i++;
      continue;
    }
    // 连续的非 equal 区块：按顺序配对成 mod，多出的分别为 del / add
    const dels = [], adds = [];
    while (i < ops.length && ops[i].t !== 'equal') {
      if (ops[i].t === 'del') dels.push(ops[i].oi); else adds.push(ops[i].ni);
      i++;
    }
    const k = Math.min(dels.length, adds.length);
    for (let x = 0; x < k; x++) {
      rows.push({ type: 'mod', oldNo: dels[x] + 1, newNo: adds[x] + 1, oldText: a[dels[x]], newText: b[adds[x]] });
    }
    for (let x = k; x < dels.length; x++) {
      rows.push({ type: 'del', oldNo: dels[x] + 1, newNo: null, oldText: a[dels[x]], newText: null });
    }
    for (let x = k; x < adds.length; x++) {
      rows.push({ type: 'add', oldNo: null, newNo: adds[x] + 1, oldText: null, newText: b[adds[x]] });
    }
  }
  return rows;
}

function diffStats(rows) {
  const stats = { equal: 0, add: 0, del: 0, mod: 0 };
  for (const r of rows || []) stats[r.type] = (stats[r.type] || 0) + 1;
  return stats;
}

module.exports = { diffLines, diffStats, splitLines };
