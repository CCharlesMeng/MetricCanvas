# 组件：折线图（`lineChart`）

- **必需配置**：`data.main` + `props.xField`（不是 `categoryField`）+ `props.series[]`（可选 `title`）。
- **双轴折线**：声明 `dualAxis: true` 时由系列顺序自动分配左右轴（**不要**写 `axis`），且各系列对应度量字段契约须声明 `unit`。
- **样式与可选属性**：`smooth`、`areaGradient`、`stacked`、`showPointLabels`、`showValueLabels`、`hideYAxis`、`categoryLabels`、`emptyBehavior`、`actions`、`echartsOption`（详见 `schemas/components/lineChart`）。
