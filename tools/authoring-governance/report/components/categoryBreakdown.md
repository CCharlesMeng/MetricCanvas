# 组件：分类明细（`categoryBreakdown`）

- **必需配置**：`data.main` + `props.categoryField` + `props.columns[]`（至少 1 列度量）。
- **色点与排版**：`swatches: true` 开启类别色点；`categoryLabel` 自定义首列标题（设 `false` 可隐藏）；`variant: "compactList"` 用于高密度报告摘要。
