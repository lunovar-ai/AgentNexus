'use strict';
// 职责：全局前端状态 S 与视图元信息
const S = {
  info: null,
  cfg: null,
  masterPath: '',
  masterExists: false,
  masterSize: 0,
  status: [],
  wiz: {
    step: 1, provider: 'deepseek', apiKey: '', memoryDir: '',
    scan: null, preview: null, busy: false, runId: 0, committed: false
  },
  master: { tab: 'preview', confirm: false, exists: true, path: '' },
  schedule: null,
  native: { id: null, name: '', path: '', mode: '', confirm: false, tab: 'preview', files: [], currentPath: '', entryPath: '', entryExists: true },
  history: { versions: [], fromId: null, toId: null },
  sessions: { agentId: null, agentName: '', supported: true, list: [], filter: '', note: '', detailId: null, lastDel: null },
  skills: {
    list: [], agents: [], total: 0, sourceTotal: 0, filter: '', agentFilter: '', loading: false,
    tab: 'installed', currentKey: '', detail: null, del: null, lastDel: null,
    market: { query: '', results: [], loading: false, current: null, detail: null, targets: ['shared'] }
  },
  mcp: {
    list: [], agents: [], registry: [], total: 0, sourceTotal: 0, enabledCount: 0, errors: [],
    filter: '', agentFilter: '', loading: false, detail: null, currentKey: '', sourceId: '',
    tab: 'preview', reveal: false, addTransport: 'stdio', del: null, syncKey: '', trashCount: 0,
    lastDel: null, trashSig: '', viewTab: 'installed',
    market: { query: '', results: [], loading: false, current: null, targets: [] }
  }
};
/* ===================== 左侧导航：记忆管理 / Skill 管理 / MCP 管理（FR-40） ===================== */
const VIEW_META = {
  memory: { title: '记忆管理', sub: '全局记忆扫描、整理与一键切换' },
  skills: { title: 'Skill 管理', sub: '统一管理各 Agent 安装的 Skill' },
  mcp: { title: 'MCP 管理', sub: '统一管理各 Agent 的 MCP 服务器配置' }
};

