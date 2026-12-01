# 组件：分类明细（`categoryBreakdown`）

- **必需配置**：`data.main` + `props.categoryField` + `props.columns[]`（至少 1 列度量；可选卡片标题 `title`）。
- **色点联动约束**：仅当同页存在绑定**同一数据源同一 `categoryField`** 的 `pieChart` 时才可开 `swatches: true`；无配对饼图时禁止声明 `swatches`。
- **列与紧凑形态**：`categoryLabel` 自定义首列标题（设 `false` 可隐藏列头）；`variant: "compactList"` 用于高密度明细（详见 `schemas/components/categoryBreakdown`）。
