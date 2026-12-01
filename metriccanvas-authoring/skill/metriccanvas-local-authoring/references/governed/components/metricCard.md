# 组件：指标卡（`metricCard`）

- **默认形态**：`variant: "primaryDetail"`，可选 `title` 与 `secondaryTitle`；`rows` 放主指标，次级同比/环比放 `secondaryRows`；双栏排布用 `panelLayout`。
- **达成进度条/环**：`progress: { valueField, label?, ringPercent? }`（`ringPercent` 范围 `0–100`）。
- **行级变化与页签联动**：行内 `changes` 跟随主指标着色；趋势箭头开 `showTrendArrows`；行级点击切页签写 `rows[].action: { on: "click", selectTab: { componentId, tabId } }`，整卡级动作写 `props.actions`。
- **指标定义气泡**：卡级使用 `tipCode`（配 `progress` 或多元素时须同时提供非空 `props.title`；不要写成 `definitionTip`）。
- **子属性完整字典**：按需查 `schemas/components/metricCard`。
