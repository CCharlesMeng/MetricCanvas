# 运行时交互挂载面（`runtime-ui/surface`）

承载 `../RuntimeSurface.svelte` 的页面级生命周期、筛选与取数会话绑定、URL 参数同步、详情浮层、导出及 IOC 导航编排。

## 入口与模块清单

- `../RuntimeSurface.svelte`、`SurfacePageContent.svelte`、`SurfaceStatusView.svelte`、`SurfaceDetailModal.svelte`：顶层交互面、页面内容与布局形态分发、状态回退视图与详情弹窗/抽屉。
- `page-lifecycle.ts`、`page-document-init.ts`、`locale-gateway.ts`：校验页面版本号与文档结构、本地化文本、解析不可变 `PageParamValues`，并在挂载面边界统一注入 `locale` 透传数据网关。
- `session-runtime-binding.ts`：绑定 `createFilterState`、`orchestrate`、`createTableController` 与候选加载会话，管理屏幕保留数据。
- `url-param-sync.ts`：初始化读取 URL 筛选参数并将已提交筛选与 Tab 选择同步回浏览器地址栏。
- `component-bindings.ts`、`table-bindings.ts`、`filter-candidates.ts`、`filter-writers.ts`：向组件分发数据槽、表格视图绑定及受控筛选写入器。
- `detail-modal-controller.ts`、`export-controller.ts`、`ioc-navigation-controller.ts`：隔离详情打开、Excel/报告导出与 IOC 层级/跨页导航逻辑。
- `runtime-contexts.ts`、`types.ts`：向子树注入 Svelte 上下文与 Surface 快照类型契约。

## 关键不变量

1. 页面文档未通过 `@metriccanvas/page` 校验或参数解析失败前不启动取数编排；旧会话销毁时取消全部在途请求。
2. 所有控件写操作经由统一 `FilterState` 提交，组件与分区之间不直接连线。
3. Embed 实例和报告页头共用当前 Surface 的整页导出任务。程序化导出入口（`downloadReport` 默认 2 倍 PNG 且直接复用当前页面数据，支持 `completeData: true` 显式补查与 `format: 'pdf'`，保留 `downloadReportPdf` 兼容）读取已应用的报告状态并通过 Promise 返回结果，页头继续用自己的状态显示进度和失败。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime-ui/tests/runtime-surface-build.test.ts`、`packages/engine/runtime-ui/tests/surface-page-lifecycle.test.ts`、`packages/engine/runtime-ui/tests/surface-detail-modal-controller.test.ts`、`packages/engine/runtime-ui/tests/surface-export-controller.test.ts`、`packages/engine/runtime-ui/tests/surface-ioc-navigation-controller.test.ts`、`packages/engine/runtime-ui/tests/surface-url-param-sync.test.ts`
- 页面样例：`/pages/ioc-header-demo`、`/pages/table-detail-overlay`、`/pages/report-pdf-export`
