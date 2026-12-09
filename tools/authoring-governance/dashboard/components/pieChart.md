# 组件：饼图 / 环图（`pieChart`）

- **必需配置**：`data.main` + `props.categoryField` + `props.valueField`（或常量 `value`，二者互斥）。
- **适用边界与降级**：仅 `2~8` 类、全部非负且结果全量完整时使用 `pieChart`；类别 `> 8`、含负值或 Top N 截断改用 `barChart(horizontal: true)` 或 `table`。禁止在字段绑定使用 `match`。
- **环图与排序**：`ring: "55%"` 切换为环形图；`sort` / `categoryOrder` 控制扇区排序；`labelLine: false` 隐藏引线。
- **表格图例**：`legend: { type: "table", columns: [{ label, field }] }`，其中 `columns[].field` 必须在 `data.main` 字段契约中已声明；需要条件色时配 `colorRule`。
- **与 `categoryBreakdown` 联动**：二者绑定同一 `categoryField` 时色点按类别取值一致取色，不按行序取色。
