# 更新日志（Changelog）

本项目遵循语义化版本（SemVer）。每个版本的发布说明见 [GitHub Releases](https://github.com/lunovar-ai/AgentNexus/releases)，完整功能清单见 [docs/FEATURES.md](docs/FEATURES.md)。

## [2.0.0] - 2026-12-22

首个公开版本（原名 AgentMemoryHub）。

### 记忆管理
- 扫描 27 个 AI Agent 的全局记忆（只读、去重、自动隐藏未安装的 Agent）→ API Key 驱动 AI 合并去重 → 生成通用全局记忆 `AGENTS.md`
- 一键切换：全部切为通用版 / 全部切回自带 / 单个 Agent 切换；macOS / Linux 用软链，Windows 用复制模式，原文件保留 `.own` 或原位不动
- 首次使用向导（4 步，步骤条可任意跳转）、复古像素印刷风界面
- 15 家模型服务商预设（OpenAI / Gemini / Anthropic / DeepSeek / xAI / 通义千问 / Mistral / Groq / OpenRouter / Kimi / 智谱 GLM / 豆包 / MiniMax / 硅基流动 / 自定义 OpenAI 兼容），Anthropic 走原生 Messages API

### 版本历史与审计
- 每次写入前把上一版存入 `bak/AGENTS-YYYY-MM-DD_HHmmss.md`，无限累积不删除；元数据集中 `.history-index.json`
- 版本时间线点击选中两个版本，左右两屏行级 diff（新增绿 / 删除红 / 修改黄），可回滚到任意版本（回滚生成新版本）
- 版本删除移入系统废纸篓，可还原

### 隐私与安全
- 敏感信息脱敏引擎：手机号 / 座机 / 邮箱 / 身份证 / 银行卡（Luhn 校验）/ API Key·Token（`sk-`、`ghp_`、`AKIA`、`Bearer`、私钥块、`password=` 等赋值）/ 姓名 / 学校 / 公司；占位符 `<TYPE_n>` 复用
- 整理前脱敏清单 + 整理后脱敏报告（只存类型统计与打码预览，不存原文）
- API Key 用 AES-256-GCM 本机加密（`api-key.key` 权限 0600），不访问系统钥匙串，界面只显示末 4 位
- 支持自定义敏感姓名 / 正则（`config.redact.customNames` / `customRegex`）

### Skill 与 MCP
- Skill 管理：27 Agent + 共享目录 `~/.agents/skills` 扫描去重、预览 + 实时编辑、按位置删除（废纸篓）、一键注册共享目录
- Skill 市场：skills.sh 在线搜索，按安装量 / 下载量降序，一键安装
- MCP 管理：扫描合并 7+ Agent 配置、预览 + 实时编辑、按原生字段启停、新增 / 总库 / 同步分发、删除到废纸篓 + 「废纸篓回收」还原
- MCP 市场：官方 MCP Registry 搜索，按 npm / PyPI 下载量降序，一键安装

### 会话与自动化
- 本地会话记录：17 个 Agent 的会话查看 / 搜索 / 删除（删除时同步 WorkBuddy 最近会话列表，附属文件夹一并清理）
- 定时整理（每天 / 每周，默认 05:00）与文件变更自动整理（每 60 秒轮询 + 60 秒去抖）
- 托盘常驻、退出提醒（有待整理变更或定时 / 自动整理启用时确认）

### 体验
- 全局统一删除样式（行内垃圾桶图标 + 统一确认弹窗），删除一律移入系统废纸篓 / 回收站
- 弹窗可拖动 / 缩放 / 记住位置，滚轮锁定，ESC 关闭
- 单 Agent 自带记忆编辑（不碰通用版，保存后标记待整理）

### 工程
- 506 项单元测试（`npm test`）、公开仓库敏感内容检查（`npm run check:public`）、GitHub Actions CI
- macOS arm64 一键部署脚本（`npm run deploy`）
- 已知限制：Windows 为代码层适配、v2.0.0 未实机验证；macOS 安装包未签名 / 未公证；27 个 Agent 中部分路径为「候选」未逐一实机核对
