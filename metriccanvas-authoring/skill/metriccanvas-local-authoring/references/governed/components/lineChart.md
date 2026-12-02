# 组件：折线图（`lineChart`）

- **必需配置**：`data.main` + `props.xField`（不是 `categoryField`）+ `props.series[]`（可选 `title`）。
- **双轴折线**：声明 `dualAxis: true` 时由系列顺序自动分配左右轴（**不要**在 `lineChart.props.series[]` 上写 `axis`，那是 `barChart` 专属字段），且各系列对应度量字段契约须声明 `unit`。
- **样式与交互开关**：`smooth`（平滑曲线）、`areaGradient`（面积渐变）、`stacked`、`showPointLabels`、`showValueLabels`、`hideYAxis`、`categoryLabels`、`actions`、`echartsOption`（子结构查 `schemas/components/lineChart`）。
- **常量参考线**：系列可用常量 `value` 替代 `field`，空数据时配合 `emptyBehavior: "showConstants"` 保留基线。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`lineChart`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/lineChart")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `emptyBehavior` | 否 | "default" \| "showConstants" |
| `echartsOption` | 否 | EChartsOption |
| `xField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `series` | 是 | (object { field, value, tooltip, label, … } \| object { field, value, format, unit, … })[] |
| `smooth` | 否 | boolean |
| `areaGradient` | 否 | boolean |
| `stacked` | 否 | boolean |
| `dualAxis` | 否 | boolean |
| `showPointLabels` | 否 | boolean |
| `categoryLabels` | 否 | object { mode, rotate } |
| `showValueLabels` | 否 | boolean |
| `hideYAxis` | 否 | boolean |
| `actions` | 否 | ComponentAction[] |

### 高频嵌套结构

#### `props.series[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `field` | 条件 | FieldBinding (string \| { field, format?, ... }) |
| `tooltip` | 否 | object { colorRule } |
| `label` | 否 | TextValue (string \| ref) |
| `visibleWhen` | 否 | Condition |
| `unit` | 否 | TextValue (string \| ref) |
| `value` | 条件 | number \| null |
| `format` | 否 | "text" \| "number" \| "number-0" \| "number-1" \| "number-signed" \| "number-1-signed" \| …（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared） |
| `currency` | 否 | "CNY" \| "USD" |
| `missingText` | 否 | string |

### 最小合法组件 JSON 片段

```json
{
  "id": "monthly-trend",
  "type": "lineChart",
  "layout": {
    "span": 6
  },
  "data": {
    "main": "monthly-series"
  },
  "props": {
    "title": "月度趋势",
    "xField": "month",
    "series": [
      {
        "field": "amount",
        "label": "金额"
      }
    ]
  }
}
```
<!-- AUTO-GENERATED-SCHEMA-REF:END -->
