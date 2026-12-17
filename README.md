# AgentMemoryHub · 全局记忆管家

跨平台（macOS / Windows）桌面应用：**扫描各 AI Agent 的全局记忆 → 用你的 API Key 让模型合并精简成一份「全局记忆（通用版）」→ 一键在所有 Agent 之间切换使用**。原各自全局记忆始终保留，可随时切回。

## 功能

- **首次使用向导**：4 步完成 —— ① 配置 API Key（DeepSeek / 通义千问 / Kimi / 智谱 GLM / 豆包 / MiniMax / 硅基流动 / OpenAI / 任意 OpenAI 兼容接口；模型为**下拉框**，只列官方当前支持并标注推荐的模型）② 选择存放位置（默认系统「文档」下的 AgentMemoryHub 文件夹）③ 扫描并整理（展示检测到的 Agent 与记忆文件清单；**点击任意文件可弹窗查看内容**，也可用系统默认应用打开；顶部提供「全部展开 / 全部折叠」；只生成预览，**点「下一步」才写入 AGENTS.md**）④ 询问是否切换为全局通用记忆
- **步骤条可点击任意跳转**：4 个步骤随时可点；但第 4 步「切换启用」必须前 3 步全部完成（已填 Key 或选本地拼接、已确认存放位置、已点「下一步：生成文件」写入），否则会弹出提示说明还缺哪一步
- **界面**：复古像素印刷风（奶油纸底 + 墨紫描边 + 硬投影 + 点阵背景），与像素复古图标统一；全应用悬浮反馈统一为上浮 1px + 硬投影加深（同一时长与缓动）；使用系统标准标题栏，内容不会与窗口边框重叠
- **自动扫描**：按官方文档固定路径读取 14 个主流 Agent 的全局记忆（见下表），跳过空文件与通用记忆本身，自动去重
- **AI 整理**：调用大模型合并、去重、精简为一份通用全局记忆 `AGENTS.md`；AI 失败时可一键降级为「本地拼接」
- **一键切换**：全部切为通用版 / 全部切回自带 / 单独切换某个 Agent；实时显示每个 Agent 的状态
- **存储位置可自定义**：默认位置可一键更改，更改后自动把各 Agent 入口重新指向新位置
- **原文件不丢**：切换时原文件就地保留（`.own`）或根本不动（Codex 用官方 `AGENTS.override.md`、Grok 用 `~/.grok/rules/` 附加规则）

## 模型选择（2026-12 官方支持列表）

| 服务商 | 下拉框可选模型（默认选推荐项） |
|---|---|
| DeepSeek | `deepseek-flash`（V4.1 · 推荐）、`deepseek-v4-pro`（V4 Pro） |
| OpenAI | `gpt-6.2-sol`（推荐 · 均衡首选）、`gpt-6.3-astra`（旗舰）、`gpt-6.1-terra`（快速均衡）、`gpt-6-luna`（轻量省钱） |
| 自定义（OpenAI 兼容） | 文本输入模型名 |

> 已停用的旧模型名（如 `deepseek-chat` / `deepseek-reasoner` / `gpt-4o-mini` 等）在读取旧配置时会自动迁移到当前可用模型（见 `lib/merger.js` 的 `migrateModel`）。模型列表集中在 `lib/merger.js` 的 `PROVIDERS`，官方更新后改这里即可。

## 默认存放位置（系统「文档」目录）

| 系统 | 默认存放位置 | 说明 |
|---|---|---|
| macOS | `~/Documents/AgentMemoryHub/` | 访达「文档」里直接可见，方便查看和编辑，会被 Time Machine 备份 |
| Windows | `%USERPROFILE%\Documents\AgentMemoryHub\` | 资源管理器「文档」里直接可见（使用系统实际 Documents 路径，兼容 OneDrive 重定向） |
| 开发模式 | `<项目目录>/memory/` | 未打包运行时 |

可在首次向导或「设置 → 更改位置…」改为任意文件夹；更改后自动把各 Agent 入口重新指向新位置。

文件夹内只保留一个 `AGENTS.md`（通用全局记忆主文件，可直接编辑），以及 `sources.json`（来源清单）和 `README.txt`；不会生成多余的备份文件。

配置保存在系统用户数据目录：macOS `~/Library/Application Support/AgentMemoryHub/config.json`，Windows `%APPDATA%\AgentMemoryHub\config.json`（仅本机）。API Key 经系统安全存储（macOS Keychain / Windows DPAPI）加密后以 `apiKeyEnc` 保存，不写明文；旧版明文 `apiKey` 会在启动时自动迁移。设置弹窗与向导每次打开都不会回显已保存的 Key（只显示末 4 位打码），留空保存则保持原 Key 不变。

## 支持的 Agent 与官方全局记忆路径

| Agent | 读取的全局记忆 | 切换方式 |
|---|---|---|
| Claude Code | `~/.claude/CLAUDE.md`、`~/.claude/rules/*.md`、`~/.claude/projects/*/memory/*` | 直接软链/复制到 `~/.claude/CLAUDE.md` |
| Codex CLI | `~/.codex/AGENTS.md`、`~/.codex/AGENTS.override.md`、`~/.codex/memories*/` | 原文件不动，用官方 `AGENTS.override.md` 入口 |
| OpenCode | `~/.config/opencode/AGENTS.md` | 直接软链/复制 |
| Grok CLI | `~/.grok/AGENTS.md`、`~/.grok/rules/*.md`、`~/.grok/memory-v2/global/*` | 原文件不动，用官方 `~/.grok/rules/universal-memory.md` |
| CodeBuddy | `~/.codebuddy/CODEBUDDY.md`、`rules/`、`memories/global/`、`memery/` | 直接软链/复制到 `CODEBUDDY.md` |
| GitHub Copilot | `~/.copilot/copilot-instructions.md`、`instructions/` | 直接软链/复制 |
| WorkBuddy AI | `~/.workbuddy-ai/user-*/MEMORY.md`、`SOUL/USER/IDENTITY.md`、`memory/*_memory.md` | 直接软链/复制到用户级 `MEMORY.md` |
| WorkBuddy（旧版） | `~/.workbuddy/user-*/MEMORY.md` 等 | 同上 |
| Trae / TRAE CN | `~/.trae/memory/user_profile.md`、`~/.trae-cn/...` | 直接软链/复制 |
| Qoder | `~/.qoder-cn/AGENTS.md`、`memory/`、`projects/*/memory/`、`~/.qoder/memories/*/global/` | 直接软链/复制到 `~/.qoder-cn/AGENTS.md` |
| Zcode | `~/.zcode/AGENTS.md`、`cli/memories/projects/*/memory/*` | 直接软链/复制 |
| Gemini CLI | `~/.gemini/GEMINI.md` | 直接软链/复制 |
| Qwen Code | `~/.qwen/QWEN.md` | 直接软链/复制 |
| iFlow CLI | `~/.iflow/IFLOW.md` | 直接软链/复制 |

> 说明：ChatGPT 网页版记忆存于云端账号、没有本地文件，无法纳入；DeepSeek Harness（DSH）暂不支持文件级接管（本期暂缓，不引入 MCP/hook 注入方案）。
> 各 Agent 的路径以官方文档为准，集中在 `lib/agents.js`，新增 Agent 只需在目录里加一条。

## 跨平台切换策略

- **macOS / Linux**：符号链接（symlink）指向通用版 `AGENTS.md`；原文件就地改名为 `<原文件>.own`（或 Codex/Grok 用官方入口，原文件不动）
- **Windows**：不依赖管理员权限的**复制模式**——把通用版内容写入目标文件，原文件同样保留为 `.own` 或原位不动；切回时还原

## 开发与运行

```bash
npm install          # 安装 Electron（国内可设 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/）
npm start            # 开发运行
npm test             # 核心库单元测试（扫描 / 合并 / 切换，macOS 软链模式 + Windows 复制模式）
```

## 打包

```bash
# macOS（在 Mac 上执行）
npx @electron/packager . AgentMemoryHub --platform=darwin --arch=arm64 --icon=assets/icon.icns --out=dist --overwrite --app-bundle-id=com.agentmemoryhub.app
# Windows（在 Windows 上执行）
npx @electron/packager . AgentMemoryHub --platform=win32 --arch=x64 --icon=assets/icon.ico --out=dist --overwrite
```

## 目录结构

```
AgentMemoryHub/
├── main.js              Electron 主进程（窗口、IPC、调用核心库）
├── preload.js           contextBridge 安全桥
├── renderer/            界面（向导 + 主面板）
├── lib/
│   ├── agents.js        Agent 目录与官方路径、通配展开
│   ├── scanner.js       扫描各 Agent 记忆（只读、去重、跳过通用版）
│   ├── merger.js        AI 合并（OpenAI 兼容接口）+ 本地拼接降级
│   ├── switcher.js      跨平台切换引擎（软链 / 复制、原位保留）
│   └── config.js        配置与默认存放位置、写主文件
├── assets/              图标（png / icns / ico）
└── test/run-tests.js    单元测试
```
