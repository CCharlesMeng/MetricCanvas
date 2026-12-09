# 组件：折线图（`lineChart`）

- **必需配置**：`data.main` + `props.xField`（不是 `categoryField`）+ `props.series[]`。
- **多线合并判据**：同时间轴、同单位、极值量级差 `< 10` 倍且系列 `≤ 6` 条时合并为单张多线图（不拆多张单折线）；`> 6` 条转 Top 5 多线 + 明细表，量级差 `≥ 10` 倍拆图或主图 + 表。
- **长表动态多线**：单源长表声明 `props.seriesField` 指向分类维度、`series` 仅放 `1` 个字段度量，自动去重横轴、动态拆线、缺期补空；严禁在字段绑定上使用 `match`（静态分类合并求和用 `compute.pivot`）。
- **双轴折线**：声明 `dualAxis: true` 时由系列顺序自动分配左右轴（**不要**在 `lineChart.props.series[]` 上写 `axis`，且与 `seriesField` 互斥），各系列对应度量字段契约应声明 `unit`。
- **常用样式开关**：`smooth`（平滑曲线）、`areaGradient`（面积渐变）、`stacked`（仅非负可加总指标）、`showPointLabels`、`showValueLabels`、`hideYAxis`、`categoryLabels`。
- **常量参考线**：系列可用 `value` 替代 `field`（不与 `seriesField` 同用），空数据时配合 `emptyBehavior: "showConstants"` 保留基线。
