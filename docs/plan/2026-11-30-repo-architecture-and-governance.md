# 全仓源码架构、活文档与全生命周期治理计划（Wave 1–5）

状态：Wave 1 已合入 `origin/main`（PR #221，`3a3f4720596566ecc49c1425555991791cba2089`）；Wave 2 已合入 `origin/main`（PR #222，`95171a3cc7d5bc6141b169caddc489edf6501a0e`）；`test:embed` 14 项基线失败修复已合入 `origin/main`（PR #223，`c58379088f8ff4b063f3b58382a711d15e71588c`，347/347 全绿）；Wave 3 已合入 `origin/main`（PR #224，`361a100daa4397afea1dd79b1e0f25cac8eeeabe`）；Wave 4A 已合入 `origin/main`（PR #225，`41ac8019845714e9bc17d75e73e80c34f60dda6d`）；Wave 4B 已在本分支完成并验收（待合入）；Wave 5 待推进。

## 已确认边界与原则

1. **根目录收敛为 5 个顶层锚点**：`README.md`、`ARCHITECTURE.md`、`CONTEXT.md`、`AGENTS.md`、薄索引 `PAGE-METADATA.md`；`origin.md` 迁 `docs/product-vision.md`、`PAGE-PARAMETERS.md` 迁 `docs/page-parameters.md`、`i18n-glossary.json` 迁 `contracts/i18n/glossary.json`、`skills-lock.json` 移出 Git 并忽略。
2. **清理腐烂基线与过程残留**：移除三处 `frontend-baselines/`（`platform` / `playground` / `ui`）、`apps/platform/prototypes/agent-authoring-flow/` 及 `apps/playground/src/` 内嵌过程 JSON/PNG。
3. **弹性文件体积规则**：取消“600 行一刀切”CI 硬阻断，硬门禁聚焦逻辑圈复杂度（`selfCC ≤ 15` / `subtreeCC ≤ 45` / 平均 `< 5`）与架构依赖边界；文件行数降级为非阻断 `fileSizeAdvisories` 提醒（TS >600 行、Svelte 剔除 `<style>` 后 >400 行），强调内聚优先、禁止微碎拆分。
4. **波次顺序**：先立护栏（Wave 1）→ 先整顿引擎与 `widgets` 骨架（Wave 2）→ 再写新人导读与文档大扫除（Wave 3）→ 数据内核与工具链整合（Wave 4）→ 应用层整顿（Wave 5）。
5. **`apps/playground/tests/` 48 个历史 `*-browser.mjs`**：Wave 5 按领域分目录 + 冻结禁止新增 + 触达顺手迁 `*.browser.ts`。

## 波次进度表

| 波次 | 主题 | 状态 | 核心交付项 |
|---|---|---|---|
| **Wave 1** | 护栏先行：根路径收口 + 门禁升级 + 六阶段治理 | **已合入 #221** | 根路径清理与白名单；`hygiene:check` 增加 `src/` 过程件禁令；`architecture:check` 扩展覆盖 `apps/platform`、`apps/playground`、`metric-canvas`、`application-runtime`；`complexity:check` 取消 600 行硬阻断改为弹性提醒；`docs:check` 升级 5 合 1 活文档门禁；清理腐烂基线、原型与 `playground` 2 处深路径绕过；重组 `AGENTS.md` 与 `docs/agents/README.md` |
| **Wave 2** | 引擎与组件目录整合（`widgets` + `runtime-ui` + `runtime`） | **已合入 #222**（另附 #223 修复 `test:embed` 14 项既有失败至 347/347 全绿） | `widgets/components/table/` 按 5 子域分桶并合并 5 个微碎文件；`widgets/shared/` 按 4 子域分桶并合并微碎 context 文件；`runtime-ui/src/` 收拢 `report-export/` 与 `region-map/`；顺手清零所涉 7 文件 8 函数复杂度债；补齐并刷新引擎侧 7 份贴身模块 `README.md` |
| **Wave 3** | 新人导读与文档大扫除 | **已合入 #224** | 新增 `docs/onboarding.md`（新人端到端代码导读 + 本地调试与排障手册）；重写 `docs/runtime-architecture.md` 对齐真实结构；新建 `docs/plan/external-integration-tracker.md` 并将 36 项本仓已完成历史计划（109 文件）归档至 `docs/archive/plan-cleanup-2026-11-30/`；修复 `docs/page-metadata/` 34 处源文档相对链接（改由 `tools/scripts/page-reference.ts` 投影时改写，并移除 `check-docs-links.mjs` 临时豁免） |
| **Wave 4** | 数据内核与工具链整合（`page` + `data-execution` + `tools`） | **Wave 4A 已合入 #225；Wave 4B 已完成** | **4A（已合入 #225）**：`packages/page/src/` 137 裸文件收拢至 19 个顶层文件（覆盖 `validate/`、`table/`、`query/`、`filters/`、`period/`、`params/`、`upgrade/`、`ioc/`、`normalize/`、`edit/`、`fields/`、`components/`）；`packages/data-execution/src/` 50 裸文件收拢至 13 个顶层文件（覆盖 `finalization/`、`candidates/`、`presentation/`、`table/`、`ioc/`、`query/`）；顺手清零所涉 18 文件 21 项 `selfCC > 15` 与 4 项 `subtreeCC > 45` 复杂度债并收紧台账；新增 `packages/data-execution/src/source-program/README.md`。<br/>**4B（已完成）**：`tools/scripts/` 收拢为 `local-authoring/`（36 个 `local-authoring-*.ts`）、`mc-content/`（10 个 `mc-content*`/`mc-contracts.py`）、`conformance-vectors/`（含并入的 `bar-average-conformance.ts`/`period-aggregation-conformance.ts`）与 `authoring-contracts/`（拆分 1,546 行 `export-authoring-contracts.ts` 并收敛 `authoring-mirror-lock.ts`/`bundle-lock.ts`/`export-authoring-presentation-policy.ts`，保留薄 CLI 入口）；拆解 `runtime`（`resolvePageParams`、`scopedFilterValues`）与 `data-execution`（`seedPageParamFilters`、`impossibleIntervals` 及同文件 `accepts`/`applyTableFilters`）6 项复杂度债至 `selfCC ≤ 15` 并同步收紧 `tools/scripts/complexity-debt.json`（保留 `packages/data-execution/src/page-params.ts`、`verify-paged-join-real.ts` 与 `page-reference.ts` 在原位） |
| **Wave 5** | 应用层整顿（`apps/platform` + `apps/playground`） | 待启动 | `apps/platform` 按职责拆分 `PageAuthoringWorkbench.svelte` 多职责部分并统一 `views/` 命名；`apps/playground/tests/` 170 文件按领域分目录并冻结 `*-browser.mjs` 数量只降不升；收敛一次性 review 路由 |
