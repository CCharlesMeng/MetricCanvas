# 组件：区域地图（`mapChart`）

- **必需配置**：`data.main` + `props.map`（`"china"` | `"world"`）+ `props.nameField` + `props.valueField`（或常量 `value`；可选 `title`）。
- **地名对齐与层级下钻**：区域名须匹配底图标准地名，别名用 `props.nameMap` 或根级 `mapOverrides`；多级下钻用 `hierarchyFilter` + `levelField` / `parentField` / `codeField` / `levelMaps`。
- **色阶、置顶摘要与提示**：分段色阶 `legend: { title, bands: [{ label, from }] }`（仅含 `label` 与下限 `from`，禁写 `min`/`max`/`color`）；地图角标汇总用 `pinnedSummary`；悬停提示用 `tooltipFields` / `tooltipRows`；点位标签 `pointLabel`；散点 `scatter: "point"|"effect"`。
- **铺底层与进阶属性**：`variant: "regionalOverview"` 可配 `layout.layer: "backdrop"`；支持 `actions`、`emptyBehavior`，常量 `value` 分支支持 `format`、`unit`、`currency`、`missingText`（详见 `schemas/components/mapChart`）。
