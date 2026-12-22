# 拓扑：折线趋势、进度环卡与横排摘要（`line-gauge-summary`）

- 基线：`examples/golden-dashboard-line-gauge-kv.json`（`lineChart` + `metricCard(primaryDetail + progress)` + `metricCard(compactStrip)` + `fieldText`）。
- 结构：
  - 顶部 `fieldText(variant:"narrativeProgress")` 展示阶段综述。
  - 中段 `8:4` 并排双轴 `lineChart`（`xField` + `dualAxis:true`，系列不写 `axis`，度量声明 `unit`）与带 `progress` 的 `metricCard`。
  - 底部 `metricCard(compactStrip)` 横排等分展示 3 项汇总指标。
- 边界：`lineChart` 横轴为 `xField`（区别于 `barChart.categoryField`）；多行维度明细用 `table`。
