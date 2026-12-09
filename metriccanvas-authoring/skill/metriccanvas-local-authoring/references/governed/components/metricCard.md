# 组件：指标卡（`metricCard`）

- **默认形态**：`variant: "primaryDetail"`，`rows` 放单主指标，次级同比/环比放 `secondaryRows`；同级多个主指标默认各自成卡。
- **行级变化与配色**：需要变化值跟随各自主指标时使用行内 `changes`；条件色用 `valueColorRule` / `changeVisibility`；趋势箭头用 `showTrendArrows`。
- **指标定义气泡**：卡级或行级统一使用 `tipCode`（不是 `definitionTip`）。
- **多槽与联动**：支持 `data.compare` / `data.target` 多数据槽，支持 `actions`（`navigate` 下钻）以及主指标行 `rows[].action` / 子指标 `changes[].action`（`selectTab` 切页签、`filterTable: { componentId, field, values }` 不跳转同步目标表格表头筛选、`scrollTo: "<id>"` 页内锚点滚动定位到组件或分区 ID，三者可单独或组合使用，非空数值可点击；创作期应避免组件 ID 与分区 ID 同名）。
- **数值格式**：统一在结果字段 `defaultFormat` 或 `valueField: { field, format }` 声明，参考 `specs/formats-and-conditions.md`。
