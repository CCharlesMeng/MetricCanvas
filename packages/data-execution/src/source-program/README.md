# 共享取数程序（`data-execution/source-program`）

跨浏览器与 Node 共享的纯 TypeScript 取数规划与执行内核（零 Svelte / DOM 依赖），负责将页面数据源定义、筛选条件与表格视图状态编译为受控读取计划并输出增量与最终 `DataSnapshot`。

## 入口与模块清单

- `session.ts`：`createSourceProgram` 正式入口（由 `@metriccanvas/data-execution/runtime` 再导出），绑定候选会话并委托内核执行。
- `core.ts`：`createCoreSourceProgram`，初始化默认值与候选验证器、管理缓存作用域并协调取数生命周期。
- `compiler.ts`：`compileSources`、`executionSourceIds`、`visibleSourceIds`、`activeSourceIds`，解析可见与激活组件的数据源依赖拓扑及查询分页上限。
- `read.ts`：`readSourceProgram` 与 `defaultSourceView`，冻结单次 `SourceRead`（筛选条件、视图、`now` 与取消信号）并按依赖拓扑调度任务。
- `read-sources.ts`：`executeOrdinary`、`executeCombined`、`readFailureMustPropagate`，执行普通 DQE 查询、`pagedJoin`、`pagedUnion`、表格错误恢复及完整导出读取。
- `range-policy.ts`：`reusableInitialSnapshot`、`checkOrdinaryRange`、`SourceRangeError`，守卫内嵌初始行复用条件、行上限与完整性校验。
- `candidate-priority.ts`：`candidateQueryRunner`、`candidateUnionReader`，保证前台交互读取优先调度并中止过期的后台/旧代次请求。
- `column-candidates.ts`：`createColumnCandidatesReader`，驱动列头候选分页加载与渐进回调。
- `slot-search.ts` / `slot-search-read.ts` / `slot-search-batches.ts`：`createTableSlotSearchReader` 与 `mainTableSearch`，完成跨数据槽表格搜索的完整物化与缓存。
- `pinned-views.ts`：`resolvePinnedSourcePlans`，为声明了 `pinnedTop.followFilters: true` 的表格推导置顶汇总源的表头筛选/搜索下推视图与 `pagedUnion` `byMember` 成员裁剪计划。
- `table-pagination.ts`：`automaticQueryTableSources`、`automaticQueryPageSize`，识别无显式分页配置的单一查询表并推导首窗口页大小。
- `screen-progress.ts`：`ordinaryScreenProgress`，在行域稳定的计算阶段暴露中间屏幕进度。
- `export-diagnostics.ts`：`describeExportSource`，生成仅含声明路径与组件关系的脱值导出诊断信息。
- `types.ts`：`SourceProgramConfig`、`SourceRead`、`SourceUpdate`、`ProgramState` 等内核契约类型。

## 核心取数规划与执行流

1. **编译拓扑与默认态识别**：`compileSources` 收集主页面及快照详情的查询分页限制与自动分页表，结合 `visibleSourceIds` / `activeSourceIds` 裁剪需求根集合。
2. **前置验证与内嵌复用**：进入 `readSourceProgram` 时先冻结请求上下文；候选校验器（`../candidates/candidate-validation.ts`）与定稿日期未通过时不发出业务查询且不复用旧快照。仅当视图未偏离初始声明且命中完整窗口时，`reusableInitialSnapshot` 才直接复用内嵌 `initial`。
3. **依赖就绪与并发读取**：无依赖源与下游源按拓扑顺序执行（查询结果绑定与 `compute` 计算算子等待上游就绪）；`pagedJoin` / `pagedUnion` 在受控批次与恢复预算内归并结果。
4. **代次取消与完整性保护**：每个读取周期绑定组合 `AbortSignal`；屏幕读取超限或结果失配返回结构化 `DQE_ROW_CONTRACT_ERROR`，导出完整性失败抛出 `SourceRangeError`。

## 关键不变量

- `source-program` 内部核心（`core.ts` / `read.ts` / `read-sources.ts`）保持无环单向依赖，不反向导入适配层或 UI/Svelte 模块。
- 内嵌 `inline` 数据源永不走数据网关；候选校验失败（`candidateRejected`）严禁被缓存或回退到历史快照。
- 诊断上下文（`export-diagnostics.ts`）严格脱值，只记录组件与数据源声明路径，不写入业务数据行或筛选值。

## 验证测试

- `packages/data-execution/tests/source-candidate-window.test.ts`、`packages/data-execution/tests/source-candidates.test.ts`
- `packages/data-execution/tests/table-slot-search.test.ts`、`packages/data-execution/tests/table-slot-search-batches.test.ts`
- `packages/data-execution/tests/export-diagnostics.test.ts`、`packages/data-execution/tests/ordinary-screen-progress.test.ts`
- `packages/data-execution/tests/paged-join.test.ts`、`packages/data-execution/tests/paged-union.test.ts`
