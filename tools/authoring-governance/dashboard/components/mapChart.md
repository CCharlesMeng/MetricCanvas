# 组件：区域地图（`mapChart`）

- **必需配置**：`data.main` + `props.map`（`"china"` | `"world"`）+ `props.nameField` + `props.valueField`（或 `value`）。
- **地名对齐**：区域名须匹配产品底图标准地名，差异别名通过 `props.nameMap` 映射，或在页面根级声明 `mapOverrides`。
- **层级下钻联动**：`props.hierarchyFilter` 必须指向顶层 `type: "hierarchy"` 筛选器，并配套 `levelField` / `parentField` / `codeField` 与 `levelMaps`。
- **色阶与提示**：分段色阶用 `legend: { title, bands: [...] }`（至少 2 档）；悬停展示用 `tooltipFields` 或 `tooltipRows`，点位标签用 `pointLabel`，散点用 `scatter: "point"|"effect"`。
- **铺底层与概览**：`variant: "regionalOverview"` 搭配 `layout.layer: "backdrop"` 时，由统一运行时自动计算安全区。
