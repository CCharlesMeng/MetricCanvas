# 范式：纯年度跨源聚合与多槽置顶汇总表（`pinned-summary-table`）

- 基线：`golden-multi-slot-pinned-table`（``scripts/cli.mjs scaffold`` `kind:"pinned-summary"`）。
- 对齐清单：
  1. 纯年度期间与跨源聚合：`periodModes:["year"]`；双完整 DQE 源（上游 `sum` 字段声明 `collapsible:true`）经无行 `inline` 载体执行 `unionKeys` → `joinAggregate` → `grandTotal` → `delta` → `ratio`。
  2. 同位图表切换：`tabContainer` 外层分区用 `container:"plain"`，在柱状图与带 `rateBar` 的汇总表间切换。
  3. 独立汇总置顶行：`table.data` 声明 `main`（后端分页）+ `summary`（完整汇总 `resultScope:"complete"`），配 `props.pinnedTop:{"data":"summary","followFilters":true}` 及列级 `pinnedTop.field`。
  4. 选择器单字段搜索：`toolbar.search.options` + `defaultValue`，每项对应真实 `queryField`。关联 `specs/data-sources`、`components/table`。
