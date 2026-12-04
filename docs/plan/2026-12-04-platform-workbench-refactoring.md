# Platform 工作台整体重构计划（Batch 1–5）

日期：2026-12-04。状态：架构决策已确认，按 Batch 1–5 分批实施与验收，每批独立 PR 合入 `main`。

## 背景与目标

Wave 5（PR #227）已拆瘦外层壳 [`PageAuthoringWorkbench.svelte`](../../apps/platform/src/lib/PageAuthoringWorkbench.svelte)，但工作台内部仍存在六个结构性债务：

1. [`apps/platform/src/lib/workbench/`](../../apps/platform/src/lib/workbench/) 67 个文件平铺在同一层，且 Stage 2 新引入的 `DataSourceQueryEditor.svelte`（831 行）与 `data-source-studio.ts`（670 行）已形成新热点。
2. 状态仍散留在 `PageAuthoringWorkbench.svelte` 中，通过 `WorkbenchMountContext` / `WorkbenchActionState` 透传 40+ 个 `get/set` 回调。
3. 核心状态机仍是巨型闭包工厂（`authoring-coordinator.ts` `subtreeCC=338`、`authoring-sync.ts` `subtreeCC=188`、`authoring-language.ts` `110`、`authoring-language-recovery.ts` `103`、`authoring-publication.ts` `92`）。
4. 基础 UI 原语分裂：`apps/platform/src/lib/ui/` 存在 5 个无领域通用原语（`Alert`、`Checkbox`、`Collapse`、`Drawer`、`Switch`），未归入共享库 `@metriccanvas/ui`。
5. `apps/platform` 中 25 处散落直接导入 `@metriccanvas/page/internal`，4 处硬编码导入 `@metriccanvas/engine/ui/ai-summary/yunbao-assistant`。
6. 工作台任何纯展示属性微调都会触发引擎 `PageLifecycleController.resetForNewSession()` 清空筛选与分页并重发整页 DQE；DataSource Studio 试跑结果也未与画布共享缓存。

## 已确认的架构决策

| 决策项 | 确认结论 | 说明与边界 |
|---|---|---|
| **D1：UI 原语归位** | 迁入共享包 `@metriccanvas/ui`（Batch 4） | `Alert` / `Checkbox` / `Collapse` / `Drawer` / `Switch` 保持零领域依赖与 `<svelte:options css="injected" />`，同步更新 `packages/ui` 公开 API 快照与独立消费检查 |
| **D2：`@metriccanvas/page/internal` 收口** | 在平台内建单一桥接模块 `page-bridge.ts`（Batch 1） | 先在 `apps/platform` 内收敛全部散落导入，不改 `@metriccanvas/page` 对外发布面；待外部宿主自建工作台需求明确后再考虑晋升公开子入口 |
| **D3：撤销与本地持久化** | 纯等价重构 + 预留 `HistoryController` 接缝（Batch 3） | Batch 3 保持现有单步撤销语义与 IndexedDB 存储格式 100% 等价，零需求变更风险；**多步 Undo/Redo 与落盘格式演进单列后续跟踪项** |
| **D4：工作台与引擎衔接** | Batch 1–4 不动引擎；Batch 5 专项落地「纯展示热更新 + 试跑缓存复用」 | 引擎仅按通用数据语义签名区分「重建会话 vs 原地热更新视图」，保持引擎对工作台零感知 |

## 分批实施路线与进度

| 批次 | 范围与核心交付 | 退出门禁 | 当前状态 |
|---|---|---|---|
| **Batch 1**<br/>子域分桶、热点拆瘦与边界收口 | 1. `apps/platform/src/lib/workbench/` 43 个无债及清债文件按 5 个子域分桶（`session/`、`editing/`、`data-studio/`、`publishing/`、`ai-bridge/`），补齐 [`workbench/README.md`](../../apps/platform/src/lib/workbench/README.md)；顺带清零 `editing/` 4 项复杂度债（`report-date-edit.ts`、`ReportDateProperties.svelte`、`component-selection.ts`、`document-edit.ts`）并收紧 `complexity-debt.json`（其余 9 个巨型状态机文件待 Batch 3/4 边清债边迁入）<br/>2. 拆瘦 `DataSourceQueryEditor.svelte`（831→278 行）与 `data-source-studio.ts`（670→421 行）<br/>3. 建 [`apps/platform/src/lib/page-bridge.ts`](../../apps/platform/src/lib/page-bridge.ts) 收拢全部 `@metriccanvas/page/internal` 导入<br/>4. 统一 4 处 `aiSummary` 导入至 [`PlatformServices`](../../apps/platform/src/lib/integration/services.ts) | `pnpm verify:fast`、`pnpm complexity:check`、`pnpm test:platform`、`pnpm --filter platform check`、`pnpm --filter platform build` | 已合入 `main`（PR #249） |
| **Batch 2**<br/>Svelte 5 响应式 Store 消除胶水 | 新建 [`workbench-store.svelte.ts`](../../apps/platform/src/lib/workbench/workbench-store.svelte.ts)（`WorkbenchStore`），收拢 `PageAuthoringWorkbench.svelte` 中 30+ 散落状态与全部派生投影，改造 `workbench-session.ts` 与 `workbench-actions.ts` 直接读写 Store，消除 40+ 个 `get/set` 回调袋子并补齐单元测试 | 同上 + Platform 工作台 Playwright suite | 已合入 `main`（PR #250） |
| **Batch 3**<br/>拆解 `authoring-coordinator` 与 `authoring-sync` | 拆解 `authoring-coordinator.ts`（拆出 `coordinator-helpers.ts`、`coordinator-io.ts`、`coordinator-leases.ts`）、`authoring-sync.ts`（拆出 `sync-protocol.ts` 与独立 `HistoryController` 接缝 `history-controller.ts`）、`authoring-history.ts` 与 `work-session.ts`，全量迁入 [`apps/platform/src/lib/workbench/session/`](../../apps/platform/src/lib/workbench/session/)，清零 4 文件全部 `selfCC`/`subtreeCC` 债并收紧 `tools/scripts/complexity-debt.json` | 同上 + 持久化与微前端 Playwright suite + `pnpm sync` | 已合入 `main`（PR #251） |
| **Batch 4**<br/>AI/发布子状态机拆解 & UI 原语归位 | 1. 拆解 `authoring-language.ts`（拆出 `language-protocol.ts`）、`authoring-language-recovery.ts`（拆出 `language-recovery-protocol.ts`）、`authoring-publication.ts`（拆出 `publication-protocol.ts`）、`inline-parameter-publication.ts`、`parameter-instance.ts` 并迁入 `ai-bridge/` 与 `publishing/`，彻底清零 `apps/platform/src/lib/workbench/` 全目录复杂度债<br/>2. 将 `apps/platform/src/lib/ui/` 的 5 个无领域原语（`Alert`、`Checkbox`、`Collapse`/`CollapseItem`、`Drawer`、`Switch`）迁入 `@metriccanvas/ui`，更新公开 API 快照与跨挂载根测试并移除平台内局部重复目录 | 同上 + `pnpm test:ui`、`pnpm --filter @metriccanvas/ui check`、`pnpm sync`、`pnpm packages:check` | 已合入 `main`（PR #252） |
| **Batch 5**<br/>引擎纯展示热更新 & 试跑缓存复用 | 1. 新建 `packages/engine/runtime-ui/src/surface/document-hot-patch.ts`，在 `PageLifecycleController` 与 `table/controller.ts`（`updatePage`）区分数据语义签名变更（重建会话）与纯展示变更（原地热更新页面与 presentation，保留筛选/分页/Tab/分组，零重查）<br/>2. 新建 `apps/platform/src/lib/workbench/workbench-query-cache.ts`（`withWorkbenchQueryCache`），仅包装 `services.workbenchGateway`（短 TTL + 有界 LRU + `session.onInvalidate` 自动清空，不缓存错误/取消/401/403），实现 DataSource Studio 试跑/验真与画布零重复取数 | `pnpm verify:fast`、`pnpm test:engine`、`pnpm test:embed`、`pnpm test:platform`、Platform Playwright suite | 已合入 `main`（PR #253） |
| **D3 延后项（档位 A）**<br/>内存多步 Undo / Redo + 刷新保底 1 步 | 在 Batch 3 预留的 [`history-controller.ts`](../../apps/platform/src/lib/workbench/session/history-controller.ts) 接缝上实现默认 30 步上限的 `MultiStepHistoryController`，不改 IndexedDB format 1/2/3 与恢复校验，将 Undo 栈顶实时镜像回 `state.undoDraft` 保底跨刷新 1 步撤回；手动保存不截断栈（撤销/重做重标 `localDirty`），外部 `rebase()` / `restoreRevision()` / 切页切身份清空栈，补齐工作台「重做」按钮与非输入态 `Cmd/Ctrl+Z` / `Cmd/Ctrl+Shift+Z` / `Ctrl+Y` 快捷键 | `pnpm verify:fast`、`pnpm complexity:check`、`pnpm test:platform`、`pnpm --filter platform check`、`pnpm --filter platform build`、Platform 工作台与微前端 Playwright suite | 已实施 |

## 后续独立跟踪项（不混入纯重构批次）

- **跨刷新多步历史落盘演进**（D3 远期可选项）：档位 A（内存 30 步双栈 + 刷新保底 1 步、不动 IndexedDB format 1/2/3）已落地；若后续确需跨浏览器刷新恢复多步历史，再单独评估 IndexedDB format 演进与体积上限。
- **平台微前端构建二期真正分块**：沿用 [`2026-10-14-platform-microfrontend-build.md`](2026-10-14-platform-microfrontend-build.md) 独立跟踪。
- **新版页面管理与 MetricCanvas UI 产品演进**：沿用 [`2026-10-12-platform-ui-management-implementation.md`](2026-10-12-platform-ui-management-implementation.md) 独立跟踪。
