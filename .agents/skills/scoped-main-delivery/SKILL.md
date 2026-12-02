---
name: scoped-main-delivery
description: 在 MetricCanvas 开始或恢复开发前同步工作树基线，支持高频集中增强的波次复用与分层验证，按累计已确认范围交付代码、核对远端与 CI，并清理已合并分支和工作树。
---

# 范围交付

## 开始与恢复开发

每轮新开发或恢复开发（包括复用旧 worktree），在修改文件前完成：

1. 执行 `git fetch origin main`，记录本轮取得的 `origin/main` 完整 SHA，以及当前 HEAD、分支和完整暂存/未暂存/未跟踪状态。远端拉取失败时如实报告，只继续不依赖最新基线的只读核对。
2. 明确本批路径及其累计已确认需求。只沿这些路径核对前序未交付修改，优先继续同一页面或文件已有的任务分支，保持一个活跃编辑位置；新 worktree 建在已忽略的 `.worktrees/<任务名>` 下并从本轮记录的 main SHA 创建，进入后执行 `pnpm install --offline --frozen-lockfile`（离线缺失时回退 `--prefer-offline`）装配依赖。
3. 已有 worktree 的 HEAD 尚未包含该 SHA 时，先同步再编码：干净且无独有提交时快进；有独有提交时保留这些提交并合并最新 main；有未提交改动时，先按授权范围保存任务分支检查点或可恢复快照、整理本批范围，再完成同步并复核改动仍在。保持原工作区和并行修改，不以同步为由整体覆盖或整仓自动暂存；语义冲突按仓库冲突处理规则解决。
4. 用 `git merge-base --is-ancestor <本轮取得的main完整SHA> HEAD` 确认当前开发基线包含该提交，检查退出码为 0 后才开始修改文件。只有 fetch 成功不代表工作树已同步，也不能用落后的本地 main 代替远端基线。

独立改动在合适的干净 worktree 中实施，优先复用本任务已有、适合该基线的 worktree。混合工作区的依赖改动若是必要前提，明确纳入范围或先解决基线，不能靠拷贝整个目录带入。阶段结束仍未交付的修改，按任务授权保存在任务分支检查点或可恢复快照中，并标明待交付状态。

普通的“提交并 push”检查本批路径、相关文件的累计修改、当前提交与目标远端；输出范围摘要。用户要求合并其他分支、全仓盘点或范围不明时，才扩展到其他路径的 worktree 和分支历史。

## 集中增强波次模式（Batch / Sprint Mode）

短时间内围绕同一领域/引擎持续涌现多个增量需求（例如按小时陆续追加要求）时，采用波次模式替代“一需求一 worktree 一 PR”，消除热点聚合文件冲突与重复全量回归：

### 1. 开工前碰撞面识别（每条新需求必做）

每接到一条新需求，在决定复用现有波次 worktree 还是新建 worktree 之前，先完成 3 步快速核对：

1. **声明本需求预期改动范围**：对照 [代码架构改动落点决策树](../../../ARCHITECTURE.md#3-维护者改动落点决策树) 列出预计触碰的包/子域目录，并标记是否会触碰两类**共享热点**：
   - **A 类（核心编排与协议热点）**：`packages/page/src/`（尤其 Schema、`version.ts`、`version-bounds.ts`、`normalize/compatibility.ts`）、`packages/engine/runtime-ui/src/RuntimeView.svelte`、`packages/engine/runtime-ui/src/ComponentRenderer.svelte`、`packages/engine/runtime-ui/src/widget-host-state.ts`、`packages/engine/runtime/src/` 与 `packages/data-execution/src/` 的公共编排/导出入口。
   - **B 类（派生镜像与聚合账本）**：`contracts/metriccanvas/page/schema.json`、`contracts/metriccanvas/page/schema.authoring.json`、`contracts/authoring-mirrors.lock.json`、`tools/scripts/complexity-debt.json`、`PAGE-METADATA.md`、`pages/README.md`。
2. **机械扫描活跃波次已改集合**：对 `.worktrees/` 下正在进行的波次 worktree 执行一次只读扫描（不凭记忆猜测）：
   ```sh
   git -C <波次worktree> diff --name-only origin/main...HEAD && git -C <波次worktree> status --short
   ```
3. **按 4 条规则自上而下判定落位（命中首条即定；拿不准时宁合勿拆）**：
   - **规则 1（紧急独立发布）**：属于线上热修或须立即单独合入 `main` → 从最新 `origin/main` 单独开临时 worktree 独立交付，不进波次。
   - **规则 2（路径重叠或同碰 A 类热点）**：本需求预期路径与活跃波次已改文件有交集，或双方都会修改同一 **A 类共享热点** → **直接并入该波次 worktree** 顺序推进。
   - **规则 3（前置依赖）**：虽无直接文件重叠，但依赖该波次尚未合入 `main` 的新能力/接口/样例 → **直接并入该波次 worktree**。
   - **规则 4（严格正交且需并行）**：路径无交集、不共用 A 类热点、无前置依赖，且确实需要多会话并行提速 → 才另开子 worktree（同波次上限 2–3 个）；若是单会话串行开发，直接复用当前波次 worktree，避免重复装配环境。

### 2. Worktree 按碰撞面切分（不按需求条数切分）

| 场景 | Worktree 与分支策略 | 约束 |
| :--- | :--- | :--- |
| **命中规则 2 / 3，或单会话连续增强（默认）** | 仅建 **1 个波次 worktree**（`.worktrees/<波次名>`，如 `.worktrees/engine-sprint-<周期>`）与特性分支，后续增量需求在同一 worktree 顺序叠加 | 每个小需求落 **1 个独立原子 checkpoint commit**（便于单独 `git revert`）；复用常驻依赖、物化镜像与页面试验场服务 |
| **命中规则 4（正交模块多会话并行）** | 按无重叠目录最多拆 2–3 个子 worktree，分别开发后先汇入同一波次集成分支 | 子分支只改各自源码与定向单测，**禁止在子分支提前改 B 类派生/聚合文件**，统一在集成分支做 L2 生成与校验 |
| **命中规则 1（紧急修复 / 独立发布支线）** | 单独从最新 `origin/main` 开临时 worktree 独立合入 `main` | 不阻塞波次分支，也不把波次内未收口改动带入热修 |

### 3. 验证分层（L1 开发态快检 vs L2 波次收口全检）

- **L1｜单需求开发态（每条需求完成时，秒级）**
  - 只跑受影响包的定向单测（如 `pnpm test:engine`、`pnpm test:page`、`pnpm test:data-execution` 或 `pnpm test <受影响测试路径>`）与秒级治理门禁 `pnpm verify:fast`。
  - **Demo-First 零垃圾验收**：涉及 UI / 交互或新协议能力时，优先直接向既有 L2 领域聚合页（`pages/capabilities/<域>/`）追加带独立 ID 前缀的验收分区，或在 `.scratch/` 中放置 L0 临时沙盒页；**严禁为每个小需求新增独立常驻 Demo JSON 遗留至交付**。若确在开发态临时落盘，须在 L2 收口时将其吸收至既有 L2 聚合页与 L1 黄金示例并删除临时文件。
  - **并行合入后必跑跨包冒烟**：若本波次按规则 4 拆分了多个正交子 worktree 并行开发，子分支 cherry-pick 汇入波次集成分支后，**立即**执行一次跨任务单测、受影响包 `svelte-check` 与 `pnpm verify:fast`，第一时间拦截版本归一（如 `schemaVersion` 推进导致既有测试断言失配）与目录级契约冲突。
  - **暂不执行**全量 `pnpm check`、`pnpm build`、`pnpm packages:check`、`pnpm --filter @metriccanvas/embed check:dist`、全量契约物化校验与远端 PR CI；通过 L1 后在波次分支落本地原子 checkpoint commit，并在答复中明确标明为“波次本地 checkpoint（待统一收口）”，不自动 push 或创建 PR。
  - 若某条需求必须调整页面协议 Schema，仍须先按 `AGENTS.md` Stage 0 确认最小协议方案再编码，并尽量将同一波次的 Schema 变更合并评审，减少重复物化与版本变动。
- **L2｜波次收口交付态（按半天 / 一天 / 里程碑统一执行一次）**
  1. 执行 `git fetch origin main` 并同步基线（若期间 `origin/main` 无前进，则零合并成本）。
  2. 完成**多端与知识面同步**：同步 `apps/platform` 页面搭建工作台对新 Schema / 属性标签的适配；将新能力吸收至对应 L2 能力聚合页与 L1 黄金示例（清理任何 L0 临时预览页）；补齐 `docs/page-metadata/`、`reference-map.json`、conformance 见证与 `tools/authoring-governance/` 能力矩阵及受保护清单。
  3. 一次性执行 `pnpm authoring:contracts` 与 `pnpm authoring:materialize`，按下方 `交付前本地预检` 补齐本波次全部命中项（含一次性运行 `complexity:check` 收紧 `tools/scripts/complexity-debt.json`、`pnpm check`、`pnpm build`、`pnpm packages:check`、`pnpm --filter @metriccanvas/embed check:dist`、本地创作 Skill 校验及页面试验场浏览器回归）。
  4. 统一以 **1 个波次 PR**（或按模块拆为少量无文件重叠的 PR）推送、跑 1 次远端 CI，绿灯合入 `main` 后按收口流程清理波次 worktree 与分支。

### 4. 默认切换判据

- 波次进行中，用户连续提出新需求且未要求交付时，默认复用当前波次 worktree，按 **L1 快检 + 本地 checkpoint commit** 推进。
- 仅当用户明确要求“本波收口 / 提交推送 / 提 PR / 合并到 main”时，转入 **L2 全量预检与远端交付**。

## 交付前本地预检（与 `.github/workflows/ci.yml` 对齐）

从 `package.json` 的项目命令进入验证，按改动类型补齐对应必跑门禁；隔离 worktree 执行 Python / 复杂度 / 契约命令时显式传入锁定环境 `METRICCANVAS_PYTHON="<主仓>/metriccanvas-authoring/tool/.venv/bin/python"` 并将其 `bin` 拼到 `PATH` 前面。

| 改动范围 | 本地必跑预检命令 |
| :--- | :--- |
| 任意改动（必选） | `pnpm verify:fast`（`lint` + `hygiene:check` + `architecture:check` + `docs:check` + `test:governance:check` + `floor:check`）、`pnpm design:facts:check`、`pnpm adr:index:check` |
| 任意可执行代码（必选） | `METRICCANVAS_COMPLEXITY_BASE=<baseSHA> pnpm complexity:check`；改动 Python 公共模块时追加 `python tools/scripts/check-authoring-complexity.py` |
| 页面协议 / `pages/` / 契约 / Skill | `pnpm validate`、`pnpm authoring:materialize`、`pnpm authoring:contracts:check`、`pnpm mc:content:coverage`、`pnpm exec tsc --noEmit -p tools/tsconfig.skills.json` |
| 治理知识树 / Relay 四项包 | `node tools/authoring-governance/check-governance.mjs`、对应单测与 `tests/local-authoring-skill.test.ts` |
| 类型与常规单测 | `pnpm check` 与受影响 `pnpm test <测试路径>`（保留 `svelte-kit sync` 前置步骤） |
| 运行时 / 组件 / Embed / 构建 | `pnpm build`、`pnpm packages:check`、`pnpm --filter @metriccanvas/embed check:dist` |

验收记录对应 checkout、基线提交、源码及锁文件内容、构建参数和测试命令。同一输入可复用已有结果；换基线、转移了代码或输入发生变化时，重跑受影响的检查。单纯补充交付说明不重复业务回归。

## 暂存、提交与推送

1. 交付前再次 `git fetch origin main`，审阅本批 diff，按 [提交内容与文件体积](../../../AGENTS.md#提交内容与文件体积必选) 排除验证过程文件、evidence 与其他本地产物；验证结果写入答复或 PR。显式暂存文件或属于本批的 hunks。混合文件仅移入本批变更；保留并行修改，不使用全仓暂存。语义冲突交由用户决定。
   同一页面或文件按累计已确认需求验收，保留前序已确认但尚未交付的功能；不能只抽取本轮差异而遗漏这些功能。未确认或超出本任务授权的差异保持独立，并明确列出未包含项。
2. 暂存后**必跑** `node tools/scripts/check-repo-hygiene.mjs --staged && node tools/scripts/check-diff-floor.mjs --staged`，核对实际暂存区文件清单、各 blob 字节数（上限 1,000,000 字节）、`docs/evidence/` 拦截规则，以及 Diff 级防降标守卫（禁新增消音注释、跳过测试/清零断言、生产空 `catch`/占位抛错、维护 TS/Svelte 新增裸 `any` 与脱敏凭据泄漏）。超过上限或属于过程附件的文件，未获逐文件明确确认就移出本批提交；不能用工作区大小代替暂存区 blob，生成文件、锁文件、历史夹具及已跟踪的 evidence 均不自动豁免。收口时报告是否存在例外。
3. 整理提交历史（如 squash/rebase 清理提交）前后，**必须**用 `git rev-parse HEAD^{tree}` 核验树哈希完全一致，确保整理过程未引入或丢失任何文件内容变化。
4. 推送并确认远端 ref（严禁对 `main` 或他人共享分支 force push；普通推送被拒时先 fetch 重新核对）：
   - **特性分支 PR 合入（默认）**：`ci.yml` 仅在 `pull_request` 和 `push: branches: [main]` 触发，普通分支 `git push -u origin <branch>` 不会触发 CI；推送后必须执行 `gh pr create`（或在已有开放 PR 上追加 push）再等待 PR CI。若仅针对**自有特性分支** rebase 整理历史后需重推，先记录远端预期 SHA，并严格使用：
     ```sh
     git push --force-with-lease=refs/heads/<branch>:<captured-sha> origin <branch>
     ```
   - **直推 `main`（仅用户明确要求时）**：确认基线无前进后推送 `HEAD:main`，读取远端 ref 确认包含本次提交，再等待 `main` CI。
5. **PR 正文简报模板**（高信噪比，控制在 40 行内，不倾倒长篇原始命令日志）：
   ```md
   - Door: One-way | Two-way（推进协议次版本或变更对外契约标 One-way，常规内部可回退改动标 Two-way）
   - Blast Radius: <受影响包/运行面与关键安全事实实证摘要>
   - Tree Invariance: <若执行过 rebase/整理提交，附整理前后一致的 `git rev-parse HEAD^{tree}`；未整理可写 N/A>
   - Verification: <关键门禁命令、退出码与新增/修改函数复杂度实测>
   ```

## 等待 CI 与合入

默认完成标准为远端提交已确认且 CI 已完成。分别报告提交、远端和 CI 结论，`expected/bypassed` 不代表通过。

从交付 checkout 执行：

```sh
pnpm ci:wait <完整提交SHA>
```

工具（`tools/scripts/wait-ci.mjs`）按该 SHA 定位 `CI` workflow，用一个 watcher 等待，只输出新增的完成/失败步骤，最后核对提交和完整结论。正常等待复用这个进程；仅在失败、取消、查询错误或状态异常时额外诊断。进度说明聚焦新结果，不重复抄送未变化的阶段。

PR 合入 `main` 时：确认 PR CI 全部绿后，锁定已验证的完整 head SHA 执行合入（防止 CI 变绿到合入窗口期分支头发生意外变动）：

```sh
gh pr merge <PR> --match-head-commit <已验证完整SHA>
```

随后 `git fetch origin main` 核对合并提交已落入 `origin/main`（必要时对合并提交执行 `pnpm ci:wait <merge_sha>` 确认 `main` CI 状态）。

用户明确要求只完成 push、后台通知或其他完成点时，按其要求执行，清楚报告尚未完成的 CI；未来通知按用户授权使用可用调度工具，不能假称已安排。

## 收口

每次交付按 [分支与工作树清理标准](../../../docs/agents/git-cleanup.md) 清理本任务已合入 `origin/main` 的 GitHub 分支、本地分支和 worktree；全仓清理仅在用户要求时展开。未满足条件的项保留并说明原因。

最终答复给出提交、PR/远端验证、CI 链接及清理结果；真实服务或部署只报告实际运行过的结论。交付文件从已验证的精确提交或冻结候选导出，提供稳定路径、文件 SHA-256 和基线/提交标识，明确本地候选、已提交、已合入 main 或已部署的实际状态；不把待清理工作树中的文件笼统称为“最新版本”。
