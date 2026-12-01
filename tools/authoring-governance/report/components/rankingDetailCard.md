# 组件：明细排行榜卡（`rankingDetailCard`）

- **必需配置**：`data.main` + `props.nameField` + `props.valueField`（可选 `title` 与 `actions`）。
- **丰富字段**：支持 `changeField`、`badgeFields`（最多 2 个）、`descriptionField`、`semanticDescriptionField`（受控语义 HTML）及 `details`（嵌套明细字段）。
- **报告形态**：`variant: "report"` 适配报告排版；`metricLabel` 标注主指标名；`tone: "positive"|"negative"|"neutral"` 表达语义倾向（详见 `schemas/components/rankingDetailCard`）。
