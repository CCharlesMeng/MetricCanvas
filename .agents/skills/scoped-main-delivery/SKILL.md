---
name: scoped-main-delivery
description: 在 MetricCanvas 开始或恢复开发前同步工作树基线，支持集中增强波次复用、30 秒本地快检、按累计已确认范围交付代码、默认非阻塞自动合入及分支/工作树清理。
---

# 范围交付

## 1. 基线同步与工作树策略

开工或恢复开发前执行：

1. `git fetch origin main` 并记录最新 `origin/main` SHA；用 `git merge-base --is-ancestor <main-sha> HEAD` 确认当前分支已包含最新基线（已有分支未包含时先快进或合并再编码）。
2. **默认复用工作树**：单会话连续增强优先复用当前波次 worktree（`.worktrees/<任务名>`），每项小改动落 1 个独立原子 checkpoint commit；仅在确需多会话并行且改动路径严格无交集时拆分新 worktree（禁止子分支提前改契约/锁等派生文件）。新建 worktree 后执行 `pnpm install --offline --frozen-lockfile || pnpm install --prefer-offline --frozen-lockfile`。
3. 保持无关并行改动与其他 worktree 不受影响，绝不整仓 `git add -A` 或覆盖他人修改。

## 2. 本地 30 秒快检（重型检查交由远端 PR CI）

脚本已自动探测仓库或主工作树 `.venv` Python，无需手动传 `METRICCANVAS_PYTHON`。提交前只跑秒级闭环：

| 改动范围 | 本地必跑命令 |
|---|---|
| **任意改动（必选，`< 15s`）** | `pnpm verify:fast`（`lint` + `hygiene:check` + `architecture:check` + `docs:check` + `public-api:check` + `test:governance:check` + `floor:check`） |
| **可执行源码改动** | 受影响包的定向 `pnpm test <测试路径>`；需要时跑 `pnpm verify complexity` |
| **协议 / `docs/page-metadata` / 公开导出 / 减债** | 一条 `pnpm sync`（自动串联契约与 Skill 物化 + 公开 API 快照刷新 + 复杂度/测试台账单向收紧） |
| **治理规则或 Embed 交付（按需）** | `node tools/authoring-governance/check-governance.mjs` / `pnpm --filter @metriccanvas/embed check:dist` |

全量 `pnpm check`、`pnpm build`、`pnpm verify packages`、Vitest 3 分片与按路径触发的浏览器回归交由远端 PR CI 并行执行，本地不重复长跑。

## 3. 暂存、提交与 PR 推送

1. 按 [提交内容与文件体积](../../../AGENTS.md#提交内容与文件体积必选) 仅显式暂存本批源码、配置、正式文档与最小夹具；验证截图、日志与过程报告留 `.scratch/`。
2. 暂存后**必跑**：
   ```sh
   node tools/scripts/check-repo-hygiene.mjs --staged && node tools/scripts/check-diff-floor.mjs --staged
   ```
3. 若执行过 rebase/squash 整理提交，前后用 `git rev-parse HEAD^{tree}` 核验树哈希一致；自有特性分支重推仅用 `--force-with-lease=refs/heads/<branch>:<captured-sha>`，严禁 force push `main`。
4. 推送特性分支并创建 PR（`gh pr create`），正文保持简洁（影响面、关键命令结果、Door 性质）。

## 4. 合入与清理收口

- **默认非阻塞合入**：推起 PR 后即可挂载自动合入并继续下一项任务，仅 CI 失败时告警修复：
  ```sh
  gh pr merge <PR> --auto --merge --delete-branch
  ```
- **同步等待合入（用户要求盯盘或闭环交付时）**：
  ```sh
  pnpm ci:wait <完整HEAD_SHA>
  gh pr merge <PR> --merge --delete-branch --match-head-commit <完整HEAD_SHA>
  ```
- **清理收口**：PR 合入 `origin/main` 后，按 [分支与工作树清理](../../../docs/agents/git-cleanup.md) 删除本任务 worktree 与本地分支，回到主工作区核对干净后执行 `git fetch origin main --prune && git merge --ff-only origin/main`。
