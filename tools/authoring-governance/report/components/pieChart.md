# 组件：饼图 / 环图（`pieChart`）

- **必需配置**：`data.main` + `props.categoryField` + `props.valueField`（或常量 `value`，二者互斥；可选 `title`）。
- **环图半径（易错）**：`ring` 必须填两位以内百分比字符串（如 `ring: "60%"`，**严禁填布尔值 `true`**）；紧凑环图配 `variant: "compactRing"`；`sort` / `categoryOrder` 控制扇区排序；`labelLine: false` 隐藏引线。
- **表格图例与色点配对**：`legend: { type: "table", columns: [{ label, field }] }`；与同源同 `categoryField` 的 `categoryBreakdown(swatches:true)` 自动同步颜色。
- **常量分支与进阶属性**：支持 `format`、`unit`、`currency`、`missingText`、`emptyBehavior`、`actions`、`echartsOption`（详见 `schemas/components/pieChart`）。
