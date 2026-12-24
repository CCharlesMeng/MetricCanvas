# 统一运行时的候选值会话

`index.ts` 导出 `dimension-values.ts` 的 `createDimensionValuesLoader`。加载器通过数据网关读取维度或筛选候选，发布按槽位索引的完整快照。筛选值和候选门控由 [筛选状态](filter-state/README.md) 管理，页面取数编排见 [页面取数编排器](orchestrator/README.md)（会话入口 `orchestrator/orchestrator-session.ts`），表头候选与表格会话见 [表格运行时](table/README.md)（`table/table-session.ts` 与 `table/column-candidates/column-candidate-session.ts`）。

- 同一槽位内，普通加载复用相同约束的请求或结果。强制重读即使约束相同也会替换当前请求。不同槽位互不取消。
- 替换请求或标记不可用时先取得槽位，再中止旧请求。若中止回调同步发起下一次读取或销毁会话，较早的调用不得继续发请求或发布状态。
- 订阅方同步触发新快照后，其余订阅方只接收最新的完整快照。过期回执不得更新缓存和当前状态。

普通维度回执中的值、标签及可选父值应为字符串。重复值按首次出现的顺序展示并采用最后一个标签。非法数据以不含原值的结构错误返回。带筛选声明的候选另按声明检查重复值与层级。

运行 `pnpm exec vitest run packages/engine/runtime/tests/dimension-values.test.ts`。页面试验场可用 `/pages/ioc-header-demo` 检查切换筛选时的候选显示。

## 实例级数据诊断

`issueToken(id)` 只在本轮直接失败有效时提供本地对象标记，重查和销毁时失效。受信任工作台可在创建读取器时显式传入单项失败捕获函数。函数只收到标记和本轮查询 JSON，不含 HTTP 头。普通读取和历史无需此函数，也不能由标记换取原文。

`createDataInspector()` 为一个运行实例创建只读入口。将它作为 `dataInspector` 传给运行时，使用 `read()` 获取全部组件（包括没有直接绑定的容器）、当前页面声明的字段名称索引 `fieldLabels`、当前源状态和最近 100 条屏幕取数记录的副本。DQE 返回结构与页面快照结构分别标记。两者都只保留声明字段、类型与计数。订阅回调仅通知变化，需要自行解除订阅。未连接或释放后两个读取方法均返回 `undefined`。

`currentIssues()` 只输出当前直接失败的源及固定错误描述，按源去重。空数组表示当前没有可交接的失败，不能据此判断查询已完成。转交前由调用方核对文档、修订和操作轮次。详见 [读取模型](inspection/model.ts) 与 [会话](inspection/session.ts)。

筛选候选由 `dimension-values.ts` 记录读取结果。列候选与试跑见 [auxiliary.ts](inspection/auxiliary.ts)，完整导出见 [export-snapshots.ts](export-snapshots.ts)。这些读取只追加历史。共享取数程序按实例绑定，撤权后不再接收旧回执。
