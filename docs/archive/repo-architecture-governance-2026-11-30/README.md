# 全仓源码架构、活文档与全生命周期治理收口结论（Wave 1–5）

> **规划期**：2026-11-30 ~ 2026-12-01  
> **已合入基线与收口 PR**：Wave 1（PR #221，`3a3f47205`）、Wave 2（PR #222，`95171a3cc`）、Embed 基线修复（PR #223，`c58379088`）、Wave 3（PR #224，`361a100da`）、Wave 4A（PR #225，`41ac80198`）、Wave 4B（PR #226，`5af223e4b`）、Wave 5（分支 `refactor/wave5-platform-and-playground` 本收口 PR）

## 1. 这批做了什么

本批次围绕“护栏先行 → 引擎与组件骨架 → 新人导读与文档大扫除 → 数据内核与工具链整合 → 应用层整顿”五波次完成全仓治理收口：

| 波次 | PR / 分支 | 核心交付与收口结果 |
|---|---|---|
| **Wave 1** | PR #221 | 根目录收敛为 5 个顶层锚点；`hygiene:check` 增 `src/` 过程件禁令与根白名单；`architecture:check` 扩展覆盖 `apps/platform`、`apps/playground`、`metric-canvas`、`application-runtime`；`complexity:check` 取消 600 行一刀切硬阻断改为弹性 `fileSizeAdvisories`（TS >600 / Svelte 逻辑行 >400）；`docs:check` 升级为 5 合 1 活文档门禁；清理腐烂基线与 `playground` 2 处深路径绕过；重组 `AGENTS.md` 与 `docs/agents/README.md` |
| **Wave 2** | PR #222 + #223 | `widgets/components/table/` 与 `widgets/shared/` 按子域分桶并合并微碎文件；`runtime-ui/src/` 收拢 `report-export/` 与 `region-map/`；清零所涉 7 文件 8 函数复杂度债；补齐引擎侧 7 份贴身模块 `README.md`；顺带修复 `test:embed` 14 项既有失败至 347/347 全绿 |
| **Wave 3** | PR #224 | 新增 `docs/onboarding.md`；重写 `docs/runtime-architecture.md` 对齐真实代码结构；新建 `docs/plan/external-integration-tracker.md` 并归档 36 项本仓已实现计划（109 文件）至 `docs/archive/plan-cleanup-2026-11-30/`；改由 `tools/scripts/page-reference.ts` 投影改写修复 `docs/page-metadata/` 34 处源文档相对链接，移除临时豁免 |
| **Wave 4** | PR #225（4A）+ #226（4B） | **4A**：`packages/page/src/`（137 裸文件）与 `packages/data-execution/src/`（50 裸文件）按业务子域全面分桶，清零所涉 18 文件 21 项 `selfCC > 15` 与 4 项 `subtreeCC > 45` 债并收紧台账，新增 `source-program/README.md`。<br/>**4B**：`tools/scripts/` 归整为 `local-authoring/`、`mc-content/`、`conformance-vectors/`、`authoring-contracts/`；拆解 `runtime` 与 `data-execution` 6 项核心高复杂度热点并同步收紧 `complexity-debt.json` |
| **Wave 5** | 本收口 PR（`refactor/wave5-platform-and-playground`） | **`apps/platform`**：将 `PageAuthoringWorkbench.svelte`（原 813 L / 624 逻辑行、`subtreeCC=87`）按职责拆出 `workbench-session.ts`、`workbench-actions.ts` 与 4 个聚焦子组件（`WorkbenchHeaderBar`、`WorkbenchPageManagementDialog`、`WorkbenchStatusBanners`、`WorkbenchCanvasStage`），彻底清零 `PageAuthoringWorkbench.svelte` 的 `subtreeCC` 债并使全仓 `fileSizeAdvisories` 归零（0 项）；将 `page-assets.ts` / `page-assets-client.ts` 收拢进 `src/lib/page-assets/`；将 `src/lib/views/` 下 5 个开发态小写 lab 视图迁入 `src/lib/views/labs/` 并统一 PascalCase 命名。<br/>**`apps/playground`**：将平铺的 172 个 `apps/playground/tests/` 文件按 `table/`、`filters/`、`ioc-header/`、`report/`、`charts/`、`data/`、`navigation/`、`core/` 8 个领域子目录组织，同步更新全部相对导入、Vite `/tests/` 路径及文档/页面命令引用；在 `tools/scripts/check-repo-hygiene.mjs` 新增针对 49 个遗留浏览器 `.mjs` 脚本（48 个 `*-browser.mjs` + `period-query-defaults.browser.mjs`）的只降不升冻结棘轮并补齐单测；移除无消费者的废弃原型路由（`prototypes/pie-table-legend/`、`prototypes/metric-card-group/` 与 `PrototypeSwitcher.svelte`），并在 `apps/playground/README.md` 标明其余评审/兼容路由边界 |

## 2. 最终结论落在哪

| 治理维度 | 现行权威落点（代码 / 配置 / 正式文档） |
|---|---|
| **包拓扑、维护不变量与快速验证矩阵** | [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) |
| **全生命周期（Stage 0–5）硬红线与规范索引** | [`AGENTS.md`](../../../AGENTS.md)、[`docs/agents/README.md`](../../agents/README.md) |
| **新人代码走读与本地调试 / 排障手册** | [`docs/onboarding.md`](../../onboarding.md)、[`docs/runtime-architecture.md`](../../runtime-architecture.md) |
| **源码依赖门禁（0 循环 / 0 跨层 / 0 深路径绕过）** | [`tools/architecture/check.mjs`](../../../tools/architecture/check.mjs)、[`docs/agents/architecture-ratchet.md`](../../agents/architecture-ratchet.md) |
| **逻辑复杂度棘轮与弹性文件体积提醒** | [`tools/scripts/audit-code-complexity.mjs`](../../../tools/scripts/audit-code-complexity.mjs)、[`tools/scripts/complexity-debt.json`](../../../tools/scripts/complexity-debt.json)、[`docs/agents/code-complexity.md`](../../agents/code-complexity.md) |
| **仓库卫生与遗留 `*-browser.mjs` 冻结棘轮** | [`tools/scripts/check-repo-hygiene.mjs`](../../../tools/scripts/check-repo-hygiene.mjs)、[`tools/scripts/check-repo-hygiene.test.mjs`](../../../tools/scripts/check-repo-hygiene.test.mjs) |
| **5 合 1 活文档一致性巡检** | [`tools/scripts/check-docs-consistency.mjs`](../../../tools/scripts/check-docs-consistency.mjs)、[`docs/agents/03-docs-and-onboarding.md`](../../agents/03-docs-and-onboarding.md) |
| **平台工作台、页面资产与页面试验场测试目录约定** | [`apps/platform/src/lib/PageAuthoringWorkbench.svelte`](../../../apps/platform/src/lib/PageAuthoringWorkbench.svelte)、[`apps/platform/src/lib/page-assets/index.ts`](../../../apps/platform/src/lib/page-assets/index.ts)、[`apps/playground/README.md`](../../../apps/playground/README.md) |
| **外部真实联调遗留跟进** | [`docs/plan/external-integration-tracker.md`](../../plan/external-integration-tracker.md) |

## 3. 过程中被推翻或收敛的方向与依据

1. **放弃“600 行一刀切”物理行数硬阻断**：Wave 1 起取消机械行数门禁，改为硬约束逻辑圈复杂度（`selfCC ≤ 15`、`subtreeCC ≤ 45`、平均 `< 5`）+ 剔除 Svelte `<style>` 后的非阻断 `fileSizeAdvisories` 审计提醒，防止为了凑行数把内聚逻辑切碎为 1–15 行微碎壳文件（Wave 2、Wave 5 均贯彻“内聚优先于物理行数”）。
2. **不批量机械改写 49 个遗留浏览器 `.mjs` 脚本**：`apps/playground/tests/` 现存 48 个 `*-browser.mjs` 与 1 个 `period-query-defaults.browser.mjs` 已按领域移入子目录并通过 `check-repo-hygiene.mjs` 的 `FROZEN_PLAYGROUND_BROWSER_MJS` 棘轮锁死上限，禁止新增任何 `.mjs` 浏览器脚本，新增回归统一使用 Playwright `*.browser.ts`，存量仅在后续触及时顺手迁移。
3. **不误删仍有测试/文档消费者的评审与兼容路由**：梳理 `apps/playground/src/routes/(viewer)/` 后，仅移除已被正式页面取代且零引用的 `prototypes/pie-table-legend/`、`prototypes/metric-card-group/` 与 `PrototypeSwitcher.svelte`；保留受 Playwright 回归与正式文档引用的 `/auth-required-review`、`/ioc-header-review`、`/loading-components-review`、`/progressive-columns-review`、`/prototypes/chart-filter-toolbar`、`/prototypes/report-layout-review` 与 `/operation-map/opportunity-page` 并在 `apps/playground/README.md` 标明边界。
4. **归档过程件**：[`2026-11-30-repo-architecture-and-governance.md`](./2026-11-30-repo-architecture-and-governance.md) 已由 `docs/plan/` 迁入本目录留档，退出日常计划执行入口。
