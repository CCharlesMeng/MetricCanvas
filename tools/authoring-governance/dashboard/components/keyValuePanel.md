# 组件：键值面板（`keyValuePanel`）

- **必需配置**：`data.main` + `props.items[]`（至少 1 项，每项含 `label` 与 `field`）。
- **列数与形态**：`columns` 支持 `1 | 2 | 3 | 4 | 6` 列网格；`variant` 支持 `counterStrip`、`detailSummary`、`detailNormMatrix`。
- **单位与格式**：单项可覆盖 `unit` 或 `field: { field, format }`；`titleIcon: "reward"` 可选标题图标。
- **单行语义**：面板默认读取 `data.main` 首行记录展示关键属性；多行维度分布改用 `categoryBreakdown` 或 `table`。
