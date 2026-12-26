# Platform 工作台模块（`apps/platform/src/lib/workbench`）

本目录承载 MetricCanvas 页面搭建工作台的核心编辑、会话协调、数据源工作室、发布审查与 AI 桥接模块，按五个业务子域分桶组织：

数据诊断操作由 [RepairControls](ai-bridge/RepairControls.svelte) 注入面板。[证据构造](ai-bridge/repair-evidence.ts)限制当前直接失败和样本预算，[单轮授权](ai-bridge/repair-turn.ts)核对本地凭据、文档和变更范围。[工作副本代理](ai-bridge/working-copy-agent.ts)复用普通创作的锁、快照和回执流程。修复时拒绝无轮次的页面通知。详见[盘古接入](../../../../../docs/pangu-data-repair-integration.md)。

## 目录结构

| 路径 | 职责边界 |
|---|---|
| 顶层（`workbench/*.{ts,svelte}`） | 工作台装配壳（`WorkbenchHeaderBar`、`WorkbenchCanvasStage`、`WorkbenchStatusBanners`、`WorkbenchPageManagementDialog`、`MetadataJsonDrawer`、`PageAssetInfo`）、[挂载与卸载](mount-workbench.ts)与实例作用域隔离（`workbench-instance-scope.ts`、`workbench-listeners.ts`、`workbench-autosave.ts`、`workbench-shortcut-bindings.ts`）、Svelte 5 响应式状态容器（`workbench-store.svelte.ts`）、纯快捷键解析/统一保存闸门与提示投影模块（`workbench-shortcuts.ts`、`workbench-actions.ts`、`workbench-notices.ts`）、工作台网关与试跑缓存（`data-gateway.ts`、`workbench-query-cache.ts`、`dev-detail.ts`）与视图辅助（`transient-page.ts`、`canvas-scroll-guard.ts`、`metadata-json.ts`）；全目录复杂度债已清零 |
| [`session/`](session/README.md) | 创作会话核心状态机与持久化（全量迁入、0 复杂度债）：`authoring-coordinator.ts`（拆出 `coordinator-helpers.ts`、`coordinator-io.ts`、`coordinator-leases.ts`）、`authoring-sync.ts`（拆出 `sync-protocol.ts` 与多步内存 Undo/Redo + 刷新保底 1 步镜像控制器 `history-controller.ts`）、`authoring-history.ts`、`authoring-storage.ts`、`authoring-recovery.ts`、`authoring-sync-fixture.ts`、`AuthoringHistory.svelte`（跨任务会话指针已归位至 [`../integration/work-session.ts`](../integration/work-session.ts)） |
| [`editing/`](editing/README.md) | 本地纯函数文档改写与检查器 UI（全量迁入、0 复杂度债）：`Inspector.svelte`、Schema 驱动属性编辑（`schema-editor.ts`）、组件/表格列/置顶行/IOC 页头/日期与条件编辑（`document-edit.ts`、`property-edit.ts`、`report-date-edit.ts`、`table-pinned-edit.ts` 等） |
| [`data-studio/`](data-studio/README.md) | DataSource Studio V2（全量迁入并拆瘦）：`DataSourceStudio.svelte`、`DataSourceQueryEditor.svelte`（拆出 `DataSourceCompositePanel`、`DataSourceFieldGroupCard`、`DataSourceFilterSortPanel`）、`DataSourceFormulaEditor.svelte`、`data-source-studio.ts`（拆出 `data-source-types.ts`、`data-source-composite.ts`）、`data-source-mutations.ts`、`data-source-context.ts`、`data-source-verify.ts` |
| `publishing/` | 发布审查视图与状态机：`authoring-publication.ts`（拆出 `publication-protocol.ts`）、`inline-parameter-publication.ts`、`parameter-instance.ts`、`PublicationReview.svelte`、`InlineParameterReview.svelte`、`InlineParameterFixture.svelte`、`preview-parameter-page.ts` |
| `ai-bridge/` | AI 代理、语言创作与页面应用桥接（全量迁入、0 复杂度债）：`authoring-language.ts`（拆出 `language-protocol.ts`）、`authoring-language-recovery.ts`（拆出 `language-recovery-protocol.ts`）、`working-copy-agent.ts`、`apply-page.ts`、`apply-page-fixture.ts`、`analysis-page-state.ts` |

## 保存与发布反馈

[保存反馈](workbench-save-feedback.svelte.ts)管理保存错误、自动保存提示和直接发布占用。工作台只读展示这些状态。自动保存只允许当前尝试填写成功时间，失败、工作范围变化、接收其他页面、手动保存和确认发布都会清除旧提示。停止定时任务仅取消在途反馈，已经发出的保存请求仍由会话处理。

快捷键保存和直接发布失败时，工作范围与错误状态都要与发起时一致，防止晚到异常覆盖新的页面通知或已关闭的错误。保存许可仍由操作入口和会话协调器判定，自动保存的定时与退避仍由 `workbench-autosave.ts` 管理。

## 离开与发布确认

[离开保护](workbench-guards.ts)先提交当前输入。无待处理工作时同步放行，站内导航先尝试本地保护，保护失败或集成应用直接询问能否离开时等待用户选择。浏览器卸载仍执行同步脏状态检查。集成应用必须等待 `canLeave()` 或注册守卫的布尔结果。

[确认请求](workbench-confirmations.svelte.ts)按平台实例隔离。[对话框](WorkbenchConfirmationDialog.svelte)挂在平台根节点，让隐藏工作台的离开请求也可见。取消、关闭、销毁与身份失效均拒绝未决请求。直接发布还会复核工作范围和修订，云端与评审发布保留各自流程。

## 编辑与沉淀的实际入口

`workbench-actions.ts` 将选择、编辑和移动意图交给 `editing/document-edit.ts`，由 `session/authoring-sync.ts` 协调历史和保存。同步入队的强制操作、发布意图及历史清理相互独立。撤销和重做在同一事务内复核请求时的工作副本，再更新历史和保存队列。

`publishing/promote.ts` 和 `publishing/promote-flow.ts` 保留临时页面态的沉淀规则、留痕和保存命令转换。当前工作台没有接入临时页面态面板。这两份规则的单测只验证命令和文档。旧版修订比较、编辑历史与输入框模型仅供 `tests/support/legacy-*` 的历史用例，现有工作台的编辑、历史和对话分别由 `document-edit.test.ts`、`authoring-history.test.ts` 和 `dialogue.test.ts` 验证。

检查器、IOC 页头与表格列面板通过 `readCanvasComponentProps` 读取当前草稿。属性和 Schema 编辑在副本上调用同一个 `findComponent`，先按内容分区定位，再在该分区内查找组件。操作状态文案由 `workbench-notices.ts` 统一处理。

## 预览与修订读取

[预览状态](workbench-preview.svelte.ts)由工作台通过只读属性展示。未打开面板时可以预选已保存来源并读取修订信息。切换来源、打开恢复预览或退出时立即清除旧标题和修订信息。每次读取只接受最新请求，修订视图卸载时仍取消在途请求。

成功接收草稿、直接应用页面元数据或确认刷新当前页面后，普通工作台退出预览并清空预选。失效、拒绝、读取失败和非活动实例保留原预览。云端分支继续由工作副本代理处理。

## 数据配置的异步结果

手动字段验真会提交整份候选工作副本。工作副本、数据源或数据网关发生变化时，数据配置编辑器取消原请求，停止写入旧候选并清除旧的试跑预览。关闭编辑器同样取消在途请求。已取消请求的返回结果不更新新请求的加载或错误状态。

## 会话的安装与回收

`mountWorkbenchSession` 负责单次挂载，创作状态仍由 `session/authoring-coordinator.ts` 持有。每个安装步骤取得资源后，立即用 `workbench-lifetime.ts` 的 `defer` 登记释放动作，再调用外部就绪回调。挂载失败与正常卸载共用同一条清理路径，先阻止晚到回调写入，按登记的逆序撤销订阅和监听，最后释放协调器。重复卸载无副作用。单一错误原样抛出，发生多处错误时 `AggregateError.errors` 先列挂载错误，再按清理顺序列出其余错误。

## 工作副本的同步边界

页面恢复时，画布可以先显示本地工作副本。加载和同步挂接完成前，协调器拒绝覆盖当前内容。刷新请求被拒绝时，分别提示实际的身份变化、其他页面的通知、未保存修改、加载中或操作未结束。回归见 `apply-page.test.ts`、`authoring-coordinator.test.ts` 和微前端的 `production-lifecycle.browser.ts`。

每次启用同步都登记独立的存储和保存端口配置，即使调用方复用同一个对象。重新启用后，旧会话的读取结果不能再挂接队列，旧读取失败也不会覆盖新会话的保护状态。新保存操作先在本地保护命令再发送。结果未确定时按已保护命令中的原操作标识查询，不能另建命令重发。

页面信息更新、保存确认和标题回执必须包含页面、修订和资源 ID。单次保存收到缺少标识的回执时，保留原操作标识，结果记为未确认，不自动重发。工作台先校验回执，再更新工作副本和同步基线。拒绝不完整回执时保留撤销和重做历史。恢复草稿必须选择正整数版本，版本无效时不登记操作，也不发送写入请求。删除页面无须选择版本。

## 依赖约定

- 正式页面协议的底层内部工具统一经由 [`../page-bridge.ts`](../page-bridge.ts) 接入，避免各子域散落直接依赖 `@metriccanvas/page/internal`。
- 渲染与取数统一复用 `@metriccanvas/metric-canvas` 与 `@metriccanvas/engine`；工作台不另建第二套渲染路径。

## 数据诊断入口

工作台和可编辑的独立阅读页默认提供「数据诊断」。嵌入 Platform 需明确授予 `runtime.permissions.canInspectData: true`，显式关闭时释放读取器。操作区通过 `DiagnosticAction` 按需加载面板。编辑态可跟随选中组件，定位绑定或查看数据源。阅读与预览仅查看。

接入方可提供 `runtime.onDataInspector(reader)`，返回注销函数，按实例保存并在注销时移除引用。读取器可以在面板关闭时使用。切换编辑和预览时重新绑定，异步操作发送前再检查当前文档和读取器。仅在授权后使用 `reader.currentIssues()`，不要转发面板的完整内容。
