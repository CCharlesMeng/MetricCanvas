# 运行时交互挂载面（`runtime-ui/surface`）

承载 `../RuntimeSurface.svelte` 的页面级生命周期、筛选与取数会话绑定、URL 参数同步、详情浮层、导出及 IOC 导航编排。

首次激活的页签由几处代码共同决定。[页面初始化](page-document-init.ts)调用 [initialTabsFromSearch](initial-tabs.ts) 读取显式输入。[组件分派](../component-dispatch/plan.ts)将初值与声明中的默认值分开传递。[TabContainer](../../../widgets/src/components/tab-container/TabContainer.svelte)读取受控选择或组件自己的选择，交给 [resolveActiveTab](../../../widgets/src/components/tab-container/tabs.ts) 判断有效性与回退。

## 入口与模块清单

- `../RuntimeSurface.svelte`、`SurfacePageContent.svelte`、`SurfaceStatusView.svelte`、`SurfaceDetailModal.svelte`：顶层交互面、页面内容与布局形态分发、状态回退视图与详情弹窗/抽屉。
- `page-lifecycle.ts`、`page-document-init.ts`、`locale-gateway.ts`：校验页面版本号与文档结构、本地化文本、解析不可变 `PageParamValues`，并在挂载面边界统一注入 `locale` 透传数据网关。
- `session-runtime-binding.ts`：绑定 `createFilterState`、`orchestrate`、`createTableController` 与候选加载会话，管理屏幕保留数据，并区分初始化、系统补值、修订号刷新与用户提交四类筛选同步触发源。
- `filter-search-policy.ts`：纯决策策略模块（不依赖 Svelte），通过 `decideFilterSearch` 统一决定不同触发源的地址写回范围与 `filter-change` 事件负载，并提供 `urlHasDeclaredFilterKeys` 键存在性判定。
- `url-param-sync.ts`：执行器角色，初始化读取 URL 筛选参数，委托 `filter-search-policy.ts` 将已提交筛选与 Tab 选择回写至浏览器地址栏并派发事件。
- `../url-search.ts`、`../filters/filter-changes.ts`、`../header-shared-adapt.ts`：上级目录共享支撑模块，分别负责页面 URL 键归属与外部参数保留、通用筛选快照差异计算 `changedFilters`，以及跨页共享页头筛选适配与候选对账。
- `component-bindings.ts`、`table-bindings.ts`、`filter-candidates.ts`、`filter-writers.ts`：向组件分发数据槽、表格视图绑定及受控筛选写入器。
- `detail-modal-controller.ts`、`page-export.ts`、`ioc-navigation-controller.ts`：隔离详情打开、Excel/报告导出与 IOC 层级/跨页导航逻辑。
- `../export/task-lifecycle.ts`：导出任务按 ID 互斥，取消、重置和旧代际回执隔离由任务控制器负责。整页数据装配和格式选择由 `page-export.ts` 负责。
- `runtime-contexts.ts`、`types.ts`：向子树注入 Svelte 上下文与 Surface 快照类型契约。

### 挂载面输入与上下文

- `page-inputs.ts` 核对查询依赖的页面参数，`initial-tabs.ts` 读取合法页签，`preparation-blocked.ts` 决定准备阶段的交互限制。严格筛选输入校验在 `../filters/initial-filter-input.ts`。
- `DetailContent.svelte` 装配详情的独立会话，`detail-title.ts` 解析标题用到的行字段。打开、替换和关闭的时机仍由 `detail-modal-controller.ts` 决定。
- `context-keys.ts` 只声明呈现、排序、值集、显示字典和待处理分区槽的键与读取类型。各入口共用键的身份，`runtime-contexts.ts` 负责主页面的绑定，详情和导出按需提供或读取相应值。

## 关键不变量

1. 页面文档未通过 `@metriccanvas/page` 校验或参数解析失败前不启动取数编排；会话销毁或连续 `run()` 切页时统一清空并执行全部旧会话 disposer，取消全部在途请求。
2. 所有控件写操作经由统一 `FilterState` 提交，组件与分区之间不直接连线。
3. 地址写回与 `filter-change` 事件策略唯一收口于 `filter-search-policy.ts`：初始化阶段仅在定稿延迟项就绪且无 pending 时按需回写且不发 `filter-change`；系统补值仅当 URL 已存在对应筛选键时回写，但 `filter-change` 事件始终携带系统补值键；用户提交同步全部非 preparing 筛选并清空 `systemAppliedIds`。
4. 集成应用传入的未声明外部 URL 参数默认原样保留，仅清理显式 `urlParams: false` 键；仅外部键变化不重置页面会话。
5. Embed 实例和报告页头共用当前 Surface 的整页导出任务。程序化导出入口（`downloadReport` 默认 2 倍 PNG 且直接复用当前页面数据，支持 `completeData: true` 显式补查与 `format: 'pdf'`，保留 `downloadReportPdf` 兼容）读取已应用的报告状态并通过 Promise 返回结果，页头继续用自己的状态显示进度和失败。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime-ui/tests/surface-filter-search-policy.test.ts`、`packages/engine/runtime-ui/tests/surface-url-param-sync.test.ts`、`packages/engine/runtime-ui/tests/surface-page-lifecycle.test.ts`、`packages/engine/runtime-ui/tests/url-search.test.ts`、`packages/engine/runtime-ui/tests/header-shared-state.test.ts`、`packages/engine/runtime-ui/tests/surface-document-hot-patch.test.ts`、`packages/engine/runtime-ui/tests/runtime-surface-build.test.ts`、`packages/engine/runtime-ui/tests/surface-detail-modal-controller.test.ts`、`packages/engine/runtime-ui/tests/surface-export-controller.test.ts`、`packages/engine/runtime-ui/tests/surface-ioc-navigation-controller.test.ts`
- 页面样例：`/pages/ioc-header-demo`、`/pages/table-detail-overlay`、`/pages/report-pdf-export`
