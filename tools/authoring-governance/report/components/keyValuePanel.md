# 组件：键值面板（`keyValuePanel`）

- **必需配置**：`data.main` + `props.items[]`（至少 1 项，每项含 `label` 与 `field`；可选标题 `title` 与图标 `titleIcon`）。
- **列数与形态**：`columns` 支持 `1 | 2 | 3 | 4 | 6` 列；`variant` 支持 `counterStrip`、`detailSummary`、`detailNormMatrix`。
- **单行语义**：默认读取 `data.main` 首行记录展示关键指标进度与属性（详见 `schemas/components/keyValuePanel`）。
