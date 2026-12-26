# AgentNexus 项目协作约定（给 AI Agent）

本文件是 AgentNexus（原名 AgentMemoryHub）仓库的项目级记忆：在本仓库改代码前先读这里。

## 必读文档（本地维护，不入公开仓库）

- 规格：`docs/sdd/v2.0-memory-governance.md`（spec / plan / tasks / 变更记录）
- 实现记录：`docs/sdd/implement-v2.0.md`（每个 Task 改动文件、命令结果、AC 勾选、偏差）

## 固定流程（SDD）

1. 任何行为变更：**先改 SDD 文档**（FR / EX / AC / Task / 变更记录），再改代码。
2. 先写对应 AC 测试（测试名带 `AC-x`），确认先失败，再实现到通过。
3. 实现完成后：更新 `implement-v2.0.md` → `npm test` 全过 → `npm run check:public` → `git commit`（引用 SDD 编号）→ `git push`。

## 命令

- 测试：`npm test`（v1 `test/run-tests.js` + v2 `test/run-tests-v2.js` + 排版基线 `test/run-tests-typography.js`，共 575 项）
- 构建：`npm run build`（macOS arm64，输出 `dist/AgentNexus-darwin-arm64/AgentNexus.app`）
- 一键部署：`npm run deploy`（退出旧版 → 构建 → 替换 `/Applications/AgentNexus.app` → 重新启动）
- 公开仓库检查：`npm run check:public`
- 开发启动：`npm start`（直接用源码运行，不打包，适合快速预览改动）
- CI：`.github/workflows/ci.yml`（push / PR 在 Ubuntu + Node 22 上运行 `npm test` + `npm run check:public`，测试为纯 Node，无需 `npm install`；删除相关断言按 macOS 语义 `~/.Trash` 编写，`run-tests-v2.js` 在测试进程内把 `process.platform` 固定为 darwin、`process.env.TZ` 固定为 Asia/Shanghai）
- 发布：`v2.0.0` 起使用 GitHub Releases，发布说明见 `docs/RELEASE_NOTES_v2.0.0.md` / `docs/RELEASE_NOTES_v2.1.0.md`

## 每次更新软件代码后必须一键部署（硬性）

代码改完并通过测试后，**必须**执行：

```bash
npm run deploy
```

脚本 `scripts/deploy-local.js` 会自动完成：退出正在运行的旧版 → `npm run build` → 把 `dist/AgentNexus-darwin-arm64/AgentNexus.app` 替换到 `/Applications/AgentNexus.app` → 重新启动，确保用户实际运行的是最新构建，不再需要手动删除旧程序 / 复制 / 重启。

可选参数：`--no-open`（不自动启动）、`--skip-build`（跳过打包直接用已有产物）、`--dry-run`（只打印步骤）、`--app=<路径>`（自定义安装位置）。

## 硬性约束

- 整理链路**只允许 API Key 驱动的 AI 整理**（FR-33）：禁止引入本地拼接，禁止 AI 失败后静默回退写盘；AI 失败 / 未配置 Key 时不写主文件、不产生新版本。
- 写入主文件前必须先成功生成 `.history/` 版本快照；不破坏既有 `lib/` 导出签名与 IPC 通道名（详见 SDD 项目宪法）。
- 公开仓库边界：`docs/sdd/`、`memory/`、`sources.json`、`config.json`、密钥、`dist/`、`node_modules/` 不入库。
