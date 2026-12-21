# 拓扑：折线趋势、进度环指标卡与横排摘要（`line-gauge-summary`）

- **唯一黄金示例**：`examples/golden-dashboard-line-gauge-kv.json`
- **适用信号**：需要时间序列折线趋势（`lineChart`）、达成率进度环指标卡（`metricCard(primaryDetail + progress)`）、多指标横排内部分割卡（`metricCard(compactStrip)`）及数据源驱动综述文案（`fieldText`）。
- **结构要点**：
  - 顶部 `fieldText` 绑定汇总源文本字段展示阶段综述（`variant: "narrativeProgress"`）。
  - 中段按 8:4 并排双轴折线图 `lineChart`（`xField` + `dualAxis: true`，系列不写 `axis`，度量字段均声明 `unit`）与带 `progress` 进度环的 `metricCard(primaryDetail)`。
  - 底部 `metricCard(compactStrip)` 横排等分展示 3 项核心汇总指标并自动带内部虚线分割。
- **边界**：`lineChart` 横轴属性是 `xField`（与 `barChart.categoryField` 区分）；多行维度明细请改用 `table`。
