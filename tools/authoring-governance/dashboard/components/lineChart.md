# 组件：折线图（`lineChart`）

- **必需配置**：`data.main` + `props.xField`（不是 `categoryField`）+ `props.series[]`（可选 `title`）。
- **双轴折线**：声明 `dualAxis: true` 时由系列顺序自动分配左右轴（**不要**在 `lineChart.props.series[]` 上写 `axis`，那是 `barChart` 专属字段），且各系列对应度量字段契约须声明 `unit`。
- **样式与交互开关**：`smooth`（平滑曲线）、`areaGradient`（面积渐变）、`stacked`、`showPointLabels`、`showValueLabels`、`hideYAxis`、`categoryLabels`、`actions`、`echartsOption`（子结构查 `schemas/components/lineChart`）。
- **常量参考线**：系列可用常量 `value` 替代 `field`，空数据时配合 `emptyBehavior: "showConstants"` 保留基线。
