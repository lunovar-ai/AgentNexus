# AgentNexus · 全局记忆与工具管家（原 AgentMemoryHub）

跨平台（macOS / Windows）桌面应用：**扫描各 AI Agent 的全局记忆 → 用你的 API Key 让模型合并精简成一份「全局记忆（通用版）」→ 一键在所有 Agent 之间切换使用**。原各自全局记忆始终保留，可随时切回。

v2.0 起补齐「可审计、可回滚、可自动、可脱敏」：本地版本历史与左右两屏 diff、敏感信息脱敏、API Key 本机加密存储、定时整理与文件变更自动整理、应用内直接预览编辑通用记忆、单 Agent 自带记忆编辑、托盘常驻与退出提醒。**本项目完全免费、全部功能开放，基于 MIT 协议开源。**

## 功能

- **首次使用向导**：4 步完成 —— ① 配置 API Key（OpenAI / Google Gemini / Anthropic Claude / DeepSeek / xAI Grok / 通义千问 / Mistral / Groq / OpenRouter / Kimi / 智谱 GLM / 豆包 / MiniMax / 硅基流动 / 任意 OpenAI 兼容接口；服务商按钮按流行度排序，最流行的在最上面最左边；模型为**下拉框**，只列官方当前支持并标注推荐的模型）② 选择存放位置（默认用户主目录下的 `~/AgentNexus` 文件夹）③ 扫描并整理（展示检测到的 Agent 与记忆文件清单；**点击任意文件可弹窗查看内容**，也可用系统默认应用打开；只生成预览，**点「下一步」才写入 AGENTS.md**）④ 询问是否切换为全局通用记忆
- **步骤条可点击任意跳转**：4 个步骤随时可点；但第 4 步「切换启用」必须前 3 步全部完成，否则会弹出提示说明还缺哪一步
- **界面**：复古像素印刷风（奶油纸底 + 墨紫描边 + 硬投影 + 点阵背景），与像素复古图标统一；全应用悬浮反馈统一为上浮 1px + 硬投影加深；主界面采用左侧导航栏（记忆管理 / Skill 管理 / MCP 管理）；各 Agent 使用官方图标（`assets/agents/`，离线本地资源）：记忆管理卡片、Skill 安装 Agent 行（仅图标，共享目录保留文字，两者之间用细竖线分隔）、Skill 详情来源表与 MCP 图标墙统一使用（共享目录不渲染图标）
- **自动扫描**：覆盖 27 个全球主流 Agent 的全局记忆路径（见下表），**默认只展示已检测到安装（或已有记忆）的 Agent，用户安装对应 Agent 后自动出现**；跳过空文件与通用记忆本身，自动去重。Codex 的 CLI 与桌面版官方已合并为一个应用、共用 `~/.codex`，这里只保留一个 **Codex** 条目，并在卡片名称旁标注本机安装形态（`CLI + 桌面版` / `仅 CLI` / `仅桌面版`）；Claude Code、GitHub Copilot 同样标注安装形态（各自 CLI 与桌面版共用 `~/.claude` / `~/.copilot`）。已跟随 2026 官方改名：Grok Build 桌面版（原 Cursor）、Grok Build TUI（原 Grok CLI）、Devin Desktop（原 Windsurf）、WorkBuddy Code（原 CodeBuddy）、Antigravity（原 Gemini CLI）、TRAE、Qoder IDE，条目 id 全部不变
- **AI 整理**：调用大模型合并、去重、精简为一份通用全局记忆 `AGENTS.md`；**只支持 API Key 整理**，AI 失败或未配置 Key 时返回错误、不写主文件、不产生新版本（不提供本地拼接与静默回退）
- **一键切换**：全部切为通用版 / 全部切回自带 / 单独切换某个 Agent；实时显示每个 Agent 的状态
- **存储位置可自定义**：默认位置可一键更改，更改后自动把各 Agent 入口重新指向新位置
- **原文件不丢**：切换时原文件就地保留（`.own`）或根本不动（Codex 用官方 `AGENTS.override.md`、Grok 用 `~/.grok/rules/` 附加规则）

### v2.0 新增

- **版本历史（本地）**：每次整理 / 回滚 / 手动保存前，都会把上一版 `AGENTS.md` 原样存进 `<memoryDir>/bak/AGENTS-<修改时间>.md`（如 `AGENTS-2026-12-18_203747.md`，文件名即保存时间），不上传云端；根目录只保留当前 `AGENTS.md` 一个主文件。历次版本一直累积、不自动删除，可随时在版本历史中对比或回滚到任意版本；版本时间线每张卡片标题行右侧有紧凑垃圾桶图标按钮（与 Skill / MCP / 会话列表样式统一），点击弹统一确认弹窗「移入废纸篓？」，确认后先移入系统废纸篓、可恢复或打开废纸篓；版本元数据（触发方式 / 模型 / 脱敏统计 / 置顶 / 备注）存于隐藏文件 `.history-index.json`，丢失时按 `bak/` 文件名自动重建。
- **左右两屏 diff**：任选两个版本对比，行级高亮（新增绿 / 删除红 / 修改黄），两屏行号对齐；**版本时间线支持鼠标点击选中**——点「版本记录」展开时间线后，点击版本卡片选中 / 取消选中，最多同时选中两个版本（选满后再点新卡片会替换最早选中的那个），选中两条后右侧自动按旧→新显示这两个版本的 diff 对比（卡片显示「旧版」/「新版」徽标）；也可用「设为旧版 / 设为新版」按钮或顶部下拉框切换。可随时「回滚到此版本」（回滚会生成新版本，不删除任何历史）。
- **敏感信息脱敏**：发往模型前与写入通用版前都会脱敏 —— 手机号（含 +86 与国际号码）、座机、邮箱、身份证（18 位校验位 / 15 位）、银行卡（Luhn 校验）、API Key / Token（`sk-`、`ghp_`、`AKIA`、`Bearer`、私钥块、`password=` 等赋值）、姓名、学校、公司；占位符 `<TYPE_n>`（同一原文复用同一占位符）。**本机路径不脱敏**（供 Agent 执行任务使用）。整理前展示「将脱敏 N 处」清单（类型 / 行号 / 打码预览），完成后展示脱敏报告；`meta.json` 只存类型统计与打码预览，不存原文。支持在设置里自定义敏感姓名 / 正则（`config.redact.customNames` / `customRegex`），命中即自动替换。
- **API Key 本机加密存储**：API Key 用 AES-256-GCM 加密为 `apiKeyEnc`（`enc:v2:`），加密密钥保存在应用数据目录的 `api-key.key`（权限 0600，仅当前用户可读），不再明文写入 `config.json`；**完全不再访问 macOS 钥匙串 / `safeStorage`**，重建或更新 App 后仍可直接解密，不会再弹出钥匙串授权或「找不到钥匙串」提示。旧版明文 `apiKey` 自动迁移；旧版钥匙串密文 `enc:v1:` 不再读取，升级后在设置里重新输入一次 API Key 即可（之后一直使用本机加密）。界面只显示末 4 位打码。
- **通用全局记忆：应用内预览 + 实时编辑 + 保存即生效**：记忆管理主卡片只保留「打开记忆文件」一个入口，点击后在软件内弹窗预览 Markdown 排版并可直接切到「编辑」修改 `AGENTS.md` 原文，无需离开软件；保存前自动脱敏并在有敏感内容时二次确认，保存后立即生效并把上一版存进 `bak/`（可在版本历史中对比或回滚）；主文件尚未生成时也可直接切到编辑页创建。
- **定时整理**：默认每天早上 05:00，打开设置即可直接勾选启用，也可修改时间并选择每天 / 每周（分段按钮）；应用关闭窗口后最小化到托盘继续后台运行。
- **自动整理（完全免费）**：每 60 秒比对各 Agent 记忆文件指纹（路径 + 大小 + mtime + 内容 SHA-1），有变化且去抖 60 秒后自动整理一次；无需任何激活，所有用户默认可用。
- **Skill 管理**：扫描全球主流 Agent（27 个 Agent + 共享目录 `~/.agents/skills`）的用户级 Skill 目录，按 `name` 去重：同名 Skill 合并为一条并自动取最新版本（按 `SKILL.md` 修改时间），在名称下方一行展示安装的 Agent；支持搜索、Agent 筛选、Markdown 详情（标注最新版本来源与全部安装来源）。
  - **预览 + 实时编辑 + 保存即生效**：Skill 详情弹窗提供「预览 / 编辑」分段切换，可直接修改 `SKILL.md` 原文（含 YAML frontmatter），保存即写入真实文件立即生效；默认写最新版本，可勾选「同时写入全部安装位置」同步所有副本（软链指向同一真实文件只写一次，不破坏软链）。**该交互约定同样适用于 MCP 管理与通用全局记忆编辑**（与记忆管理、Skill 管理保持一致）。
  - **按位置删除（移入废纸篓）+ 列表图标删除**：详情弹窗「移入废纸篓…」可自由勾选要移入的位置 —— 仅共享目录、仅某些 Agent、或全选所有位置；列表卡片右侧的**垃圾桶图标按钮**（全局统一 `.icon-del` 样式）点击后弹统一确认弹窗「移入废纸篓？」，确认后删除该 Skill 的全部安装位置。删除一律移入系统废纸篓（Windows 为回收站，可还原），并在界面提示每个位置被移到了哪里；软链位置只移走软链本身，不影响它指向的目录。
  - **Skill 市场（在线）**：新增「已安装 Skill / Skill 市场」分段页，联网搜索 [skills.sh](https://skills.sh) 开放目录中的全世界的 Skill，**搜索结果默认按安装量 / 下载量从高到低降序排列**；预览 `SKILL.md` 后一键下载安装到全局共享目录（`~/.agents/skills`）或任意指定 Agent；相同内容自动跳过，内容不同先备份到 `.backups/` 再更新；网络异常时给出明确提示且不写任何文件。
  - **一键注册所有 Skill 到全局共享文件夹**：把所有 Skill 的最新版本汇总到 `AGENTS.md` 同级的 `Skills/` 文件夹，并注册到全部 Agent 都能识别的共享 Skill 文件夹 `~/.agents/skills/`（macOS 软链 / Windows 复制）；已存在不同内容时先备份到 `.backups/`（`Skills/.backups/`、`~/.agents/skills/.backups/`）再更新，不删除、不改写各 Agent 原目录。
- **MCP 管理**：扫描各 Agent 的用户级 MCP 配置（已核对 7 个：Claude Code `~/.claude.json`、Codex `~/.codex/config.toml`、OpenCode `~/.config/opencode/opencode.json`、GitHub Copilot `~/.copilot/mcp-config.json`、WorkBuddy Code / WorkBuddy 国际版 / 国内版 `mcp.json`；另有 Antigravity（`~/.gemini/config/mcp_config.json`，支持 `serverUrl`）/ Qwen / iFlow / Grok Build 桌面版 / Devin Desktop / Kiro / Factory Droid / Junie / Zed / Amp / Zcode / TRAE / Qoder IDE / Grok Build TUI 候选路径，文件存在才扫描），同名服务器合并为一条并展示安装的 Agent 图标行。页面底部「支持的 Agent」图标墙（9 列 3 行）与写入目标网格按流行度排序，最流行的排在最上面最左边（Claude Code、Codex、GitHub Copilot、Antigravity、Grok Build 桌面版…）。
  - **MCP 市场（在线）**：「已安装 MCP / MCP 市场」分段页，搜索**官方 MCP Registry**（`registry.modelcontextprotocol.io`），按 npm / PyPI 月下载量**降序**展示；点开可查看启动命令、包来源、环境变量（必填 / 密钥 / 默认值）与将写入的配置预览，一键安装到所选 Agent（写 MCP 总库 + 各 Agent 原生格式，相同跳过、不同先备份再更新）。MCP 详情头部只显示「传输方式 · 命令名 · 环境变量 N 项 / 请求头 N 项」，完整命令与变量名悬停可见。
  - **预览 + 实时编辑 + 保存即生效**：详情弹窗支持「预览 / 编辑」分段，预览以等宽代码块展示该 Agent 配置里的原始片段（JSON / TOML），env / headers 值默认打码、可点「显示密钥」；编辑页直接改原文并写回真实配置文件（JSON / TOML 先校验，只替换目标条目、保留其它内容与注释；写前备份到 `<memoryDir>/MCP/.backups/<agentId>/`，失败回滚），可勾选「同时写入全部安装位置」按各 Agent 原生格式同步。
  - **启停（按 Agent 原生字段）**：Codex / OpenCode 写 `enabled: false`，WorkBuddy Code / WorkBuddy / Kiro 写 `disabled: true`；Claude Code、Grok Build 桌面版 等配置格式没有原生启停字段的 Agent 显示「不可启停」并提示，需停用可删除到废纸篓或使用 Agent 自带命令。
  - **新增 + MCP 总库 + 同步分发**：表单填写名称、传输方式（stdio / http / sse）、命令 / 参数 / 环境变量或 URL / 请求头，保存到 MCP 总库 `<memoryDir>/MCP/servers.json` 并按各 Agent 原生格式写入所选 Agent（相同跳过、不同先备份再更新）；「同步到…」可把已有定义分发到新的 Agent。
  - **按位置删除（直接进废纸篓）+ 列表图标删除 + 从废纸篓还原**：详情弹窗内「移入废纸篓…」打开位置勾选弹窗，可只选某些 Agent 或全部位置；列表卡片右侧的**垃圾桶图标按钮**点击后弹统一确认弹窗「移入废纸篓？」，确认后删除该服务器的全部安装来源。被删条目写成回收文件 `mcp-<name>@<agentId>.json`（只含这一条 + 所在文件 / 格式 / 删除时间，不含整个配置文件）移入系统废纸篓（Windows 为回收站），再从配置文件移除条目；结果框提示去向并可「打开废纸篓」；工具栏「废纸篓回收」列出回收文件，可一键「还原」插回原配置文件（已有同名条目默认拒绝，勾选「覆盖已有同名条目」才先备份再替换）。
  - **内置 MCP**：如 Codex 的 `node_repl` 照常展示并标「内置」徽标，同步时默认不勾选（允许手动勾选）；列表与日志不返回密钥值，不执行任何 MCP 命令、不联网。
  - **废纸篓状态同步**：切回软件窗口时自动重新扫描 MCP / Skill 列表与「废纸篓回收（N）」计数；如果你已经在 Finder 里清空废纸篓，旧的「已移入废纸篓（可还原）」提示会自动更新为「已彻底删除（不可再还原）」，不会停留在过期状态；会话记录的「已移入废纸篓」提示框在废纸篓清空后直接移除。
- **本地会话记录**：点击任意 Agent 卡片可弹出该 Agent 在本机保存的会话记录列表（标题 / 项目目录 / 更新时间 / 消息数），支持搜索并点开查看完整用户 / 助手消息（Markdown 排版）。已适配 Claude Code、Codex（CLI 与桌面版共用，含 `.jsonl.zst`）、Grok Build TUI、OpenCode、WorkBuddy 国际版、WorkBuddy 国内版、WorkBuddy Code、Antigravity（原 Gemini CLI 历史会话）、Qwen Code、iFlow CLI、Cline、Roo Code、Kilo Code、Continue、Amp、Factory Droid、GitHub Copilot 共 17 个 Agent；其余把会话保存在云端或专有数据库中的 Agent 会明确说明暂不支持。**删除会话记录**：在会话列表上双指向左轻扫（或按住向左拖动）露出「删除」按钮，点击一次变为「确认删除」、再点一次才移入系统废纸篓（Windows 为回收站，可随时还原）；会话详情页保留「删除此会话」按钮并同样两次点击确认；删除时会把该会话的 `.jsonl` 连同同目录下属于它的会话文件夹（如 Claude 的 `subagents/`、`workflows/`，WorkBuddy 的 `tool-results/`）与附属文件（`.acp-session.json`、`.file-rollback.ndjson` 等）一并移入废纸篓，OpenCode 同时清理 `message/`、`part/`、`session_diff/`、`todo/` 中该会话的数据，原位置不留残留；**WorkBuddy 国际版 / 国内版会话删除时还会同步从 WorkBuddy「最近会话」列表彻底移除**（把 `workbuddy.db` 中该会话标记为已删除，并从侧栏启动快照 `sidebar-list-snapshot.json` 移除条目，与 WorkBuddy 自带删除一致；点「恢复」会连同文件一起还原），不会出现「最近列表还在、点开暂无对话记录」的残留；删除后弹窗顶部用**序号单行列表**提示每个文件去了哪里（过长文件名自动缩短为 `前10位…扩展名`，目标位置显示为 `~/.Trash` 等，完整路径悬停可见）并提供「打开废纸篓」按钮，废纸篓清空后提示框自动移除。
- **弹窗体验（全界面）**：任意弹窗打开后滚轮只在当前弹窗内容内滚动，弹窗滚到底后继续滚轮不会带动外部页面（滚动锁定 + `overscroll-behavior: contain` + wheel 兜底）；按住标题 / 头部区域可**随意拖动**弹窗位置，拖拽边缘或四角可自由放大缩小，位置与尺寸都会被记住（`localStorage`），双击标题或任意把手恢复默认；按 **ESC** 关闭最上层弹窗（进度弹窗除外）；Skill / MCP 删除结果提示框右上角有 `×` 可随时关闭。
- **单 Agent 自带记忆编辑**：每个 Agent 卡片提供「编辑自带记忆」——只改该 Agent 自己的文件（通用模式下即 `.own` 备份），**绝不修改通用版 `AGENTS.md`**，不改软链与切换状态；保存前展示脱敏报告，保存后该 Agent 标记「待整理」，顶部横幅提醒「有 N 个 Agent 记忆已更新，尚未整理进通用版」，下次整理后清除。
- **退出提醒**：退出时若存在待整理变更或定时 / 自动整理启用，弹出确认框（取消 / 立即整理并退出 / 直接退出），并提醒退出后定时整理 / 自动整理将停止。
- **安全与开源**：每次提交前运行 `npm run check:public`，确保 SDD 文档、用户记忆、`sources.json`、`config.json`、明文 Key 与本机路径不进入公开仓库。

## 完全免费与开源

**AgentNexus 完全免费，全部功能开放，没有任何付费墙或 Pro 分层。** 项目基于 [MIT License](LICENSE) 开源，所有功能对所有用户默认可用：

- 多 Agent 全局记忆扫描 / 整理 / 一键切换、应用内预览与直接编辑 `AGENTS.md`
- 版本历史、左右两屏 diff、回滚
- 敏感信息脱敏与脱敏报告
- 单 Agent 自带记忆编辑 + 待整理提醒
- 各 Agent 本地会话记录查看 / 行内垃圾桶图标删除到废纸篓（统一确认弹窗）
- Skill 扫描 / 预览 + 实时编辑 / 按位置删除 / 列表图标删除 / Skill 市场
- MCP 管理（扫描 / 预览编辑 / 启停 / 新增 / 同步 / 图标删除到废纸篓 / 还原 / 废纸篓状态同步 / MCP 市场）
- 弹窗滚动锁定 + 自由拖动 + 自由调整大小
- 定时整理（每天 / 每周，默认 05:00）
- 文件变更自动整理（每 60 秒轮询 + 60 秒去抖）

> 使用整理功能只需自备所选用模型服务商的 API Key（调用费用由模型服务商收取，与本项目无关）。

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

> 服务商按钮按全球流行度排列（`lib/merger.js` 的 `PROVIDER_ORDER`，最流行的在最上面最左边，自定义固定最后）；应用默认服务商仍为 DeepSeek。Anthropic Claude 使用原生 Messages API（`x-api-key` + `anthropic-version`），其余服务商走 OpenAI 兼容 `chat/completions`。
> 已停用的旧模型名（如 `deepseek-chat` / `deepseek-reasoner` / `gpt-4o-mini` / `qwen-turbo` / `qwen3.5-plus` / `moonshot-v1-*` / `kimi-k2*` / `glm-4*` / `doubao-1-5-*` / `abab*` / `gemini-2.5-pro` / `gemini-2.5-flash` / `claude-3*` / `claude-sonnet-4*` / `grok-3*` / `mistral-large-2|3*` 等）在读取旧配置时会自动迁移到当前可用模型（见 `lib/merger.js` 的 `migrateModel`）。模型列表集中在 `lib/merger.js` 的 `PROVIDERS`，官方更新后改这里即可。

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
> 各 Agent 的路径以官方文档为准，集中在 `lib/agents.js`（共 27 个）；标注「候选」的为按公开约定整理、本机尚未安装验证的路径，目录不存在时不会显示。未安装的 Agent 默认隐藏，安装后（检测目录存在）自动展示。

## 跨平台切换策略

- **macOS / Linux**：符号链接（symlink）指向通用版 `AGENTS.md`；原文件就地改名为 `<原文件>.own`（或 Codex/Grok 用官方入口，原文件不动）
- **Windows**：不依赖管理员权限的**复制模式**——把通用版内容写入目标文件，原文件同样保留为 `.own` 或原位不动；切回时还原

## 开发与运行

```bash
npm install          # 安装 Electron（国内可设 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/）
npm start            # 开发预览（直接用源码运行，改动即时可见，无需打包）
npm test             # 全部单元测试（v1 核心库 + v2 历史/脱敏/密钥/调度/退出/diff/记忆编辑/统一删除样式）
npm run deploy       # 一键部署到本机安装版：退出旧版 → 构建 → 替换 /Applications/AgentNexus.app → 重新启动
npm run check:public # 公开仓库检查（SDD / 记忆 / 配置 / 明文 Key / 本机路径不得入库）
```

## 开源协议

- 本项目使用 [MIT License](LICENSE) 开源。
- 公开仓库**不包含** SDD 规格文档（`docs/sdd/`）、用户记忆（`memory/`）、`sources.json`、`config.json` 与任何密钥；这些路径已写入 `.gitignore` 并由 `npm run check:public` 在提交前校验。

## 打包

```bash
# macOS（在 Mac 上执行，等价于 npm run build）
npm run build
# 或手动执行
npx @electron/packager . AgentNexus --platform=darwin --arch=arm64 --icon=assets/icon.icns --out=dist --overwrite --app-bundle-id=com.agentnexus.app --ignore='^/(test|docs|scripts|dist|\.git)'
# Windows（在 Windows 上执行）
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
├── main.js              Electron 主进程（窗口、托盘、IPC、退出流程）
├── preload.js           contextBridge 安全桥
├── renderer/            界面（向导 + 主面板 + 版本历史/diff/脱敏报告/原生编辑弹窗）
│   └── js/ui/confirm-trash.js  全局统一的「移入废纸篓」确认弹窗（FR-84）
├── lib/
│   ├── agents.js        Agent 目录与官方路径、通配展开
│   ├── scanner.js       扫描各 Agent 记忆（只读、去重、跳过通用版）
│   ├── codex-memories.js  Codex 自动记忆数据库只读导出（`stage1_outputs` → 「自动记忆（DB）」）
│   ├── merger.js        AI 合并（OpenAI 兼容接口）+ 国产模型预设（localMerge 仅保留导出兼容，不参与整理）
│   ├── redactor.js      脱敏规则引擎（占位符复用、打码预览）
│   ├── secrets.js       API Key 加解密封装（本机密钥文件 AES-256-GCM，兼容迁移旧 safeStorage 密文）
│   ├── history.js       本地版本历史（bak/AGENTS-<修改时间>.md 版本、列表、回滚、对比，一直累积不自动清理）
│   ├── layout.js        记忆目录布局与自动迁移（AgentMemoryHub → AgentNexus 改名、旧版本 / 旧备份导入 bak/ 带时间文件名，FR-79 ~ FR-81）
│   ├── diff.js          行级 diff（两屏对齐）
│   ├── native.js        单 Agent 自带记忆读写（不碰通用版）
│   ├── consolidate.js   整理编排（脱敏 → AI/本地 → 写版本 → 清待整理标记 + 互斥锁）
│   ├── master-edit.js   应用内编辑通用全局记忆（脱敏 → 写版本记录 → 原子写主文件）
│   ├── scheduler.js     定时 / 变更调度与设置校验
│   ├── exit-guard.js    退出提醒文案与动作映射
│   ├── switcher.js      跨平台切换引擎（软链 / 复制、原位保留）
│   ├── sessions.js      本地会话记录读取 + 删除会话（移入废纸篓）
│   ├── skills.js        Skill 扫描去重 / 详情 / 一键注册 / 按位置删除 / 实时编辑
│   ├── skill-market.js  Skill 市场（skills.sh 在线搜索 + 下载安装到 Agent / 共享目录，按安装量降序）
│   ├── mcp-market.js    MCP 市场（官方 MCP Registry 搜索 + npm/PyPI 下载量降序 + 一键安装到所选 Agent）
│   ├── mcp.js           MCP 管理（扫描合并 / 实时编辑 / 启停 / 总库与同步 / 删除到废纸篓 / 还原）
│   ├── mcp-toml.js      TOML 片段级读写（Codex config.toml 的 [mcp_servers.*] 块，保留注释与其它段落）
│   ├── trash.js         安全移入系统废纸篓 / 回收站（macOS / Linux / Windows）
│   └── config.js        配置与默认存放位置、写主文件
├── scripts/
│   ├── check-public.js  公开仓库敏感内容检查
│   └── deploy-local.js  一键部署（退出旧版 → 构建 → 替换安装版 → 重启）
├── assets/              图标（png / icns / ico）
└── test/                单元测试（run-tests.js + run-tests-v2.js）
```
