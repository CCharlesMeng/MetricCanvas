# 拓扑：折线趋势、仪表盘与键值摘要（`line-gauge-summary`）

- **唯一黄金示例**：`examples/golden-dashboard-line-gauge-kv.json`
- **适用信号**：需要时间序列折线趋势（`lineChart`）、单值达成仪表盘（`gauge`）、结构化键值面板（`keyValuePanel`）及数据源驱动综述文案（`fieldText`）。
- **结构要点**：
  - 顶部 `fieldText` 绑定汇总源文本字段展示阶段综述（`variant: "narrativeProgress"`）。
  - 中段按 8:4 并排双轴折线图 `lineChart`（`xField` + `dualAxis: true`，系列不写 `axis`，度量字段均声明 `unit`）与 `gauge`（`valueField` + `min`/`max`）。
  - 底部 `keyValuePanel` 以 `columns: 3` 呈现单行汇总属性。
- **边界**：`lineChart` 横轴属性是 `xField`（与 `barChart.categoryField` 区分）；多行维度明细请改用 `table` 或 `categoryBreakdown`。
