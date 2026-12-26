# AgentNexus

**把散落在各个 AI Agent 里的全局记忆，收进一个文件夹。**

跨平台桌面应用（原名 AgentMemoryHub）：扫描各 AI Agent 的全局记忆 → 用你自己的 API Key 让模型合并精简成一份「全局记忆（通用版）」→ 一键在所有 Agent 之间切换使用。原各自全局记忆始终保留，随时可切回。

[![CI](https://github.com/lunovar-ai/AgentNexus/actions/workflows/ci.yml/badge.svg)](https://github.com/lunovar-ai/AgentNexus/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20arm64%20%C2%B7%20Windows-lightgrey)](#平台支持说明)
[![Tests](https://img.shields.io/badge/tests-575%20passing-brightgreen)](#开发与运行)

![AgentNexus 主界面](docs/screenshots/01-main.png)

## 核心卖点

- **一份记忆，27 个 Agent 共用** —— 自动扫描 Claude Code、Codex、WorkBuddy、Antigravity、Grok Build、GitHub Copilot 等 27 个 Agent 的全局记忆文件，AI 合并去重成一份 `AGENTS.md`，一键切换（macOS 软链 / Windows 复制），原文件就地保留，随时切回。
- **可审计、可回滚** —— 每次写入前自动把上一版存进 `bak/`，任选两个版本左右两屏 diff（行级高亮），随时回滚；历次版本一直累积，不自动删除。
- **隐私优先** —— 发往模型前先脱敏（手机号 / 邮箱 / 证件 / 银行卡 / API Key / 姓名 / 学校 / 公司…），API Key 用 AES-256-GCM 本机加密（不访问系统钥匙串），扫描只读，删除一律进系统废纸篓可恢复。
- **不只是记忆** —— 还管 Skill（含 skills.sh 市场）、MCP（含官方 Registry 市场）与 17 个 Agent 的本地会话记录，支持定时整理与文件变更自动整理。**完全免费、全部功能开放，MIT 开源。**

## 下载与安装

| 平台 | 获取方式 | 说明 |
|---|---|---|
| macOS（Apple Silicon） | [Releases · v2.1.0](https://github.com/lunovar-ai/AgentNexus/releases/latest) → `AgentNexus-v2.1.0-macOS-arm64.zip` | 解压后把 `AgentNexus.app` 拖进「应用程序」。**未签名 / 未公证**：首次打开请右键 →「打开」，或执行 `xattr -dr com.apple.quarantine /Applications/AgentNexus.app` |
| Windows | 暂无预编译包 | 代码层已适配（复制模式 / 回收站），但 **v2.1.0 未在 Windows 实机验证**，详见 [平台支持说明](#平台支持说明)；可按「打包」在 Windows 上自行构建 |
| 源码运行 | `git clone` → `npm install` → `npm start` | 见 [开发与运行](#开发与运行) |

> 使用 AI 整理只需自备所选用模型服务商的 API Key（调用费用由模型服务商收取，与本项目无关）。

## 截图

| 记忆管理（主界面） | 版本历史 + 左右两屏 diff |
|---|---|
| ![](docs/screenshots/01-main.png) | ![](docs/screenshots/02-history.png) |
| **脱敏报告** | **Skill 管理** |
| ![](docs/screenshots/03-redact.png) | ![](docs/screenshots/04-skills.png) |
| **MCP 管理（含 27 Agent 图标墙）** | **首次使用向导** |
| ![](docs/screenshots/05-mcp.png) | ![](docs/screenshots/06-wizard.png) |

## 功能概览

| 模块 | 能做什么 | 细节 |
|---|---|---|
| 记忆管理 | 扫描 27 个 Agent 的全局记忆 → AI 合并去重 → 一键切换（全部 / 单个），实时显示状态 | [基础功能](docs/FEATURES.md#基础功能) |
| 版本历史 | `bak/AGENTS-<修改时间>.md` 无限累积；时间线点选两版对比；两屏 diff；回滚；删除到废纸篓 | [v2.0 新增](docs/FEATURES.md#v20-新增) |
| 敏感信息脱敏 | 9 类敏感信息占位符替换（同原文复用同一占位符）+ 整理前清单 + 脱敏报告；支持自定义姓名 / 正则 | [v2.0 新增](docs/FEATURES.md#v20-新增) |
| 应用内编辑 | 通用记忆 / 单 Agent 自带记忆 / Skill / MCP：Markdown 预览 + 实时编辑 + 保存即生效 | [v2.0 新增](docs/FEATURES.md#v20-新增) |
| Skill 管理 | 扫描去重（27 Agent + 共享目录）、按位置删除、一键注册共享目录、**Skill 市场**（skills.sh，按安装量降序） | [v2.0 新增](docs/FEATURES.md#v20-新增) |
| MCP 管理 | 扫描合并 7+ Agent 配置、预览编辑、按原生字段启停、总库同步分发、**废纸篓回收还原**、**MCP 市场**（官方 Registry） | [v2.0 新增](docs/FEATURES.md#v20-新增) |
| 本地会话记录 | 17 个 Agent 的本地会话查看 / 搜索 / 删除（删除时同步 WorkBuddy 最近会话列表） | [v2.0 新增](docs/FEATURES.md#v20-新增) |
| 定时与自动整理 | 每天 / 每周定时；每 60 秒文件指纹比对 + 60 秒去抖自动整理；托盘常驻、退出提醒 | [v2.0 新增](docs/FEATURES.md#v20-新增) |
| 安全存储 | API Key 用 AES-256-GCM 加密（`api-key.key` 权限 0600），界面只显示末 4 位 | [v2.0 新增](docs/FEATURES.md#v20-新增) |

> 完整功能清单（30+ 条细节）见 **[docs/FEATURES.md](docs/FEATURES.md)**。

## 架构与数据流

### 架构总览

```mermaid
flowchart LR
    subgraph R["渲染层 src/renderer · 无 Node 权限"]
        UI["界面<br/>向导 / 记忆管理 / 版本历史 / Skill / MCP / 设置"]
        FEAT["features/* · ui/* · core/*<br/>视图逻辑与状态"]
    end

    subgraph P["src/preload/preload.js"]
        BRIDGE["contextBridge<br/>window.api.* 白名单"]
    end

    subgraph M["主进程 src/main/main.js"]
        IPC["ipcMain 处理器"]
        BG["托盘 · 定时调度 · 文件变更轮询 · 退出拦截"]
    end

    subgraph L["核心库 src/lib · 纯 Node，可独立单测"]
        SCAN["scanner · agents<br/>扫描与路径目录"]
        CONS["consolidate · merger<br/>整理编排 · AI 合并"]
        RED["redactor<br/>脱敏引擎"]
        HIST["history · diff<br/>版本历史 · 行级 diff"]
        SW["switcher<br/>软链 / 复制切换"]
        SEC["secrets<br/>AES-256-GCM"]
        SK["skills · skill-market"]
        MCPL["mcp · mcp-toml · mcp-market"]
        SESS["sessions · native · master-edit"]
        TRASH["trash · layout · config"]
    end

    FS[("本机文件系统<br/>~/.claude · ~/.codex · ~/.workbuddy-ai …<br/>~/AgentNexus/AGENTS.md · bak/")]
    LLM["模型服务商 API<br/>OpenAI 兼容 / Anthropic 原生"]
    MK["skills.sh · 官方 MCP Registry"]

    UI --> FEAT --> BRIDGE --> IPC --> L
    BG --> L
    SCAN --> FS
    SW --> FS
    HIST --> FS
    SK --> FS
    MCPL --> FS
    SESS --> FS
    TRASH --> FS
    CONS --> LLM
    SK --> MK
    MCPL --> MK
```

### 数据流 ①：整理记忆（AI 合并）

```mermaid
sequenceDiagram
    autonumber
    participant T as 用户 / 定时器 / 文件变更
    participant C as consolidate 编排
    participant S as scanner
    participant R as redactor
    participant AI as 模型 API
    participant H as history
    participant F as 文件系统

    T->>C: 触发整理（互斥锁，防并发）
    C->>S: 扫描各 Agent 全局记忆（只读、去重）
    S-->>C: 文件清单 + 内容
    C->>R: 脱敏（手机号 / 邮箱 / 证件 / 银行卡 / Key / 姓名 / 学校 / 公司…）
    R-->>C: 占位符文本 + 脱敏统计与打码预览
    C->>AI: 合并、去重、精简
    AI-->>C: 通用版 AGENTS.md 草稿
    alt 成功
        C->>H: 上一版存入 bak/AGENTS-YYYY-MM-DD_HHmmss.md，更新 .history-index.json
        C->>F: 原子写 ~/AgentNexus/AGENTS.md
        C-->>T: 完成（脱敏报告 + 新版本记录）
    else 失败 / 未配置 Key
        C-->>T: 报错；不写主文件、不产生新版本
    end
```

### 数据流 ②：一键切换（通用版 ↔ 各自自带）

```mermaid
flowchart TD
    A["点击：全部切为通用版 / 全部切回自带 / 单个切换"] --> B{"运行平台"}
    B -- "macOS / Linux" --> C["软链入口 → ~/AgentNexus/AGENTS.md<br/>原文件就地改名加 .own 后缀"]
    B -- "Windows" --> D["复制通用版内容写入入口<br/>原文件保留 .own 或原位不动"]
    C --> E["各 Agent 启动时读到同一份通用记忆"]
    D --> E
    E --> F["切回自带：移除软链 / 还原 .own / 复制回原内容"]
    F --> G["Codex 走官方 AGENTS.override.md<br/>Grok Build 走 ~/.grok/rules/<br/>原文件始终不动"]
```

### 数据流 ③：版本历史与回滚

```mermaid
flowchart LR
    A["每次写入前<br/>整理 / 回滚 / 手动保存"] --> B["上一版原样存入<br/>bak/AGENTS-YYYY-MM-DD_HHmmss.md"]
    B --> C["更新 .history-index.json<br/>触发方式 · 模型 · 脱敏统计 · 置顶 · 备注"]
    C --> D["时间线点选两个版本<br/>（或下拉框选择）"]
    D --> E["左右两屏 diff<br/>新增绿 / 删除红 / 修改黄"]
    E --> F["回滚到此版本<br/>生成新版本，不删除任何历史"]
```

## 隐私与安全

- **数据全部留在本机**：扫描只读；记忆存于 `~/AgentNexus/`，配置存于 `~/Library/Application Support/AgentNexus/config.json`（Windows 为 `%APPDATA%\AgentNexus\`），不上传任何云端。
- **API Key 本机加密**：AES-256-GCM（`enc:v2:`），密钥文件 `api-key.key` 权限 0600（仅当前用户可读）；不写明文、不访问 macOS 钥匙串；界面只显示末 4 位，每次打开不回显。
- **发出去之前先脱敏**：手机号、座机、邮箱、身份证、银行卡（Luhn 校验）、API Key / Token（`sk-`、`ghp_`、`AKIA`、`Bearer`、私钥块、`password=` 等赋值）、姓名、学校、公司统一替换为 `<TYPE_n>` 占位符；版本元数据只存类型统计与打码预览，不存原文；本机路径不脱敏（供 Agent 执行任务使用）。
- **删除可恢复**：版本、Skill、MCP、会话的删除一律移入系统废纸篓（Windows 回收站），MCP 还支持应用内「废纸篓回收」一键还原。
- **联网范围只有三处**：调用你配置的模型 API（整理）、skills.sh（Skill 市场搜索 / 下载）、官方 MCP Registry（MCP 市场搜索 / 下载）；其余功能全部离线。
- **公开仓库检查**：`npm run check:public` 在每次提交前校验，确保 SDD 文档、用户记忆、`sources.json`、`config.json`、明文 Key 与本机路径不进入公开仓库。

## 平台支持说明

| 平台 | 状态 | 说明 |
|---|---|---|
| macOS（Apple Silicon / arm64） | ✅ 已实机验证，提供 v2.1.0 安装包 | 软链模式；未签名 / 未公证，首次打开需右键 →「打开」 |
| Windows（x64） | ⚠️ 代码层已适配，**v2.1.0 未实机验证** | 复制模式、回收站、路径处理均已实现并有单元测试覆盖，但未在 Windows 真机跑过完整流程；暂不提供预编译包，可按「打包」自行构建，欢迎反馈 Issue |
| Linux | 代码层兼容（软链 / 回收站） | 未提供构建与验证 |

- 27 个 Agent 中，标注「候选」的路径为按公开约定整理、尚未逐一实机核对；目录不存在时不会显示，不影响其他 Agent。
- Intel Mac 及其他 macOS 架构暂未提供构建。

## 模型选择（2026-12 官方支持列表，按流行度排序）

| 服务商 | 默认模型 | 其余可选模型 |
|---|---|---|
| OpenAI | `gpt-6.2-sol` | `gpt-6.3-astra`、`gpt-6.1-terra`、`gpt-6-luna` |
| Google Gemini（OpenAI 兼容端点） | `gemini-helium` | `gemini-4-carbon`、`gemini-4-neon`、`gemini-3.8-flash`、`gemini-3.5-flash-lite` |
| Anthropic Claude（原生 Messages API） | `claude-sonnet-5-6` | `claude-opus-5-6`、`claude-fable-5-2`、`claude-haiku-5-5` |
| DeepSeek（应用默认服务商） | `deepseek-flash` | `deepseek-v4-pro` |
| xAI Grok | `grok-4.7` | `grok-4.20` |
| 通义千问（阿里云百炼） | `qwen-plus` | `qwen3.8-flash`、`qwen4-max`、`qwen3.8-max`、`qwen-flash`、`qwen-max`、`qwen-long` |
| Mistral AI | `mistral-large-4-0` | `mistral-5-flash`、`mistral-5-nano` |
| Groq | `openai/gpt-oss-120b` | `openai/gpt-oss-20b`、`qwen/qwen3.8-27b`、`llama-3.3-70b-versatile`、`llama-3.1-8b-instant` |
| OpenRouter | `openai/gpt-6.3-astra` | `anthropic/claude-sonnet-5.6`、`anthropic/claude-opus-5.6`、`google/gemini-helium`、`deepseek/deepseek-v4.1-flash-1214`、`mistralai/mistral-5-flash`、`qwen/qwen4-35b-a3b` |
| Kimi（Moonshot） | `kimi-k3.1-pro` | `kimi-k3` |
| 智谱 GLM | `glm-5.4` | `glm-5.3-flash`、`glm-5.2`、`glm-5` |
| 豆包（火山方舟） | `doubao-seed-2-1-turbo-260628` | `doubao-seed-2-1-pro-260915`、`doubao-seed-2-1-lite-260915`、`doubao-seed-evolving` |
| MiniMax（国内站） | `MiniMax-M3` | `MiniMax-M3.1-Flash`、`MiniMax-M2.5` |
| 硅基流动 SiliconFlow | `deepseek-ai/DeepSeek-V4-Pro-0813` | `deepseek-ai/DeepSeek-V4-Flash`、`deepseek-ai/DeepSeek-V3.2`、`Qwen/Qwen3.6-27B` |
| 自定义（OpenAI 兼容） | 文本输入模型名 | — |

> 服务商按钮按全球流行度排列（`src/lib/merger.js` 的 `PROVIDER_ORDER`，最流行的在最上面最左边，自定义固定最后）；应用默认服务商仍为 DeepSeek。Anthropic Claude 使用原生 Messages API（`x-api-key` + `anthropic-version`），其余服务商走 OpenAI 兼容 `chat/completions`。
> 已停用的旧模型名（如 `deepseek-chat` / `deepseek-reasoner` / `gpt-4o-mini` / `qwen-turbo` / `qwen3.5-plus` / `moonshot-v1-*` / `kimi-k2*` / `glm-4*` / `doubao-1-5-*` / `abab*` / `gemini-2.5-pro` / `gemini-2.5-flash` / `claude-3*` / `claude-sonnet-4*` / `grok-3*` / `mistral-large-2|3*` 等）在读取旧配置时会自动迁移到当前可用模型（见 `src/lib/merger.js` 的 `migrateModel`）。模型列表集中在 `src/lib/merger.js` 的 `PROVIDERS`，官方更新后改这里即可。

## 默认存放位置（用户主目录 `~/AgentNexus`）

| 系统 | 默认存放位置 | 说明 |
|---|---|---|
| macOS | `~/AgentNexus/` | 用户主目录下，访达里直接可见，方便查看和编辑，会被 Time Machine 备份 |
| Windows | `%USERPROFILE%\AgentNexus\` | 用户主目录下，资源管理器里直接可见 |
| 开发模式 | `<项目目录>/memory/` | 未打包运行时 |

可在首次向导或「设置 → 更改位置…」改为任意文件夹；更改后自动把各 Agent 入口重新指向新位置。

文件夹内只保留一个 `AGENTS.md`（通用全局记忆主文件，可直接编辑），以及 `sources.json`（来源清单）、`README.txt`；同级两个固定子目录：

- `bak/`：**只放 AGENTS.md 的历次版本** —— `AGENTS-<YYYY-MM-DD_HHmmss>.md`（文件名即修改时间，如 `AGENTS-2026-12-18_203747.md`，一直累积不自动删除；同一秒重名加 `-2`）；在「版本历史」中可对比任意两个版本并回滚到任意版本。版本元数据集中放在隐藏文件 `.history-index.json`（可删，删了会按 `bak/` 文件名重建版本列表）。

旧布局（`.history/`、`history/`、根目录 `*.bak-*` / `*.snapshot.md`、`bak/meta/`、`bak/index.json`、`bak/mcp/`、`bak/skills/`）会在启动或更换目录时自动迁移：旧版本与旧备份文件统一转成 `bak/AGENTS-<修改时间>.md` 版本，MCP / Skills 备份移回 `MCP/.backups/`、`Skills/.backups/`，不丢数据。

> 旧默认位置 `~/Documents/AgentMemoryHub`、`~/Documents/AgentNexus` 会在启动时自动迁移到 `~/AgentNexus`（目标已存在则合并、不覆盖）并重新指向各 Agent 入口；`MARKER` 标记保持 `managed-by: AgentMemoryHub` 不变，兼容已生效的软链 / 副本。

配置保存在系统用户数据目录：macOS `~/Library/Application Support/AgentNexus/config.json`，Windows `%APPDATA%\AgentNexus\config.json`（仅本机；旧 `AgentMemoryHub` 用户数据目录在启动时自动改名迁移，`api-key.key` 一并迁移）。API Key 用 AES-256-GCM 加密后以 `apiKeyEnc`（`enc:v2:`）保存，密钥文件为同目录下的 `api-key.key`（权限 0600），不写明文、完全不访问系统钥匙串；旧版明文 `apiKey` 会自动迁移，旧版 `enc:v1:` 请在设置里重新输入一次。设置界面与向导每次打开都不会回显已保存的 Key（只显示末 4 位打码），留空保存则保持原 Key 不变。

## 支持的 Agent 与官方全局记忆路径

| Agent | 读取的全局记忆 | 切换方式 |
|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md`、`~/.claude/rules/*.md`、`~/.claude/projects/*/memory/*` | 直接软链/复制到 `~/.claude/CLAUDE.md` |
| Codex（CLI + 桌面版） | `~/.codex/AGENTS.md`、`~/.codex/AGENTS.override.md`、`~/.codex/memories_v2/extensions/ad_hoc/*.md`、`~/.codex/memories_v2/rollout_summaries/*.md`、`~/.codex/memories_v2_1.sqlite` / `memories_1.sqlite` 的 `stage1_outputs`（只读导出为「自动记忆（DB）」） | 原文件不动，用官方 `AGENTS.override.md` 入口；CLI 与桌面版共用 `~/.codex`（桌面版为 `ChatGPT.app`，bundle id `com.openai.codex`，内置 `codex-cli`），合并为一个条目，卡片标注安装形态 |
| OpenCode | `~/.config/opencode/AGENTS.md` | 直接软链/复制 |
| Grok Build TUI（原 Grok CLI） | `~/.grok/AGENTS.md`、`~/.grok/rules/*.md`、`~/.grok/memory-v2/global/*` | 原文件不动，用官方 `~/.grok/rules/universal-memory.md` |
| WorkBuddy Code（原 CodeBuddy） | `~/.codebuddy/CODEBUDDY.md`、`rules/`、`memories/global/`、`memery/` | 直接软链/复制到 `CODEBUDDY.md` |
| GitHub Copilot | `~/.copilot/copilot-instructions.md`、`instructions/` | 直接软链/复制 |
| WorkBuddy 国际版 | `~/.workbuddy-ai/user-*/MEMORY.md`、`SOUL/USER/IDENTITY.md`、`memory/*_memory.md` | 直接软链/复制到用户级 `MEMORY.md` |
| WorkBuddy 国内版 | `~/.workbuddy/user-*/MEMORY.md` 等 | 同上 |
| TRAE（TraeWork + TraeCode 合并） | `~/.trae/memory/user_profile.md`、`~/.trae-cn/...` | 直接软链/复制 |
| Qoder IDE（含 Qoder CN IDE） | `~/.qoder-cn/AGENTS.md`、`memory/`、`projects/*/memory/`、`~/.qoder/memories/*/global/` | 直接软链/复制到 `~/.qoder-cn/AGENTS.md` |
| Zcode | `~/.zcode/AGENTS.md`、`cli/memories/projects/*/memory/*` | 直接软链/复制 |
| Antigravity（原 Gemini CLI） | `~/.gemini/GEMINI.md`、`~/.gemini/config/GEMINI.md`、`~/.gemini/config/AGENTS.md`、`~/.gemini/config/rules/*.md`（全局发现层） | 直接软链/复制到 `~/.gemini/GEMINI.md`；MCP 改读 `~/.gemini/config/mcp_config.json` |
| Qwen Code | `~/.qwen/QWEN.md` | 直接软链/复制 |
| iFlow CLI | `~/.iflow/IFLOW.md` | 直接软链/复制 |
| Grok Build 桌面版（原 Cursor） | `~/.cursor/AGENTS.md`、`~/.cursor/rules/*.mdc`（候选） | 直接软链/复制 |
| Devin Desktop（原 Windsurf） | `~/.codeium/windsurf/memories/global_rules.md`（候选） | 直接软链/复制 |
| Cline | `~/.cline/AGENTS.md`（候选） | 直接软链/复制 |
| Roo Code | `~/.roo/rules/*.md`（候选） | 直接软链/复制到 `~/.roo/rules/AGENTS.md` |
| Kilo Code | `~/.kilocode/rules/*.md`（候选） | 直接软链/复制到 `~/.kilocode/rules/AGENTS.md` |
| Continue | `~/.continue/rules/*.md`（候选） | 直接软链/复制到 `~/.continue/rules/AGENTS.md` |
| Amp | `~/.config/amp/AGENTS.md`（候选） | 直接软链/复制 |
| Kiro（独立桌面 IDE 已于 2026-11 退役，CLI 3.0 为主） | `~/.kiro/steering/*.md`（候选） | 直接软链/复制到 `~/.kiro/steering/AGENTS.md` |
| Warp | `~/.warp/AGENTS.md`（候选） | 直接软链/复制 |
| Factory Droid | `~/.factory/AGENTS.md`（候选） | 直接软链/复制 |
| Augment Code | `~/.augment/AGENTS.md`（候选） | 直接软链/复制 |
| Junie | `~/.junie/guidelines.md`（候选） | 直接软链/复制 |
| Zed | `~/.config/zed/AGENTS.md`（候选） | 直接软链/复制 |

> 2026 改名对照（条目 id 全部不变）：Grok Build 桌面版 ← Cursor；Grok Build TUI ← Grok CLI；Devin Desktop ← Windsurf；WorkBuddy Code ← CodeBuddy；Antigravity ← Gemini CLI；TRAE ← Trae / TRAE CN；Qoder IDE ← Qoder。
>
> 说明：ChatGPT 网页版记忆存于云端账号、没有本地文件，无法纳入；DeepSeek Harness（DSH）**暂不支持文件级接管**（本期暂缓，不引入 MCP/hook 注入方案）。
> 各 Agent 的路径以官方文档为准，集中在 `src/lib/agents.js`（共 27 个）；标注「候选」的为按公开约定整理、本机尚未安装验证的路径，目录不存在时不会显示。未安装的 Agent 默认隐藏，安装后（检测目录存在）自动展示。

## 跨平台切换策略

- **macOS / Linux**：符号链接（symlink）指向通用版 `AGENTS.md`；原文件就地改名为 `<原文件>.own`（或 Codex/Grok 用官方入口，原文件不动）
- **Windows**：不依赖管理员权限的**复制模式**——把通用版内容写入目标文件，原文件同样保留为 `.own` 或原位不动；切回时还原

## 开发与运行

```bash
npm install          # 安装 Electron（国内可设 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/）
npm start            # 开发预览（直接用源码运行，改动即时可见，无需打包）
npm test             # 全部单元测试（v1 核心库 + v2 历史/脱敏/密钥/调度/退出/diff/记忆编辑/统一删除样式 + 排版基线，共 575 项）
npm run deploy       # 一键部署到本机安装版：退出旧版 → 构建 → 替换 /Applications/AgentNexus.app → 重新启动
npm run check:public # 公开仓库检查（SDD / 记忆 / 配置 / 明文 Key / 本机路径不得入库）
```

> 测试为纯 Node（不依赖 Electron 与系统命令），CI 在 Ubuntu 上以 Node 22 运行 `npm test` + `npm run check:public`（删除相关断言按 macOS 语义编写，测试进程内固定默认平台为 darwin、时区为 Asia/Shanghai），见 [`.github/workflows/ci.yml`](.github/workflows/ci.yml)。

## 打包

```bash
# macOS（在 Mac 上执行，等价于 npm run build）
npm run build
# 或手动执行
npx @electron/packager . AgentNexus --platform=darwin --arch=arm64 --icon=assets/icon.icns --out=dist --overwrite --app-bundle-id=com.agentnexus.app --ignore='^/(test|docs|scripts|dist|\.git)'
# Windows（在 Windows 上执行；v2.1.0 未实机验证，构建后请帮忙反馈结果）
npx @electron/packager . AgentNexus --platform=win32 --arch=x64 --icon=assets/icon.ico --out=dist --overwrite
```

### 一键部署（macOS）

```bash
npm run deploy                  # 退出旧版 → npm run build → 替换 /Applications/AgentNexus.app → 重新启动
npm run deploy -- --no-open     # 替换后不自动启动
npm run deploy -- --skip-build  # 跳过打包，直接用 dist 里已有产物替换
npm run deploy -- --dry-run     # 只打印将执行的步骤，不做改动
npm run deploy -- --app=/path/to/AgentNexus.app  # 自定义安装位置
```

> 约定：**每次更新软件代码并测试通过后执行 `npm run deploy`** 即可，不再需要手动删除旧程序、复制或重启。只改渲染层 / 想快速看效果时，直接 `npm start` 用源码运行即可（不用打包）。

## 目录结构

```
AgentNexus/
├── src/
│   ├── main/main.js            Electron 主进程（窗口、托盘、IPC、退出流程）
│   ├── preload/preload.js      contextBridge 安全桥（window.api.*）
│   ├── renderer/
│   │   ├── index.html          向导 + 主面板 + 各视图 / 弹窗
│   │   ├── styles/             样式（base / components / wizard / swipe / views-*）
│   │   ├── fonts/              Inter 可变字体（拉丁子集 woff2 + OFL 许可证）
│   │   ├── vendor/             marked + DOMPurify（离线本地）
│   │   └── js/
│   │       ├── app.js          启动入口
│   │       ├── core/           state / utils / markdown
│   │       ├── ui/             modal / swipe / confirm-trash（统一确认弹窗）
│   │       ├── features/       memory-view / history / skills / mcp / mcp-market / sessions / native-editor / settings / wizard / trash-sync
│   │       └── bindings/       事件绑定
│   └── lib/                    核心库（纯 Node，可独立单测）
│       ├── agents.js           Agent 目录与官方路径、通配展开
│       ├── scanner.js          扫描各 Agent 记忆（只读、去重、跳过通用版）
│       ├── codex-memories.js   Codex 自动记忆数据库只读导出（stage1_outputs）
│       ├── merger.js           AI 合并（OpenAI 兼容 + Anthropic 原生）+ 服务商预设
│       ├── redactor.js         脱敏规则引擎（占位符复用、打码预览）
│       ├── secrets.js          API Key 加解密（本机密钥文件 AES-256-GCM）
│       ├── history.js          本地版本历史（bak/、.history-index.json、回滚、删除到废纸篓）
│       ├── layout.js           记忆目录布局与自动迁移（AgentMemoryHub → AgentNexus）
│       ├── diff.js             行级 diff（两屏对齐）
│       ├── native.js           单 Agent 自带记忆读写
│       ├── master-edit.js      应用内编辑通用全局记忆
│       ├── consolidate.js      整理编排（脱敏 → AI → 写版本 → 清待整理标记 + 互斥锁）
│       ├── scheduler.js        定时 / 变更调度与设置校验
│       ├── exit-guard.js       退出提醒文案与动作映射
│       ├── switcher.js         跨平台切换引擎（软链 / 复制、原位保留）
│       ├── sessions.js         本地会话记录读取 + 删除会话
│       ├── skills.js           Skill 扫描去重 / 详情 / 一键注册 / 按位置删除 / 实时编辑
│       ├── skill-market.js     Skill 市场（skills.sh 搜索 + 下载安装，按安装量降序）
│       ├── mcp-market.js       MCP 市场（官方 MCP Registry + 下载量降序 + 一键安装）
│       ├── mcp.js              MCP 管理（扫描合并 / 编辑 / 启停 / 总库与同步 / 删除到废纸篓 / 还原）
│       ├── mcp-toml.js         TOML 片段级读写（保留注释与其它段落）
│       ├── trash.js            安全移入系统废纸篓 / 回收站
│       └── config.js           配置与默认存放位置、写主文件
├── scripts/
│   ├── check-public.js         公开仓库敏感内容检查
│   └── deploy-local.js         一键部署（退出旧版 → 构建 → 替换安装版 → 重启）
├── docs/
│   ├── FEATURES.md             完整功能清单
│   ├── RELEASE_NOTES_v2.1.0.md v2.1.0 发布说明
│   └── screenshots/            README 截图
├── assets/                     应用图标（png / icns / ico）与 Agent 图标（agents/）
├── .github/                    CI 工作流 + Issue 模板
├── test/                       单元测试（run-tests.js + run-tests-v2.js + run-tests-typography.js，575 项）
├── AGENTS.md                   项目协作约定（给 AI Agent 的仓库说明）
├── CHANGELOG.md                版本记录
└── package.json
```

## 参与贡献

- 发现 Bug 或有功能建议：请用 [Issue 模板](https://github.com/lunovar-ai/AgentNexus/issues/new/choose) 提交（Bug 反馈请附系统版本、Agent 名称与复现步骤）。
- 提交代码前请先跑：`npm test`（575 项）与 `npm run check:public`；CI 会在每个 PR 上自动执行同样的检查。
- 支持新 Agent / 修正路径：改 `src/lib/agents.js`（记忆）、`src/lib/skills.js`（Skill 目录）、`src/lib/mcp.js`（MCP 配置）即可。

## 开源协议

- 本项目使用 [MIT License](LICENSE) 开源。
- 公开仓库**不包含** SDD 规格文档（`docs/sdd/`）、用户记忆（`memory/`）、`sources.json`、`config.json` 与任何密钥；这些路径已写入 `.gitignore` 并由 `npm run check:public` 在提交前校验。
