# 组件：排行榜卡（`rankingCard`）

- **必需配置**：`data.main` + `props.nameField` + `props.valueField`（可选标题 `title`、变化字段 `changeField` 与点击动作 `actions`）。
- **与 `rankingDetailCard` 区分**：`rankingCard` 仅展示简洁条目名称、主值与变化值；需要徽章、点评说明或嵌套子明细时改用 `rankingDetailCard`。
- **排序约定**：卡片按数据源已返回行序展示，排序应在查询 `order_by_field` 或上游数据阶段完成（详见 `schemas/components/rankingCard`）。
