# 范式：多槽置顶汇总与选择器搜索表（`pinned-summary-table`）

- 基线：`golden-multi-slot-pinned-table`（``scripts/cli.mjs scaffold`` `kind:"pinned-summary"`）。
- 对齐清单：
  1. 多数据槽：`table.data` 声明 `main`（后端分页）+ `summary`（完整汇总 `resultScope:"complete"`）。
  2. 独立置顶行：`props.pinnedTop:{"data":"summary"}`，列用 `columns[].pinnedTop.field` 绑定汇总字段。
  3. 选择器单字段搜索：`toolbar.search.options` + `defaultValue`，每项对应真实 `queryField`。
  4. 指标型 DQE 绑 `period` 须保留 `filter.time`。关联 `specs/data-sources`、`components/table`。
