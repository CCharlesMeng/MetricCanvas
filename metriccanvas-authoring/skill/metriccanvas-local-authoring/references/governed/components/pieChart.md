# 组件：饼图 / 环图（`pieChart`）

- **必需配置**：`data.main` + `props.categoryField` + `props.valueField`（或常量 `value`，二者互斥；可选 `title`）。
- **环图半径（易错）**：`ring` 必须填两位以内百分比字符串（如 `ring: "60%"`，**严禁填布尔值 `true`**）；紧凑环图可配 `variant: "compactRing"`；`sort` / `categoryOrder` 控制扇区排序；`labelLine: false` 隐藏引线。
- **表格图例**：`legend: { type: "table", columns: [{ label, field }] }`，其中 `columns[].field` 必须在 `data.main` 字段契约中已声明。
- **与 `categoryBreakdown` 色点联动**：二者绑定同一数据源同一 `categoryField` 时色点按类别取值自动一致着色（扇区数建议 `≤ 8` 且无负数）。
- **常量分支与进阶属性**：静态常量 `value` 模式支持 `format`、`unit`、`currency`、`missingText`、`emptyBehavior`；交互与受控扩展支持 `actions`、`echartsOption`（详见 `schemas/components/pieChart`）。
