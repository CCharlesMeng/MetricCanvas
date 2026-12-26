# 组件：柱状图 / 混合柱线图（`barChart`）

- **高频调图**：图例/配色/双轴/参考线等样式调整优先调用 `chart.patch`。
- **必需配置**：`data.main` + `props.categoryField`（不是 `xField`）+ `props.series[]`。
- **竖柱 vs 横向条形**：离散类别 `> 10` 个或最长类目名 `> 6` 个汉字时优先声明 `horizontal: true`。
- **长表动态分组/堆叠**：单源长表声明 `props.seriesField` 指向分类维度、`series` 仅放 `1` 个字段度量，支持分组与 `stacked: true`（仅非负可加总指标）；不与 `dualAxis` / `order` / 混合系列 / `variant` / `aggregate` 同用；严禁在字段绑定使用 `match`。
- **单柱排序**：`order: { field, direction: "asc"|"desc" }`（不是 `categoryOrder` 或 `by`）。
- **混合柱线双轴**：声明 `dualAxis: true` 时，每条系列必须写 `kind: "bar"|"line"` + `axis: "primary"|"secondary"`（不是 `type`/`right`），且所绑度量字段必须在数据源契约声明 `unit`。
- **互斥禁忌**：混合双轴（`dualAxis: true`）或 `seriesField` 不可同时声明 `order`；参考常量线使用 `series[].value`（与 `field` 互斥）。
- **常用开关**：`horizontal`、`stacked`、`rounded`、`showValueLabels`、`showSegmentLabels`、`showStackTotalLabels`、`echartsOption`（仅受控扩展；调整图例位置用 `echartsOption.legend`，如右对齐 `{ "right": 0 }`）。

<!-- AUTO-GENERATED-SCHEMA-REF:START -->
## Schema 真源速查（`barChart`）

> 由 `deriveProfileAuthoringSchema`（`dashboard` 档位）自动派生；完整嵌套定义见 `content.read(topic="schemas", key="components/barChart")`。

### `props` 属性与枚举

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `title` | 否 | TextValue (string \| ref) |
| `emptyBehavior` | 否 | "default" \| "showConstants" |
| `echartsOption` | 否 | EChartsOption |
| `variant` | 否 | "reportForecast" |
| `categoryField` | 是 | FieldBinding (string \| { field, format?, ... }) |
| `seriesField` | 否 | FieldBinding (string \| { field, format?, ... }) |
| `order` | 否 | object { field, direction } |
| `series` | 是 | (object { field, value, tooltip, label, … } \| object { field, value, format, unit, … })[] |
| `stacked` | 否 | boolean |
| `rounded` | 否 | boolean |
| `showSegmentLabels` | 否 | boolean |
| `showStackTotalLabels` | 否 | boolean |
| `horizontal` | 否 | boolean |
| `dualAxis` | 否 | boolean |
| `categoryLabels` | 否 | object { mode, rotate } |
| `showValueLabels` | 否 | boolean |
| `actions` | 否 | ComponentAction[] |

### 高频嵌套结构

#### `props.order`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `field` | 是 | string |
| `direction` | 是 | "asc" \| "desc" |

#### `props.series[]`

| 属性 | 必填 | 类型与合法枚举 |
| :--- | :--- | :--- |
| `field` | 条件 | FieldBinding (string \| { field, format?, ... }) |
| `tooltip` | 否 | object { colorRule } |
| `label` | 否 | TextValue (string \| ref) |
| `visibleWhen` | 否 | Condition |
| `unit` | 否 | TextValue (string \| ref) |
| `kind` | 否 | "bar" \| "line" |
| `axis` | 否 | "primary" \| "secondary" |
| `role` | 否 | "actual" \| "forecast" |
| `stackOrder` | 否 | integer |
| `markerColorRule` | 否 | object { negative, nonNegative } |
| `aggregate` | 否 | "avg" |
| `value` | 条件 | number \| null |
| `format` | 否 | "text" \| "number" \| "number-0" \| "number-1" \| "number-signed" \| "number-1-signed" \| …（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared） |
| `currency` | 否 | "CNY" \| "USD" |
| `missingText` | 否 | string |

### 最小合法组件 JSON 片段

```json
{
  "id": "region-bar",
  "type": "barChart",
  "layout": {
    "span": 6
  },
  "data": {
    "main": "region-summary"
  },
  "props": {
    "title": "各区域对比",
    "categoryField": "region",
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
