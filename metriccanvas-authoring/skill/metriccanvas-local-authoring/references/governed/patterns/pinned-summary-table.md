# 范式：多槽置顶汇总与选择器搜索表（Pinned Summary Table）

> 拓扑特征：主明细表走后端分页查询，同时顶部固定展示来自独立汇总数据源的一行总计/大区汇总，并按选定字段选择器执行单字段搜索。

## 1. 权威参考

- L1 黄金示例：[golden-multi-slot-pinned-table.json](../examples/golden-multi-slot-pinned-table.json)（脚手架 ``scripts/cli.mjs scaffold`` 传 `kind: "pinned-summary"`）

## 2. 跨节点对齐清单（4 处必须一致）

1. **多数据槽绑定**：`table.data` 同时声明 `main`（后端分页明细源）与命名汇总槽（如 `summary`，完整汇总源 `resultScope: "complete"`）。
2. **独立置顶行**：表格 `props.pinnedTop` 指向汇总槽（`{"data": "summary"}`），并在各列通过 `columns[].pinnedTop.field` 显式绑定该槽的对应汇总字段。
3. **选择器单字段搜索**：使用 `toolbar.search.options` 与 `defaultValue` 声明显式搜索选项（区别于 `toolbar.search.fields` 的固定字段集合搜索），每项 `field` 对应真实存在 `queryField` 的页面字段。
4. **期间查询体完整**：使用指标型 DQE 且 `filterBindings.period = {"target": "time"}` 时，查询体必须保留显式 `filter.time` 结构。

## 3. 关联规则

- 数据源模型选型边界：`specs/data-sources.md`
- 表格列/固定列/导出配置：`components/table.md`
