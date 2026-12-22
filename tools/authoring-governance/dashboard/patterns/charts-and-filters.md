# 范式：商业市场多币种、级联筛选与 CAGR（`charts-and-filters`）

- 基线：`golden-dashboard-charts-and-filters`（行权红线双轴见 `golden-ioc-governance-efficiency-board`）。
- 要点：
  - `timePoint(granularity:"month",disableFuture:true)` 绑 `target:"timePoint"`；币种 `display:"tabs"` + `money(CNY/USD)` + `byFilter` + `numberRange.units(clearOnChangeOf)`；地区部→代表处级联用 `candidateContext(reconcile:"clear")`。
  - 首排 `plain` 2 张 `metricCard(span:6)`（`progress` 进度环、`cagr`、反转 `colorRule`），中段默认容器并排 `lineChart(7,dualAxis:true,smooth:true,areaGradient:true)` + `pieChart(5,ring:"58%",legend.type:"table")`。
  - 底部 `card` 满宽 `table`：`defaultSort:[{field:"region-dept",direction:"asc",order:"region-dept"}]` + 币种动态列与趋势箭头。
  - 条件显隐用 `part:"value"` + `eq`；双语写根级 `i18n:{defaultLocale:"zh-CN",locales:{"en-US":{messages:{...}}}}`。关联 `specs/filters-and-params`、`specs/formats-and-conditions`。
