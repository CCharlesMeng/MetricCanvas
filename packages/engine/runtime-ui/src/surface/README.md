# 运行时交互挂载面（`runtime-ui/surface`）

承载 `../RuntimeSurface.svelte` 的页面级生命周期、筛选与取数会话绑定、URL 参数同步、详情浮层、导出及 IOC 导航编排。

首屏页签或筛选值不符合预期时，先查[首屏状态](initial-state/README.md)。[页面初始化](page-document-init.ts)分别取得显式页签初值和受控选择。[页面会话](page-lifecycle.ts)使用同一份 `SessionInput` 接收文档、网关、初始地址、修订号与执行输入。导航回调和上一页状态随本次调用传入。它在筛选准备完成后重新检查会话身份，随后才激活筛选状态并接入取数。

## 入口与模块清单

- `../RuntimeSurface.svelte`、`SurfacePageContent.svelte`、`SurfaceStatusView.svelte`、`SurfaceDetailModal.svelte`：顶层交互面、页面内容与布局形态分发、状态回退视图与详情弹窗/抽屉。
- `page-lifecycle.ts`、`active-page-session.ts`、`lifecycle-session-input.ts`、`lifecycle-table-actions.ts`、`page-document-init.ts`、`locale-gateway.ts`：
  - `page-lifecycle.ts` 作为薄协调器对接 `../RuntimeSurface.svelte`，维护生命周期快照并委托各子模块执行。
  - `active-page-session.ts` 管理单次运行会话的身份令牌（`isCurrent`）、`AbortController`、数据网关链与幂等资源回收（先断旧会话再取消请求，不销毁外部借用的共享状态）。
  - `lifecycle-session-input.ts` 处理等价地址复用、纯呈现文档热更新执行、全流程会话启动、展示输入订阅与认证失效清理。
  - `lifecycle-table-actions.ts` 负责表格控制器初始化、表格快照同步、分区组/页签协调与指标行动作派发。
  - `page-document-init.ts`、`locale-gateway.ts` 负责页面版本号与文档结构校验、本地化文本、解析不可变 `PageParamValues`，并在挂载面边界统一注入 `locale` 透传数据网关。
- [initial-state](initial-state/README.md) 读取页签输入，校验筛选初值，组合默认值与准备结果，并处理迟到的期间事实。
- `session-context.ts` 定义准备和绑定共用的本次运行上下文与收窄后的 `SessionBindingHost`（只读状态端口 + 明确动作端口）。
- `session-runtime-binding.ts` 绑定 `createFilterState`、`orchestrate` 与候选加载会话，管理屏幕保留数据，区分初始化、系统补值、修订号刷新与用户提交四类筛选同步触发源，并将已计算的筛选差异集合直接传给表格控制器做单遍对账，避免未受影响本地表触发冗余全表捕获。
- `document-hot-patch.ts` 判定文档变更是否属于纯呈现热更新，复用 `@metriccanvas/page/internal` 的 `tabChildren` 计算页签语义签名。
- `filter-search-policy.ts`：纯决策策略模块（不依赖 Svelte），通过 `decideFilterSearch` 统一决定不同触发源的地址写回范围与 `filter-change` 事件负载，并提供 `urlHasDeclaredFilterKeys` 键存在性判定。
- `url-param-sync.ts`：执行器角色，初始化读取 URL 筛选参数，委托 `filter-search-policy.ts` 将已提交筛选与 Tab 选择回写至浏览器地址栏并派发事件。
- `../url-search.ts`、`../filters/filter-changes.ts`、`../header-shared-adapt.ts`：上级目录共享支撑模块，分别负责页面 URL 键归属与外部参数保留、通用筛选快照差异计算 `changedFilters`，以及跨页共享页头筛选适配与候选对账。
- `component-bindings.ts`、`table-bindings.ts`、`filter-candidates.ts`、`filter-writers.ts`：向组件分发数据槽、表格视图绑定及受控筛选写入器。
- `detail-modal-controller.ts`、`page-export.ts`、`ioc-navigation-controller.ts`：隔离详情打开、Excel/报告导出与 IOC 层级/跨页导航逻辑。
- `../export/task-lifecycle.ts`：导出任务按 ID 互斥，取消、重置和旧代际回执隔离由任务控制器负责。整页数据装配和格式选择由 `page-export.ts` 负责。
- `runtime-contexts.ts`、`types.ts`：向子树注入 Svelte 上下文与 Surface 快照类型契约。

### 挂载面输入与上下文

- `page-inputs.ts` 核对查询依赖的页面参数，`preparation-blocked.ts` 决定准备阶段的交互限制。
- `DetailContent.svelte` 装配详情的独立会话，`detail-title.ts` 解析标题用到的行字段。打开、替换和关闭的时机仍由 `detail-modal-controller.ts` 决定。
- `context-keys.ts` 只声明呈现、排序、值集、显示字典和待处理分区槽的键与读取类型。各入口共用键的身份，`runtime-contexts.ts` 负责主页面的绑定，详情和导出按需提供或读取相应值。

## 关键不变量

1. 页面文档未通过 `@metriccanvas/page` 校验或参数解析失败前不启动取数编排；会话销毁或连续 `run()` 切页时统一清空并执行全部旧会话 disposer，取消全部在途请求。
2. 所有控件写操作经由统一 `FilterState` 提交，组件与分区之间不直接连线。
3. 地址写回与 `filter-change` 事件策略唯一收口于 `filter-search-policy.ts`：初始化阶段仅在定稿延迟项就绪且无 pending 时按需回写且不发 `filter-change`；系统补值仅当 URL 已存在对应筛选键时回写，但 `filter-change` 事件始终携带系统补值键；用户提交同步全部非 preparing 筛选并清空 `systemAppliedIds`。
4. 集成应用传入的未声明外部 URL 参数默认原样保留，仅清理显式 `urlParams: false` 键；仅外部键变化不重置页面会话。
5. Embed 实例和报告页头共用当前 Surface 的整页导出任务。程序化导出入口（`downloadReport` 默认 2 倍 PNG 且直接复用当前页面数据，支持 `completeData: true` 显式补查与 `format: 'pdf'`，保留 `downloadReportPdf` 兼容）读取已应用的报告状态并通过 Promise 返回结果，页头继续用自己的状态显示进度和失败。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime-ui/tests/surface-filter-search-policy.test.ts`、`packages/engine/runtime-ui/tests/surface-url-param-sync.test.ts`、`packages/engine/runtime-ui/tests/surface-page-lifecycle.test.ts`、`packages/engine/runtime-ui/tests/p14-filter-export-consistency.test.ts`、`packages/engine/runtime-ui/tests/url-search.test.ts`、`packages/engine/runtime-ui/tests/header-shared-state.test.ts`、`packages/engine/runtime-ui/tests/surface-document-hot-patch.test.ts`、`packages/engine/runtime-ui/tests/runtime-surface-build.test.ts`、`packages/engine/runtime-ui/tests/surface-detail-modal-controller.test.ts`、`packages/engine/runtime-ui/tests/surface-export-controller.test.ts`、`packages/engine/runtime-ui/tests/surface-ioc-navigation-controller.test.ts`
- 页面样例：`/pages/ioc-header-demo`、`/pages/table-detail-overlay`、`/pages/report-pdf-export`

筛选加载器在开始读取时获取当前实例的诊断入口。运行时在 `session-runtime-binding.ts` 先绑定页面流，再启动候选。候选加载、导出和表格列候选不得修改屏幕异常。
