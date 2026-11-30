# 范式：图表联动与多语言页（Charts, Filters & i18n）

- L1 黄金示例：[golden-dashboard-charts-and-filters.json](../examples/golden-dashboard-charts-and-filters.json)
- 关键结构：双轴柱线图 `dualAxis:true` 要求每条系列声明 `axis:"primary"|"secondary"` 且字段契约含 `unit`；饼图表格图例用 `legend:{type:"table",columns}`；条件显隐用 `visibleWhen`；顶层 `i18n` 仅提供文案词典。
- 关联规则：`components/chart.md`、`specs/filters-and-params.md`、`specs/formats-and-conditions.md`
