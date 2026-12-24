# 统一运行时架构

统一运行时负责加载、校验、规范化并确定性渲染 MetricCanvas 页面文档。它只执行页面内声明的数据源与受控交互，不承担 NL2DQE、Schema 元数据发现、页面保存/发布或组件内部私自取数。

> 新人上手与本地调试见 [新人代码导读与本地调试手册](onboarding.md)；全仓包依赖门禁见 [ARCHITECTURE.md](../ARCHITECTURE.md)；集成应用与平台接入契约见 [host-contract.md](host-contract.md)。

---

## 1. 运行边界与包职责分层

统一运行时跨越四个对外交付包协作完成，依赖方向严格单向且由 `pnpm verify architecture` 机械守门：

```mermaid
flowchart TB
  app["集成应用 / Platform / 页面试验场 / @metriccanvas/embed"] --> rui["packages/engine/runtime-ui<br/>RuntimeView / 挂载面 / 布局 / 派发 / 导出 / AI 总结"]
  rui --> widgets["packages/engine/widgets<br/>20 类纯渲染组件（Shadow DOM css='injected'）"]
  rui --> runtime["packages/engine/runtime<br/>筛选状态总线 / 编排器 / 表格会话 / 导航意图"]
  rui --> ui["packages/ui<br/>无领域 UI 原语"]
  gw["packages/engine/data-gateway<br/>浏览器 DQE 批处理与脱值诊断"] --> runtime
  runtime --> exec["packages/data-execution<br/>共享 SourceProgram / 组合源 / compute / DQE 协议"]
  gw --> exec
  widgets --> exec
  exec --> page["packages/page<br/>Schema / 语义校验 / 反腐败归一化 / 版本真源"]
```

| 层级 | 代码路径 | 核心职责 | 明确不承担 |
|---|---|---|---|
| **协议与规范化层** | `packages/page/src/` | Zod/JSON Schema 校验、语义不变式检查、`version-bounds.ts` 唯一版本真源、`normalize/compatibility.ts` 反腐败归一化 | 网络请求、Svelte/DOM、状态管理 |
| **共享取数内核** | `packages/data-execution/src/` | 跨浏览器与 Node 共享的 `SourceProgram`、条件/定稿/候选异步准备、`pagedJoin`/`pagedUnion`、远程表格求值、`compute` 算子与 DQE 协议编解码 | Svelte/DOM、组件呈现、路由跳转 |
| **运行时状态层** | `packages/engine/runtime/src/` | 筛选状态总线（`filter-state/`）、页面编排器（`orchestrator/`）、表格查询会话与子表编排（`table/`）、条件显隐投影（`presentation.ts`）、导航意图解析（`navigate.ts`） | DOM 渲染、HTTP 传输实现、页面资产保存 |
| **浏览器数据网关** | `packages/data-execution/src/dqe/`（`engine/data-gateway` 保留兼容导出） | 浏览器侧 DQE 执行适配器、微任务合批、超时与 `AbortSignal` 取消、脱值查询诊断（`DqeDiagnosticRecord`） | 组件状态、页面导航、资产管理 |
| **运行时交互挂载面** | `packages/engine/runtime-ui/src/` | `RuntimeView` / `RuntimeSurface` 挂载装配、12 列分区与吸顶页头、三层编译期穷尽派发、`WidgetHost` 状态封装、详情浮层、Excel/PDF/PNG 导出、AI 总结 | 资产持久化、发布治理、NL2DQE |
| **纯渲染组件层** | `packages/engine/widgets/src/` | 20 类纯渲染组件、数值/货币/时间格式化、ECharts 封装与受控语义 HTML 渲染 | 发起查询、直读筛选总线、路由跳转 |
| **浏览器嵌入封装** | `packages/embed/src/` | Shadow DOM 隔离、ES/global 双入口、`mount/update/destroy` 生命周期与分包产物（单 JS ≤ 1,000,000 字节） | 集成应用路由栈、鉴权实现、资产存储 |

页面资产的列表、保存、发布、草稿历史和回退由 Platform 资产模块承担，见 [整体方案](solution.md#7-页面资产边界)。

---

## 2. 引擎真实目录结构与贴身模块文档

引擎内部按业务子域组织，核心子域均配备贴身 `README.md` 并由 `pnpm verify docs` 校验源码路径存活：

### 2.1 `packages/engine/runtime/src/`（纯 TypeScript 状态与编排）

| 目录 / 入口 | 贴身文档 | 核心职责 |
|---|---|---|
| `filter-state.ts` + `filter-state/` | [filter-state/README.md](../packages/engine/runtime/src/filter-state/README.md) | 唯一筛选状态总线：`commit.ts` 原子事务、`gates.ts` 级联清理与候选阻塞门控、`normalize.ts` 声明归一化、`url.ts` 双向 URL 编解码 |
| `orchestrator.ts` + `orchestrator/` | [orchestrator/README.md](../packages/engine/runtime/src/orchestrator/README.md) | 页面级取数编排：`session.ts` 会话生命周期、`execution-cycle.ts` 需求作用域重算与重查、`snapshots.ts` 初始行回填与 `compute` 阶段求值、`helpers.ts` 门控与缓存键 |
| `table/` | [runtime/table/README.md](../packages/engine/runtime/src/table/README.md) | 表格会话与子表编排：`session.ts` 唯一视图写入者、`reconcile-view.ts` 列显隐视图调和、`column-candidates/session.ts` 与 `column-candidates/preload.ts`、`expansion.ts` / `folded-cache.ts` 行内子表、`hierarchy-selection.ts` 层级定位 |
| `presentation.ts`、`detail-view.ts`、`navigate.ts`、`page-params.ts`、`display-inputs.ts`、`export-snapshots.ts` | — | 页面条件显隐投影、详情视图绑定、跨页下钻意图解析、不可变页面参数解析、外部展示上下文订阅与导出完整快照准备 |

### 2.2 `packages/engine/runtime-ui/src/`（交互装配、派发与垂直模块）

[运行时装配入口](../packages/engine/runtime-ui/src/README.md)说明挂载、分区、派发与导出分别由谁负责。

| 目录 / 入口 | 贴身文档 | 核心职责 |
|---|---|---|
| `RuntimeView.svelte`、`RuntimeSurface.svelte`、`surface/` | [surface/README.md](../packages/engine/runtime-ui/src/surface/README.md) | 顶层挂载面与会话控制：`page-lifecycle.ts` / `page-document-init.ts` 校验文档，`initial-state/` 读取初始页签、准备筛选与补齐日期，`session-runtime-binding.ts` 绑定筛选/编排/表格与屏幕保留缓存、`url-param-sync.ts` 地址栏同步、`detail-modal-controller.ts` / `page-export.ts`（任务互斥与取消见 `export/task-lifecycle.ts`） / `ioc-navigation-controller.ts` |
| `section-layout/` | — | 计算分区列宽、同行对齐和指标连接线布局，`RuntimeSection.svelte` 消费布局结果 |
| `export/` | — | 管理导出任务及其渲染快照，`report-export/` 执行报告导出 |
| `component-dispatch/` | [组件派发与渲染状态](../packages/engine/runtime-ui/src/component-dispatch/README.md) | 三层 `Record<Component['type'], ...>` 编译期穷尽派发；统一承载 `loading`/`empty`/`error`/`retained` 屏幕策略与无障碍属性 |
| `table/`（含 `views/` 与 `export/`） | [runtime-ui/table/README.md](../packages/engine/runtime-ui/src/table/README.md) | 表格视图控制器（`controller.ts` / `controller-candidates.ts` / `controller-interactions.ts`）、行内子表挂载（`ExpandableTable.svelte`）及与屏幕口径一致的 `.xlsx` 导出（`export/workbook-*.ts`） |
| `report-export/` | [report-export/README.md](../packages/engine/runtime-ui/src/report-export/README.md) | 离线隔离 `iframe` + Dedicated Worker 的报告整页 PDF 分页与流式长图 PNG 编码下载 |
| `ai-summary/` | [ai-summary/README.md](../packages/engine/runtime-ui/src/ai-summary/README.md) | Report 专用摘要垂直模块：`runtime/input.ts` / `session.ts` 后台任务生命周期、`view/AiSummaryView.svelte` 与受控 HTML 降级、`adapters/yunbao-assistant.ts` 独立适配点 |
| `ioc-header/` | — | `IocHeader.svelte` / `IocHeaderFrame.svelte` 吸顶容器、单行折叠与多行筛选布局、跨页返回与办事处跳转 |
| `region-map/` | — | `RegionMapViewport.svelte`、`region-map.ts`、`map-hierarchy.ts`、`map-screen-progress.ts`：区域层级下钻底图切换与动态视口解析 |
| `filters/`、`dashboard/`、`metric-definition/` | — | 首次筛选输入、筛选文案、候选值集和维度/时间/期间/层级/数值范围/搜索等筛选控件、`FilterGroup.svelte` 局部按钮组与指标口径定义气泡 |

### 2.3 `packages/engine/widgets/src/`（20 类纯渲染组件与共享子域）

| 目录 | 贴身文档 | 子域划分与职责 |
|---|---|---|
| `components/table/` | [widgets/table/README.md](../packages/engine/widgets/src/components/table/README.md) | 顶层入口 `Table.svelte` / `TableToolbar.svelte` / `TablePagination.svelte` + 5 个内聚子域：`header/`（多级表头展开）、`filter/`（列头候选/范围筛选浮层）、`body/`（单元格、比例条与溢出提示）、`layout/`（列宽比例、固定列粘性偏移与 12 行视口）、`model/`（多槽行对齐、置顶汇总与小计合并） |
| `shared/` | — | 4 个内聚子域：`charts/`（`EChart.svelte` 与轴/色板/提示/安全扩展）、`contexts/`（语言、继承样式、行对齐与调试告警上下文）、`formatting/`（数值/货币自适应/时间/色规/绝对展示上限）、`semantic-html/`（`SemanticHtml.svelte` 受控白名单解析渲染） |
| 其余 19 类组件目录 | — | `metric-card/`、`bar-chart/`、`line-chart/`、`pie-chart/`、`map-chart/`、`gauge/`、`ranking-card/`、`ranking-detail-card/`、`key-value-panel/`、`category-breakdown/`、`field-text/`、`text/`、`report-header/`、`tab-container/`、`composite-card/` 等，纯渲染子组件统一声明 `<svelte:options css="injected" />` |

---

## 3. 页面加载、初始化与数据流

```text
unknown 页面文档 + 初始 URL + 可选 bootstrap
  → parseAndValidateDocument（packages/page 校验 + compatibility.ts 一次性规范化）
  ├─ 失败 → SurfaceStatusView（页面校验/配置错误）
  └─ 通过 → prepareSessionFilters（surface/initial-state/prepare-filters.ts）
             ├─ 校验与清洗宽容模式本地 filterGroup URL 输入
             ├─ createFinalizationPreparation（解析定稿日期与初始筛选）
             └─ activateSessionFilterState（session-runtime-binding.ts 创建唯一 FilterState 并同步 URL）
                  → orchestrate（启动 SourceProgram 与 TableSession）
                  → 分发 PageSnapshots → ComponentRenderer → WidgetHost → Widgets
```

1. **规范态内核**：所有历史字段和旧版本形态（如旧根级 `iocHeader`、`tab.component` 等）都在 `packages/page/src/normalize/compatibility.ts` 一次性转为规范态；运行时与纯渲染组件不写版本号特例分支。
2. **页面数据源类型与执行**：
   - `inline`：同步按结果字段契约校验后直接产生 `ready`/`empty` 快照，不访问数据网关、不订阅筛选、不进入远程缓存。
   - `query`（含 DQE 单查询与多查询组合源 `pagedJoin` / `pagedUnion`）：默认态命中有效内嵌初始行时直接用于首屏呈现；否则由 `@metriccanvas/data-execution` 依据 `filterBindings`、查询分页/排序/搜索状态及 `queryField` 映射组装生效查询，经数据网关执行并归一化响应字段。
   - `compute`：在依赖数据源就绪后由纯函数具名算子求值并产出派生快照。
3. **按需裁剪与竞态取消**：
   - `orchestrator` 仅对当前可见作用域（结合 `presentation.ts`、激活 Tab 与分组）且未被未就绪筛选阻塞（`FilterState.blocked()`）的数据源发起执行。
   - 筛选变更生成单调递增请求代次；不再服务当前代次的在途请求通过 `AbortSignal` 贯通到底层网络请求主动中止，过期回执即使晚到也不会覆盖新代次结果；被取消请求归类为 `DQE_CANCELLED`，不写入错误快照。
4. **DQE 微任务合批**：
   - 浏览器数据网关将同一微任务窗口内的逻辑查询合并为一次 `{ dsl_list: [...] }` 批量请求，严格按位置一一对应 `results[i]`；单项拒答只隔离到对应数据源，外层信封或结果数量失配则拒绝整批；仅当批次内所有逻辑查询均取消时才中止共享 HTTP 请求。

---

## 4. 组件派发、屏幕保留与表格运行时

### 4.1 三层编译期穷尽派发与 `WidgetHost` 策略

`component-dispatch/ComponentRenderer.svelte` 彻底消除手写 `component.type === ...` 分支链，改由三层 `Record<Component['type'], ...>` 编译期穷尽表驱动（漏接任意组件即在 `pnpm check` 报错）：

1. **`component-dispatch/widget-host-state.ts`（`COMPONENT_HOST_POLICIES`）**：声明每类组件的挂载模式（`direct` vs `widgetHost`）及屏幕保留策略。其中 `metricCard` 显式声明 `preservesLoadingSlotData: true`，刷新期绕过 `retainedScreenData` 缓存，使主值与比较值数据槽可独立加载并用扫光骨架呈现；其余需要保留旧画面的数据组件（如表格、图表）在同实例页面返回或重查加载期间，由 `component-dispatch/retained-screen-data.ts` 在受控行数预算内保留旧画面并标记 `data-retained="true"` 与 `inert`。
2. **`component-dispatch/component-render-state.ts`**：汇总数据槽、渐进列进度（`progressiveSlotData`）与屏幕保留结果，产出稳定渲染输入。
3. **`component-dispatch/plan.ts`（`COMPONENT_DISPATCH`）**：将组件归一化为带判别标签的 `ComponentDispatchPlan`，交由 `component-dispatch/ComponentRenderer.svelte` 渲染对应组件；子组件（如 `IocHeaderFrame.svelte`、`RegionMapViewport.svelte`）在 `$effect` 中消费来自 `plan` 的 props 前先经 `$derived` 记忆化，防止无关状态更新触发副作用反复清理。

### 4.2 表格视图、查询分页与行内子表

- **本地视图表格（`inline` 或完整本地结果）**：列筛选、排序、全文搜索与分页在已取得快照上确定性求值，不触发远程查询。
- **查询分页与组合源表格（`query` / `pagedJoin` / `pagedUnion`）**：由 `packages/engine/runtime/src/table/session.ts` 作为已提交视图的唯一写入者，支持分页、排序、表头筛选、工具栏搜索与列候选异步分页加载；条件显隐变化时先由 `reconcile-view.ts` 清理不可见列状态，再按需触发重查。
- **行内子表与导出**：`expansion.ts` 与 `folded-cache.ts` 按父行键隔离行内子表格会话；Excel 导出（`runtime-ui/src/table/export/`）与报告 PDF/PNG 导出（`runtime-ui/src/report-export/`）均在触发时冻结当前筛选与视图作用域，获取经完整性检验的完整快照后再编码下载。

---

## 5. 错误隔离、查询诊断与安全边界

### 5.1 封闭错误分类与隔离

`QueryErrorCode` 的唯一真源定义在 `@metriccanvas/page`，`DqeGatewayError.code` 与运行态错误处置均复用该封闭集：

- 取消：`DQE_CANCELLED`
- 身份与权限：`DQE_AUTH_REQUIRED`、`DQE_FORBIDDEN`
- 传输与协议：`DQE_TIMEOUT`、`DQE_QUERY_REJECTED`、`DQE_TRANSPORT_ERROR`、`DQE_ENVELOPE_ERROR`、`DQE_ITEM_ERROR`
- 契约与配置：`DQE_FIELD_MAPPING_ERROR`、`DQE_ROW_CONTRACT_ERROR`、`DQE_CONFIG_ERROR`、`DQE_FILTER_BINDING_ERROR`

单个数据源错误只影响绑定该数据源的组件；`WidgetHost` 依据分类决定展示重试、登录提示或失败态，并通过 `data-error` 事件向集成应用上抛脱值错误信息（不以历史数据掩盖失败结果；HTTP 401/403/419 鉴权失效经 `auth-required.ts` 一次性终结会话且不自动重试）。

### 5.2 脱值查询诊断（Zero-PII 红线）

- 生产态每次生效查询执行记录一条封闭结构的 `DqeDiagnosticRecord`（`executionId`、`batchId`、`requestId`、`pageId`、`pageRevisionId`、`dataSourceIds`、`startedAt`、`durationMs`、`status`、`rowCount`、`totalCount`、`errorCode`），**严禁写入任何业务数据行、字段值、筛选值、Secret 或上游响应正文**。
- 开发期明细通道（`DqeDevDetail`）仅在引擎保留类型接口，三重环境闸门与生效项脱敏全部留在 Platform 服务端，不随引擎包发布，不得进入正式渲染通道（由 `apps/playground/tests/core/query-diagnostics-isolation.test.ts` 与 `packages/engine/data-gateway/tests/diagnostics.test.ts` 守门）。

---

## 6. 集成应用接入形态

| 接入形态 | 入口 | 供给内容 |
|---|---|---|
| **Embed（第三方集成应用）** | `@metriccanvas/embed`（ES / global） | 页面文档或加载函数、数据网关、可选初始筛选/展示上下文/区域地图适配器、导航与事件回调；Shadow DOM 隔离样式 |
| **Platform（第一方应用）** | `apps/platform` | 页面目录、修订保存/发布 API、页面搭建工作台（叠加 `@metriccanvas/metric-canvas` 搭建画布）、问数与对话适配 |
| **页面试验场（开发工具）** | `apps/playground` | 本地 `pages/` 静态场景目录、实时校验与 DQE Sim 代理，不持久化资产 |

---

## 7. 运行时不变式

1. 页面文档必须通过 `@metriccanvas/page` 校验与一次性规范化后才进入渲染与编排。
2. 结果字段契约是组件数据访问的唯一字段依据，外部字段必须经 `queryField` 映射。
3. 静态数据源（`inline`）永不访问数据网关，不进入远程查询缓存。
4. 查询数据源只执行页面声明的受控查询定义，筛选值只进入显式 `filterBindings` 目标。
5. 远程取数与候选加载只通过数据网关端口执行，纯渲染组件永不直接取数或读取筛选总线。
6. 组件之间不直接通信，所有联动经唯一 `FilterState` 与编排器流转。
7. 过期请求与已卸载会话主动取消，迟到回执不覆盖最新代次状态。
8. 生产查询诊断与错误对象严格脱值，零业务数据泄露。
9. 纯渲染子组件统一声明 `<svelte:options css="injected" />`，保证 Embed Shadow DOM 完整隔离。
10. 渲染期永不执行创作期能力（数据能力发现、NL2DQE 或自动改写页面文档）。
