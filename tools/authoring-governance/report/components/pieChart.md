# 组件：饼图 / 环图（`pieChart`）

- **高频调图**：图例/配色/环径/圆心等样式调整优先调用 `chart.patch`。
- **必需配置**：`data.main` + `props.categoryField` + `props.valueField`（或常量 `value`，二者互斥）。
- **适用边界与降级**：仅 `2~8` 类、全部非负且结果全量完整时使用 `pieChart`；类别 `> 8`、含负值或 Top N 截断改用 `barChart(horizontal: true)` 或 `table`。禁止在字段绑定使用 `match`。
- **环图与排序**：`ring: "55%"` 切换为环形图（须为百分比字符串，禁填布尔值）；`sort` / `categoryOrder` 控制扇区排序；`labelLine: false` 隐藏引线。
- **表格图例**：`legend: { type: "table", position: "right", columns: [{ label, field }] }`，在环图旁呈现同色多度量明细，`columns[].field` 必须是 `data.main` 中 `role: "measure"` 的数值字段（类别名称列由 `categoryField` 自动展示，不可把 `dimension` 放进 `columns`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`pieChart`）

> 由 `deriveProfileAuthoringSchema`（`report` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/pieChart")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `valueField` | 条件 | FieldBinding (string \| { field, format?, ... }) |
| `sort` | 否 | "asc" \| "desc" |
| `categoryOrder` | 否 | (string \| number \| boolean \| null)[] |
| `legend` | 否 | object { type, position, categoryLabel, columns } |
| `title` | 否 | TextValue (string \| ref) |
| `emptyBehavior` | 否 | "default" \| "showConstants" |
| `echartsOption` | 否 | EChartsOption |
| `variant` | 否 | "compactRing" |
| `categoryField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `ring` | 否 | string |
| `labelLine` | 否 | boolean |
| `actions` | 否 | ComponentAction[] |
| `value` | 条件 | number \| null |
| `format` | 否 | "text" \| "number" \| "number-0" \| "number-1" \| "number-signed" \| "number-1-signed" \| …（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared） |
| `unit` | 否 | TextValue (string \| ref) |
| `currency` | 否 | "CNY" \| "USD" |
| `missingText` | 否 | string |

### 高频嵌套结构

#### `props.legend`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `type` | 是 | "table" |
| `position` | 否 | "left" \| "right" |
| `categoryLabel` | 否 | TextValue (string \| ref) |
| `columns` | 是 | (object { label, field, unit, align, … } \| object { label, value, format, unit, … })[] |

### 最小合法组件 JSON 片段

```json
{
  "id": "share-pie",
  "type": "pieChart",
  "layout": {
    "span": 6
  },
  "data": {
    "main": "region-summary"
  },
  "props": {
    "title": "占比分布",
    "categoryField": "region",
    "valueField": "amount"
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
