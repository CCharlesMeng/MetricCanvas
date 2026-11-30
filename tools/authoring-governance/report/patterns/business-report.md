# 范式：标准业务经营分析报告

- L1 黄金示例：[golden-report-business-overview.json](../examples/golden-report-business-overview.json)
- 拓扑顺序：`reportHeader`（含期间筛选与 PNG/PDF 导出）→ 经营概览（`aiSummary` + `metricCard`）→ 趋势与结构（双轴 `barChart` + `pieChart` + 本地分页 `table` + `semanticHtml` 口径说明）。
- 关联规则：`components/reportHeader.md`、`components/aiSummary.md`、`specs/formats-and-conditions.md`
