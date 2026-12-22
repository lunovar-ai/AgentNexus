# AgentNexus v2.0.0

首个公开版本（原名 AgentMemoryHub）：**把散落在各个 AI Agent 里的全局记忆，收进一个文件夹。**

## 下载

| 平台 | 文件 | 说明 |
|---|---|---|
| macOS（Apple Silicon / arm64） | `AgentNexus-v2.0.0-macOS-arm64.zip` | 解压得到 `AgentNexus.app`，拖进「应用程序」 |

**首次打开提示「已损坏」或「无法验证开发者」？** 安装包未签名 / 未公证，属于正常现象，二选一：

- 右键点 `AgentNexus.app` →「打开」→ 再点「打开」；
- 或终端执行：`xattr -dr com.apple.quarantine /Applications/AgentNexus.app`

**SHA-256**（`AgentNexus-v2.0.0-macOS-arm64.zip`）：

```
cf6ddd98c963520fae717357c631abac1a124d6a01ab0dd6279e25f6fc37f7e8
```

## 亮点

- **27 个 Agent 全局记忆**：扫描 → AI 合并去重成一份 `AGENTS.md` → 一键切换（macOS 软链 / Windows 复制），原文件就地保留，随时切回
- **可审计、可回滚**：`bak/AGENTS-YYYY-MM-DD_HHmmss.md` 无限累积；时间线点选两版，左右两屏行级 diff（新增绿 / 删除红 / 修改黄）；回滚生成新版本，不删除历史
- **隐私优先**：9 类敏感信息脱敏（手机号 / 邮箱 / 证件 / 银行卡 / API Key / 姓名 / 学校 / 公司…）+ 脱敏报告；API Key 用 AES-256-GCM 本机加密（不访问系统钥匙串）；删除一律进系统废纸篓可恢复
- **不只是记忆**：Skill 管理 + Skill 市场（skills.sh）、MCP 管理 + MCP 市场（官方 Registry）、17 个 Agent 本地会话记录、定时整理与文件变更自动整理、托盘常驻
- **完全免费、全部功能开放**，MIT 开源；506 项单元测试

完整功能清单见仓库 [docs/FEATURES.md](https://github.com/yejl051105/AgentNexus/blob/main/docs/FEATURES.md)，版本记录见 [CHANGELOG.md](https://github.com/yejl051105/AgentNexus/blob/main/CHANGELOG.md)。

## 已知限制（请先看）

- **Windows**：代码层已适配（复制模式 / 回收站），但 **v2.0.0 未在 Windows 实机验证**，本版本不提供 Windows 安装包；可按 README「打包」自行构建，欢迎反馈结果。
- **macOS 仅 Apple Silicon（arm64）**，Intel 未构建；安装包未签名 / 未公证（处理方式见上）。
- 27 个 Agent 中标注「候选」的路径尚未逐一实机核对（目录不存在时不会显示，不影响其他 Agent）。
- 使用 AI 整理需自备模型服务商 API Key（调用费用由服务商收取）；未配置 Key 或 AI 失败时整理直接报错，不写主文件、不产生新版本。

## 反馈

- Bug 反馈 / 功能建议：[Issues](https://github.com/yejl051105/AgentNexus/issues/new/choose)
- 请勿在 Issue 中粘贴真实 API Key、Token 或敏感记忆原文。
