# 组件：明细排行榜卡（`rankingDetailCard`）

- **必需配置**：`data.main` + `props.nameField` + `props.valueField`（可选卡片标题 `title` 与点击动作 `actions`）。
- **丰富字段**：支持 `changeField`、`badgeFields`（最多 2 个）、`descriptionField`、`semanticDescriptionField`（受控语义 HTML）及 `details`（绑定 `recordList` 嵌套明细字段）。
- **外观参数**：`variant: "report"` 用于报告排版风格；`metricLabel` 标注主指标名；`tone: "positive"|"negative"|"neutral"` 控制语义色调（详见 `schemas/components/rankingDetailCard`）。
