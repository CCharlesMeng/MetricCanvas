# Platform 工作台模块（`apps/platform/src/lib/workbench`）

本目录承载 MetricCanvas 页面搭建工作台的核心编辑、会话协调、数据源工作室、发布审查与 AI 桥接模块，按五个业务子域分桶组织：

## 目录结构

| 路径 | 职责边界 |
|---|---|
| 顶层（`workbench/*.{ts,svelte}`） | 工作台装配壳（`WorkbenchHeaderBar`、`WorkbenchCanvasStage`、`WorkbenchStatusBanners`、`WorkbenchPageManagementDialog`、`MetadataJsonDrawer`、`PageAssetInfo`）、Svelte 5 响应式状态容器（`workbench-store.svelte.ts`）、会话挂载与对称清理装配（`workbench-session.ts`，将 DOM 焦点/滚动 `workbench-dom.ts`、导航与离开保护/在线状态守卫 `workbench-guards.ts`、外部页面通知与 AI 对话监听 `workbench-listeners.ts`、快捷键绑定 `workbench-shortcut-bindings.ts` 分离为独立小模块，保障重挂只保存一次、卸载后零状态回写）、纯快捷键解析/动作/提示投影模块（`workbench-shortcuts.ts`、`workbench-actions.ts`、`workbench-notices.ts`）、工作台网关与试跑缓存（`data-gateway.ts`、`workbench-query-cache.ts`、`dev-detail.ts`）与视图辅助（`transient-page.ts`、`canvas-scroll-guard.ts`、`metadata-json.ts`）；全目录复杂度债已清零 |
| `session/` | 创作会话核心状态机与持久化（全量迁入、0 复杂度债）：`authoring-coordinator.ts`（拆出 `coordinator-helpers.ts`、`coordinator-io.ts`、`coordinator-leases.ts`）、`authoring-sync.ts`（拆出 `sync-protocol.ts` 与多步内存 Undo/Redo + 刷新保底 1 步镜像控制器 `history-controller.ts`）、`authoring-history.ts`、`work-session.ts`、`authoring-storage.ts`、`authoring-recovery.ts`、`authoring-sync-fixture.ts`、`AuthoringHistory.svelte` |
| `editing/` | 本地纯函数文档改写与检查器 UI（全量迁入、0 复杂度债）：`Inspector.svelte`、Schema 驱动属性编辑（`schema-editor.ts`）、组件/表格列/置顶行/IOC 页头/日期与条件编辑（`document-edit.ts`、`property-edit.ts`、`report-date-edit.ts`、`table-pinned-edit.ts` 等） |
| `data-studio/` | DataSource Studio V2（全量迁入并拆瘦）：`DataSourceStudio.svelte`、`DataSourceQueryEditor.svelte`（拆出 `DataSourceCompositePanel`、`DataSourceFieldGroupCard`、`DataSourceFilterSortPanel`）、`DataSourceFormulaEditor.svelte`、`data-source-studio.ts`（拆出 `data-source-types.ts`、`data-source-composite.ts`）、`data-source-mutations.ts`、`data-source-context.ts`、`data-source-verify.ts` |
| `publishing/` | 发布审查视图、沉淀与状态机（全量迁入、0 复杂度债）：`authoring-publication.ts`（拆出 `publication-protocol.ts`）、`inline-parameter-publication.ts`、`parameter-instance.ts`、`PublicationReview.svelte`、`InlineParameterReview.svelte`、`InlineParameterFixture.svelte`、`preview-parameter-page.ts`、`promote.ts`、`promote-flow.ts`、`PromotePanel.svelte` |
| `ai-bridge/` | AI 代理、语言创作与页面应用桥接（全量迁入、0 复杂度债）：`authoring-language.ts`（拆出 `language-protocol.ts`）、`authoring-language-recovery.ts`（拆出 `language-recovery-protocol.ts`）、`working-copy-agent.ts`、`apply-page.ts`、`apply-page-fixture.ts`、`analysis-page-state.ts` |

## 会话的安装与回收

`mountWorkbenchSession` 负责单次挂载，创作状态仍由 `session/authoring-coordinator.ts` 持有。每个安装步骤取得资源后，立即用 `workbench-lifetime.ts` 的 `defer` 登记释放动作，再调用外部就绪回调。挂载失败与正常卸载共用同一条清理路径，先阻止晚到回调写入，按登记的逆序撤销订阅和监听，最后释放协调器。重复卸载无副作用。单一错误原样抛出，发生多处错误时 `AggregateError.errors` 先列挂载错误，再按清理顺序列出其余错误。

## 依赖约定

- 正式页面协议的底层内部工具统一经由 [`../page-bridge.ts`](../page-bridge.ts) 接入，避免各子域散落直接依赖 `@metriccanvas/page/internal`。
- 渲染与取数统一复用 `@metriccanvas/metric-canvas` 与 `@metriccanvas/engine`；工作台不另建第二套渲染路径。
