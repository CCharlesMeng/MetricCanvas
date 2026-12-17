# 统一运行时的候选值会话

`index.ts` 导出 `dimension-values.ts` 的 `createDimensionValuesLoader`。加载器通过数据网关读取维度或筛选候选，发布按槽位索引的完整快照。筛选值和候选门控由 [筛选状态](filter-state/README.md) 管理，页面取数编排见 [页面取数编排器](orchestrator/README.md)（会话入口 `orchestrator/orchestrator-session.ts`），表头候选与表格会话见 [表格运行时](table/README.md)（`table/table-session.ts` 与 `table/column-candidates/column-candidate-session.ts`）。

- 同一槽位内，普通加载复用相同约束的请求或结果。强制重读即使约束相同也会替换当前请求。不同槽位互不取消。
- 替换请求或标记不可用时先取得槽位，再中止旧请求。若中止回调同步发起下一次读取或销毁会话，较早的调用不得继续发请求或发布状态。
- 订阅方同步触发新快照后，其余订阅方只接收最新的完整快照。过期回执不得更新缓存和当前状态。

普通维度回执中的值、标签及可选父值应为字符串。重复值按首次出现的顺序展示并采用最后一个标签。非法数据以不含原值的结构错误返回。带筛选声明的候选另按声明检查重复值与层级。

运行 `pnpm exec vitest run packages/engine/runtime/tests/dimension-values.test.ts`。页面试验场可用 `/pages/ioc-header-demo` 检查切换筛选时的候选显示。
