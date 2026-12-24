# 共享取数程序（`data-execution/source-program`）

跨浏览器与 Node 共享的纯 TypeScript 取数规划与执行内核（零 Svelte / DOM 依赖），负责将页面数据源定义、筛选条件与表格视图状态编译为受控读取计划并输出增量与最终 `DataSnapshot`。

## 职责分层与模块清单

- **入口与门面**
  - `session.ts`：`createSourceProgram` 正式入口（由 `@metriccanvas/data-execution/runtime` 再导出），绑定候选会话并委托内核执行。
  - `core.ts`：`createCoreSourceProgram`，组装初始化、快照捕获、列头候选读取、视图准备与流式读取门面。
  - `types.ts`：`SourceProgramConfig`、`SourceRead`、`SourceUpdate`、`ProgramState`、`FrozenReadRequest`、`ReadContext` 等内核契约类型。
- **初始化与快照捕获**
  - `program-state.ts`：`initializeProgramState`、`prepareProgramView`，初始化默认筛选值、条件覆盖判定、缓存作用域失效与视图归一化。
  - `snapshot-read/snapshot-capture.ts`：`programInitialSnapshots`、`programCaptureQueries`、`captureCurrentCandidates`，同步产出首屏初始快照与当前有效查询定义。
  - `compiler.ts`：`compileSources`、`executionSourceIds`、`visibleSourceIds`、`activeSourceIds`，解析可见与激活组件的数据源依赖拓扑及查询分页上限。
- **快照读取与取消**。[`snapshot-read/read.ts`](snapshot-read/read.ts) 在提交进度和最终快照前核对当前读取是否仍然有效。订阅会话只负责发起读取与取消。
  - `snapshot-read/read.ts`：`readSourceProgram`，冻结单次 `SourceRead`（筛选条件、视图、`now` 与链接取消信号），按依赖拓扑并发调度并流式产出 `SourceUpdate` 及最终计算投影。
  - `snapshot-read/read-policy.ts`：`defaultSourceView`、`readFailureMustPropagate`、`slotSearchFailureMustPropagate`、`runWithOptionalScreenTimeout`、`handleReadStrategyFailure`，统一取消超时包装与失败传播边界。
  - `snapshot-read/read-ordinary.ts`：`executeOrdinary`，执行普通 `query` 数据源（单页查询、越界页码修正、完整读取、关联导出槽、跨槽搜索与初始快照捕获）。
  - `snapshot-read/read-combined.ts`：`executeCombined`，执行 `pagedJoin` / `pagedUnion` 组合数据源（分页归并、异常恢复、屏幕进度、视图修正与初始快照捕获）。
- **范围、优先级与专项辅助**
  - `range-policy.ts`：`reusableInitialSnapshot`、`checkOrdinaryRange`、`fetchComplete`、`SourceRangeError`，守卫内嵌初始行复用条件、行上限与完整性校验。
  - `candidate-priority.ts`：`candidateQueryRunner`、`candidateUnionReader`，前台交互读取优先于后台读取。候选查询用同一份选项传递后台标记与进度回调，复用键不含这两项。取消信号仍属于各自订阅，最后一个订阅离开才中止共享请求。
  - `column-candidates.ts`：`createColumnCandidatesReader`，驱动列头候选分页加载与渐进回调。
  - `slot-search.ts` / `slot-search-read.ts` / `slot-search-batches.ts`：`createTableSlotSearchReader` 与 `mainTableSearch`，完成跨数据槽表格搜索的完整物化与缓存。
  - `pinned-views.ts`：`resolvePinnedSourcePlans`，为声明了 `pinnedTop.followFilters: true` 的表格推导置顶汇总源的表头筛选/搜索下推视图与 `pagedUnion` `byMember` 成员裁剪计划。
  - `table-pagination.ts`：`automaticQueryTableSources`、`automaticQueryPageSize`，识别无显式分页配置的单一查询表并推导首窗口页大小。
  - `snapshot-read/screen-progress.ts`：`ordinaryScreenProgress`，在行域稳定的计算阶段暴露中间屏幕进度。
  - `export-diagnostics.ts`：`describeExportSource`，生成仅含声明路径与组件关系的脱值导出诊断信息。

## 核心取数状态机与执行流

1. **初始化与拓扑编译**：`initializeProgramState` 编译主页面及快照详情的查询分页限制与自动分页表，记录默认筛选值与不可安全复用的初始源集合。
2. **同步捕获（只读首屏）**：`programInitialSnapshots` / `programCaptureQueries` 结合 `pinnedPlans`、候选信任态与条件交集，在不发业务查询的前提下返回首屏 `ready`/`empty`/`loading` 快照与有效查询定义。
3. **单次读取冻结与前置校验**：`readSourceProgram` 冻结 `conditions`/`views`/`now`/`displayInputs` 并链接 `AbortSignal`（含调用方信号、`complete` 超时与候选作用域信号）。任务执行前完成原生准备与候选校验（`candidateRejected` 永不缓存或回退旧快照）。
4. **策略分发与依赖就绪**：命中剪枝、空交集或可复用 `initial` / `inline` 时直接落盘；否则等待 `queryResultDependencies` 就绪后，按数据源类型分发到 `executeOrdinary` 或 `executeCombined`，并在所有任务完成后发布含 `compute` 的最终投影。

## 取消（`AbortSignal`）与失败传播语义

`readSourceProgram` 负责每次快照发布。普通结果恢复迭代、开始最终计算、进度或错误回调返回和每次最终投影发布时，均以本次读取的关联信号为准。外部取消抛出原取消原因，消费者主动结束迭代仍走 `finally` 释放。界面另按会话代际隔离晚到回执。

| 场景 | 触发条件 | 普通读取（`snapshot-read/read-ordinary.ts`） | 组合读取（`snapshot-read/read-combined.ts`） |
|---|---|---|---|
| **预取消 / 过程取消** | `signal.aborted === true` | 立即抛出取消异常，不产出过期快照 | 立即抛出取消异常，不转为错误快照 |
| **屏幕读取超时** | `purpose !== 'complete'` | 同比/环比完整读取附加 `MIN_DQE_TIMEOUT_MS` 超时 | `pagedUnion` 附加 `MIN_DQE_TIMEOUT_MS` 超时；`pagedJoin` 由恢复层管理超时 |
| **屏幕读取异常** | `purpose === 'screen'` | 数据网关错误返回 `error` 快照；跨槽搜索抛出在 `runSourceTask` 转为 `error` 快照；其余显式抛出（如 `DQE_QUERY_REJECTED`）向上传播 | `handleReadStrategyFailure` 捕获并转为 `error` 快照 |
| **完整读取严格失败** | `purpose === 'complete'` 且 `!allowPartial` | 抛出异常并中止读取 | `readFailureMustPropagate` 为真，向上传播 |
| **完整读取部分容忍** | `purpose === 'complete'` 且 `allowPartial: true` | 非范围异常按策略保留已完成数据；`SourceRangeError` 强制传播 | 非 `SourceRangeError` 转为 `error` 快照；`SourceRangeError` 强制传播 |

## 关键不变量

- `source-program` 内部模块保持无环单向依赖（`types` ← `read-policy` ← `read-ordinary`/`read-combined`/`snapshot-capture` ← `read`/`core` ← `session`），不反向导入适配层或 UI/Svelte 模块。
- 内嵌 `inline` 数据源永不走数据网关；候选校验失败（`candidateRejected`）严禁被缓存或回退到历史快照。
- 诊断上下文（`export-diagnostics.ts`）严格脱值，只记录组件与数据源声明路径，不写入业务数据行或筛选值。

## 验证测试

- `packages/data-execution/tests/source-program-read-policy.test.ts`（取消、失败传播与快照捕获冻结）
- `packages/data-execution/tests/source-candidate-window.test.ts`、`packages/data-execution/tests/source-candidates.test.ts`
- `packages/data-execution/tests/table/table-slot-search.test.ts`、`packages/data-execution/tests/table/table-slot-search-batches.test.ts`
- `packages/data-execution/tests/export-diagnostics.test.ts`、`packages/data-execution/tests/ordinary-screen-progress.test.ts`
- `packages/data-execution/tests/paged-join/paged-join.test.ts`、`packages/data-execution/tests/paged-union/paged-union.test.ts`

## 屏幕取数观察

`read` 可选接收 `onQuery`。普通和组合读取将回调绑定到本次读取，沿用原有调度与分页进度。本地筛选无交集单独记录，不能据此推断 DQE 返回零行。
