# 组件：饼图 / 环图（`pieChart`）

- **必需配置**：`data.main` + `props.categoryField` + `props.valueField`（或常量 `value`，二者互斥；可选 `title`）。
- **环图半径（易错）**：`ring` 必须填两位以内百分比字符串（如 `ring: "60%"`，**严禁填布尔值 `true`**）；紧凑环图可配 `variant: "compactRing"`；`sort` / `categoryOrder` 控制扇区排序；`labelLine: false` 隐藏引线。
- **表格图例**：`legend: { type: "table", columns: [{ label, field }] }`，其中 `columns[].field` 必须在 `data.main` 字段契约中已声明。
- **与 `categoryBreakdown` 色点联动**：二者绑定同一数据源同一 `categoryField` 时色点按类别取值自动一致着色（扇区数建议 `≤ 8` 且无负数）。
- **常量分支与进阶属性**：静态常量 `value` 模式支持 `format`、`unit`、`currency`、`missingText`、`emptyBehavior`；交互与受控扩展支持 `actions`、`echartsOption`（详见 `schemas/components/pieChart`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`pieChart`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/pieChart")`。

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
