# 页面取数编排器（`runtime/orchestrator`）

纯 TypeScript 页面级数据编排引擎（无 Svelte / DOM 依赖），依据页面数据源依赖图、筛选门控与激活作用域驱动 `SourceProgram` 执行并分发 `DataSnapshot`。

同一数据流的订阅者共享当前取数会话。每个退订句柄只执行一次。最后一个订阅者退出时，先断开数据流与旧会话的关联，再中止请求。网关收到中止通知后即使同步重新订阅，也会得到新会话。旧的退订句柄和晚到结果都不能影响新会话。

## 入口与模块清单

- `../orchestrator.ts`：`orchestrate` 入口，编译页面数据源、初始化默认筛选或接入 `FilterState`，向外暴露 `PageSnapshotStream`。
- `orchestrator-session.ts`：`startOrchestratorSession`，创建 `SourceProgram` 与各查询源的 `TableSession`，协调生命周期订阅与销毁清理。
- `execution-cycle.ts`：响应筛选与 Tab 激活变更，调用 `../table/filter-reset-policy.ts` 统一判定表格重置与失效集合，计算 `reconcileSessionColumns` / `reconcileSessionDemand`，并执行 `refetchSources`。每个根的读取一起捕获令牌、代次、初始快照与刷新方式，发布前仍按该次读取的令牌和取消信号核验。
- `snapshots.ts`：执行启动快照与内嵌初始行回填、计算阶段算子求值（`computedSnapshots`）、订阅方异常隔离（`notifySnapshotSubscriber`）、进度节流发布与 `ScreenProgress` 更新。
- `helpers.ts`：编排上下文选择器，包括需求作用域判定（`demandedSourceIds`）、门控状态检查（`isSourceGated`）、表视图捕获与投影缓存键。
- `types.ts`：`PageSnapshotStream`、`OrchestratorOptions`、`OrchestratorSessionContext` 等编排契约定义。

## 核心数据流与关键不变量

1. 仅对当前可见作用域且未受未就绪筛选阻塞的数据源发起执行；依赖查询结果绑定或计算阶段的下游按拓扑就绪后触发。
2. 每次重查分配单调递增请求代次与 `AbortController`；过期或已退订响应一律丢弃，不覆盖最新状态。
3. 默认状态命中有效内嵌初始行时直接用于首次呈现且免发查询；`loading` / `error` 状态不触发下游错误吞没。

## 验证与页面试验场样例

- 单测：`packages/engine/runtime/tests/orchestrator.test.ts`、`packages/engine/runtime/tests/orchestrator-concurrency.test.ts`、`packages/engine/runtime/tests/conditional-demand.test.ts`
- 页面样例：`/pages/conditional-query-demand`、`/pages/tab-mixed-content`、`/pages/ioc-header-demo`

## 诊断会话

`orchestrator-session.ts` 按流绑定并释放读取器。`setDataInspector` 只切换观察端口，新读取器可见已有快照状态，不回填此前的执行记录。`execution-cycle.ts` 在根源重查时清除旧证据，按有效代次接收执行事实。`snapshots.ts` 从屏幕快照与原始失败共同判定当前异常。面板开关不参与取数需求、流的订阅计数或缓存键。

执行记录按首次加载、刷新、筛选、激活和视图变化保留触发来源及代次。组合成员的错误按根源归集，已恢复的结果保留告警。刷新只清理受影响源，销毁与撤权时注销取数程序的诊断关联。
