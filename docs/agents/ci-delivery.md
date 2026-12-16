# CI 与范围交付

## 1. 本地 30 秒快检 vs 远端 CI 分工

日常提交前不再在本地重复跑全量跨包构建与全量浏览器套件，本地只跑秒级闭环，全量重型回归统一交给远端 PR CI：

- **本地提交前必跑（`< 30s`）**：`pnpm verify:fast`（`lint` + `hygiene:check` + `architecture:check` + `docs:check` + `public-api:check` + `test:governance:check` + `governance:check` + `floor:check`）+ 受影响包的定向 `pnpm test <路径>`；修改协议、Authoring/Skill 契约、公开导出或减债时加跑一条 `pnpm sync`（`~15s`，已自动串联 `edd:check` 校验 Bundle 与 EDD 确定性单测）；涉及创作 Skill/评测链路变更时可按需跑 `pnpm edd:eval` 或 `pnpm edd:eval:real`。
- **暂存后必跑**：`node tools/scripts/check-repo-hygiene.mjs --staged && node tools/scripts/check-diff-floor.mjs --staged`。

## 2. 远端 PR CI 与定期全量 CI

PR 和推送 `main` 触发 `.github/workflows/ci.yml`（已启用 PR 级 `concurrency` 自动取消同 PR 旧跑，`main` 推送不取消）：

| 任务 | 职责 |
|---|---|
| `architecture` | `hygiene:check`、`lint`、`design:facts:check`、`docs:check`、`architecture:check`、`floor:check`、`public-api:check`、工具单测与 `test:governance:check` |
| `authoring` | Python 复杂度、全仓单向 `complexity:check`、`validate`、单进程 `pnpm authoring:verify`（一次构建同时完成物化、锁校验与 MC 覆盖率）+ `git diff --exit-code`、治理单测、Skill 类型与 `adr:index:check` |
| `tests` | Vitest 3 分片并行（自动物化供测试消费） |
| `types` | 全仓 `pnpm check` |
| `build` | `pnpm build` + [`select-pr-browser-targets.mjs`](../../tools/scripts/select-pr-browser-targets.mjs) 路径感知裁剪，复用 Runner 预装 `google-chrome` 跳过重复 `apt-get` 安装，按改动路径覆盖 `packages:check`、Embed、UI、搭建画布、Platform 与受影响 Playground spec |

浏览器专项由选择器按变更路径取并集，移动时同时读取旧、新路径。无法读取 PR 差异时选中全部已登记专项。跨页筛选同时验证 Embed 共享状态和页面试验场下钻。缺少必跑脚本即失败，通用冒烟只覆盖普通改动。页面试验场每批最多 6 个文件。build 作业按运行器目录、项目和相对路径核对 Playwright JSON 报告，独立工作台、微前端、工作台 SDK 与渲染引擎 Embed 分开核对。缺报告、零执行、跳过、失败和中断均不通过。

汇总状态 `ci` 要求全部任务成功；`tests/ci-workflow.test.ts` 守住任务归属与全仓 0 孤儿测试套件。每日定时与手动触发的 `.github/workflows/ci-full.yml`（汇总状态 `ci-full`）负责全量分片、跨平台分发归档（Embed / Skill / MC / Relay / Platform）、4 分片全量 Playground 浏览器与 `--source-checks=ci` 仓外兼容性矩阵（详见 [仓外兼容性](../../tools/package-build/README.md#仓外兼容性门禁)）。

## 3. 非阻塞合入与收口

完整操作见 [scoped-main-delivery Skill](../../.agents/skills/scoped-main-delivery/SKILL.md)：

- **默认非阻塞合入**：推起 PR 后挂载 `gh pr merge <PR> --auto --merge --delete-branch` 即可结束等待，继续下一项任务；仅在 CI 失败告警时介入修复。
- **同步盯盘合入（按需）**：需要同步确认合入结果时执行 `pnpm ci:wait <完整SHA>`，绿灯后执行 `gh pr merge <PR> --merge --delete-branch --match-head-commit <完整SHA>`。
- **清理收口**：合入 `origin/main` 后按 [分支与工作树清理](git-cleanup.md) 清理本任务分支与 worktree。
