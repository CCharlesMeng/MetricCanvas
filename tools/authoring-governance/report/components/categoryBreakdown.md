# 组件：分类明细（`categoryBreakdown`）

- **必需配置**：`data.main` + `props.categoryField` + `props.columns[]`（至少 1 列度量；可选 `title`）。
- **色点与排版**：与同源同 `categoryField` 的 `pieChart` 配对时开启 `swatches: true`；`categoryLabel` 自定义首列标题（设 `false` 可隐藏）；`variant: "compactList"` 用于高密度报告摘要（详见 `schemas/components/categoryBreakdown`）。
