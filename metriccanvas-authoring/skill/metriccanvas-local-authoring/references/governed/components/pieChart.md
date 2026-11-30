# 组件：饼图 / 环图（`pieChart`）

- **必需配置**：`data.main` + `props.categoryField` + `props.valueField`（或常量 `value`，二者互斥）。
- **环图与排序**：`ring: true` 切换为环形图；`sort` / `categoryOrder` 控制扇区排序；`labelLine: false` 隐藏引线。
- **表格图例**：`legend: { type: "table", columns: [{ label, field }] }`，其中 `columns[].field` 必须在 `data.main` 的字段契约中已声明；需要条件色时配 `colorRule`。
- **与 `categoryBreakdown` 联动**：二者绑定同一 `categoryField` 时色点按类别取值一致取色，不按行序取色。
