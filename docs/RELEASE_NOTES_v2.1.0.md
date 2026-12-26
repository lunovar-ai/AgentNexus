# AgentNexus v2.1.0

文字排版系统升级：按《前端字体排版设计》重排全应用文字——**先用间距和留白把结构立起来，字号、字重、颜色只做第二层，不叠满、不画多余分隔线。** 功能、数据格式与 IPC 均不变。

## 下载

| 平台 | 文件 | 说明 |
|---|---|---|
| macOS（Apple Silicon / arm64） | `AgentNexus-v2.1.0-macOS-arm64.zip` | 解压得到 `AgentNexus.app`，拖进「应用程序」 |

**首次打开提示「已损坏」或「无法验证开发者」？** 安装包未签名 / 未公证，属于正常现象，二选一：

- 右键点 `AgentNexus.app` →「打开」→ 再点「打开」；
- 或终端执行：`xattr -dr com.apple.quarantine /Applications/AgentNexus.app`

**SHA-256**（`AgentNexus-v2.1.0-macOS-arm64.zip`）：

```
c8ca59e550b7d125ebd4c5013a6eb99be29a49b525bebb22f5ec90e0b42a2bfe
```

## 亮点

- **字体**：内置 Inter 可变字体（拉丁子集 woff2，48 KB，SIL OFL 许可）+ PingFang SC 中文回退；正文用可变字重 450，macOS 上版面灰度更轻
- **字号体系**：小字按 1px 一档（11 / 12 / 13 / 14 / 15px），大标题只留 4 档（17 / 20 / 24 / 30px）；全应用不再有 10.5 / 11.5 / 12.5 / 13.5px 这类半像素字号
- **行高与字距**：行高一律写字号倍数（正文 1.6、长文 1.68、大标题 1.15–1.3）；大标题字距 -0.03em、正文 -0.011em、全大写小标签 +0.09em
- **版心与断行**：说明段落与 Markdown 正文限宽 40ic（约 40 个汉字）；标题 `text-wrap: balance`、正文 `text-wrap: pretty`、数字与单位 `&nbsp;` 不拆行
- **等宽数字与代码**：统计数字、时间、版本号、diff、表格统一 `tabular-nums`；行内代码缩小到 0.875em，不再和正文一样大
- **中西文自动间距**：`text-autospace: normal` 渐进增强
- **去分隔线**：卡片操作区、设置分块、侧栏品牌 / 底部、Markdown 标题、版本历史侧栏与 diff 工具栏改用留白分组；字段标签贴紧控件、字段组之间留 20px
- **标题上宽下窄**：Markdown 标题（h1 24px / h2 19px / h3 16px）收紧下方、放宽上方，层级一眼可辨

完整功能清单见仓库 [docs/FEATURES.md](https://github.com/lunovar-ai/AgentNexus/blob/main/docs/FEATURES.md)，版本记录见 [CHANGELOG.md](https://github.com/lunovar-ai/AgentNexus/blob/main/CHANGELOG.md)。

## 已知限制（与 v2.0.0 相同）

- **Windows**：代码层已适配（复制模式 / 回收站），但 **v2.1.0 未在 Windows 实机验证**，本版本不提供 Windows 安装包；可按 README「打包」自行构建，欢迎反馈结果。
- **macOS 仅 Apple Silicon（arm64）**，Intel 未构建；安装包未签名 / 未公证（处理方式见上）。
- 27 个 Agent 中标注「候选」的路径尚未逐一实机核对（目录不存在时不会显示，不影响其他 Agent）。
- 使用 AI 整理需自备模型服务商 API Key（调用费用由服务商收取）；未配置 Key 或 AI 失败时整理直接报错，不写主文件、不产生新版本。

## 反馈

- Bug 反馈 / 功能建议：[Issues](https://github.com/lunovar-ai/AgentNexus/issues/new/choose)
- 请勿在 Issue 中粘贴真实 API Key、Token 或敏感记忆原文。
