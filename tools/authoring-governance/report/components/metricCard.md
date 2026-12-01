# 组件：指标卡（`metricCard`）

- **默认形态**：`variant: "primaryDetail"`，可选 `title`、`secondaryTitle` 与双栏 `panelLayout`；`rows` 放主指标，次级同比/环比放 `secondaryRows`。
- **达成进度条/环**：`progress: { valueField, label?, ringPercent? }`（`ringPercent` 范围 `0–100`）。
- **着色、气泡与动作**：行内 `changes` 跟随主指标着色；趋势箭头开 `showTrendArrows`；指标定义气泡写 `tipCode`（配多元素时须带非空 `title`）；点击跳转配 `actions`（详见 `schemas/components/metricCard`）。
