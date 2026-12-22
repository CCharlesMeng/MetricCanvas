# 范式：商业市场多币种、级联筛选与 CAGR 趋势页（`charts-and-filters`）

- 基线：`golden-dashboard-charts-and-filters`（行权红线柱线双轴配 `golden-ioc-governance-efficiency-board`）。
- 要点：
  - 单月截止点 `timePoint(granularity:"month", disableFuture:true)` 绑 `target:"timePoint"`；币种 `display:"tabs"` 单选 + `money(CNY/USD)` + `byFilter` + `numberRange.units(clearOnChangeOf)`；地区部→代表处动态级联用 `candidateContext(reconcile:"clear")`。
  - 首排 `plain` 4 张 `metricCard(span:3)`（含 `progress` 进度环、`cagr` 派生增速、`colorRule`），中段默认容器并排 `lineChart(7, dualAxis:true, smooth:true, areaGradient:true)` + `pieChart(5, ring:"58%", legend.type:"table")`。
  - 底部 `card` 满宽 `table`：`compute:[{op:"cagr"}]` + `defaultSort:[{field:"region-dept",direction:"asc",order:"region-dept"}]` + 币种动态列与红绿趋势箭头。
  - 条件显隐：布尔用 `part:"value"` + `eq`；多语言在根级声明 `i18n:{defaultLocale:"zh-CN",locales:{"en-US":{messages:{...}}}}`。关联 `specs/filters-and-params`、`specs/formats-and-conditions`。
