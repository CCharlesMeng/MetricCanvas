# 范式：图表联动、单月/币种切换与多语言（`charts-and-filters`）

- 基线：`golden-dashboard-charts-and-filters`（行权红线配 `golden-ioc-governance-efficiency-board`）。
- 要点：
  - 单月截止点 `timePoint(granularity:"month", disableFuture:true)` 绑 `target:"timePoint"`；币种 `display:"tabs"` 单选 + `money(CNY/USD)` + `byFilter` + `numberRange.units(clearOnChangeOf)`。
  - 双轴柱线图 `barChart(dualAxis:true)`：每系列声明 `kind:"bar"|"line"`、`axis:"primary"|"secondary"`，字段带 `unit`，禁 `order`。
  - 饼图 `pieChart`：`ring:"55%"`（禁布尔），表格图例 `legend:{type:"table",columns}`。
  - 条件显隐：维度用 `part:"values"` + `containsAny`，布尔用 `part:"value"` + `eq`；多张 `compositeCard` 各自独立 `filterId`。
  - 多语言：根级 `i18n:{defaultLocale:"zh-CN",locales:{"en-US":{messages:{...}}}}`。关联 `specs/filters-and-params`、`specs/formats-and-conditions`。
