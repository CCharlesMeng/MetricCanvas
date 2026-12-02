# 全仓测试体系、示例资产与 CI 分层治理收口结论（Wave T1–T5）

> **规划期**：2026-12-01 ~ 2026-12-02  
> **已合入基线与收口 PR**：Wave T1（PR #228，`e3c3d0e56`）、Wave T2A（PR #229，`b17fcb14a`）、Wave T2B（PR #232，`9dd45533f`）、Wave T3（PR #238，`ed8f080cf`）、Wave T4（PR #239，`188f744e3`）、Wave T5（`feat/wave-t5-layered-ci-and-vitest-consolidation`）

## 1. 这批做了什么

本批次围绕“立宪护栏 → 能力矩阵与 L1 黄金示例合流 → L2/L3 页面资产瘦身 → Playwright 与 Embed 正交清减及零抖动 → 遗留 `.mjs` 全清零 → 零黑洞分层 CI、Vitest 按域归并及纯逻辑核变异审计”完成 Wave T1–T5 全链路治理收口：

| 波次 | PR / 分支 | 核心交付与收口结果 |
|---|---|---|
| **Wave T1** | PR #228 (`e3c3d0e56`) | 建立 [`testing-governance.md`](../../agents/testing-governance.md) 五层正交宪法与防作弊协议；落地 `test:governance:check`（零 `skip`/`only`/`fixme`、Flake 债务棘轮、PR Test-Tampering Diff 审计）、`test:audit` + `test-health-ledger.json`、71 个遗留 `.mjs` 棘轮、`@vitest/coverage-v8` 棘轮与 `packages/application-runtime` 单测 |
| **Wave T2A** | PR #229 (`b17fcb14a`) | 将 48 KB 单体 `capability-matrix.json` 拆瘦为 7 域声明与页面能力扫描，213 项能力 `UNCOVERED = 0`；L1 黄金示例合流进 `pages/`、`pages/temporary/` 迁夹具归零 |
| **Wave T2B** | PR #232 (`9dd45533f`) | 228 份能力碎片页归并重组为 23 份正交 L2 能力合集页，历史兼容旧 JSON 迁入 `packages/page/fixtures/compat/`，`pages/` 收敛至 44 份全 `6.143` 规范页且 0 废弃根键滞留 |
| **Wave T3** | PR #238 (`ed8f080cf`) | 现行 44 页全面收敛至 Playground `.browser.ts`（`vite preview` + `reducedMotion: 'reduce'` + `fullyParallel: true` 3 连跑 1032/1032 零抖动）；Embed 从 78 份 UI 重复 spec 减重至 20 份纯分发边界 spec；清零全仓 `waitForTimeout` 与浏览器裸 `setTimeout` |
| **Wave T4** | PR #239 (`188f744e3`) | 67 个遗留 `*-browser.mjs` 全清零（Playground 45 + 根目录 1 + Platform 21 整合为 6 份工作台与 3 份微前端 `.browser.ts` 并接入 CI 3 连跑全绿），遗留棘轮清零 |
| **Wave T5** | `feat/wave-t5-layered-ci-and-vitest-consolidation` | 落地零黑洞分层 CI（PR `build` 经 [`select-pr-browser-targets.mjs`](../../../tools/scripts/select-pr-browser-targets.mjs) 做 step 级路径精准回归 + Playwright 缓存；`CI full` 新增 4 分片 `playground-browser`、全量 20 份 Embed、UI/MetricCanvas/Platform、`authoring-e2e` 与核心 Stryker 冒烟）；[`tests/ci-workflow.test.ts`](../../../tests/ci-workflow.test.ts) 强制校验全仓 0 孤儿测试；Vitest 碎片按域合并（`engine/runtime` 85 → 22、`packages/page` 149 → 19、`partner-health` 10 → 2、`local-authoring` 27 → 9，全仓 Vitest 文件 651 → 432）；接入 `pnpm mutation:audit` 并固化防审查死循环规则；刷新 `test-health-ledger.json` 并归档本主计划 |

## 2. 最终结论落在哪

| 治理维度 | 现行权威落点（代码 / 配置 / 正式文档） |
|---|---|
| **五层正交测试宪法、Flake 清零、Test-Tampering 审计与变异审计** | [`docs/agents/testing-governance.md`](../../agents/testing-governance.md)、[`tools/scripts/check-test-governance.mjs`](../../../tools/scripts/check-test-governance.mjs)、[`tools/scripts/audit-test-health.mjs`](../../../tools/scripts/audit-test-health.mjs)、[`tools/scripts/test-health-ledger.json`](../../../tools/scripts/test-health-ledger.json) |
| **零黑洞分层 CI 与 0 孤儿测试门禁** | [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml)、[`.github/workflows/ci-full.yml`](../../../.github/workflows/ci-full.yml)、[`tools/scripts/select-pr-browser-targets.mjs`](../../../tools/scripts/select-pr-browser-targets.mjs)、[`tests/ci-workflow.test.ts`](../../../tests/ci-workflow.test.ts)、[`docs/agents/ci-delivery.md`](../../agents/ci-delivery.md) |
| **纯逻辑核 Stryker 增量变异审计** | [`tools/scripts/run-mutation-audit.mjs`](../../../tools/scripts/run-mutation-audit.mjs)、[`tools/scripts/stryker.config.mjs`](../../../tools/scripts/stryker.config.mjs)、[`tools/scripts/vitest.mutation.config.ts`](../../../tools/scripts/vitest.mutation.config.ts) |
| **防双轴审查死循环与合入前减负收敛规则** | [`.agents/skills/dual-axis-review/SKILL.md`](../../../.agents/skills/dual-axis-review/SKILL.md)、[`docs/agents/code-review-and-retro.md`](../../agents/code-review-and-retro.md) |
| **遗留 `*-browser.mjs` 归零棘轮与覆盖率棘轮** | [`tools/scripts/check-repo-hygiene.mjs`](../../../tools/scripts/check-repo-hygiene.mjs)、[`tools/scripts/check-coverage-ratchet.mjs`](../../../tools/scripts/check-coverage-ratchet.mjs)、[`tools/scripts/coverage-ratchet.json`](../../../tools/scripts/coverage-ratchet.json) |
| **能力矩阵分域治理与 44 份现行 `pages/`** | [`tools/authoring-governance/README.md`](../../../tools/authoring-governance/README.md)、[`pages/README.md`](../../../pages/README.md)、[`packages/page/fixtures/compat/`](../../../packages/page/fixtures/compat/) |

## 3. 过程中被推翻或收敛的方向与依据

1. **不在 PR CI 中按 job 粒度 `if:` 跳过**：`tools/scripts/check-ci-results.mjs` 对上游 `needs` 任一 `skipped` 结果即判定失败。Wave T5 改为在 `build` job 内保留完整 job 注册，经 `select-pr-browser-targets.mjs` 做 step 级精确条件执行（docs/scripts-only PR 可直接跳过包分发与浏览器安装），既把 PR CI 收敛到 ≤ 3.5–5 min，又维持汇总门禁失败闭环。
2. **不保留历史 `*-browser.mjs` 长期债务**：Wave T1 最初冻结 71 个遗留 `.mjs`；随着 Wave T3/T4 验证 Playground 合集页面与 Platform 工作台/微前端均已接入 Playwright `--repeat-each=3` 零抖动，Wave T4 将全仓 71 个遗留 `.mjs` 全部清退归零，`check-repo-hygiene.mjs` 转為 0 上限永久禁令。
3. **不搞全仓盲目百分比覆盖率与 2/3 轮审查复审死循环**：纯百分比门禁易诱发无断言刷行覆盖，改为分包未覆盖分支棘轮 + 核心纯逻辑增量 Stryker 变异审计（`ignoreStatic: true` + `related: true`）；双轴审查固化为 1 轮封顶、合入前不做跨文件结构大改、本地快检收敛与远端分片互补。
4. **归档过程件**：[`2026-12-01-test-and-example-governance.md`](./2026-12-01-test-and-example-governance.md) 已由 `docs/plan/` 迁入本目录留档，退出日常计划执行入口。
